// Pure 1-to-1 append-only `turns.jsonl` ledger, reversible `turn-diff/` planner, and EOF prose appender.
// Never overwrites existing `turns.jsonl` lines or earlier `story.md`/`story.txt` prose bytes.
(() => {
  'use strict';

  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  const ORIGIN_RANK = {
    'legacy-clean': 1,
    'page-dom': 2,
    'graphql.actionWindow': 3,
    'state.turnData': 3
  };

  function rankOfOrigin(origin) {
    return ORIGIN_RANK[origin] || 2;
  }

  function padTurn(turn) {
    const V = globalThis.VSD;
    const n = Number.isFinite(turn) ? Math.max(0, Math.trunc(turn)) : 0;
    return String(n).padStart(V.TURN_PAD_WIDTH_DIGITS, '0');
  }

  /** Extract untouched 1-to-1 Voyage turn payload `{ number, origin, raw, contentHash }` without synthetic keys. */
  function extractPristineTurn(turn) {
    const V = globalThis.VSD;
    if (!turn || typeof turn !== 'object') return null;
    const number = Number.isFinite(turn.number) ? turn.number : (Number.isFinite(turn.turn) ? turn.turn : null);
    if (!Number.isFinite(number)) return null;

    let raw = null;
    let origin = turn.turnOrigin || turn.source || 'page-dom';

    if (turn.rawTurn && typeof turn.rawTurn === 'object') {
      raw = clone(turn.rawTurn);
      if (!turn.turnOrigin) {
        origin = raw.storyMessage !== undefined ? 'state.turnData' : 'page-dom';
      }
    } else if (turn.storyMessage !== undefined) {
      const stripped = { ...turn };
      delete stripped.number;
      delete stripped.index;
      delete stripped.rawTurn;
      delete stripped.turnOrigin;
      raw = clone(stripped);
      origin = 'state.turnData';
    } else if (Array.isArray(turn.segments) && typeof turn.narrative === 'string') {
      raw = clone(turn);
      origin = turn.source || 'legacy-clean';
    } else {
      raw = { turn: number, text: String(turn.text ?? '') };
      origin = turn.source || 'page-dom';
    }

    const contentHash = V.compaction.hashText(JSON.stringify(raw));
    return { number, origin, raw, contentHash, sourceTurn: turn };
  }

  /** Parse newline-delimited `turns.jsonl` into `{ count, baselineByTurn }`. */
  function parseTurnsJsonl(jsonlText) {
    const baselineByTurn = new Map();
    let count = 0;
    if (!jsonlText || typeof jsonlText !== 'string') return { count, baselineByTurn };
    for (const rawLine of jsonlText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed && Number.isFinite(parsed.turn) && parsed.raw !== undefined) {
          count += 1;
          if (!baselineByTurn.has(parsed.turn)) baselineByTurn.set(parsed.turn, parsed);
        }
      } catch (_) {
        /* skip truncated/corrupt trailing line */
      }
    }
    return { count, baselineByTurn };
  }

  /** Build active turn map by overlaying `turns_meta.json` diff overrides onto `turns.jsonl` baselines. */
  function buildActiveMap(baselineByTurn, turnsMeta) {
    const active = new Map();
    for (const [num, base] of baselineByTurn.entries()) {
      active.set(num, {
        turn: num, turnUuid: base.turnUuid, baselineTurnUuid: base.turnUuid,
        origin: base.origin || 'state.turnData', contentHash: base.contentHash, raw: base.raw, diffFiles: []
      });
    }
    const overrides = (turnsMeta && turnsMeta.overrides) || {};
    for (const [key, ov] of Object.entries(overrides)) {
      const num = Number(key);
      if (!Number.isFinite(num) || !ov || ov.raw === undefined) continue;
      const base = active.get(num);
      active.set(num, {
        turn: num, turnUuid: ov.turnUuid,
        baselineTurnUuid: ov.baselineTurnUuid || (base && base.baselineTurnUuid) || ov.turnUuid,
        origin: ov.origin || (base && base.origin) || 'state.turnData',
        contentHash: ov.contentHash, raw: ov.raw,
        diffFiles: Array.isArray(ov.diffFiles) ? [...ov.diffFiles] : []
      });
    }
    return active;
  }

  function rawToCleanInput(num, origin, raw, fallbackTurn) {
    if (fallbackTurn) return fallbackTurn;
    if (raw && typeof raw === 'object' && raw.storyMessage !== undefined) return { number: num, ...raw };
    if (raw && typeof raw === 'object' && Array.isArray(raw.segments)) return raw;
    return { number: num, source: origin, text: (raw && raw.text) || '' };
  }

  /**
   * Plan strictly append-only `turns.jsonl` additions + reversible `turn-diff/` patches for mutated turns.
   */
  function planTurnArchiveWrite({ existingJsonlText, existingTurnsMeta, legacyStoryTurns, incomingTurns, saveId, nowIso }) {
    const V = globalThis.VSD;
    const D = V.stateDiff;
    const { baselineByTurn } = parseTurnsJsonl(existingJsonlText);
    const activeByTurn = buildActiveMap(baselineByTurn, existingTurnsMeta);

    const jsonlLines = [];
    const overrides = { ...((existingTurnsMeta && existingTurnsMeta.overrides) || {}) };
    const history = Array.isArray(existingTurnsMeta && existingTurnsMeta.history)
      ? existingTurnsMeta.history.slice(-(V.MAX_TURN_DIFF_HISTORY_COUNT - 1))
      : [];

    // One-time migration if folder pre-dates v3.5 (`story.json` had embedded `turns`, no `turns.jsonl` yet)
    if (activeByTurn.size === 0 && Array.isArray(legacyStoryTurns) && legacyStoryTurns.length > 0) {
      for (const leg of legacyStoryTurns) {
        const item = extractPristineTurn(leg);
        if (!item || activeByTurn.has(item.number)) continue;
        const turnUuid = D.makeUuid();
        jsonlLines.push(JSON.stringify({
          turn: item.number, turnUuid, savedAt: nowIso, origin: item.origin, contentHash: item.contentHash, raw: item.raw
        }));
        activeByTurn.set(item.number, {
          turn: item.number, turnUuid, baselineTurnUuid: turnUuid,
          origin: item.origin, contentHash: item.contentHash, raw: item.raw, diffFiles: []
        });
      }
    }

    const prevNumbers = [...activeByTurn.keys()].sort((a, b) => a - b);
    const prevMaxTurn = prevNumbers.length > 0 ? prevNumbers[prevNumbers.length - 1] : null;

    const preparedIncoming = (incomingTurns || [])
      .map(extractPristineTurn)
      .filter(Boolean)
      .sort((a, b) => a.number - b.number);

    let addedCount = 0;
    let diffedCount = 0;
    const forwardTurns = [];
    const backfillTurns = [];
    const turnDiffDocs = [];
    const grewTurns = []; // narrative only extended: the turn was read before its prose arrived, so prose may be rebuilt

    for (const inc of preparedIncoming) {
      const prev = activeByTurn.get(inc.number);
      if (!prev) {
        const turnUuid = D.makeUuid();
        jsonlLines.push(JSON.stringify({
          turn: inc.number, turnUuid, savedAt: nowIso, origin: inc.origin, contentHash: inc.contentHash, raw: inc.raw
        }));
        activeByTurn.set(inc.number, {
          turn: inc.number, turnUuid, baselineTurnUuid: turnUuid,
          origin: inc.origin, contentHash: inc.contentHash, raw: inc.raw, diffFiles: []
        });
        addedCount += 1;
        const cleanInput = rawToCleanInput(inc.number, inc.origin, inc.raw, inc.sourceTurn);
        if (prevMaxTurn === null || inc.number > prevMaxTurn) forwardTurns.push(cleanInput);
        else backfillTurns.push(cleanInput);
        continue;
      }

      if (prev.contentHash === inc.contentHash) continue;
      if (rankOfOrigin(inc.origin) < rankOfOrigin(prev.origin)) continue;
      if (prev.origin === 'page-dom' && inc.origin === 'page-dom') {
        const prevClean = V.formatters.cleanTurn(rawToCleanInput(inc.number, prev.origin, prev.raw, null));
        const incClean = V.formatters.cleanTurn(rawToCleanInput(inc.number, inc.origin, inc.raw, null));
        if (incClean.narrative.length > prevClean.narrative.length && incClean.narrative.startsWith(prevClean.narrative)) grewTurns.push(inc.number);
        const sameBody = prevClean.narrative === incClean.narrative
          && JSON.stringify(prevClean.playerInput || null) === JSON.stringify(incClean.playerInput || null);
        const prevUpd = prevClean.updates || [];
        const incUpd = incClean.updates || [];
        // Ignore alpha.voyage.io collapsing a turn footer drawer (`w_thumbsup`/`Inventory Update` -> `w_chevron_right`)
        if (sameBody && (JSON.stringify(prevUpd) === JSON.stringify(incUpd) || (incUpd.length === 0 && prevUpd.length > 0))) {
          continue;
        }
      }

      const diffUuid = D.makeUuid();
      const nextTurnUuid = D.makeUuid();
      const diff = D.diffStates(prev.raw, inc.raw, {
        diffUuid,
        saveId,
        fromTurn: inc.number,
        toTurn: inc.number,
        fromStateUuid: prev.turnUuid,
        toStateUuid: nextTurnUuid,
        createdAt: nowIso
      });
      if (diff.changeCount === 0) continue;

      const kind = inc.origin !== prev.origin ? 'upgrade' : 'mutation';
      const filename = `turn_t${padTurn(inc.number)}_${diffUuid.slice(0, V.SHORT_UUID_CHARS)}.json`;
      const relPath = `${V.TURN_DIFF_DIRNAME}/${filename}`;
      const turnDiffDoc = {
        schemaVersion: V.SCHEMA_VERSION, diffUuid, saveId, turn: inc.number, kind,
        fromTurnUuid: prev.turnUuid, toTurnUuid: nextTurnUuid, baselineTurnUuid: prev.baselineTurnUuid,
        fromOrigin: prev.origin, toOrigin: inc.origin, fromHash: prev.contentHash, toHash: inc.contentHash,
        createdAt: nowIso, changeCount: diff.changeCount, changes: diff.changes
      };
      turnDiffDocs.push({ filename, relPath, doc: turnDiffDoc });

      const diffFiles = [...(prev.diffFiles || []), relPath];
      overrides[inc.number] = {
        turn: inc.number, turnUuid: nextTurnUuid, baselineTurnUuid: prev.baselineTurnUuid,
        origin: inc.origin, contentHash: inc.contentHash, raw: inc.raw, diffFiles, updatedAt: nowIso
      };
      activeByTurn.set(inc.number, { ...overrides[inc.number] });
      history.push({
        turn: inc.number, kind, fromTurnUuid: prev.turnUuid, toTurnUuid: nextTurnUuid,
        diffFile: relPath, changeCount: diff.changeCount, savedAt: nowIso
      });
      diffedCount += 1;
    }

    const sortedNumbers = [...activeByTurn.keys()].sort((a, b) => a - b);
    const firstTurn = sortedNumbers.length > 0 ? sortedNumbers[0] : null;
    const lastTurn = sortedNumbers.length > 0 ? sortedNumbers[sortedNumbers.length - 1] : null;
    const allCleanTurns = sortedNumbers.map((n) => {
      const rec = activeByTurn.get(n);
      return V.formatters.cleanTurn(rawToCleanInput(n, rec.origin, rec.raw, null));
    });

    const totalDiffCount = ((existingTurnsMeta && existingTurnsMeta.diffCount) || 0) + diffedCount;
    const nextTurnsMeta = {
      schemaVersion: V.SCHEMA_VERSION,
      saveId,
      updatedAt: nowIso,
      turnCount: sortedNumbers.length,
      firstTurn,
      lastTurn,
      diffCount: totalDiffCount,
      overrides,
      history
    };

    return {
      addedCount,
      diffedCount,
      totalTurns: sortedNumbers.length,
      firstTurn,
      lastTurn,
      sortedNumbers,
      allCleanTurns,
      jsonlAppendChunk: jsonlLines.length > 0 ? jsonlLines.join('\n') + '\n' : '',
      turnDiffDocs,
      nextTurnsMeta,
      metaNeedsWrite: !existingTurnsMeta || jsonlLines.length > 0 || diffedCount > 0,
      forwardTurns,
      backfillTurns,
      grewTurns
    };
  }

  /**
   * Compute non-destructive prose update (`create` | `append` | `splice` | `noop`):
   * - Normal forward play (`forwardTurns` only) returns `{ mode: 'append', chunk }` for true EOF byte-append.
   * - Backfill (`backfillTurns`) splices older turns above the first turn heading while keeping existing turns verbatim.
   */
  function buildProseUpdate(existingText, { isMarkdown, fullRenderFn, turnRenderFn, forwardTurns, backfillTurns }) {
    const V = globalThis.VSD;
    if (existingText === null || existingText === undefined) {
      return { mode: 'create', content: fullRenderFn() };
    }
    if ((!forwardTurns || forwardTurns.length === 0) && (!backfillTurns || backfillTurns.length === 0)) {
      return { mode: 'noop' };
    }

    const joinSep = isMarkdown
      ? '\n\n---\n\n'
      : '\n\n' + '-'.repeat(V.PLAIN_TEXT_DIVIDER_CHARS) + '\n\n';
    const endsNl = existingText.endsWith('\n');
    const leadSep = endsNl ? joinSep.slice(1) : joinSep;

    if (!backfillTurns || backfillTurns.length === 0) {
      const chunk = leadSep + forwardTurns.map(turnRenderFn).join(joinSep) + '\n';
      return { mode: 'append', chunk };
    }

    const headingRe = isMarkdown ? /^## Turn \d+\b/m : /^=== Turn \d+ ===/m;
    const match = existingText.match(headingRe);
    const backfillBlock = backfillTurns.map(turnRenderFn).join(joinSep);
    let merged = '';
    if (match && match.index !== undefined) {
      const prefix = existingText.slice(0, match.index);
      const verbatimExistingBody = existingText.slice(match.index);
      merged = `${prefix}${backfillBlock}${joinSep}${verbatimExistingBody}`;
    } else {
      merged = `${existingText}${leadSep}${backfillBlock}\n`;
    }
    if (forwardTurns && forwardTurns.length > 0) {
      const tailSep = merged.endsWith('\n') ? joinSep.slice(1) : joinSep;
      merged += tailSep + forwardTurns.map(turnRenderFn).join(joinSep) + '\n';
    }
    return { mode: 'splice', content: merged };
  }

  /** Strip bogus pre-v4.0 `## Compacted Earlier Story` block + header bullet while keeping existing turns verbatim. */
  function stripBogusCompactedSection(existingText, isMarkdown) {
    if (!existingText || typeof existingText !== 'string') return existingText;
    if (isMarkdown) {
      return existingText
        .replace(/\r?\n- \*\*Compacted History:\*\*[^\r\n]*/g, '')
        .replace(/(?:\r?\n---\r?\n\r?\n)?## Compacted Earlier Story[^\r\n]*[\s\S]*?(?=\r?\n---\r?\n\r?\n## Turn \d+\b)/, '');
    }
    return existingText.replace(/(?:\r?\n-{10,}\r?\n\r?\n)?=== Compacted Earlier Story[^\r\n]*===[\s\S]*?(?=\r?\n-{10,}\r?\n\r?\n=== Turn \d+ ===)/, '');
  }

  /** Strip legacy pre-v4.1 spacer glyph lines (`🙂︎` or its Win-1252 mojibake) from saved prose. */
  function stripLegacySpacerGlyphs(text) {
    if (!text || typeof text !== 'string') return text;
    return text.replace(/(?:\r?\n)?[ \t]*(?:\uD83D\uDE42\uFE0E?|\u00F0\u0178\u2122\u201A(?:\u00EF\u00B8\u017D)?)[ \t]*(?:\r?\n)?/gu, '\n').replace(/\n{3,}/g, '\n\n');
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.turnLedger = {
    extractPristineTurn,
    parseTurnsJsonl,
    buildActiveMap,
    planTurnArchiveWrite,
    buildProseUpdate,
    stripBogusCompactedSection,
    stripLegacySpacerGlyphs
  };
})();
