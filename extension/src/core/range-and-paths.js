// Pure turn-range parsing, range filtering, and download path sanitization.
(() => {
  'use strict';

  function parseRange(fromText, toText) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const clean = (val) => String(val == null ? '' : val).trim();
    const f = clean(fromText);
    const toRaw = clean(toText);
    if (!f && !toRaw) return { range: null };
    const isWhole = (s) => /^\d+$/.test(s);
    if ((f && !isWhole(f)) || (toRaw && !isWhole(toRaw))) return { error: t('badNumber') };
    const from = f ? Number(f) : 1;
    const to = toRaw ? Number(toRaw) : from;
    if (from > to) return { error: t('badOrder') };
    return { range: { from, to } };
  }

  function applyRange(turns, requested, source = 'unknown', compaction = null) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    if (!requested) return { turns, info: null };
    if (!turns || turns.length === 0) {
      throw new Error(t('emptyRange', requested.from, requested.to, 0, 0, source));
    }
    const lowest = turns.reduce((m, x) => Math.min(m, x.number), Infinity);
    const max = turns.reduce((m, x) => Math.max(m, x.number), 0);
    const range = requested.firstAvailable ? { from: lowest, to: lowest } : requested;
    const floorReached = Boolean(compaction && compaction.reachedCompactionFloor);
    const firstConfirmed = !requested.firstAvailable || lowest <= V.FIRST_TURN_MAX_NUMBER || floorReached;

    const picked = turns.filter((x) => x.number >= range.from && x.number <= range.to);
    if (picked.length === 0) {
      throw new Error(t('emptyRange', range.from, range.to, lowest, max, source));
    }
    const have = new Set(picked.map((x) => x.number));
    const effectiveFloor = floorReached ? Math.max(range.from, lowest) : range.from;
    const missing = [];
    for (let n = effectiveFloor; n <= Math.min(range.to, max); n++) {
      if (!have.has(n)) missing.push(n);
    }
    return {
      turns: picked,
      info: {
        requested: range,
        storyTurnCount: max,
        earliestAvailableTurn: lowest,
        missingInRange: missing,
        rangeComplete: missing.length === 0 && firstConfirmed,
        firstTurnConfirmed: firstConfirmed
      }
    };
  }

  function sanitizePath(text) {
    const V = globalThis.VSD;
    return String(text == null ? '' : text)
      .split(/[\\/]+/)
      .map((part) => part.replace(/[<>:"|?*\u0000-\u001f]/g, '').replace(/^\.+/, '').trim())
      .filter(Boolean)
      .join('/')
      .slice(0, V.MAX_FOLDER_PATH_CHARS);
  }

  function buildManualFilenameStem(titleSlug, fromTurn, toTurn, isCompactedSlice = false) {
    const V = globalThis.VSD;
    const slug = sanitizePath(titleSlug) || 'story';
    const pad = (n) => String(Math.max(0, Math.trunc(Number(n) || 0))).padStart(V.TURN_PAD_WIDTH_DIGITS, '0');
    const padF = pad(fromTurn);
    const padT = pad(toTurn);
    const tag = isCompactedSlice ? 'compacted_turns' : (fromTurn === toTurn ? 'turn' : 'turns');
    const span = fromTurn === toTurn && !isCompactedSlice ? padF : `${padF}-${padT}`;
    return `${slug}_${tag}_${span}`;
  }

  function downloadTarget(save, file) {
    const V = globalThis.VSD;
    const choice = (save && save.destination) || V.DEST_FOLDER;
    const folder = sanitizePath(save && save.folder) || V.DEFAULT_DOWNLOADS_SUBFOLDER;
    const story = sanitizePath(file.storyFolder);
    const sub = sanitizePath(file.subFolder);
    const leaf = sub ? `${sub}/${file.filename}` : file.filename;
    if (choice === V.DEST_ASK) return { filename: leaf, saveAs: true };
    if (choice === V.DEST_ROOT) return { filename: leaf, saveAs: false };
    if (choice === V.DEST_STORY && story) return { filename: `${folder}/${story}/${leaf}`, saveAs: false };
    return { filename: `${folder}/${leaf}`, saveAs: false };
  }

  globalThis.VSD = globalThis.VSD || {};
  Object.assign(globalThis.VSD, { parseRange, applyRange, sanitizePath, buildManualFilenameStem, downloadTarget });
})();
