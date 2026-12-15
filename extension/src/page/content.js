// ISOLATED-world content script entry: loads shared/core/page helpers via ESM and bridges popup <-> MAIN hook.
(() => {
  'use strict';

  // One copy per tab: a live copy cancels this event, so a second one stops here; a copy cut off by an update does not.
  if (!window.dispatchEvent(new Event('vsd-copy-starting', { cancelable: true }))) return;
  window.addEventListener('vsd-copy-starting', (event) => { if (chrome.runtime?.id) event.preventDefault(); });

  const loadModule = (relPath) => import(chrome.runtime.getURL(relPath));

  let busy = false;
  let stateBusy = false;
  let isWorkerTab = typeof location !== 'undefined' && String(location.hash || '').includes('vsd-worker=1');

  const ready = loadModule('src/shared/config.js')
    .then(() => loadModule('src/shared/i18n.js'))
    .then(() => loadModule('src/shared/ext-context.js'))
    .then(() => Promise.all([
      loadModule('src/shared/logger.js'),
      loadModule('src/core/formatters.js'),
      loadModule('src/core/state-diff.js'),
      loadModule('src/core/conversation-ledger.js'),
      loadModule('src/page/voyage-theme-sync.js'),
      loadModule('src/page/hud-position.js'),
      loadModule('src/page/hud-drawer.js')
    ]))
    .then(() => Promise.all([
      loadModule('src/page/toast-progress.js'),
      loadModule('src/page/auto-appender.js'),
      loadModule('src/page/state-sync-lane.js'),
      loadModule('src/page/conversation-lane.js'),
      loadModule('src/page/version-badge.js')
    ]))
    .then(() => {
      globalThis.VSD.ext.watch(globalThis.VSD.EXT_ALIVE_POLL_MS);
      if (!isWorkerTab) {
        const laneDeps = { isWorkerTab: () => isWorkerTab, isBusy: () => busy, callHook, sendRuntime, safeName };
        globalThis.VSD.voyageThemeSync.start();
        globalThis.VSD.autoAppender.start(laneDeps);
        globalThis.VSD.stateSyncLane.start(laneDeps);
        globalThis.VSD.conversationLane.start(laneDeps);
        globalThis.VSD.versionBadge.show();
      }
    });

  function callHook(payload, onProgress, timeoutMs) {
    const V = globalThis.VSD;
    const limit = timeoutMs ?? V.REQUEST_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const requestId = `${Date.now()}-${Math.random()}`;
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(V.i18n.t('timeout')));
      }, limit);
      function onMessage(event) {
        const d = event.data;
        if (event.source !== window || !d || d.requestId !== requestId) return;
        if (d.source === V.MSG_SOURCE_PROGRESS && onProgress) return onProgress(d.progress);
        if (d.source !== V.MSG_SOURCE_RESPONSE) return;
        cleanup();
        d.error ? reject(new Error(d.error)) : resolve(d);
      }
      function cleanup() {
        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
      }
      window.addEventListener('message', onMessage);
      window.postMessage({ source: V.MSG_SOURCE_REQUEST, requestId, ...payload }, '*');
    });
  }

  const sendRuntime = (message) => globalThis.VSD.ext.send(message);

  function safeName(text) {
    const V = globalThis.VSD;
    return String(text || 'story')
      .replace(/[^\w\-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, V.MAX_SAFE_NAME_CHARS) || 'story';
  }

  function rangeSuffix(range) {
    if (!range) return '';
    if (range.firstAvailable) return '_first_turn';
    return range.from === range.to ? `_turn_${range.from}` : `_turns_${range.from}-${range.to}`;
  }

  function formatSummaryText(story) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    if (!story.diagnostics.complete) {
      return t('partial', story.turnCount, story.expectedActionCount);
    }
    const comp = story.compaction;
    const suffix = comp && comp.isCompacted ? t('compactedSuffix', comp.earliestFullTurn, (story.compactedSummaries || []).length) : '';
    return t('done', story.turnCount, suffix);
  }

  function buildDownloadBundle(story, range, options = {}) {
    const V = globalThis.VSD;
    const format = options.format;
    const title = safeName(story.adventure && story.adventure.title);
    const isManual = Boolean(options.manualRange && range && !range.firstAvailable);
    const renderStory = isManual ? { ...story, compactedSummaries: [] } : story;
    const stem = isManual
      ? V.buildManualFilenameStem(title, range.from, range.to, options.isCompactedSlice)
      : `voyage_${title}${rangeSuffix(range)}_${story.exportedAt.replace(/[:.]/g, '-')}`;
    const F = V.formatters;
    const make = (name, mime, text) => ({
      storyFolder: title,
      subFolder: isManual ? V.MANUAL_DIRNAME : '',
      filename: name,
      url: URL.createObjectURL(new Blob([text], { type: mime }))
    });
    const list = [];
    if (format === V.FORMAT_MD || format === V.FORMAT_BOTH) {
      list.push(make(`${stem}.md`, 'text/markdown;charset=utf-8', F.toMarkdown(renderStory)));
    }
    if (format === V.FORMAT_TXT) {
      list.push(make(`${stem}.txt`, 'text/plain;charset=utf-8', F.toPlainText(renderStory)));
    }
    if (!format || format === V.FORMAT_JSON || format === V.FORMAT_BOTH) {
      list.push(make(`${stem}.json`, 'application/json', JSON.stringify(F.toCleanJson(renderStory), null, 2)));
    }
    if (options.includeState && story.pristineState) {
      const stateUuid = V.stateDiff.makeUuid();
      const maxTurn = story.turns && story.turns.length ? story.turns[story.turns.length - 1].number : 0;
      list.push(make(`${stem}_state_t${maxTurn}_${stateUuid.slice(0, V.SHORT_UUID_CHARS)}.json`, 'application/json', JSON.stringify(story.pristineState, null, 2)));
    }
    return { files: list, complete: story.diagnostics.complete, summary: formatSummaryText(story) };
  }

  async function escalateToWindow(range, options, reason) {
    const V = globalThis.VSD;
    V.logger.log('info', 'export', `auto -> minimized window (${reason})`);
    V.toastProgress.stopProgress();
    V.toastProgress.showProgress({ phase: 'opening' });
    await sendRuntime({
      action: V.ACTION_EXPORT_BG,
      url: location.href,
      range,
      options: { ...options, mode: V.MODE_WINDOW, pageUuid: null },
      fromOriginTab: true
    });
  }

  async function saveStory(range, options = {}, delivery) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const TP = V.toastProgress;
    if (busy) return;
    busy = true;
    const worker = delivery === 'report';
    const report = worker || delivery === 'origin';
    if (worker) isWorkerTab = true;
    const onProgress = worker ? (p) => sendRuntime({ action: V.ACTION_PROGRESS, progress: p }) : TP.showProgress;
    if (!worker) TP.showProgress({ phase: 'waiting' });
    const isAuto = !report && options.mode === V.MODE_AUTO;
    const useArchive = options.save && options.save.destination === V.DEST_ARCHIVE;
    let escalated = false;

    try {
      V.logger.log('info', 'export', `start: mode=${options.mode} range=${JSON.stringify(range)} lock=${options.lockKey}`);
      const { story } = await callHook({ type: 'collect', range, options }, onProgress);
      const missingFreshState = Boolean(options.includeState) && !story.pristineState;
      if (isAuto && (!story.diagnostics.complete || missingFreshState)) {
        escalated = true;
        const why = missingFreshState
          ? 'fresh pristine state requires worker load'
          : `passive incomplete (${story.turnCount} turns, floorReached=${Boolean(story.compaction && story.compaction.reachedCompactionFloor)})`;
        return escalateToWindow(range, options, why);
      }

      const d = story.diagnostics;
      V.logger.log('info', 'export', `collected ${story.turnCount} turns via ${d.turnsSource} (${d.stateVia || 'no state'}), hasPristineState=${Boolean(story.pristineState)}, complete=${d.complete}`);
      (d.stateTrace || []).forEach((s) => V.logger.log('info', 'state', s));
      (d.warnings || []).forEach((w) => V.logger.log('warn', 'export', w));

      if (useArchive) {
        if (report) {
          V.ext.send({ action: V.ACTION_EXPORT_READY, story, complete: d.complete });
          return;
        }
        TP.showProgress({ phase: 'saving' });
        const reply = await sendRuntime({ action: V.ACTION_ARCHIVE_SAVE, story, options });
        TP.stopProgress();
        if (reply && reply.ok && reply.res) TP.showSaveUpdate(reply.res, false);
        else if (reply && reply.ok && reply.manualRes) TP.showToast(reply.summary, false);
        else if (reply && reply.ok) TP.showToast(t('savedTo', reply.summary, reply.path), !d.complete);
        else TP.showToast(t('failed', (reply && reply.error) || t('saveCancelled')), true);
        return;
      }

      if (!range && story.source && story.source.saveId && story.compaction && story.compaction.reachedCompactionFloor) {
        const nums = (story.turns || []).map((x) => x.number).filter(Number.isFinite);
        sendRuntime({
          action: V.ACTION_RECORD_BOUNDS,
          saveId: story.source.saveId,
          bounds: {
            baselineComplete: true,
            liveFirstTurn: nums.length ? Math.min(...nums) : 0,
            liveLastTurn: nums.length ? Math.max(...nums) : 0,
            compactedThroughTurn: story.compaction.compactedThroughTurn
          }
        });
      }
      const bundle = buildDownloadBundle(story, range, options);
      if (report) {
        V.ext.send({ action: V.ACTION_EXPORT_READY, ...bundle });
        return;
      }
      TP.showProgress({ phase: 'saving' });
      let lastPath = '';
      for (const file of bundle.files) {
        const reply = await sendRuntime({ action: V.ACTION_DELIVER, save: options.save, ...file });
        setTimeout(() => URL.revokeObjectURL(file.url), V.BLOB_REVOKE_DELAY_MS);
        if (!reply || !reply.ok) {
          TP.stopProgress();
          return TP.showToast(t('failed', (reply && reply.error) || t('saveCancelled')), true);
        }
        lastPath = reply.path;
      }
      TP.stopProgress();
      TP.showToast(t('savedTo', bundle.summary, lastPath), !bundle.complete);
    } catch (error) {
      if (isAuto && V.VOYAGE_URL_RE.test(location.href)) {
        escalated = true;
        return escalateToWindow(range, options, error.message);
      }
      V.logger.log('error', 'export', error.message);
      if (report) V.ext.send({ action: V.ACTION_EXPORT_READY, error: error.message });
      else TP.showToast(t('failed', error.message), true);
    } finally {
      if (!escalated) TP.stopProgress();
      busy = false;
    }
  }

  /** Independent Game State lane action (runs in parallel without blocking story prose saves). */
  async function saveStateOnly(options = {}, delivery) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const TP = V.toastProgress;
    if (stateBusy) return;
    stateBusy = true;
    const worker = delivery === 'report';
    const report = worker || delivery === 'origin';
    if (worker) isWorkerTab = true;
    const onProgress = worker ? (p) => sendRuntime({ action: V.ACTION_PROGRESS, progress: p }) : TP.showProgress;
    if (!worker) TP.showProgress({ phase: 'state' });
    const isAuto = !report && options.mode === V.MODE_AUTO;
    const useArchive = !options.save || options.save.destination === V.DEST_ARCHIVE;

    try {
      const { statePayload } = await callHook({ type: 'collectState', options }, onProgress);
      const trace = statePayload && statePayload.diagnostics && statePayload.diagnostics.stateTrace;
      if (Array.isArray(trace) && trace.length > 0) V.logger.log('info', 'state-lane', trace.join(' -> '));
      const warns = statePayload && statePayload.diagnostics && statePayload.diagnostics.warnings;
      if (Array.isArray(warns) && warns.length > 0 && !(statePayload && statePayload.pristineState)) {
        V.logger.log('warn', 'state-lane', warns.join(' | '));
      }
      if (isAuto && (!statePayload || !statePayload.pristineState)) {
        await sendRuntime({ action: V.ACTION_STATE_SYNC_BG, url: location.href, options: { ...options, mode: V.MODE_WINDOW, pageUuid: null } });
        return;
      }
      if (!statePayload || !statePayload.pristineState) {
        const why = options.mode === V.MODE_INTERACTIVE && Array.isArray(warns) && warns.length ? warns.join(' | ') : null;
        throw new Error(why || t('passiveNoState'));
      }
      if (useArchive) {
        if (report) {
          V.ext.send({ action: V.ACTION_STATE_READY, statePayload, complete: true });
          return;
        }
        const reply = await sendRuntime({ action: V.ACTION_ARCHIVE_STATE_ONLY, statePayload, options });
        TP.stopProgress();
        if (reply && reply.ok && reply.res) TP.showSaveUpdate(reply.res, false);
        else TP.showToast(t('failed', (reply && reply.error) || t('saveCancelled')), true);
        return;
      }
      const uuid = V.stateDiff.makeUuid();
      const title = safeName(statePayload.adventure && statePayload.adventure.title);
      const file = {
        storyFolder: title,
        filename: `voyage_${title}_state_t${statePayload.stateTurn}_${uuid.slice(0, V.SHORT_UUID_CHARS)}.json`,
        url: URL.createObjectURL(new Blob([JSON.stringify(statePayload.pristineState, null, 2)], { type: 'application/json' }))
      };
      const summary = t('stateDownloadDone', statePayload.stateTurn);
      if (report) {
        V.ext.send({ action: V.ACTION_STATE_READY, file, summary, complete: true });
        return;
      }
      const reply = await sendRuntime({ action: V.ACTION_DELIVER, save: options.save, ...file });
      setTimeout(() => URL.revokeObjectURL(file.url), V.BLOB_REVOKE_DELAY_MS);
      TP.stopProgress();
      TP.showToast(reply && reply.ok ? t('savedTo', summary, reply.path) : t('failed', (reply && reply.error) || t('saveCancelled')), !(reply && reply.ok));
    } catch (error) {
      V.logger.log('error', 'state-lane', error.message);
      if (report) V.ext.send({ action: V.ACTION_STATE_READY, error: error.message });
      else TP.showToast(t('failed', error.message), true);
    } finally {
      TP.stopProgress();
      stateBusy = false;
    }
  }

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (!request) return;
    ready.then(() => {
      const V = globalThis.VSD;
      if (request.action === V.ACTION_PING) return sendResponse({ ok: true });
      if (request.action === V.ACTION_STATUS) {
        return callHook({ type: 'status' }, null, V.STATUS_TIMEOUT_MS).then(
          (d) => {
            if (!d.status) V.logger.log('warn', 'page', V.i18n.t('legacyHookWarning'));
            sendResponse(d.status || null);
          },
          (error) => {
            V.logger.log('warn', 'page', `status probe failed: ${error.message}`);
            sendResponse(null);
          }
        );
      }
      if (request.action === V.ACTION_PROGRESS) { V.toastProgress.showProgress(request.progress); return sendResponse({ ok: true }); }
      if (request.action === V.ACTION_HUD_EVENT) {
        if (request.kind === 'archiveSaved' && request.res) V.toastProgress.showSaveUpdate(request.res, request.isError);
        else V.toastProgress.stopProgress();
        return sendResponse({ ok: true });
      }
      if (request.action === V.ACTION_TOAST) { V.toastProgress.stopProgress(); V.toastProgress.showToast(request.text, request.isError); return sendResponse({ ok: true }); }
      if (request.action === V.ACTION_SAVE) { const started = !busy; saveStory(request.range, request.options, request.delivery); return sendResponse({ started }); }
      if (request.action === V.ACTION_SAVE_STATE) { const started = !stateBusy; saveStateOnly(request.options, request.delivery); return sendResponse({ started }); }
      if (request.action === V.ACTION_SAVE_CONV) { V.conversationLane.saveActiveNow(request.options, { callHook, sendRuntime, safeName }); return sendResponse({ started: true }); }
      sendResponse({ ok: false });
    });
    return true;
  });
})();
