// Top-level directory picker, write-permission grant, and Compaction-Safe Archive Folder Migrator.
// Logs all operational steps and errors exclusively to the Log tab (zero status banners).
(() => {
  'use strict';

  const V = globalThis.VSD;
  const t = V.i18n.t;
  const $ = (id) => document.getElementById(id);
  const log = (level, text) => V.logger.log(level, 'picker', text);

  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') || 'pick';
  const isGrantMode = mode === 'grant';
  let cachedHandle = null;
  let cachedCatalogue = {};
  let hasExistingArchives = false;

  const sendBg = (message) =>
    new Promise((resolve) => chrome.runtime.sendMessage(message, (reply) => resolve(chrome.runtime.lastError ? null : reply)));

  function selectedStrategy() {
    if ($('mig-copy').checked) return 'copy';
    if ($('mig-empty').checked) return 'empty';
    return 'move';
  }

  async function init() {
    $('picker-choose').textContent = t('pickerChoose');
    $('picker-cancel').textContent = t('pickerCancel');
    $('mig-move-label').textContent = t('pickerMigrateMoveOpt');
    $('mig-copy-label').textContent = t('pickerMigrateCopyOpt');
    $('mig-empty-label').textContent = t('pickerMigrateEmptyOpt');

    await sendBg({ action: V.ACTION_ENSURE_OFFSCREEN });
    cachedHandle = await V.archiveStore.loadRootHandle().catch(() => null);
    cachedCatalogue = await V.catalogueStore.readAll().catch(() => ({}));

    const trackedItems = Object.values(cachedCatalogue);
    const totalSavedTurns = trackedItems.reduce((sum, x) => sum + (x.totalTurns || 0), 0);
    const totalRescuedTurns = trackedItems.reduce((sum, x) => sum + (x.rescuedTurnsCount || 0), 0);
    hasExistingArchives = Boolean(cachedHandle && trackedItems.length > 0);

    if (isGrantMode && cachedHandle) {
      $('picker-title').textContent = t('pickerGrantTitle');
      $('picker-desc').textContent = t('pickerGrantDesc', cachedHandle.name);
      $('picker-grant').textContent = t('pickerGrantBtn', cachedHandle.name);
      $('picker-grant').classList.remove('hidden');
      $('picker-choose').classList.remove('primary');
    } else if (hasExistingArchives) {
      $('picker-title').textContent = t('pickerMigrateTitle');
      $('picker-desc').textContent = t('pickerMigrateDesc');
      $('picker-migrate-warn').textContent = t('pickerMigrateWarn', cachedHandle.name, trackedItems.length, totalSavedTurns, totalRescuedTurns);
      $('picker-migrate-box').classList.remove('hidden');
    } else {
      $('picker-title').textContent = t('pickerTitle');
      $('picker-desc').textContent = t('pickerDesc');
    }
  }

  async function finalizeGrantedHandle(handle) {
    await sendBg({ action: V.ACTION_ENSURE_OFFSCREEN });
    await V.archiveStore.saveRootHandle(handle);
    const cur = await chrome.storage.local.get([V.CATALOGUE_KEY, V.BASELINE_BOUNDS_KEY, V.SETTINGS_KEY]);
    const rehydrated = await V.archiveRehydrator.scanAndRehydrateArchive(handle, {
      existingCatalogue: cur[V.CATALOGUE_KEY] || {},
      existingBounds: cur[V.BASELINE_BOUNDS_KEY] || {},
      existingSettings: cur[V.SETTINGS_KEY] || {}
    }).catch(() => null);
    if (rehydrated) {
      await chrome.storage.local.set({
        [V.CATALOGUE_KEY]: rehydrated.catalogue,
        [V.BASELINE_BOUNDS_KEY]: rehydrated.baselineBounds,
        [V.SETTINGS_KEY]: rehydrated.settings
      });
      log('info', t('catalogueRehydratedLog', rehydrated.restoredCount, handle.name));
    } else {
      const stored = cur[V.SETTINGS_KEY] || {};
      stored.destination = V.DEST_ARCHIVE;
      stored.archiveFolderName = handle.name;
      await chrome.storage.local.set({ [V.SETTINGS_KEY]: stored });
      log('info', `folder "${handle.name}" authorized (readwrite granted)`);
    }
    await sendBg({ action: V.ACTION_RESUME_PENDING });
    setTimeout(() => window.close(), V.PICKER_CLOSE_DELAY_MS);
  }

  async function ensureOldHandleAccess(needWrite) {
    if (!cachedHandle) return false;
    const reqMode = needWrite ? 'readwrite' : 'read';
    let perm = cachedHandle.queryPermission ? await cachedHandle.queryPermission({ mode: reqMode }) : 'granted';
    if (perm !== 'granted' && cachedHandle.requestPermission) {
      perm = await cachedHandle.requestPermission({ mode: reqMode });
    }
    return perm === 'granted';
  }

  $('picker-cancel').addEventListener('click', () => {
    chrome.storage.local.remove(V.PENDING_GRANT_ACTION_KEY);
    window.close();
  });

  $('picker-grant').addEventListener('click', async () => {
    if (!cachedHandle || !cachedHandle.requestPermission) {
      log('error', 'grant clicked without a stored directory handle');
      return;
    }
    try {
      const permPromise = cachedHandle.requestPermission({ mode: 'readwrite' });
      const perm = await permPromise;
      log(perm === 'granted' ? 'info' : 'error', `requestPermission("${cachedHandle.name}") -> ${perm}`);
      if (perm !== 'granted') return;
      await finalizeGrantedHandle(cachedHandle);
    } catch (err) {
      log('error', `requestPermission threw ${err && err.name}: ${(err && err.message) || err}`);
    }
  });

  $('picker-choose').addEventListener('click', async () => {
    if (typeof window.showDirectoryPicker !== 'function') {
      log('error', t('pickerUnsupported'));
      return;
    }
    try {
      // Must be invoked synchronously on the click gesture!
      const pickerPromise = window.showDirectoryPicker({ mode: 'readwrite', startIn: 'downloads' });
      const newHandle = await pickerPromise;
      let perm = newHandle.queryPermission ? await newHandle.queryPermission({ mode: 'readwrite' }) : 'granted';
      if (perm !== 'granted' && newHandle.requestPermission) {
        perm = await newHandle.requestPermission({ mode: 'readwrite' });
      }
      log(perm === 'granted' ? 'info' : 'error', `selected "${newHandle.name}" permission=${perm}`);
      if (perm !== 'granted') return;

      if (cachedHandle) {
        await V.archiveMigrator.savePrevRootHandle(cachedHandle);
      }

      if (hasExistingArchives && !isGrantMode) {
        const strategy = selectedStrategy();
        if (strategy === 'move' || strategy === 'copy') {
          $('picker-choose').disabled = true;
          $('picker-choose').textContent = t('pickerWorkingBtn');
          const oldReady = await ensureOldHandleAccess(strategy === 'move');
          if (oldReady) {
            const mig = await V.archiveMigrator.migrateArchiveRoot(cachedHandle, newHandle, cachedCatalogue, {
              deleteSource: strategy === 'move'
            });
            if (mig.folderMap && Object.keys(mig.folderMap).length > 0) {
              await V.catalogueStore.updateFolderNames(mig.folderMap);
            }
            log('info', `${strategy === 'move' ? 'moved' : 'copied'} ${mig.movedFolders} story folder(s) (${mig.filesCopied} files, ${mig.bytesCopied} B) from "${cachedHandle.name}" -> "${newHandle.name}"`);
          } else {
            log('warn', `could not read previous folder "${cachedHandle.name}"; old handle retained for manual recovery in Catalogue`);
          }
        } else {
          log('warn', `switched Archive Folder to "${newHandle.name}" without moving "${cachedHandle.name}" (old stories remain recoverable from Catalogue)`);
        }
      }

      cachedHandle = newHandle;
      await finalizeGrantedHandle(newHandle);
    } catch (err) {
      $('picker-choose').disabled = false;
      $('picker-choose').textContent = t('pickerChoose');
      if (err && err.name === 'AbortError') return;
      log('error', `folder selection/migration failed: ${(err && err.message) || err}`);
    }
  });

  V.uiTheme.init();
  init().catch((err) => log('error', `picker init failed: ${(err && err.message) || err}`));
})();
