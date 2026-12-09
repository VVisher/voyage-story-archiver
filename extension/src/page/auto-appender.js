// Automated Catalogue onboarding (single-attempt baseline) + Fast Story Prose Auto-Appender Lane.
// Runs independently of the parallel GameState lane so rapid turns / Continue clicks never miss or block prose.
(() => {
  'use strict';

  const lastAutoTurnBySave = {};
  const dispatchedTokenBySave = {};
  const dispatchedCompactionBucketBySave = {};
  let warnedNeedGrant = false;
  let settling = false;

  function currentSaveId() {
    if (!location.pathname.startsWith('/play')) return null;
    return new URLSearchParams(location.search).get('saveId');
  }

  async function dispatchWorkerSync(saveId, settings, deps, markBaselineComplete) {
    const V = globalThis.VSD;
    if (markBaselineComplete) V.toastProgress.showProgress({ phase: 'opening' });
    await deps.sendRuntime({
      action: V.ACTION_EXPORT_BG,
      url: location.href,
      range: null,
      options: {
        mode: V.MODE_WINDOW,
        format: settings.format || V.FORMAT_BOTH,
        includeState: false,
        trackSave: true,
        markBaselineComplete: Boolean(markBaselineComplete),
        save: { destination: V.DEST_ARCHIVE, folder: settings.folder || V.DEFAULT_DOWNLOADS_SUBFOLDER }
      }
    });
  }

  async function tick(deps) {
    const V = globalThis.VSD;
    if (deps.isWorkerTab() || deps.isBusy() || settling) return;
    const saveId = currentSaveId();
    if (!saveId) {
      V.toastProgress.syncTrackedState({ tracked: false, onStoryPage: false, saveId: null });
      return;
    }

    const stored = await V.ext.storageGet([V.CATALOGUE_KEY, V.SETTINGS_KEY]);
    const entry = (stored[V.CATALOGUE_KEY] || {})[saveId];
    if (!entry || !entry.enabled) {
      const st = await deps.callHook({ type: 'status' }, null, V.STATUS_TIMEOUT_MS).then((d) => d && d.status, () => null);
      V.toastProgress.syncTrackedState({
        tracked: false,
        onStoryPage: true,
        saveId,
        lastTurn: st && st.latestTurn !== undefined ? st.latestTurn : null
      });
      return;
    }

    V.toastProgress.syncTrackedState({
      tracked: true,
      saveId,
      lastTurn: entry.lastTurn ?? null,
      hasState: Boolean(entry.lastStateUuid),
      stateTurn: entry.lastStateTurn ?? null
    });

    const settings = stored[V.SETTINGS_KEY] || {};
    const token = entry.rebaselineToken || 1;

    // 1. Run initial minimized-window prose baseline at most ONCE per rebaselineToken (if not already queued by popup/bg).
    if (!entry.baselineComplete && !entry.baselineQueued && !entry.baselineRunning && !entry.baselineFailed && dispatchedTokenBySave[saveId] !== token) {
      dispatchedTokenBySave[saveId] = token;
      V.logger.log('info', 'auto-append', `triggering initial minimized-window baseline for save #${saveId}`);
      await dispatchWorkerSync(saveId, settings, deps, true);
      return;
    }
    if (entry.baselineRunning || entry.baselineQueued) return;

    // 2. Watch for newly played turns in Story Prose lane (never waiting on State Editor or gst-diff!)
    const st = await deps.callHook({ type: 'status' }, null, V.STATUS_TIMEOUT_MS).then((d) => d.status, () => null);
    if (!st || st.latestTurn === null || st.latestTurn === undefined) return;
    if (V.stateSyncLane) V.stateSyncLane.notifyTurnObserved(saveId, st.latestTurn, st.lockKey, deps);

    // Chase the last finished turn: the input card of a reply being written already shows the next number
    const target = st.settledTurn ?? st.latestTurn;
    const knownTurnFloor = Math.max(lastAutoTurnBySave[saveId] ?? -1, entry.lastTurn ?? -1);
    if (target <= knownTurnFloor) return;

    settling = true;
    try {
      await new Promise((r) => setTimeout(r, V.PROSE_APPEND_SETTLE_MS));
      if (currentSaveId() !== saveId || deps.isBusy()) return;

      // Fast passive prose collection (`includeState: false` so rapid Continue clicks never lag behind state)
      const { story } = await deps.callHook({
        type: 'collect',
        range: null,
        options: { mode: V.MODE_PASSIVE, includeState: false, lockKey: st.lockKey }
      });
      if (!story.turns.some((t) => t.number > knownTurnFloor)) return;
      const reply = await deps.sendRuntime({
        action: V.ACTION_ARCHIVE_SAVE,
        story,
        options: { format: settings.format || V.FORMAT_BOTH, includeState: false, trackSave: true }
      });
      if (reply && reply.ok && reply.res) {
        const res = reply.res;
        lastAutoTurnBySave[saveId] = res.lastTurn ?? target;
        warnedNeedGrant = false;
        const hasVisibleDelta = res.addedTurns > 0 || res.diffedTurns > 0 || res.compactionEventsCount > 0;
        if (hasVisibleDelta) {
          V.toastProgress.showSaveUpdate(res);
        } else {
          V.toastProgress.syncTrackedState({
            tracked: true,
            saveId,
            lastTurn: res.lastTurn,
            hasState: Boolean(entry.lastStateUuid),
            stateTurn: entry.lastStateTurn ?? null
          });
        }
      } else if (reply && reply.needsGrant && !warnedNeedGrant) {
        warnedNeedGrant = true;
        V.toastProgress.showToast(V.i18n.t('archiveRegrantToast'), true);
        return;
      }

      // Catch-up wind-back if Voyage crossed a new 50-turn compaction step during long play
      const earliestTick = story.earliestStateTick;
      const compGap = Number.isFinite(earliestTick) && earliestTick > V.FIRST_TURN_MAX_NUMBER
        ? earliestTick - (entry.compactedThroughTurn || 0)
        : 0;
      const compBucket = Number.isFinite(earliestTick) ? Math.floor(earliestTick / V.COMPACTION_SYNC_STEP_TURNS) : 0;
      if (dispatchedCompactionBucketBySave[saveId] === undefined) {
        dispatchedCompactionBucketBySave[saveId] = compBucket;
      }
      if (entry.baselineComplete && compGap >= V.COMPACTION_SYNC_STEP_TURNS && compBucket > dispatchedCompactionBucketBySave[saveId]) {
        dispatchedCompactionBucketBySave[saveId] = compBucket;
        V.logger.log('info', 'auto-append', `syncing compaction catch-up (floor t${earliestTick}) in minimized worker for save #${saveId}`);
        await dispatchWorkerSync(saveId, settings, deps, false);
      }
    } catch (_) {
      /* passive auto-append must never interrupt active play */
    } finally {
      settling = false;
    }
  }

  function start(deps) {
    const V = globalThis.VSD;
    let debounceTimer = null;
    const scheduleTick = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        tick(deps).catch(() => {});
      }, V.BG_POLL_MS);
    };

    setInterval(() => {
      tick(deps).catch(() => {});
    }, V.AUTO_APPEND_POLL_MS);

    const attachObserver = () => {
      if (!document.documentElement) return;
      const obs = new MutationObserver(() => scheduleTick());
      obs.observe(document.documentElement, { childList: true, subtree: true });
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', attachObserver, { once: true });
    } else {
      attachObserver();
    }

    chrome.storage.onChanged.addListener((changes) => {
      if (changes[V.CATALOGUE_KEY]) scheduleTick();
    });
    scheduleTick();
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.autoAppender = { start, tick, currentSaveId };
})();
