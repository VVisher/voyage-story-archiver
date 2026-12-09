// Service worker entry: manages offscreen FS host, log persistence, archive writes, downloads, and worker-runner routes.
importScripts(
  '../shared/config.js',
  '../shared/i18n.js',
  '../shared/logger.js',
  '../core/range-and-paths.js',
  '../core/state-inspector.js',
  '../core/compaction.js',
  '../core/formatters.js',
  '../core/state-diff.js',
  '../core/turn-reread.js', '../core/turn-ledger.js',
  '../core/conversation-ledger.js',
  './archive-store.js',
  './state-archive-store.js',
  './conversation-archive-store.js',
  './manual-range-store.js',
  './archive-queue.js',
  './archive-migrator.js',
  './archive-rehydrator.js',
  './catalogue-store.js',
  './download-writer.js',
  './origin-tab-runner.js', './worker-runner.js', './tab-reviver.js'
);

(() => {
  'use strict';

  const V = globalThis.VSD;
  const t = V.i18n.t;
  const log = (level, text) => V.logger.log(level, 'background', text);

  // Serialized log persistence
  let logChain = Promise.resolve();
  V.appendLog = function appendLog(entry) {
    logChain = logChain
      .then(async () => {
        const list = (await chrome.storage.local.get(V.LOG_KEY))[V.LOG_KEY] || [];
        list.push(entry);
        await chrome.storage.local.set({ [V.LOG_KEY]: list.slice(-V.LOG_MAX_ENTRIES_COUNT) });
      })
      .catch(() => {});
  };

  const Q = V.archiveQueue;
  const ensureOffscreenHost = Q.ensureOffscreenHost;
  const enqueueArchiveSave = Q.enqueueArchiveSave;
  const enqueueStateArchiveSave = Q.enqueueStateArchiveSave;
  const enqueueConversationSave = Q.enqueueConversationSave;
  const callOffscreenOp = Q.callOffscreenOp;

  // Spin up offscreen host immediately if an archive handle is already stored
  V.archiveStore.loadRootHandle().then(async (h) => {
    if (!h) return;
    await ensureOffscreenHost();
    const cur = await chrome.storage.local.get([V.CATALOGUE_KEY, V.BASELINE_BOUNDS_KEY, V.SETTINGS_KEY]);
    if (Object.keys(cur[V.CATALOGUE_KEY] || {}).length === 0) {
      await rehydrateArchiveIntoStorage().catch(() => {});
    }
  }).catch(() => {});

  async function rehydrateArchiveIntoStorage() {
    const cur = await chrome.storage.local.get([V.CATALOGUE_KEY, V.BASELINE_BOUNDS_KEY, V.SETTINGS_KEY]);
    const out = await callOffscreenOp({
      op: 'rehydrate',
      catalogue: cur[V.CATALOGUE_KEY] || {},
      bounds: cur[V.BASELINE_BOUNDS_KEY] || {},
      settings: cur[V.SETTINGS_KEY] || {}
    });
    await chrome.storage.local.set({
      [V.CATALOGUE_KEY]: out.catalogue,
      [V.BASELINE_BOUNDS_KEY]: out.baselineBounds,
      [V.SETTINGS_KEY]: out.settings
    });
    log('info', t('catalogueRehydratedLog', out.restoredCount, out.folderName));
    return out;
  }

  async function buildAutoWorkerOptions() {
    const settings = (await chrome.storage.local.get(V.SETTINGS_KEY))[V.SETTINGS_KEY] || {};
    return {
      mode: V.MODE_WINDOW,
      format: settings.format || V.FORMAT_BOTH,
      includeState: false,
      wantGameState: settings.includeState !== false,
      trackSave: true,
      markBaselineComplete: true,
      save: { destination: V.DEST_ARCHIVE, folder: settings.folder || V.DEFAULT_DOWNLOADS_SUBFOLDER }
    };
  }

  async function lockAndQueueBaselines(sessions) {
    const locked = await V.catalogueStore.lockSessions(sessions);
    const options = await buildAutoWorkerOptions();
    for (const item of locked) {
      const cleanUrl = V.catalogueStore.canonicalSaveUrl(item.liveUrl || item.entry.url, item.entry.saveId);
      const label = item.entry.customTitle || item.entry.character || item.entry.title;
      if (item.needsBaseline && cleanUrl) {
        log('info', `queuing full initial wind-back prose baseline for save #${item.entry.saveId} (${item.entry.title})`);
        V.workerRunner.runWindowExport({
          url: cleanUrl,
          range: null,
          options: { ...options, preferredLabel: label },
          originTabId: item.tabId
        }, { enqueueArchiveSave, saveDownloadFile });
      }
      if (cleanUrl && options.wantGameState && item.entry.saveGameState !== false) {
        V.workerRunner.runStateWindowSync({
          url: cleanUrl,
          options: { preferredLabel: label, save: options.save },
          originTabId: item.tabId,
          silentHud: Boolean(item.needsBaseline), preferOriginTab: true
        }, { enqueueStateArchiveSave, saveDownloadFile });
      }
    }
    return locked.map((x) => x.entry);
  }

  async function rebaselineCatalogueSave(saveId, originTabId, liveUrl) {
    const entry = await V.catalogueStore.requestRebaseline(saveId);
    if (!entry) return null;
    const targetUrl = V.catalogueStore.canonicalSaveUrl(liveUrl || entry.url, saveId);
    if (targetUrl) {
      const options = await buildAutoWorkerOptions();
      const label = entry.customTitle || entry.character || entry.title;
      log('info', `queuing full wind-back re-baseline for save #${saveId}`);
      V.workerRunner.runWindowExport({
        url: targetUrl,
        range: null,
        options: { ...options, preferredLabel: label },
        originTabId
      }, { enqueueArchiveSave, saveDownloadFile });
      if (options.wantGameState && entry.saveGameState !== false) {
        V.workerRunner.runStateWindowSync({
          url: targetUrl,
          options: { preferredLabel: label, save: options.save },
          originTabId,
          silentHud: true, preferOriginTab: true
        }, { enqueueStateArchiveSave, saveDownloadFile });
      }
    }
    return entry;
  }

  async function handleCatalogueFsRoute(message) {
    await ensureOffscreenHost();
    if (message.action === V.ACTION_CATALOGUE_HEALTH) {
      const cat = await V.catalogueStore.readAll();
      return callOffscreenOp({ op: 'health', catalogue: cat });
    }
    if (message.action === V.ACTION_CATALOGUE_RENAME) {
      const cat = await V.catalogueStore.readAll();
      const prev = cat[message.saveId];
      let newFolderName = prev ? prev.folderName : null;
      try {
        const out = await callOffscreenOp({ op: 'rename', saveId: message.saveId, oldFolderName: newFolderName, newTitle: message.newTitle });
        newFolderName = out.folderName;
      } catch (err) {
        log('warn', `folder rename on disk skipped (${err.message}); updating Catalogue title`);
      }
      const entry = await V.catalogueStore.renameSave(message.saveId, message.newTitle, newFolderName);
      log('info', `renamed save #${message.saveId} -> "${message.newTitle}" (${newFolderName || 'no folder'})`);
      return { entry };
    }
    if (message.action === V.ACTION_CATALOGUE_DELETE) {
      const cat = await V.catalogueStore.readAll();
      const prev = cat[message.saveId];
      if (message.deleteFiles && prev) {
        await callOffscreenOp({ op: 'delete', saveId: message.saveId, folderName: prev.folderName });
        log('info', `deleted archive folder on disk for save #${message.saveId} (${prev.folderName})`);
      }
      await V.catalogueStore.removeSave(message.saveId);
      log('info', `removed save #${message.saveId} from Catalogue (deleteFiles=${Boolean(message.deleteFiles)})`);
      return { removed: true };
    }
    if (message.action === V.ACTION_CATALOGUE_RECOVER) {
      const cat = await V.catalogueStore.readAll();
      const item = cat[message.saveId];
      if (!item) throw new Error('Save not in Catalogue');
      const out = await callOffscreenOp({ op: 'recover', item, deleteSource: true });
      await V.catalogueStore.updateFolderNames({ [message.saveId]: out.recovered.folderName });
      log('info', `moved archive folder "${out.recovered.folderName}" (${out.recovered.filesCopied} files) into active Archive Root`);
      return out;
    }
    return {};
  }

  // Resume any export or Catalogue tracking action queued right before opening the permission grant window
  async function resumePendingAfterGrant() {
    await rehydrateArchiveIntoStorage().catch(() => {});
    const stored = await chrome.storage.local.get(V.PENDING_GRANT_ACTION_KEY);
    const pending = stored[V.PENDING_GRANT_ACTION_KEY];
    if (!pending) return;
    await chrome.storage.local.remove(V.PENDING_GRANT_ACTION_KEY);
    log('info', `resuming queued ${pending.kind} action after folder grant`);
    if (pending.kind === 'lockMultiple' && Array.isArray(pending.sessions)) {
      await lockAndQueueBaselines(pending.sessions);
    } else if (pending.kind === 'track' && pending.saveId) {
      await lockAndQueueBaselines([{ saveId: pending.saveId, title: pending.title, character: pending.character, url: pending.url, tabId: pending.tabId }]);
    } else if (pending.kind === 'exportWindow' && pending.url) {
      V.workerRunner.runWindowExport(pending, { enqueueArchiveSave, saveDownloadFile });
    } else if (pending.kind === 'exportTab' && pending.tabId !== undefined) {
      chrome.tabs.sendMessage(pending.tabId, {
        action: V.ACTION_SAVE,
        range: pending.range,
        options: pending.options
      }, () => void chrome.runtime.lastError);
    }
  }

  const saveDownloadFile = (...args) => V.downloadWriter.saveDownloadFile(...args);

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message) return;
    if (message.action === V.ACTION_LOG && message.entry) V.appendLog(message.entry);
    if (message.action === V.ACTION_ENSURE_OFFSCREEN) {
      ensureOffscreenHost().then((ok) => sendResponse({ ok }), () => sendResponse({ ok: false }));
      return true;
    }
    if (message.action === V.ACTION_RESUME_PENDING) {
      resumePendingAfterGrant().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
      return true;
    }
    if (message.action === V.ACTION_LOCK_SAVES) {
      lockAndQueueBaselines(message.sessions || []).then(
        (entries) => sendResponse({ ok: true, entries }),
        (error) => sendResponse({ ok: false, error: error.message })
      );
      return true;
    }
    if (message.action === V.ACTION_REBASELINE_SAVE) {
      rebaselineCatalogueSave(message.saveId, message.originTabId, message.liveUrl).then(
        (entry) => sendResponse({ ok: true, entry }),
        (error) => sendResponse({ ok: false, error: error.message })
      );
      return true;
    }
    if ([V.ACTION_CATALOGUE_HEALTH, V.ACTION_CATALOGUE_RENAME, V.ACTION_CATALOGUE_DELETE, V.ACTION_CATALOGUE_RECOVER].includes(message.action)) {
      handleCatalogueFsRoute(message).then(
        (res) => sendResponse({ ok: true, ...res }),
        (error) => sendResponse({ ok: false, error: error.message })
      );
      return true;
    }
    if (message.action === V.ACTION_REHYDRATE_ARCHIVE) {
      rehydrateArchiveIntoStorage().then(
        (res) => sendResponse({ ok: true, ...res }),
        (error) => sendResponse({ ok: false, error: error.message, needsGrant: Boolean(error.needsGrant) })
      );
      return true;
    }
    if (message.action === V.ACTION_EXPORT_BG) {
      const originTabId = message.originTabId ?? (sender.tab && sender.tab.id);
      V.workerRunner.runWindowExport({ ...message, originTabId }, { enqueueArchiveSave, saveDownloadFile });
      sendResponse({ started: true });
    }
    if (message.action === V.ACTION_SCAN_BASELINE_BG) {
      const originTabId = message.originTabId ?? (sender.tab && sender.tab.id);
      V.workerRunner.runWindowExport({
        url: message.url,
        range: null,
        options: { mode: V.MODE_WINDOW, includeState: false, scanBoundsOnly: true },
        originTabId
      }, { enqueueArchiveSave, saveDownloadFile });
      sendResponse({ started: true });
    }
    if (message.action === V.ACTION_RECORD_BOUNDS && message.saveId) {
      V.manualRangeStore.recordBaselineBounds(message.saveId, message.bounds || {}).then(
        (bounds) => sendResponse({ ok: true, bounds }),
        (error) => sendResponse({ ok: false, error: error.message })
      );
      return true;
    }
    if (message.action === V.ACTION_EXTRACT_MANUAL_RANGE) {
      V.archiveQueue.enqueueManualExtract(message.req || {}).then(async (out) => {
        if (message.req && message.req.writeToArchiveManual === false && Array.isArray(out.res.files)) {
          for (const f of out.res.files) {
            await saveDownloadFile(`data:${f.mime};charset=utf-8,${encodeURIComponent(f.text)}`, message.req.save, {
              storyFolder: out.res.folderName,
              subFolder: V.MANUAL_DIRNAME,
              filename: f.filename
            });
          }
        }
        sendResponse({ ok: true, ...out });
      }, (error) => sendResponse({ ok: false, error: error.message, needsGrant: Boolean(error.needsGrant) }));
      return true;
    }
    if (message.action === V.ACTION_STATE_SYNC_BG) {
      const originTabId = message.originTabId ?? (sender.tab && sender.tab.id);
      V.workerRunner.runStateWindowSync({ ...message, originTabId }, { enqueueStateArchiveSave, saveDownloadFile });
      sendResponse({ started: true });
    }
    if (message.action === V.ACTION_TOGGLE_TRACKER_GST) {
      V.catalogueStore.setSaveGameState(message.saveId, message.saveGameState).then(
        (entry) => sendResponse({ ok: true, entry }),
        (error) => sendResponse({ ok: false, error: error.message })
      );
      return true;
    }
    if (message.action === V.ACTION_TOGGLE_TRACKER_CONV) {
      V.catalogueStore.setSaveConversations(message.saveId, message.saveConversations).then(
        (entry) => sendResponse({ ok: true, entry }),
        (error) => sendResponse({ ok: false, error: error.message })
      );
      return true;
    }
    if (message.action === V.ACTION_ARCHIVE_SAVE) {
      enqueueArchiveSave(message.story, message.options).then(
        (res) => sendResponse({ ok: true, ...res }),
        (error) => sendResponse({ ok: false, error: error.message, needsGrant: Boolean(error.needsGrant) })
      );
      return true;
    }
    if (message.action === V.ACTION_ARCHIVE_STATE_ONLY) {
      enqueueStateArchiveSave(message.statePayload, message.options).then(
        (res) => sendResponse({ ok: true, ...res }),
        (error) => sendResponse({ ok: false, error: error.message, needsGrant: Boolean(error.needsGrant) })
      );
      return true;
    }
    if (message.action === V.ACTION_ARCHIVE_CONV_ONLY) {
      enqueueConversationSave(message.conversation, message.options).then(
        (res) => sendResponse({ ok: true, ...res }),
        (error) => sendResponse({ ok: false, error: error.message, needsGrant: Boolean(error.needsGrant) })
      );
      return true;
    }
    if (message.action === V.ACTION_DELIVER) {
      saveDownloadFile(message.url, message.save, message).then(
        (path) => sendResponse({ ok: true, path }),
        (error) => sendResponse({ ok: false, error: /cancel/i.test(error.message) ? t('saveCancelled') : error.message })
      );
      return true;
    }
    if (message.action === V.ACTION_PROGRESS && sender.tab) {
      V.workerRunner.relayWorkerProgress(sender.tab.id, message.progress);
    }
  });
})();
