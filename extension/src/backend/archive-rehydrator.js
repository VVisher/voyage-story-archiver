// Root Anchor Ledger (`voyage_archiver_anchor.json`) & Deep Disk Re-Hydrator for zero-loss recovery after restarts or moves.
(() => {
  'use strict';

  const SKIP_SUBDIRS = new Set([
    'turn-diff', 'compaction-diff', 'gst-diff', 'gamestate',
    'conversations', 'manual', 'conv-diff', '.git', 'node_modules'
  ]);

  async function readAnchor(rootHandle) {
    const V = globalThis.VSD;
    const raw = await V.archiveStore.readJsonFile(rootHandle, V.ARCHIVE_ANCHOR_FILENAME);
    return raw && typeof raw === 'object' ? raw : null;
  }

  async function writeAnchor(rootHandle, { catalogue = {}, baselineBounds = {}, settings = {} } = {}) {
    const V = globalThis.VSD;
    if (!rootHandle) return null;
    const doc = {
      schemaVersion: V.SCHEMA_VERSION,
      app: 'voyage-story-archiver',
      version: V.VERSION,
      folderName: rootHandle.name || V.DEFAULT_DOWNLOADS_SUBFOLDER,
      updatedAt: new Date().toISOString(),
      settings: {
        mode: settings.mode || V.MODE_AUTO,
        format: settings.format || V.FORMAT_BOTH,
        destination: V.DEST_ARCHIVE,
        folder: settings.folder || V.DEFAULT_DOWNLOADS_SUBFOLDER,
        includeState: settings.includeState !== false,
        includeConversations: settings.includeConversations !== false,
        uiTheme: settings.uiTheme || V.UI_THEME_VOYAGE
      },
      catalogue,
      baselineBounds
    };
    await V.archiveStore.writeTextFile(rootHandle, V.ARCHIVE_ANCHOR_FILENAME, JSON.stringify(doc, null, 2) + '\n');
    return doc;
  }

  async function readStateMetaFor(storyDir) {
    const V = globalThis.VSD;
    const A = V.archiveStore;
    try {
      const gsDir = await storyDir.getDirectoryHandle(V.GAMESTATE_DIRNAME, { create: false });
      const meta = await A.readJsonFile(gsDir, V.STATE_META_FILENAME);
      if (meta) return meta;
    } catch (_) { /* fall back to legacy root state_meta.json */ }
    return A.readJsonFile(storyDir, V.STATE_META_FILENAME);
  }

  async function readConvMetaFor(storyDir) {
    const V = globalThis.VSD;
    try {
      const convDir = await storyDir.getDirectoryHandle(V.CONVERSATIONS_DIRNAME, { create: false });
      return await V.archiveStore.readJsonFile(convDir, 'conversations_meta.json');
    } catch (_) {
      return null;
    }
  }

  function pickSaveId(folderName, storyJson, turnsMeta, stateMeta, convMeta) {
    const candidates = [
      storyJson && storyJson.source && storyJson.source.saveId,
      turnsMeta && turnsMeta.saveId,
      stateMeta && stateMeta.saveId,
      convMeta && convMeta.saveId
    ];
    for (const c of candidates) {
      if (c !== undefined && c !== null && String(c).trim()) return String(c).trim();
    }
    const base = String(folderName || '').split('/').pop();
    const m = base.match(/^(\d+)(?:_|$)/);
    return m ? m[1] : null;
  }

  async function inspectStoryDir(dirHandle, relFolderName) {
    const V = globalThis.VSD;
    const A = V.archiveStore;
    const [storyJson, turnsMeta, stateMeta, convMeta] = await Promise.all([
      A.readJsonFile(dirHandle, 'story.json'),
      A.readJsonFile(dirHandle, V.TURNS_JSONL_FILENAME ? V.TURNS_META_FILENAME : 'turns_meta.json'),
      readStateMetaFor(dirHandle),
      readConvMetaFor(dirHandle)
    ]);
    if (!storyJson && !turnsMeta && !stateMeta && !convMeta) return null;
    const saveId = pickSaveId(relFolderName, storyJson, turnsMeta, stateMeta, convMeta);
    if (!saveId) return null;

    const comp = (storyJson && storyJson.compaction) || {};
    const adv = (storyJson && storyJson.adventure) || {};
    const firstTurn = (turnsMeta && turnsMeta.firstTurn) ?? (storyJson && storyJson.firstTurn) ?? null;
    const lastTurn = (turnsMeta && turnsMeta.lastTurn) ?? (storyJson && storyJson.lastTurn) ?? null;
    const totalTurns = (turnsMeta && turnsMeta.turnCount) ?? (storyJson && storyJson.turnCount) ?? 0;
    const convValues = convMeta && convMeta.conversations ? Object.values(convMeta.conversations) : [];
    const latestConv = convValues.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] || null;

    return {
      saveId,
      folderName: relFolderName,
      title: adv.character || adv.title || relFolderName.split('/').pop(),
      character: adv.character || null,
      url: (storyJson && storyJson.source && storyJson.source.url) || `https://voyage.io/play?saveId=${encodeURIComponent(saveId)}`,
      firstTurn,
      lastTurn,
      totalTurns,
      compactedThroughTurn: comp.compactedThroughTurn ?? null,
      compactedCount: comp.summaryBlockCount ?? (storyJson && Array.isArray(storyJson.compactedSummaries) ? storyJson.compactedSummaries.length : 0),
      baselineComplete: Boolean(comp.reachedCompactionFloor || (firstTurn !== null && firstTurn <= V.FIRST_TURN_MAX_NUMBER)),
      lastStateTurn: stateMeta ? (stateMeta.turn ?? null) : null,
      lastStateUuid: stateMeta ? (stateMeta.stateUuid || null) : null,
      lastDiffFile: stateMeta ? (stateMeta.lastDiffFile || null) : null,
      stateDiffCount: stateMeta ? (stateMeta.diffCount || 0) : 0,
      convCount: convValues.length,
      lastConvNpc: latestConv ? (latestConv.npcName || null) : null,
      lastConvTurn: latestConv ? (latestConv.latestTurn ?? null) : null,
      lastConvMsgs: latestConv ? (latestConv.totalMessages ?? 0) : 0,
      updatedAt: (turnsMeta && turnsMeta.updatedAt) || (stateMeta && stateMeta.updatedAt) || new Date().toISOString()
    };
  }

  async function scanAndRehydrateArchive(rootHandle, { existingCatalogue = {}, existingBounds = {}, existingSettings = {} } = {}) {
    const V = globalThis.VSD;
    const anchor = await readAnchor(rootHandle);
    const anchorCat = (anchor && anchor.catalogue) || {};
    const anchorBounds = (anchor && anchor.baselineBounds) || {};
    const mergedCat = { ...anchorCat, ...existingCatalogue };
    const mergedBounds = { ...anchorBounds, ...existingBounds };
    const discovered = [];

    if (typeof rootHandle.entries === 'function') {
      for await (const [name, entry] of rootHandle.entries()) {
        if (entry.kind !== 'directory' || SKIP_SUBDIRS.has(name) || name.startsWith('.')) continue;
        const direct = await inspectStoryDir(entry, name);
        if (direct) {
          discovered.push(direct);
          continue;
        }
        if (typeof entry.entries === 'function') {
          for await (const [subName, subEntry] of entry.entries()) {
            if (subEntry.kind !== 'directory' || SKIP_SUBDIRS.has(subName) || subName.startsWith('.')) continue;
            const nested = await inspectStoryDir(subEntry, `${name}/${subName}`);
            if (nested) discovered.push(nested);
          }
        }
      }
    }

    for (const d of discovered) {
      const prev = mergedCat[d.saveId] || {};
      mergedCat[d.saveId] = {
        ...prev,
        ...d,
        title: prev.customTitle || d.title || prev.title,
        customTitle: prev.customTitle || null,
        enabled: prev.enabled !== undefined ? prev.enabled : true,
        saveGameState: prev.saveGameState !== undefined ? prev.saveGameState : true,
        saveConversations: prev.saveConversations !== undefined ? prev.saveConversations : true
      };
      if (d.firstTurn !== null || d.totalTurns > 0) {
        mergedBounds[d.saveId] = {
          ...(mergedBounds[d.saveId] || {}),
          verified: true,
          firstTurn: d.firstTurn,
          lastTurn: d.lastTurn,
          totalTurns: d.totalTurns,
          compactedThroughTurn: d.compactedThroughTurn,
          folderName: d.folderName,
          baselineComplete: d.baselineComplete,
          updatedAt: d.updatedAt
        };
      }
    }

    const mergedSettings = {
      ...((anchor && anchor.settings) || {}),
      ...existingSettings,
      destination: V.DEST_ARCHIVE,
      archiveFolderName: rootHandle.name || V.DEFAULT_DOWNLOADS_SUBFOLDER
    };
    await writeAnchor(rootHandle, { catalogue: mergedCat, baselineBounds: mergedBounds, settings: mergedSettings }).catch(() => {});

    return {
      folderName: rootHandle.name,
      anchorFound: Boolean(anchor),
      discoveredCount: discovered.length,
      restoredCount: Object.keys(mergedCat).length,
      catalogue: mergedCat,
      baselineBounds: mergedBounds,
      settings: mergedSettings
    };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.archiveRehydrator = { writeAnchor, readAnchor, scanAndRehydrateArchive };
})();
