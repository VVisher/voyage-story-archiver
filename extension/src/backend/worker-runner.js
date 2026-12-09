// Backend Worker Runner: FIFO-queued minimized-window baseline/sync runner with per-saveId deduplication.
(() => {
  'use strict';

  const workerOrigins = new Map();
  const activeBaselineSaves = new Set();
  const activeStateJobs = new Map();
  let workerChain = Promise.resolve();
  let stateWorkerChain = Promise.resolve();

  const sendTab = (tabId, message) =>
    new Promise((resolve) => {
      if (tabId === undefined || tabId === null) return resolve(null);
      chrome.tabs.sendMessage(tabId, message, (reply) => resolve(chrome.runtime.lastError ? null : reply));
    });

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function waitUntil(probe, timeoutMs, label) {
    const V = globalThis.VSD;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await probe();
      if (value) return value;
      await sleep(V.BG_POLL_MS);
    }
    throw new Error(V.i18n.t('bgTimeout', label));
  }

  function notifyOrigin(tabId, text, isError = false) {
    const V = globalThis.VSD;
    sendTab(tabId, { action: V.ACTION_TOAST, text, isError: Boolean(isError) });
  }

  function notifyOriginHudSaved(tabId, res, isError = false) {
    const V = globalThis.VSD;
    sendTab(tabId, { action: V.ACTION_HUD_EVENT, kind: 'archiveSaved', res, isError: Boolean(isError) });
  }

  function notifyOriginHudIdle(tabId) {
    const V = globalThis.VSD;
    sendTab(tabId, { action: V.ACTION_HUD_EVENT, kind: 'workerIdle' });
  }

  function emitPhase(tabId, phase) {
    const V = globalThis.VSD;
    sendTab(tabId, { action: V.ACTION_PROGRESS, progress: { phase } });
  }

  function withWorkerFlag(rawUrl) {
    const V = globalThis.VSD;
    try {
      const u = new URL(rawUrl);
      u.hash = V.WORKER_HASH_FLAG;
      return u.toString();
    } catch (_) {
      return rawUrl;
    }
  }

  async function openMinimizedWorker(rawUrl) {
    const V = globalThis.VSD;
    const url = withWorkerFlag(rawUrl);
    try {
      const win = await chrome.windows.create({ url, state: 'minimized' });
      if (win && win.id !== undefined && win.state !== 'minimized') {
        await chrome.windows.update(win.id, { state: 'minimized' }).catch(() => {});
      }
      return { windowId: win.id, tabId: win.tabs[0].id };
    } catch (err) {
      V.logger.log('warn', 'worker', `minimized window fallback to inactive tab: ${err && err.message}`);
      const tab = await chrome.tabs.create({ url, active: false });
      return { windowId: null, tabId: tab.id };
    }
  }

  function closeMinimizedWorker(worker) {
    if (!worker) return;
    const p = worker.windowId !== null ? chrome.windows.remove(worker.windowId) : chrome.tabs.remove(worker.tabId);
    p.catch(() => {});
  }

  async function attachWorkerScripts(workerTabId) {
    const V = globalThis.VSD;
    await waitUntil(async () => (await chrome.tabs.get(workerTabId)).status === 'complete', V.TAB_LOAD_TIMEOUT_MS, 'page load');
    if (!(await sendTab(workerTabId, { action: V.ACTION_PING }))) {
      V.logger.log('info', 'worker', `worker tab ${workerTabId} did not answer ping; injecting scripts`);
      try {
        await chrome.scripting.insertCSS({ target: { tabId: workerTabId }, files: V.INJECT_CSS_FILES });
        await chrome.scripting.executeScript({ target: { tabId: workerTabId }, files: V.INJECT_MAIN_FILES, world: 'MAIN' });
        await chrome.scripting.executeScript({ target: { tabId: workerTabId }, files: V.INJECT_ISOLATED_FILES });
      } catch (injectErr) {
        V.logger.log('warn', 'worker', `worker script inject failed: ${injectErr.message}`);
      }
    }
    await waitUntil(() => sendTab(workerTabId, { action: V.ACTION_PING }), V.TAB_LOAD_TIMEOUT_MS, 'extension attach');
  }

  function requestWorkerReport(tabId, action, readyAction, payload) {
    const V = globalThis.VSD;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(reject, new Error(V.i18n.t('bgTimeout', action))), V.EXPORT_TIMEOUT_MS);
      function onMessage(message, sender) {
        if (message && message.action === readyAction && sender.tab && sender.tab.id === tabId) {
          finish(resolve, message);
        }
      }
      function finish(settle, value) {
        clearTimeout(timer);
        chrome.runtime.onMessage.removeListener(onMessage);
        settle(value);
      }
      chrome.runtime.onMessage.addListener(onMessage);
      sendTab(tabId, { action, ...payload, delivery: 'report' });
    });
  }

  function saveIdFromUrl(url) {
    try {
      return new URL(url).searchParams.get('saveId');
    } catch (_) {
      return null;
    }
  }

  async function executeSingleWorker({ url, range, options = {}, originTabId }, handlers, saveId) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const log = (lvl, txt) => V.logger.log(lvl, 'worker', txt);
    const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), V.KEEPALIVE_INTERVAL_MS);
    let worker = null;
    let workerError = null;
    let settledHud = false;

    if (options.markBaselineComplete && saveId) {
      await V.catalogueStore.setBaselineRunning(saveId, true);
    }

    try {
      let result = await V.originTabRunner.run(originTabId, saveIdFromUrl(url), V.ACTION_SAVE, V.ACTION_EXPORT_READY, {
        range,
        options: { ...options, mode: V.MODE_INTERACTIVE, inPlace: true }
      });
      if (!result) {
        log('info', `opening minimized prose worker for ${url}`);
        emitPhase(originTabId, 'opening');
        worker = await openMinimizedWorker(url);
        workerOrigins.set(worker.tabId, originTabId);

        emitPhase(originTabId, 'loadingPage');
        await attachWorkerScripts(worker.tabId);

        result = await requestWorkerReport(worker.tabId, V.ACTION_SAVE, V.ACTION_EXPORT_READY, {
          range,
          options: { ...options, mode: V.MODE_INTERACTIVE }
        });
      }
      if (result.error) throw new Error(result.error);

      emitPhase(originTabId, 'saving');
      if (options.scanBoundsOnly && result.story) {
        const nums = (result.story.turns || []).map((x) => x.number).filter(Number.isFinite);
        const minT = nums.length ? Math.min(...nums) : 0;
        const maxT = nums.length ? Math.max(...nums) : 0;
        const comp = result.story.compaction;
        await V.manualRangeStore.recordBaselineBounds(saveId || (result.story.source && result.story.source.saveId), {
          baselineComplete: Boolean((comp && comp.reachedCompactionFloor) || minT <= V.FIRST_TURN_MAX_NUMBER),
          liveFirstTurn: minT,
          liveLastTurn: maxT,
          compactedThroughTurn: comp ? comp.compactedThroughTurn : null
        });
        notifyOrigin(originTabId, t('baselineScanDone', minT, maxT), false);
        settledHud = true;
      } else if (options.save && options.save.destination === V.DEST_ARCHIVE && result.story) {
        const saved = await handlers.enqueueArchiveSave(result.story, options);
        if (saved.manualRes) notifyOrigin(originTabId, saved.summary, false);
        else notifyOriginHudSaved(originTabId, saved.res, false);
        settledHud = true;
      } else {
        const files = result.files || [result];
        let lastPath = '';
        for (const file of files) lastPath = await handlers.saveDownloadFile(file.url, options.save, file);
        notifyOrigin(originTabId, t('savedTo', result.summary, lastPath), !result.complete);
        settledHud = true;
      }
    } catch (error) {
      workerError = error.message || String(error);
      log('error', `worker export failed: ${workerError}`);
      notifyOrigin(originTabId, t('failed', workerError), true);
      settledHud = true;
    } finally {
      clearInterval(keepAlive);
      if (!settledHud) notifyOriginHudIdle(originTabId);
      if (options.markBaselineComplete && saveId) {
        await V.catalogueStore.setBaselineRunning(saveId, false, workerError);
      }
      if (worker) workerOrigins.delete(worker.tabId);
      closeMinimizedWorker(worker);
    }
  }

  /** Parallel GameState worker: captures state_latest + gst-diff without ever blocking the prose lane. */
  async function executeSingleStateWorker({ url, options = {}, originTabId, silentHud, preferOriginTab }, handlers) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const log = (lvl, txt) => V.logger.log(lvl, 'gst-worker', txt);
    const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), V.KEEPALIVE_INTERVAL_MS);
    let worker = null;

    try {
      // Passive in the played tab: the full-state request only, never its State Editor UI.
      let result = preferOriginTab
        ? await V.originTabRunner.run(originTabId, saveIdFromUrl(url), V.ACTION_SAVE_STATE, V.ACTION_STATE_READY, {
          options: { ...options, mode: V.MODE_PASSIVE }
        })
        : null;
      if (!result) {
        log('info', `opening parallel GameState worker for ${url}`);
        if (!silentHud) emitPhase(originTabId, 'state');
        worker = await openMinimizedWorker(url);
        if (!silentHud) workerOrigins.set(worker.tabId, originTabId);

        await attachWorkerScripts(worker.tabId);
        result = await requestWorkerReport(worker.tabId, V.ACTION_SAVE_STATE, V.ACTION_STATE_READY, {
          options: { ...options, mode: V.MODE_INTERACTIVE }
        });
      }
      if (result.error) throw new Error(result.error);

      const dest = options.save && options.save.destination;
      const stTrace = result.statePayload && result.statePayload.diagnostics && result.statePayload.diagnostics.stateTrace;
      if (Array.isArray(stTrace) && stTrace.length > 0) log('info', stTrace.join(' -> '));
      if ((!dest || dest === V.DEST_ARCHIVE) && result.statePayload) {
        const saved = await handlers.enqueueStateArchiveSave(result.statePayload, options);
        if (!silentHud || (saved.res.stateResult && saved.res.stateResult.outcome !== 'unchanged')) {
          notifyOriginHudSaved(originTabId, saved.res, false);
        }
      } else if (result.file) {
        const path = await handlers.saveDownloadFile(result.file.url, options.save, result.file);
        if (!silentHud) notifyOrigin(originTabId, t('savedTo', result.summary, path), false);
      }
    } catch (error) {
      const msg = error.message || String(error);
      log('error', `parallel GameState worker failed: ${msg}`);
      if (!silentHud) notifyOrigin(originTabId, t('failed', msg), true);
    } finally {
      clearInterval(keepAlive);
      if (!silentHud && worker) workerOrigins.delete(worker.tabId);
      if (!silentHud) notifyOriginHudIdle(originTabId);
      closeMinimizedWorker(worker);
    }
  }

  /** Enqueue a minimized-window prose export onto the prose FIFO queue, deduplicating concurrent baselines per `saveId`. */
  function runWindowExport(job, handlers) {
    const V = globalThis.VSD;
    const saveId = saveIdFromUrl(job.url);
    const isBaseline = Boolean(job.options && job.options.markBaselineComplete && saveId);
    if (isBaseline) {
      if (activeBaselineSaves.has(saveId)) {
        V.logger.log('info', 'worker', `baseline already queued/running for save #${saveId}; coalescing`);
        return Promise.resolve();
      }
      activeBaselineSaves.add(saveId);
      V.catalogueStore.setBaselineQueued(saveId, true).catch(() => {});
    }

    const task = workerChain.then(() => executeSingleWorker(job, handlers, saveId)).finally(() => {
      if (isBaseline) activeBaselineSaves.delete(saveId);
    });
    workerChain = task.catch(() => {});
    return task;
  }

  /** Enqueue parallel GameState worker sync with per-saveId turn coalescing (never blocks prose lane). */
  function runStateWindowSync(job, handlers) {
    const saveId = saveIdFromUrl(job.url) || 'default';
    const existing = activeStateJobs.get(saveId);
    if (existing) {
      existing.latestJob = job;
      existing.rerunRequested = true;
      return existing.promise;
    }

    const stateEntry = { latestJob: job, rerunRequested: false, promise: null };
    const runLoop = async () => {
      do {
        stateEntry.rerunRequested = false;
        const current = stateEntry.latestJob;
        await executeSingleStateWorker(current, handlers);
      } while (stateEntry.rerunRequested);
    };

    const task = stateWorkerChain.then(runLoop).finally(() => {
      activeStateJobs.delete(saveId);
    });
    stateEntry.promise = task;
    activeStateJobs.set(saveId, stateEntry);
    stateWorkerChain = task.catch(() => {});
    return task;
  }

  function relayWorkerProgress(senderTabId, progressPayload) {
    const V = globalThis.VSD;
    if (workerOrigins.has(senderTabId)) {
      sendTab(workerOrigins.get(senderTabId), { action: V.ACTION_PROGRESS, progress: progressPayload });
    }
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.workerRunner = {
    runWindowExport,
    runStateWindowSync,
    relayWorkerProgress,
    isBaselineActive: (saveId) => activeBaselineSaves.has(String(saveId))
  };
})();
