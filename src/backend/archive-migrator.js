// Backend Archive Migrator & Disk Manager:
//  - Byte-verified recursive story folder move/copy across Archive Roots (preventing compaction history loss)
//  - Per-story disk folder rename (`<saveId>_<newSlug>`), optional disk delete, and `Missing` health checks.
(() => {
  'use strict';

  function openHandleDb() {
    const V = globalThis.VSD;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(V.IDB_NAME, V.IDB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(V.IDB_HANDLE_STORE)) {
          req.result.createObjectStore(V.IDB_HANDLE_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function savePrevRootHandle(dirHandle) {
    if (!dirHandle || typeof indexedDB === 'undefined') return;
    const V = globalThis.VSD;
    const db = await openHandleDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(V.IDB_HANDLE_STORE, 'readwrite');
      tx.objectStore(V.IDB_HANDLE_STORE).put(dirHandle, V.IDB_PREV_ROOT_HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }

  async function loadPrevRootHandle() {
    if (typeof indexedDB === 'undefined') return null;
    const V = globalThis.VSD;
    try {
      const db = await openHandleDb();
      const handle = await new Promise((resolve, reject) => {
        const tx = db.transaction(V.IDB_HANDLE_STORE, 'readonly');
        const req = tx.objectStore(V.IDB_HANDLE_STORE).get(V.IDB_PREV_ROOT_HANDLE_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return handle;
    } catch (_) {
      return null;
    }
  }

  function safeSlug(text, saveId = null) {
    const V = globalThis.VSD;
    let slug = String(text || '').replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, V.MAX_SLUG_CHARS);
    const idPrefix = saveId ? `${saveId}_` : '';
    while (idPrefix && slug.startsWith(idPrefix)) slug = slug.slice(idPrefix.length);
    if (!slug || (saveId && slug === String(saveId))) return 'story';
    return slug.slice(0, V.MAX_SLUG_CHARS);
  }

  async function findStoryEntry(rootHandle, saveId, preferredFolderName = null) {
    if (!rootHandle) return null;
    if (preferredFolderName) {
      try {
        const dir = await rootHandle.getDirectoryHandle(preferredFolderName, { create: false });
        return { name: preferredFolderName, dir };
      } catch (_) { /* scan by prefix */ }
    }
    const prefix = `${saveId}_`;
    if (typeof rootHandle.entries === 'function') {
      for await (const [name, entry] of rootHandle.entries()) {
        if (entry.kind === 'directory' && (name === String(saveId) || name.startsWith(prefix))) {
          return { name, dir: entry };
        }
      }
    }
    return null;
  }

  async function hasArchivePayload(storyDir) {
    const V = globalThis.VSD;
    for (const fname of [V.TURNS_JSONL_FILENAME, 'story.json', 'story.md']) {
      try {
        await storyDir.getFileHandle(fname, { create: false });
        return true;
      } catch (_) { /* try next */ }
    }
    return false;
  }

  /** Recursively copy all files & subdirectories from `srcDir` into `destDir` with exact byte-size verification. */
  async function copyDirectoryContents(srcDir, destDir) {
    let filesCopied = 0;
    let bytesCopied = 0;
    for await (const [name, entry] of srcDir.entries()) {
      if (entry.kind === 'directory') {
        const subDest = await destDir.getDirectoryHandle(name, { create: true });
        const subStats = await copyDirectoryContents(entry, subDest);
        filesCopied += subStats.filesCopied;
        bytesCopied += subStats.bytesCopied;
      } else if (entry.kind === 'file') {
        const srcFileHandle = await srcDir.getFileHandle(name, { create: false });
        const srcFile = await srcFileHandle.getFile();
        // If destination already has a larger version of an append-only file, do not clobber with smaller
        let shouldWrite = true;
        try {
          const existingDestFh = await destDir.getFileHandle(name, { create: false });
          const existingDestFile = await existingDestFh.getFile();
          if ((name === 'turns.jsonl' || name === 'story.md' || name === 'story.txt') && existingDestFile.size > srcFile.size) {
            shouldWrite = false;
          }
        } catch (_) { /* destination file does not exist yet */ }

        if (shouldWrite) {
          const buffer = await srcFile.arrayBuffer();
          const destFh = await destDir.getFileHandle(name, { create: true });
          const writable = await destFh.createWritable({ keepExistingData: false });
          await writable.write(buffer);
          await writable.close();
          const verifyFile = await (await destDir.getFileHandle(name, { create: false })).getFile();
          if (verifyFile.size !== buffer.byteLength) {
            throw new Error(`Byte verification mismatch on ${name} (${verifyFile.size} !== ${buffer.byteLength})`);
          }
          filesCopied += 1;
          bytesCopied += buffer.byteLength;
        }
      }
    }
    return { filesCopied, bytesCopied };
  }

  /**
   * Move or copy all story archive folders from `oldRoot` into `newRoot`.
   * Only removes from `oldRoot` when `deleteSource === true` AND byte verification succeeded.
   */
  async function migrateArchiveRoot(oldRoot, newRoot, catalogueMap = {}, { deleteSource = false } = {}) {
    if (!oldRoot || !newRoot) return { movedFolders: 0, filesCopied: 0, bytesCopied: 0, folderMap: {} };
    if (typeof oldRoot.isSameEntry === 'function' && await oldRoot.isSameEntry(newRoot)) {
      return { movedFolders: 0, filesCopied: 0, bytesCopied: 0, folderMap: {}, sameFolder: true };
    }

    const candidateNames = new Set();
    const saveIdByFolder = new Map();
    for (const item of Object.values(catalogueMap || {})) {
      if (!item || !item.saveId) continue;
      const found = await findStoryEntry(oldRoot, item.saveId, item.folderName);
      if (found) {
        candidateNames.add(found.name);
        saveIdByFolder.set(found.name, String(item.saveId));
      }
    }
    for await (const [name, entry] of oldRoot.entries()) {
      if (entry.kind === 'directory' && await hasArchivePayload(entry)) {
        candidateNames.add(name);
      }
    }

    let movedFolders = 0;
    let totalFiles = 0;
    let totalBytes = 0;
    const folderMap = {};

    for (const folderName of candidateNames) {
      const srcDir = await oldRoot.getDirectoryHandle(folderName, { create: false });
      const destDir = await newRoot.getDirectoryHandle(folderName, { create: true });
      const stats = await copyDirectoryContents(srcDir, destDir);
      if (deleteSource && typeof oldRoot.removeEntry === 'function') {
        await oldRoot.removeEntry(folderName, { recursive: true });
      }
      movedFolders += 1;
      totalFiles += stats.filesCopied;
      totalBytes += stats.bytesCopied;
      if (saveIdByFolder.has(folderName)) folderMap[saveIdByFolder.get(folderName)] = folderName;
    }

    return { movedFolders, filesCopied: totalFiles, bytesCopied: totalBytes, folderMap };
  }

  /** Rename a story's folder on disk (`<saveId>_<newSlug>`) and update `adventure.title` in `story.json`. */
  async function renameStoryFolder(rootHandle, saveId, oldFolderName, newTitle) {
    const found = await findStoryEntry(rootHandle, saveId, oldFolderName);
    const targetFolderName = `${saveId}_${safeSlug(newTitle, saveId)}`;
    if (!found) return targetFolderName;

    let activeDir = found.dir;
    if (found.name !== targetFolderName) {
      const destDir = await rootHandle.getDirectoryHandle(targetFolderName, { create: true });
      await copyDirectoryContents(found.dir, destDir);
      if (typeof rootHandle.removeEntry === 'function') {
        await rootHandle.removeEntry(found.name, { recursive: true });
      }
      activeDir = destDir;
    }

    try {
      const sjFh = await activeDir.getFileHandle('story.json', { create: false });
      const sj = JSON.parse(await (await sjFh.getFile()).text());
      sj.adventure = { ...(sj.adventure || {}), title: String(newTitle).trim() };
      const w = await sjFh.createWritable({ keepExistingData: false });
      await w.write(JSON.stringify(sj, null, 2) + '\n');
      await w.close();
    } catch (_) { /* optional story.json update */ }

    return targetFolderName;
  }

  async function deleteStoryFolder(rootHandle, saveId, folderName) {
    if (!rootHandle || typeof rootHandle.removeEntry !== 'function') return false;
    const found = await findStoryEntry(rootHandle, saveId, folderName);
    if (!found) return false;
    await rootHandle.removeEntry(found.name, { recursive: true });
    return true;
  }

  async function inspectCatalogueHealth(rootHandle, prevRootHandle, catalogueMap = {}) {
    const out = {};
    const curPerm = rootHandle && rootHandle.queryPermission
      ? await rootHandle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt')
      : (rootHandle ? 'granted' : 'none');
    const prevPerm = prevRootHandle && prevRootHandle.queryPermission
      ? await prevRootHandle.queryPermission({ mode: 'read' }).catch(() => 'prompt')
      : (prevRootHandle ? 'granted' : 'none');

    for (const [saveId, item] of Object.entries(catalogueMap || {})) {
      if (!item) continue;
      let existsInCurrent = false;
      let canRecoverFromPrev = false;
      if (rootHandle && curPerm === 'granted') {
        const curHit = await findStoryEntry(rootHandle, saveId, item.folderName);
        existsInCurrent = Boolean(curHit && await hasArchivePayload(curHit.dir));
      }
      if (!existsInCurrent && prevRootHandle && prevPerm === 'granted') {
        const prevHit = await findStoryEntry(prevRootHandle, saveId, item.folderName);
        canRecoverFromPrev = Boolean(prevHit && await hasArchivePayload(prevHit.dir));
      }
      out[saveId] = { existsInCurrent, canRecoverFromPrev, permissionGranted: curPerm === 'granted' };
    }
    return out;
  }

  async function recoverStoryFromPrev(prevRoot, currentRoot, item, { deleteSource = false } = {}) {
    if (!prevRoot || !currentRoot || !item) return null;
    const prevHit = await findStoryEntry(prevRoot, item.saveId, item.folderName);
    if (!prevHit) throw new Error(`Story #${item.saveId} not found in previous folder.`);
    const destDir = await currentRoot.getDirectoryHandle(prevHit.name, { create: true });
    const stats = await copyDirectoryContents(prevHit.dir, destDir);
    if (deleteSource && typeof prevRoot.removeEntry === 'function') {
      await prevRoot.removeEntry(prevHit.name, { recursive: true });
    }
    return { folderName: prevHit.name, ...stats };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.archiveMigrator = {
    savePrevRootHandle,
    loadPrevRootHandle,
    findStoryEntry,
    copyDirectoryContents,
    migrateArchiveRoot,
    renameStoryFolder,
    deleteStoryFolder,
    inspectCatalogueHealth,
    recoverStoryFromPrev
  };
})();
