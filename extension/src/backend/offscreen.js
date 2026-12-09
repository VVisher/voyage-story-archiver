// Invisible offscreen Window host:
//  1. Keeps an active chrome-extension:// RenderFrameHost alive so OS directory permissions persist.
//  2. Executes FileSystemDirectoryHandle writes, health checks, folder renames, deletes, and recoveries.
(() => {
  'use strict';

  const V = globalThis.VSD;
  const t = V.i18n.t;

  async function requireGrantedRoot() {
    const rootHandle = await V.archiveStore.loadRootHandle();
    if (!rootHandle) throw new Error(t('archiveMissingError'));
    const perm = rootHandle.queryPermission ? await rootHandle.queryPermission({ mode: 'readwrite' }) : 'granted';
    if (perm !== 'granted') {
      const err = new Error(`${t('archivePermissionDenied')} (state=${perm}, folder="${rootHandle.name}")`);
      err.needsGrant = true;
      throw err;
    }
    return rootHandle;
  }

  async function performArchiveWrite(story, options = {}) {
    const rootHandle = await requireGrantedRoot();
    if (options && options.manualRange) {
      const manualRes = await V.manualRangeStore.writeLiveRangeToManual(rootHandle, story, options);
      return { folderRootName: rootHandle.name, manualRes };
    }
    const res = await V.archiveStore.writeSaveArchive(rootHandle, story, {
      format: options.format,
      includeState: Boolean(options.includeState),
      preferredLabel: options.preferredLabel,
      rebuildProse: Boolean(options.markBaselineComplete || options.rebuildProse)
    });
    return { folderRootName: rootHandle.name, res };
  }

  async function performManualExtract(req) {
    const rootHandle = await requireGrantedRoot();
    const res = await V.manualRangeStore.extractSavedRange(rootHandle, req);
    return { folderRootName: rootHandle.name, res };
  }

  async function performStateWrite(statePayload, options = {}) {
    const rootHandle = await requireGrantedRoot();
    const res = await V.stateArchiveStore.writeStateOnlyArchive(rootHandle, statePayload, {
      preferredLabel: options.preferredLabel
    });
    return { folderRootName: rootHandle.name, res };
  }

  async function performConvWrite(conversation, options = {}) {
    const rootHandle = await requireGrantedRoot();
    const saveMeta = { saveId: conversation && conversation.saveId, character: options.preferredLabel || '' };
    const res = await V.conversationArchiveStore.writeConversationArchive(rootHandle, { conversation, saveMeta });
    return { folderRootName: rootHandle.name, res };
  }

  async function performFsOperation(message) {
    const M = V.archiveMigrator;
    if (message.op === 'health') {
      const rootHandle = await V.archiveStore.loadRootHandle().catch(() => null);
      const prevHandle = await M.loadPrevRootHandle();
      const health = await M.inspectCatalogueHealth(rootHandle, prevHandle, message.catalogue || {});
      return { health, folderName: rootHandle ? rootHandle.name : null };
    }
    if (message.op === 'rename') {
      const rootHandle = await requireGrantedRoot();
      const folderName = await M.renameStoryFolder(rootHandle, message.saveId, message.oldFolderName, message.newTitle);
      return { folderName };
    }
    if (message.op === 'delete') {
      const rootHandle = await requireGrantedRoot();
      const deleted = await M.deleteStoryFolder(rootHandle, message.saveId, message.folderName);
      return { deleted };
    }
    if (message.op === 'recover') {
      const rootHandle = await requireGrantedRoot();
      const prevHandle = await M.loadPrevRootHandle();
      if (!prevHandle) throw new Error('No previous archive folder handle stored.');
      const recovered = await M.recoverStoryFromPrev(prevHandle, rootHandle, message.item, { deleteSource: Boolean(message.deleteSource) });
      return { recovered };
    }
    if (message.op === 'rehydrate') {
      const rootHandle = await requireGrantedRoot();
      return V.archiveRehydrator.scanAndRehydrateArchive(rootHandle, {
        existingCatalogue: message.catalogue || {},
        existingBounds: message.bounds || {},
        existingSettings: message.settings || {}
      });
    }
    if (message.op === 'writeAnchor') {
      const rootHandle = await requireGrantedRoot();
      await V.archiveRehydrator.writeAnchor(rootHandle, {
        catalogue: message.catalogue || {},
        baselineBounds: message.bounds || {},
        settings: message.settings || {}
      });
      return { ok: true };
    }
    throw new Error(`Unknown offscreen FS op: ${message.op}`);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return;
    if (message.action === V.ACTION_OFFSCREEN_ARCHIVE_WRITE) {
      performArchiveWrite(message.story, message.options).then(
        (out) => sendResponse({ ok: true, ...out }),
        (err) => sendResponse({ ok: false, error: String((err && err.message) || err), needsGrant: Boolean(err && err.needsGrant) })
      );
      return true;
    }
    if (message.action === V.ACTION_OFFSCREEN_STATE_WRITE) {
      performStateWrite(message.statePayload, message.options).then(
        (out) => sendResponse({ ok: true, ...out }),
        (err) => sendResponse({ ok: false, error: String((err && err.message) || err), needsGrant: Boolean(err && err.needsGrant) })
      );
      return true;
    }
    if (message.action === V.ACTION_OFFSCREEN_CONV_WRITE) {
      performConvWrite(message.conversation, message.options).then(
        (out) => sendResponse({ ok: true, ...out }),
        (err) => sendResponse({ ok: false, error: String((err && err.message) || err), needsGrant: Boolean(err && err.needsGrant) })
      );
      return true;
    }
    if (message.action === V.ACTION_OFFSCREEN_MANUAL_EXTRACT) {
      performManualExtract(message.req).then(
        (out) => sendResponse({ ok: true, ...out }),
        (err) => sendResponse({ ok: false, error: String((err && err.message) || err), needsGrant: Boolean(err && err.needsGrant) })
      );
      return true;
    }
    if (message.action === V.ACTION_OFFSCREEN_FS_OP) {
      performFsOperation(message).then(
        (out) => sendResponse({ ok: true, ...out }),
        (err) => sendResponse({ ok: false, error: String((err && err.message) || err), needsGrant: Boolean(err && err.needsGrant) })
      );
      return true;
    }
  });
})();
