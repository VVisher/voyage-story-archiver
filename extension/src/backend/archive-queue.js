// Backend Offscreen FS Host + Two Independent Write Queues (Prose Lane & Parallel GameState Lane).
(() => {
  'use strict';

  const V = globalThis.VSD;
  const t = V.i18n.t;
  const log = (level, text) => V.logger.log(level, 'background', text);

  let offscreenCreating = null;
  let proseChain = Promise.resolve();
  let stateChain = Promise.resolve();
  let convChain = Promise.resolve();

  async function ensureOffscreenHost() {
    if (!chrome.offscreen || !chrome.offscreen.createDocument) return false;
    const offscreenUrl = chrome.runtime.getURL(V.OFFSCREEN_DOC_PATH);
    if (chrome.runtime.getContexts) {
      const existing = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [offscreenUrl]
      });
      if (existing.length > 0) return true;
    }
    if (!offscreenCreating) {
      offscreenCreating = chrome.offscreen.createDocument({
        url: V.OFFSCREEN_DOC_PATH,
        reasons: ['BLOBS'],
        justification: 'Maintain FileSystemDirectoryHandle session permission and execute archive file writes.'
      }).catch((err) => {
        if (!/Only a single offscreen/i.test(String(err && err.message))) {
          log('warn', `offscreen create failed: ${err && err.message}`);
        }
      }).finally(() => {
        offscreenCreating = null;
      });
    }
    await offscreenCreating;
    return true;
  }

  function sendOffscreenMsg(payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(payload, (reply) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!reply || !reply.ok) {
          const err = new Error((reply && reply.error) || t('archivePermissionDenied'));
          err.needsGrant = Boolean(reply && reply.needsGrant);
          return reject(err);
        }
        resolve(reply);
      });
    });
  }

  async function requireDirectRootHandle() {
    const rootHandle = await V.archiveStore.loadRootHandle();
    if (!rootHandle) throw new Error(t('archiveMissingError'));
    const perm = rootHandle.queryPermission ? await rootHandle.queryPermission({ mode: 'readwrite' }) : 'granted';
    if (perm !== 'granted') {
      const err = new Error(`${t('archivePermissionDenied')} (state=${perm})`);
      err.needsGrant = true;
      throw err;
    }
    return rootHandle;
  }

  async function dispatchWrite(offscreenPayload, directWriteFn) {
    const hasOffscreen = await ensureOffscreenHost();
    if (hasOffscreen) return sendOffscreenMsg(offscreenPayload);
    const rootHandle = await requireDirectRootHandle();
    return { folderRootName: rootHandle.name, res: await directWriteFn(rootHandle) };
  }

  function enqueueArchiveSave(story, options = {}) {
    const job = proseChain.then(async () => {
      const out = await dispatchWrite(
        { action: V.ACTION_OFFSCREEN_ARCHIVE_WRITE, story, options },
        async (rootHandle) => {
          if (options && options.manualRange) {
            return { manualRes: await V.manualRangeStore.writeLiveRangeToManual(rootHandle, story, options) };
          }
          return V.archiveStore.writeSaveArchive(rootHandle, story, {
            format: options.format,
            includeState: Boolean(options.includeState),
            preferredLabel: options.preferredLabel,
            rebuildProse: Boolean(options.markBaselineComplete || options.rebuildProse)
          });
        }
      );
      const manualRes = out.manualRes || (out.res && out.res.manualRes);
      if (manualRes) {
        const path = `${out.folderRootName}/${manualRes.relDir}`;
        const summary = t('manualExtractSummary', manualRes.turnCount, manualRes.fromTurn, manualRes.toTurn, path);
        log('info', summary);
        return { path, summary, manualRes };
      }
      await V.catalogueStore.upsertAfterArchive(out.res, story, options);
      await V.manualRangeStore.recordBaselineBounds(out.res.saveId, {
        baselineComplete: Boolean(out.res.reachedCompactionFloor),
        liveFirstTurn: out.res.liveFirstTurn,
        liveLastTurn: out.res.liveLastTurn,
        firstTurn: out.res.firstTurn,
        lastTurn: out.res.lastTurn,
        totalTurns: out.res.totalTurns,
        compactedThroughTurn: out.res.compactedThroughTurn,
        folderName: out.res.folderName
      });
      const path = `${out.folderRootName}/${out.res.folderName}/`;
      const summary = t('archiveSummary', out.res);
      log('info', `${summary} -> ${path}`);
      scheduleAnchorSync();
      return { path, summary, res: out.res };
    }).catch((err) => {
      log('error', `archive write failed: ${err.message}`);
      throw err;
    });
    proseChain = job.catch(() => {});
    return job;
  }

  function enqueueManualExtract(req) {
    const job = proseChain.then(async () => {
      const out = await dispatchWrite(
        { action: V.ACTION_OFFSCREEN_MANUAL_EXTRACT, req },
        (rootHandle) => V.manualRangeStore.extractSavedRange(rootHandle, req)
      );
      const path = out.res.relDir ? `${out.folderRootName}/${out.res.relDir}` : out.folderRootName;
      const summary = t('manualExtractSummary', out.res.turnCount, out.res.fromTurn, out.res.toTurn, path);
      log('info', summary);
      return { path, summary, res: out.res };
    }).catch((err) => {
      log('error', `manual extract failed: ${err.message}`);
      throw err;
    });
    proseChain = job.catch(() => {});
    return job;
  }

  function enqueueStateArchiveSave(statePayload, options = {}) {
    const job = stateChain.then(async () => {
      const out = await dispatchWrite(
        { action: V.ACTION_OFFSCREEN_STATE_WRITE, statePayload, options },
        (rootHandle) => V.stateArchiveStore.writeStateOnlyArchive(rootHandle, statePayload, {
          preferredLabel: options.preferredLabel
        })
      );
      await V.catalogueStore.upsertAfterStateSync(out.res, statePayload, options);
      const path = `${out.folderRootName}/${out.res.folderName}/`;
      const summary = t('stateArchiveSummary', out.res);
      log('info', `${summary} -> ${path}`);
      scheduleAnchorSync();
      return { path, summary, res: out.res };
    }).catch((err) => {
      log('error', `gameState write failed: ${err.message}`);
      throw err;
    });
    stateChain = job.catch(() => {});
    return job;
  }

  let anchorTimer = null;
  function scheduleAnchorSync() {
    clearTimeout(anchorTimer);
    anchorTimer = setTimeout(async () => {
      try {
        const cur = await chrome.storage.local.get([V.CATALOGUE_KEY, V.BASELINE_BOUNDS_KEY, V.SETTINGS_KEY]);
        const payload = { catalogue: cur[V.CATALOGUE_KEY] || {}, bounds: cur[V.BASELINE_BOUNDS_KEY] || {}, settings: cur[V.SETTINGS_KEY] || {} };
        if (await ensureOffscreenHost()) await callOffscreenOp({ op: 'writeAnchor', ...payload });
        else {
          const h = await requireDirectRootHandle();
          await V.archiveRehydrator.writeAnchor(h, payload);
        }
      } catch (_) { /* best-effort anchor sync */ }
    }, 300);
  }

  function enqueueConversationSave(conversation, options = {}) {
    const job = convChain.then(async () => {
      const out = await dispatchWrite(
        { action: V.ACTION_OFFSCREEN_CONV_WRITE, conversation, options },
        (rootHandle) => V.conversationArchiveStore.writeConversationArchive(rootHandle, {
          conversation,
          saveMeta: { saveId: conversation && conversation.saveId, character: options.preferredLabel || '' }
        })
      );
      await V.catalogueStore.upsertAfterConversationSync(out.res);
      const path = `${out.folderRootName}/${out.res.folderName}/${V.CONVERSATIONS_DIRNAME}/`;
      const summary = t('convArchiveSummary', out.res);
      log('info', `${summary} -> ${path}`);
      scheduleAnchorSync();
      return { path, summary, res: out.res };
    }).catch((err) => {
      log('error', `conversation write failed: ${err.message}`);
      throw err;
    });
    convChain = job.catch(() => {});
    return job;
  }

  const callOffscreenOp = (payload) => sendOffscreenMsg({ action: V.ACTION_OFFSCREEN_FS_OP, ...payload });

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.archiveQueue = {
    ensureOffscreenHost,
    enqueueArchiveSave,
    enqueueStateArchiveSave,
    enqueueConversationSave,
    enqueueManualExtract,
    callOffscreenOp
  };
})();
