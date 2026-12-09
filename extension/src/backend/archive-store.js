// Backend Archive Store: IndexedDB directory-handle persistence + <ArchiveRoot>/<saveId>_<slug>/ writer.
// Strictly byte-appends 1:1 `turns.jsonl` & `story.md`/`story.txt`, writing diffs to `turn-diff/`, `compaction-diff/`, and `gst-diff/`.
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

  async function saveRootHandle(dirHandle) {
    const V = globalThis.VSD;
    const db = await openHandleDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(V.IDB_HANDLE_STORE, 'readwrite');
      tx.objectStore(V.IDB_HANDLE_STORE).put(dirHandle, V.IDB_ROOT_HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }

  async function loadRootHandle() {
    const V = globalThis.VSD;
    const db = await openHandleDb();
    const handle = await new Promise((resolve, reject) => {
      const tx = db.transaction(V.IDB_HANDLE_STORE, 'readonly');
      const req = tx.objectStore(V.IDB_HANDLE_STORE).get(V.IDB_ROOT_HANDLE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return handle;
  }

  async function getHandleStatus() {
    if (typeof indexedDB === 'undefined') return { configured: false, folderName: null, permission: 'none' };
    try {
      const handle = await loadRootHandle();
      if (!handle) return { configured: false, folderName: null, permission: 'none' };
      const permission = handle.queryPermission ? await handle.queryPermission({ mode: 'readwrite' }) : 'granted';
      return { configured: true, folderName: handle.name || 'Archive', permission };
    } catch (_) {
      return { configured: false, folderName: null, permission: 'none' };
    }
  }

  async function readTextFile(dirHandle, filename) {
    try {
      const fileHandle = await dirHandle.getFileHandle(filename, { create: false });
      const file = await fileHandle.getFile();
      return await file.text();
    } catch (_) {
      return null;
    }
  }

  async function readJsonFile(dirHandle, filename) {
    const text = await readTextFile(dirHandle, filename);
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (_) {
      return null;
    }
  }

  async function writeTextFile(dirHandle, filename, content) {
    const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable({ keepExistingData: false });
    await writable.write(content);
    await writable.close();
  }

  /** True UTF-8 byte-offset EOF append: existing bytes `0..file.size-1` are never rewritten. */
  async function appendTextFile(dirHandle, filename, chunk) {
    if (!chunk) return;
    const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
    const existingFile = await fileHandle.getFile();
    const byteSize = existingFile.size || 0;
    const writable = await fileHandle.createWritable({ keepExistingData: true });
    if (typeof writable.seek === 'function') await writable.seek(byteSize);
    await writable.write(chunk);
    await writable.close();
  }

  async function applyProseFileUpdate(dirHandle, filename, plan) {
    if (!plan || plan.mode === 'noop') return;
    if (plan.mode === 'append') {
      await appendTextFile(dirHandle, filename, plan.chunk);
      return;
    }
    await writeTextFile(dirHandle, filename, plan.content);
  }

  function cleanStorySlug(saveId, text) {
    const V = globalThis.VSD;
    let slug = String(text || '').replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, V.MAX_SLUG_CHARS);
    const idPrefix = saveId ? `${saveId}_` : '';
    while (idPrefix && slug.startsWith(idPrefix)) slug = slug.slice(idPrefix.length);
    if (!slug || (saveId && slug === String(saveId))) return 'story';
    return slug.slice(0, V.MAX_SLUG_CHARS);
  }

  async function resolveStoryDir(rootHandle, saveId, preferredLabel) {
    const prefix = `${saveId}_`;
    if (typeof rootHandle.entries === 'function') {
      for await (const [name, entry] of rootHandle.entries()) {
        if (entry.kind !== 'directory') continue;
        if (name === String(saveId) || name.startsWith(prefix)) return { dir: entry, folderName: name };
        if (typeof entry.entries === 'function' && !['gamestate', 'conversations', 'manual', 'turn-diff', 'compaction-diff'].includes(name)) {
          for await (const [subName, subEntry] of entry.entries()) {
            if (subEntry.kind === 'directory' && (subName === String(saveId) || subName.startsWith(prefix))) {
              return { dir: subEntry, folderName: `${name}/${subName}` };
            }
          }
        }
      }
    }
    const slug = cleanStorySlug(saveId, preferredLabel);
    const folderName = saveId ? `${saveId}_${slug}` : slug;
    const dir = await rootHandle.getDirectoryHandle(folderName, { create: true });
    return { dir, folderName };
  }

  function padTurn(turn) {
    const V = globalThis.VSD;
    const n = Number.isFinite(turn) ? Math.max(0, Math.trunc(turn)) : 0;
    return String(n).padStart(V.TURN_PAD_WIDTH_DIGITS, '0');
  }

  async function writeProseWithSelfHeal(storyDir, filename, existingText, isMarkdown, renderOpts, hasTrueCompaction, rebuildProse = false) {
    if (rebuildProse && typeof renderOpts.fullRenderFn === 'function') {
      await writeTextFile(storyDir, filename, renderOpts.fullRenderFn());
      return;
    }
    const TL = globalThis.VSD.turnLedger;
    let baseText = existingText ? TL.stripLegacySpacerGlyphs(existingText) : existingText;
    if (!hasTrueCompaction && baseText) {
      baseText = TL.stripBogusCompactedSection(baseText, isMarkdown);
    }
    const healedPrefix = existingText !== null && existingText !== undefined && baseText !== existingText;
    const plan = TL.buildProseUpdate(baseText, { isMarkdown, ...renderOpts });
    if (healedPrefix && plan.mode === 'noop') {
      await writeTextFile(storyDir, filename, baseText);
      return;
    }
    if (healedPrefix && plan.mode === 'append') {
      await writeTextFile(storyDir, filename, baseText + plan.chunk);
      return;
    }
    await applyProseFileUpdate(storyDir, filename, plan);
  }

  async function writeCompactionDiff(storyDir, saveId, turn, nowIso, events) {
    const V = globalThis.VSD;
    if (!events || events.length === 0) return null;
    const diffUuid = V.stateDiff.makeUuid();
    const compDir = await storyDir.getDirectoryHandle('compaction-diff', { create: true });
    const filename = `comp_t${padTurn(turn)}_${diffUuid.slice(0, V.SHORT_UUID_CHARS)}.json`;
    const doc = { schemaVersion: V.SCHEMA_VERSION, saveId, compactionDiffUuid: diffUuid, turn, createdAt: nowIso, eventCount: events.length, events };
    await writeTextFile(compDir, filename, JSON.stringify(doc, null, 2) + '\n');
    return `compaction-diff/${filename}`;
  }

  async function writeSaveArchive(rootHandle, story, options = {}) {
    const V = globalThis.VSD;
    const F = V.formatters;
    const C = V.compaction;
    const TL = V.turnLedger;
    const nowIso = story.exportedAt || new Date().toISOString();
    const saveId = (story.source && (story.source.saveId || story.source.shortId)) || 'unsaved';
    const label = options.preferredLabel || (story.adventure && (story.adventure.character || story.adventure.title)) || 'story';
    const { dir: storyDir, folderName } = await resolveStoryDir(rootHandle, saveId, label);

    const existing = await readJsonFile(storyDir, 'story.json');
    const existingJsonl = await readTextFile(storyDir, V.TURNS_JSONL_FILENAME);
    const existingTurnsMeta = await readJsonFile(storyDir, V.TURNS_META_FILENAME);

    const turnPlan = TL.planTurnArchiveWrite({
      existingJsonlText: existingJsonl,
      existingTurnsMeta,
      legacyStoryTurns: existing && existing.turns,
      incomingTurns: story.turns,
      saveId,
      nowIso
    });

    // 1. Strictly byte-append newly discovered 1:1 turns to `turns.jsonl` (zero overwrites)
    if (turnPlan.jsonlAppendChunk) {
      await appendTextFile(storyDir, V.TURNS_JSONL_FILENAME, turnPlan.jsonlAppendChunk);
    }
    // 2. Write reversible 1:1 diffs to `turn-diff/` whenever an already-saved turn mutated or upgraded
    if (turnPlan.turnDiffDocs.length > 0) {
      const turnDiffDir = await storyDir.getDirectoryHandle(V.TURN_DIFF_DIRNAME, { create: true });
      for (const item of turnPlan.turnDiffDocs) {
        await writeTextFile(turnDiffDir, item.filename, JSON.stringify(item.doc, null, 2) + '\n');
      }
    }
    if (turnPlan.metaNeedsWrite) {
      await writeTextFile(storyDir, V.TURNS_META_FILENAME, JSON.stringify(turnPlan.nextTurnsMeta, null, 2) + '\n');
    }

    const maxTurn = turnPlan.lastTurn ?? 0;
    const prevSanitized = C.sanitizeCompactedSummaries(
      existing && existing.compactedSummaries,
      Math.max(maxTurn, (existing && existing.expectedActionCount) || 0)
    );
    const cleanedIncoming = C.sanitizeCompactedSummaries(story.compactedSummaries, maxTurn);
    const compMerge = C.diffAndMergeCompactions(prevSanitized, cleanedIncoming, { turn: maxTurn, timestamp: nowIso });
    const mergedSummaries = compMerge.summaries;
    const ragMerge = C.mergeRagMemories(existing && existing.ragMemories, story.ragMemories);

    const prevFloor = Boolean(existing && existing.compaction && existing.compaction.reachedCompactionFloor)
      && (maxTurn >= V.MIN_COMPACTION_CAMPAIGN_TURNS || (turnPlan.firstTurn ?? 999) <= V.FIRST_TURN_MAX_NUMBER);
    const nextFloor = Boolean(story.compaction && story.compaction.reachedCompactionFloor);
    const evalComp = C.evaluateCompaction(
      turnPlan.sortedNumbers.map((number) => ({ number })),
      mergedSummaries,
      { hasShowPreviousButton: !(prevFloor || nextFloor), windbackExhausted: prevFloor || nextFloor, maxCampaignTurn: maxTurn }
    );
    const hasTrueCompaction = mergedSummaries.length > 0
      && (evalComp.isCompacted || maxTurn >= V.MIN_COMPACTION_CAMPAIGN_TURNS || mergedSummaries.some((s) => Number.isFinite(s.fromTurn) && Number.isFinite(s.toTurn)));
    // Only record compaction-diff/ events for real compaction-wall summary blocks (never RAG memory shifts)
    const compactionEvents = existing && hasTrueCompaction ? compMerge.events : [];

    const manifestStory = {
      schemaVersion: V.SCHEMA_VERSION, saveId, exportedAt: nowIso,
      kind: story.kind || 'world-save',
      source: story.source || (existing && existing.source),
      adventure: story.adventure || (existing && existing.adventure) || { title: label },
      compaction: {
        isCompacted: evalComp.isCompacted, reachedCompactionFloor: evalComp.reachedCompactionFloor,
        earliestFullTurn: evalComp.earliestFullTurn, compactedThroughTurn: evalComp.compactedThroughTurn,
        summaryBlockCount: evalComp.summaryBlockCount
      },
      compactedSummaries: mergedSummaries,
      expectedActionCount: Math.max(story.expectedActionCount || 0, (existing && existing.expectedActionCount) || 0, maxTurn),
      turnsLedger: V.TURNS_JSONL_FILENAME, turnsMetaFile: V.TURNS_META_FILENAME, turnDiffDir: V.TURN_DIFF_DIRNAME,
      firstTurn: turnPlan.firstTurn, lastTurn: turnPlan.lastTurn,
      turnCount: turnPlan.totalTurns, turnDiffCount: turnPlan.nextTurnsMeta.diffCount,
      diagnostics: story.diagnostics
    };
    if (ragMerge.memories.length > 0) manifestStory.ragMemories = ragMerge.memories;

    const manifestChanged = !existing || Boolean(existing.turns) || turnPlan.addedCount > 0 || turnPlan.diffedCount > 0 || compactionEvents.length > 0;
    if (manifestChanged) {
      await writeTextFile(storyDir, 'story.json', JSON.stringify(manifestStory, null, 2) + '\n');
    }

    // 3. True EOF byte-append on `story.md` / `story.txt` (self-healing any bogus pre-v4.0 compaction header)
    const fullRenderStory = { ...manifestStory, turns: turnPlan.allCleanTurns };
    const format = options.format || V.FORMAT_BOTH;
    const rebuildProse = Boolean(options.rebuildProse) || turnPlan.grewTurns.length > 0;
    if (format === V.FORMAT_MD || format === V.FORMAT_BOTH) {
      const existingMd = await readTextFile(storyDir, 'story.md');
      await writeProseWithSelfHeal(storyDir, 'story.md', existingMd, true, {
        fullRenderFn: () => F.toMarkdown(fullRenderStory),
        turnRenderFn: (t) => F.formatTurnMarkdown(F.cleanTurn(t)),
        forwardTurns: turnPlan.forwardTurns,
        backfillTurns: turnPlan.backfillTurns
      }, hasTrueCompaction, rebuildProse);
    }
    if (format === V.FORMAT_TXT) {
      const existingTxt = await readTextFile(storyDir, 'story.txt');
      await writeProseWithSelfHeal(storyDir, 'story.txt', existingTxt, false, {
        fullRenderFn: () => F.toPlainText(fullRenderStory),
        turnRenderFn: (t) => F.formatTurnText(F.cleanTurn(t)),
        forwardTurns: turnPlan.forwardTurns,
        backfillTurns: turnPlan.backfillTurns
      }, hasTrueCompaction, rebuildProse);
    }

    if (hasTrueCompaction && (!existing || compMerge.events.length > 0)) {
      await writeTextFile(storyDir, 'compacted_summaries.md', F.toCompactedSummariesProse(manifestStory));
    } else if (!hasTrueCompaction && typeof storyDir.removeEntry === 'function') {
      await storyDir.removeEntry('compacted_summaries.md').catch(() => {});
      await storyDir.removeEntry('compaction-diff', { recursive: true }).catch(() => {});
    }
    const compactionDiffFile = await writeCompactionDiff(storyDir, saveId, maxTurn, nowIso, compactionEvents);

    let stateResult = null;
    if (options.includeState && story.pristineState && V.stateArchiveStore) {
      stateResult = await V.stateArchiveStore.writeStateAndDiff(storyDir, saveId, story.pristineState, maxTurn, nowIso);
    }

    const incomingNums = (story.turns || [])
      .map((t) => (Number.isFinite(t.number) ? t.number : t.turn))
      .filter(Number.isFinite);
    const liveFirstTurn = incomingNums.length > 0 ? Math.min(...incomingNums) : null;
    const liveLastTurn = incomingNums.length > 0 ? Math.max(...incomingNums) : null;
    const liveFloorAuthoritative = Boolean(
      nextFloor
      || (story.diagnostics && story.diagnostics.windbackExhausted)
      || (liveFirstTurn !== null && liveFirstTurn <= V.FIRST_TURN_MAX_NUMBER)
    );
    const liveCompactionWall = evalComp.compactedThroughTurn;
    const rescuedTurnsCount = liveFirstTurn !== null
      ? turnPlan.sortedNumbers.filter((n) => n < liveFirstTurn).length
      : 0;

    return {
      folderName, saveId,
      addedTurns: turnPlan.addedCount, updatedTurns: turnPlan.diffedCount, diffedTurns: turnPlan.diffedCount,
      turnDiffFiles: turnPlan.turnDiffDocs.map((d) => d.relPath),
      totalTurns: turnPlan.totalTurns, firstTurn: turnPlan.firstTurn, lastTurn: turnPlan.lastTurn,
      liveFirstTurn, liveLastTurn, liveTurnCount: incomingNums.length, liveFloorAuthoritative, rescuedTurnsCount,
      compactedCount: mergedSummaries.length, compactionEventsCount: compactionEvents.length, compactionDiffFile,
      compactedThroughTurn: liveCompactionWall ?? manifestStory.compaction.compactedThroughTurn,
      reachedCompactionFloor: manifestStory.compaction.reachedCompactionFloor,
      stateResult
    };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.archiveStore = {
    saveRootHandle,
    loadRootHandle,
    getHandleStatus,
    writeSaveArchive,
    resolveStoryDir,
    readTextFile,
    readJsonFile,
    writeTextFile,
    appendTextFile,
    padTurn
  };
})();
