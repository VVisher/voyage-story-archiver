// Parallel GameState Sync Lane: coalesces rapid turns and saves `state_latest.json` + `gst-diff/`
// completely asynchronously without ever blocking or slowing down the Story Prose lane.
(() => {
  'use strict';

  const inFlightBySave = {};
  const targetTurnBySave = {};
  const workerDispatchedBySave = {};
  let warnedNeedGrant = false;

  function currentSaveId() {
    if (!location.pathname.startsWith('/play')) return null;
    return new URLSearchParams(location.search).get('saveId');
  }

  function isGstEnabled(entry, settings) {
    if (!entry || !entry.enabled) return false;
    return entry.saveGameState !== undefined ? Boolean(entry.saveGameState) : settings.includeState !== false;
  }

  /** The background answers before its worker ends, so a failed worker shows only as state still short of the turn. */
  function mayDispatchWorker(saveId, turn) {
    const V = globalThis.VSD;
    const prev = workerDispatchedBySave[saveId];
    const now = Date.now();
    if (prev && prev.turn === turn) {
      if (prev.attempts >= V.STATE_WORKER_MAX_ATTEMPTS || now - prev.at < V.STATE_WORKER_RETRY_MS) return false;
    }
    const attempts = prev && prev.turn === turn ? prev.attempts + 1 : 1;
    workerDispatchedBySave[saveId] = { turn, at: now, attempts };
    return true;
  }

  async function processQueue(saveId, lockKey, deps) {
    const V = globalThis.VSD;
    if (inFlightBySave[saveId]) return;
    inFlightBySave[saveId] = true;

    try {
      while (true) {
        const targetTurn = targetTurnBySave[saveId];
        if (targetTurn === undefined || targetTurn === null || currentSaveId() !== saveId) break;

        await new Promise((r) => setTimeout(r, V.STATE_LANE_SETTLE_MS));
        if (currentSaveId() !== saveId) break;

        const stored = await V.ext.storageGet([V.CATALOGUE_KEY, V.SETTINGS_KEY]);
        const entry = (stored[V.CATALOGUE_KEY] || {})[saveId];
        const settings = stored[V.SETTINGS_KEY] || {};
        if (!isGstEnabled(entry, settings)) break;

        const latestWanted = Math.max(targetTurnBySave[saveId] ?? targetTurn, targetTurn);
        if (entry.lastStateUuid && entry.lastStateTurn !== null && entry.lastStateTurn >= latestWanted) {
          break;
        }

        const readStart = Date.now();
        const hookRes = await deps.callHook({
          type: 'collectState',
          options: { mode: V.MODE_PASSIVE, lockKey }
        }).catch(() => null);
        const statePayload = hookRes && hookRes.statePayload;
        if (statePayload && statePayload.pristineState) {
          V.logger.log('info', 'gst-lane', `state read from this tab (${statePayload.via}) @ t${latestWanted} in ${Date.now() - readStart} ms`);
        }
        const preferredLabel = (statePayload && statePayload.adventure && statePayload.adventure.character)
          || entry.customTitle || entry.character || entry.title;

        if (statePayload && statePayload.pristineState) {
          const reply = await deps.sendRuntime({
            action: V.ACTION_ARCHIVE_STATE_ONLY,
            statePayload,
            options: { preferredLabel }
          });
          if (reply && reply.ok && reply.res) {
            warnedNeedGrant = false;
            workerDispatchedBySave[saveId] = { turn: latestWanted, at: Date.now(), attempts: V.STATE_WORKER_MAX_ATTEMPTS };
            const outcome = reply.res.stateResult && reply.res.stateResult.outcome;
            if (outcome && outcome !== 'unchanged') {
              V.toastProgress.showSaveUpdate(reply.res);
            } else {
              V.toastProgress.syncTrackedState({
                tracked: true,
                saveId,
                hasState: true,
                stateTurn: reply.res.stateResult ? reply.res.stateResult.turn : latestWanted
              });
            }
          } else if (reply && reply.needsGrant && !warnedNeedGrant) {
            warnedNeedGrant = true;
            V.toastProgress.showToast(V.i18n.t('archiveRegrantToast'), true);
            break;
          }
        } else if (!entry.baselineRunning && !entry.baselineQueued && mayDispatchWorker(saveId, latestWanted)) {
          V.logger.log('info', 'gst-lane', `passive state unavailable @ t${latestWanted}; dispatching parallel worker for #${saveId} (attempt ${workerDispatchedBySave[saveId].attempts})`);
          await deps.sendRuntime({
            action: V.ACTION_STATE_SYNC_BG,
            url: location.href,
            silentHud: true,
            options: {
              preferredLabel,
              save: { destination: V.DEST_ARCHIVE, folder: settings.folder || V.DEFAULT_DOWNLOADS_SUBFOLDER }
            }
          });
        }

        // Coalesce: if another turn arrived while we wrote state, loop once more straight to the latest targetTurn
        if ((targetTurnBySave[saveId] ?? -1) <= latestWanted) break;
      }
    } finally {
      inFlightBySave[saveId] = false;
    }
  }

  function notifyTurnObserved(saveId, latestTurn, lockKey, deps) {
    if (!saveId || latestTurn === null || latestTurn === undefined) return;
    targetTurnBySave[saveId] = Math.max(targetTurnBySave[saveId] ?? -1, latestTurn);
    processQueue(saveId, lockKey, deps).catch(() => {});
  }

  async function probeAndSync(deps) {
    const V = globalThis.VSD;
    if (deps.isWorkerTab()) return;
    const saveId = currentSaveId();
    if (!saveId) return;
    const stored = await V.ext.storageGet([V.CATALOGUE_KEY, V.SETTINGS_KEY]);
    const entry = (stored[V.CATALOGUE_KEY] || {})[saveId];
    const settings = stored[V.SETTINGS_KEY] || {};
    if (!isGstEnabled(entry, settings)) return;

    const st = await deps.callHook({ type: 'status' }, null, V.STATUS_TIMEOUT_MS).then((d) => d.status, () => null);
    if (!st || st.latestTurn === null || st.latestTurn === undefined) return;
    const turn = st.settledTurn ?? st.latestTurn; // a reply still being written is no turn to save state for
    const needsSync = !entry.lastStateUuid || entry.lastStateTurn === null || turn > entry.lastStateTurn;
    if (needsSync) notifyTurnObserved(saveId, turn, st.lockKey, deps);
  }

  function start(deps) {
    const V = globalThis.VSD;
    setInterval(() => {
      probeAndSync(deps).catch(() => {});
    }, V.STATE_LANE_POLL_MS);

    chrome.storage.onChanged.addListener((changes) => {
      if (changes[V.CATALOGUE_KEY] || changes[V.SETTINGS_KEY]) {
        probeAndSync(deps).catch(() => {});
      }
    });
    probeAndSync(deps).catch(() => {});
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.stateSyncLane = {
    start,
    probeAndSync,
    notifyTurnObserved: (saveId, latestTurn, lockKey, deps) => {
      if (deps) notifyTurnObserved(saveId, latestTurn, lockKey, deps);
    }
  };
})();
