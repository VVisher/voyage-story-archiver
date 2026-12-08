// Standalone /manual/ Custom Turn Range Extractor & Baseline Bounds Store.
// Reads valid saved 1:1 turns from turns.jsonl (+ turns_meta.json diffs) or live story slices
// and writes clean standalone .md/.json/.txt documents into `<storyDir>/manual/` without mutating story.md or turns.jsonl.
(() => {
  'use strict';

  let boundsChain = Promise.resolve();

  function recordBaselineBounds(saveId, patch = {}) {
    const V = globalThis.VSD;
    if (!saveId || typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
      return Promise.resolve(null);
    }
    const next = boundsChain.then(async () => {
      const map = (await chrome.storage.local.get(V.BASELINE_BOUNDS_KEY))[V.BASELINE_BOUNDS_KEY] || {};
      const prev = map[saveId] || { saveId };
      const merged = {
        ...prev,
        ...patch,
        saveId,
        baselineComplete: Boolean(prev.baselineComplete || patch.baselineComplete),
        updatedAt: new Date().toISOString()
      };
      map[saveId] = merged;
      await chrome.storage.local.set({ [V.BASELINE_BOUNDS_KEY]: map });
      return merged;
    });
    boundsChain = next.catch(() => {});
    return next;
  }

  async function readAllBaselineBounds() {
    const V = globalThis.VSD;
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return {};
    return (await chrome.storage.local.get(V.BASELINE_BOUNDS_KEY))[V.BASELINE_BOUNDS_KEY] || {};
  }

  function safeSlug(text) {
    const V = globalThis.VSD;
    return String(text || '').replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, V.MAX_SLUG_CHARS);
  }

  function cleanActiveTurn(num, rec) {
    const F = globalThis.VSD.formatters;
    const raw = rec.raw;
    if (raw && typeof raw === 'object' && raw.storyMessage !== undefined) {
      return F.cleanTurn({ number: num, ...raw });
    }
    if (raw && typeof raw === 'object' && Array.isArray(raw.segments) && typeof raw.narrative === 'string') {
      return raw;
    }
    return F.cleanTurn({ number: num, source: rec.origin || 'page-dom', text: (raw && raw.text) || '' });
  }

  function renderManualFiles(sliceStory, fromTurn, toTurn, options = {}) {
    const V = globalThis.VSD;
    const F = V.formatters;
    const advChar = sliceStory.adventure && sliceStory.adventure.character;
    const advTitle = sliceStory.adventure && sliceStory.adventure.title;
    const label = advChar || options.preferredLabel || advTitle || 'story';
    const stem = V.buildManualFilenameStem(safeSlug(label), fromTurn, toTurn, Boolean(options.isCompactedSlice));
    const cleanSlice = {
      ...sliceStory,
      compactedSummaries: [],
      turnCount: (sliceStory.turns || []).length
    };
    const fmt = options.format || V.FORMAT_BOTH;
    const files = [];
    if (fmt === V.FORMAT_MD || fmt === V.FORMAT_BOTH) {
      files.push({ filename: `${stem}.md`, mime: 'text/markdown;charset=utf-8', text: F.toMarkdown(cleanSlice) });
    }
    if (fmt === V.FORMAT_TXT) {
      files.push({ filename: `${stem}.txt`, mime: 'text/plain;charset=utf-8', text: F.toPlainText(cleanSlice) });
    }
    if (!fmt || fmt === V.FORMAT_JSON || fmt === V.FORMAT_BOTH) {
      files.push({ filename: `${stem}.json`, mime: 'application/json', text: JSON.stringify(F.toCleanJson(cleanSlice), null, 2) + '\n' });
    }
    return files;
  }

  /** Extract [fromTurn..toTurn] strictly from valid saved archive turns on disk -> `<storyDir>/manual/`. */
  async function extractSavedRange(rootHandle, req) {
    const V = globalThis.VSD;
    const A = V.archiveStore;
    const TL = V.turnLedger;
    const t = V.i18n.t;
    const { dir: storyDir, folderName } = await A.resolveStoryDir(rootHandle, req.saveId, req.preferredLabel);
    const existing = await A.readJsonFile(storyDir, 'story.json');
    const jsonlText = await A.readTextFile(storyDir, V.TURNS_JSONL_FILENAME);
    const turnsMeta = await A.readJsonFile(storyDir, V.TURNS_META_FILENAME);

    const { baselineByTurn } = TL.parseTurnsJsonl(jsonlText);
    const activeMap = TL.buildActiveMap(baselineByTurn, turnsMeta);
    if (activeMap.size === 0 && existing && Array.isArray(existing.turns)) {
      for (const leg of existing.turns) {
        const item = TL.extractPristineTurn(leg);
        if (item && !activeMap.has(item.number)) {
          activeMap.set(item.number, { turn: item.number, origin: item.origin, raw: item.raw });
        }
      }
    }

    const savedNums = [...activeMap.keys()].sort((a, b) => a - b);
    if (savedNums.length === 0) throw new Error(t('manualNoSavedTurns'));
    const minSaved = savedNums[0];
    const maxSaved = savedNums[savedNums.length - 1];
    if (req.fromTurn < minSaved || req.toTurn > maxSaved || req.fromTurn > req.toTurn) {
      throw new Error(t('rangeOutOfBounds', req.fromTurn, req.toTurn, 'Saved Archive', minSaved, maxSaved));
    }

    const pickedNums = savedNums.filter((n) => n >= req.fromTurn && n <= req.toTurn);
    if (pickedNums.length === 0) {
      throw new Error(t('emptyRange', req.fromTurn, req.toTurn, minSaved, maxSaved, 'turns.jsonl'));
    }

    const nowIso = new Date().toISOString();
    const pickedTurns = pickedNums.map((n) => cleanActiveTurn(n, activeMap.get(n)));
    const sliceStory = {
      schemaVersion: V.SCHEMA_VERSION,
      exportedAt: nowIso,
      kind: (existing && existing.kind) || 'world-save',
      source: (existing && existing.source) || { saveId: req.saveId },
      adventure: (existing && existing.adventure) || { title: req.preferredLabel || req.saveId },
      compaction: null,
      expectedActionCount: existing ? existing.expectedActionCount : maxSaved,
      turnCount: pickedTurns.length,
      turns: pickedTurns,
      diagnostics: { source: 'archive-turns-jsonl', range: { from: req.fromTurn, to: req.toTurn, isCompactedSlice: Boolean(req.isCompactedSlice) } }
    };

    const files = renderManualFiles(sliceStory, req.fromTurn, req.toTurn, {
      format: req.format,
      preferredLabel: req.preferredLabel,
      isCompactedSlice: req.isCompactedSlice
    });

    if (req.writeToArchiveManual !== false) {
      const manualDir = await storyDir.getDirectoryHandle(V.MANUAL_DIRNAME, { create: true });
      for (const f of files) await A.writeTextFile(manualDir, f.filename, f.text);
      return {
        folderName,
        relDir: `${folderName}/${V.MANUAL_DIRNAME}/`,
        filesWritten: files.map((f) => f.filename),
        fromTurn: req.fromTurn,
        toTurn: req.toTurn,
        turnCount: pickedTurns.length
      };
    }

    return {
      folderName,
      files,
      fromTurn: req.fromTurn,
      toTurn: req.toTurn,
      turnCount: pickedTurns.length
    };
  }

  /** Write a freshly fetched live range slice into `<storyDir>/manual/` without altering `story.md` or `turns.jsonl`. */
  async function writeLiveRangeToManual(rootHandle, story, options = {}) {
    const V = globalThis.VSD;
    const A = V.archiveStore;
    const { dir: storyDir, folderName } = await A.resolveStoryDir(
      rootHandle,
      (story.source && (story.source.saveId || story.source.shortId)) || 'unsaved',
      options.preferredLabel || (story.adventure && (story.adventure.character || story.adventure.title)) || 'story'
    );
    const turns = story.turns || [];
    const nums = turns.map((x) => (Number.isFinite(x.number) ? x.number : x.turn)).filter(Number.isFinite);
    const span = options.manualRangeSpan;
    const fromTurn = span && Number.isFinite(span.from) ? span.from : (nums.length ? Math.min(...nums) : 0);
    const toTurn = span && Number.isFinite(span.to) ? span.to : (nums.length ? Math.max(...nums) : fromTurn);

    const files = renderManualFiles(story, fromTurn, toTurn, {
      format: options.format,
      preferredLabel: options.preferredLabel,
      isCompactedSlice: options.isCompactedSlice
    });
    const manualDir = await storyDir.getDirectoryHandle(V.MANUAL_DIRNAME, { create: true });
    for (const f of files) await A.writeTextFile(manualDir, f.filename, f.text);
    return {
      manualOnly: true,
      folderName,
      relDir: `${folderName}/${V.MANUAL_DIRNAME}/`,
      filesWritten: files.map((f) => f.filename),
      fromTurn,
      toTurn,
      turnCount: turns.length
    };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.manualRangeStore = {
    recordBaselineBounds,
    readAllBaselineBounds,
    extractSavedRange,
    writeLiveRangeToManual
  };
})();
