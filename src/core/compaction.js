// Append-only compaction ledger, range-rollup & content-shift differ, and compaction-floor evaluator.
// Re-exports `stateInspector` helpers on `VSD.compaction` for unified access across contexts.
(() => {
  'use strict';

  function normalizeSummaryItem(item) {
    const S = globalThis.VSD.stateInspector;
    if (!S.isObj(item)) return null;
    const text = String(item.text || '').trim();
    if (!text) return null;
    let fromTurn = Number.isFinite(item.fromTurn) ? item.fromTurn : null;
    let toTurn = Number.isFinite(item.toTurn) ? item.toTurn : null;
    if ((fromTurn === null || toTurn === null) && typeof item.title === 'string') {
      const m = item.title.match(globalThis.VSD.COMPACTION_SPAN_RE);
      if (m) {
        fromTurn = Number(m[1]);
        toTurn = Number(m[2]);
      }
    }
    const title = String(item.title || (fromTurn !== null && toTurn !== null ? `Turns ${fromTurn}-${toTurn}` : 'Compacted Summary')).trim();
    const kind = item.kind || (fromTurn !== null && toTurn !== null ? 'turnRange' : 'chapter');
    const slotKey = fromTurn !== null && toTurn !== null ? `range:${fromTurn}-${toTurn}` : `title:${title.toLowerCase()}`;
    const contentHash = item.contentHash || S.hashText(`${kind}|${slotKey}|${title}|${text}`);
    return {
      slotKey,
      kind,
      fromTurn,
      toTurn,
      title,
      tier: item.tier || null,
      contentHash,
      text,
      rolledUpInto: item.rolledUpInto || null,
      capturedAt: item.capturedAt || null,
      capturedAtTurn: Number.isFinite(item.capturedAtTurn) ? item.capturedAtTurn : null,
      revisions: Array.isArray(item.revisions) ? item.revisions.map((r) => ({ ...r })) : []
    };
  }

  function annotateRollups(list) {
    for (const outer of list) {
      if (outer.fromTurn === null || outer.toTurn === null) continue;
      for (const inner of list) {
        if (inner === outer || inner.fromTurn === null || inner.toTurn === null) continue;
        if (inner.fromTurn >= outer.fromTurn && inner.toTurn <= outer.toTurn
          && (inner.fromTurn !== outer.fromTurn || inner.toTurn !== outer.toTurn)) {
          inner.rolledUpInto = outer.title;
        }
      }
    }
  }

  /**
   * Append-only compaction merger:
   * - Keeps narrower ranges AND wider rollups (annotating `rolledUpInto`).
   * - Keeps non-range chapter/arc/summary cards (`fromTurn === null`).
   * - Preserves prior versions in `revisions[]` on shorter/longer rewrites or type/title shifts,
   *   and emits structured diff events (`added`, `rollup`, `shifted`) for `compaction-diff/`.
   */
  function diffAndMergeCompactions(existingList, incomingList, meta = {}) {
    const bySlot = new Map();
    const events = [];
    const atTurn = Number.isFinite(meta.turn) ? meta.turn : null;
    const atIso = meta.timestamp || null;

    for (const raw of existingList || []) {
      const norm = normalizeSummaryItem(raw);
      if (norm) bySlot.set(norm.slotKey, norm);
    }

    for (const raw of incomingList || []) {
      const inc = normalizeSummaryItem(raw);
      if (!inc) continue;
      const prev = bySlot.get(inc.slotKey);

      if (!prev) {
        inc.capturedAt = inc.capturedAt || atIso;
        inc.capturedAtTurn = inc.capturedAtTurn ?? atTurn;
        const subsumed = [];
        if (inc.fromTurn !== null && inc.toTurn !== null) {
          for (const other of bySlot.values()) {
            if (other.fromTurn !== null && other.toTurn !== null
              && other.fromTurn >= inc.fromTurn && other.toTurn <= inc.toTurn
              && (other.fromTurn !== inc.fromTurn || other.toTurn !== inc.toTurn)) {
              other.rolledUpInto = inc.title;
              subsumed.push(other.title);
            }
          }
        }
        bySlot.set(inc.slotKey, inc);
        events.push({
          eventType: subsumed.length > 0 ? 'rollup' : 'added',
          slotKey: inc.slotKey,
          kind: inc.kind,
          title: inc.title,
          fromTurn: inc.fromTurn,
          toTurn: inc.toTurn,
          subsumedRanges: subsumed,
          contentHash: inc.contentHash,
          text: inc.text
        });
        continue;
      }

      const contentChanged = prev.contentHash !== inc.contentHash;
      const typeChanged = prev.kind !== inc.kind || prev.title !== inc.title || (inc.tier && prev.tier !== inc.tier);
      if (contentChanged || typeChanged) {
        const revisions = [...(prev.revisions || [])];
        if (!revisions.some((r) => r.contentHash === prev.contentHash)) {
          revisions.push({
            kind: prev.kind,
            title: prev.title,
            tier: prev.tier,
            contentHash: prev.contentHash,
            text: prev.text,
            capturedAt: prev.capturedAt,
            capturedAtTurn: prev.capturedAtTurn
          });
        }
        for (const r of inc.revisions || []) {
          if (!revisions.some((x) => x.contentHash === r.contentHash) && r.contentHash !== inc.contentHash) {
            revisions.push(r);
          }
        }
        const updated = {
          ...inc,
          rolledUpInto: inc.rolledUpInto || prev.rolledUpInto || null,
          capturedAt: atIso || inc.capturedAt || prev.capturedAt,
          capturedAtTurn: atTurn ?? inc.capturedAtTurn ?? prev.capturedAtTurn,
          revisions
        };
        bySlot.set(inc.slotKey, updated);
        events.push({
          eventType: 'shifted',
          slotKey: inc.slotKey,
          fromTurn: inc.fromTurn,
          toTurn: inc.toTurn,
          before: { kind: prev.kind, title: prev.title, tier: prev.tier, contentHash: prev.contentHash, text: prev.text },
          after: { kind: updated.kind, title: updated.title, tier: updated.tier, contentHash: updated.contentHash, text: updated.text }
        });
      }
    }

    const all = [...bySlot.values()];
    annotateRollups(all);
    all.sort((a, b) => {
      const af = a.fromTurn ?? Infinity;
      const bf = b.fromTurn ?? Infinity;
      if (af !== bf) return af - bf;
      const at = a.toTurn ?? Infinity;
      const bt = b.toTurn ?? Infinity;
      if (at !== bt) return at - bt;
      return a.title.localeCompare(b.title);
    });

    return { summaries: all, events };
  }

  function mergeCompactedSummaries(existingList, incomingList, meta = {}) {
    return diffAndMergeCompactions(existingList, incomingList, meta).summaries;
  }

  /** Remove falsely scraped UI headings (`< 95` turns without ranged cards, or non-matching `chapter` headings). */
  function sanitizeCompactedSummaries(list, maxCampaignTurn = null) {
    const V = globalThis.VSD;
    const valid = [];
    for (const raw of list || []) {
      const norm = normalizeSummaryItem(raw);
      if (!norm) continue;
      const hasRange = Number.isFinite(norm.fromTurn) && Number.isFinite(norm.toTurn);
      if (!hasRange && !V.COMPACTION_TITLE_RE.test(norm.title)) continue;
      valid.push(norm);
    }
    const hasAnyRanged = valid.some((s) => Number.isFinite(s.fromTurn) && Number.isFinite(s.toTurn));
    if (Number.isFinite(maxCampaignTurn) && maxCampaignTurn > 0 && maxCampaignTurn < V.MIN_COMPACTION_CAMPAIGN_TURNS && !hasAnyRanged) {
      return [];
    }
    return valid;
  }

  /** Evaluate whether collected turns + compacted summaries represent the complete reachable history. */
  function evaluateCompaction(turns, compactedSummaries, opts = {}) {
    const V = globalThis.VSD;
    const nums = (turns || []).map((t) => t.number).filter(Number.isFinite);
    const earliestFullTurn = nums.length > 0 ? Math.min(...nums) : null;
    const latestFullTurn = nums.length > 0 ? Math.max(...nums) : null;
    const maxKnownTurn = Math.max(latestFullTurn ?? 0, Number.isFinite(opts.maxCampaignTurn) ? opts.maxCampaignTurn : 0);
    const sanitized = sanitizeCompactedSummaries(compactedSummaries, maxKnownTurn > 0 ? maxKnownTurn : null);
    const summaries = mergeCompactedSummaries([], sanitized);
    const ranged = summaries.filter((s) => Number.isFinite(s.fromTurn) && Number.isFinite(s.toTurn));
    const maxRangedToTurn = ranged.length > 0 ? ranged.reduce((m, s) => Math.max(m, s.toTurn), 0) : null;
    const minSummaryTurn = ranged.length > 0 ? ranged.reduce((m, s) => Math.min(m, s.fromTurn), Infinity) : Infinity;

    const uncompactedFromStart = earliestFullTurn !== null && earliestFullTurn <= V.FIRST_TURN_MAX_NUMBER;
    const belowCompactionThreshold = maxKnownTurn > 0 && maxKnownTurn < V.MIN_COMPACTION_CAMPAIGN_TURNS && ranged.length === 0;
    if (belowCompactionThreshold) {
      return {
        isCompacted: false,
        reachedCompactionFloor: uncompactedFromStart,
        earliestFullTurn,
        latestFullTurn,
        compactedThroughTurn: null,
        summaryBlockCount: 0,
        summaries: []
      };
    }

    const bridgedBySummaries = earliestFullTurn !== null
      && maxRangedToTurn !== null
      && minSummaryTurn <= V.FIRST_TURN_MAX_NUMBER
      && earliestFullTurn <= maxRangedToTurn + 1;
    const plausibleExhaustion = ranged.length > 0 || (earliestFullTurn !== null && earliestFullTurn >= V.MIN_PLAUSIBLE_COMPACTION_TURN);
    const exhaustedWithoutPrev = Boolean(opts.windbackExhausted && !opts.hasShowPreviousButton && earliestFullTurn !== null && plausibleExhaustion);

    const reachedCompactionFloor = uncompactedFromStart || bridgedBySummaries || exhaustedWithoutPrev;
    const isCompacted = earliestFullTurn !== null && earliestFullTurn > V.FIRST_TURN_MAX_NUMBER;

    return {
      isCompacted,
      reachedCompactionFloor,
      earliestFullTurn,
      latestFullTurn,
      compactedThroughTurn: maxRangedToTurn ?? (isCompacted && reachedCompactionFloor ? earliestFullTurn - 1 : null),
      summaryBlockCount: summaries.length,
      summaries
    };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.compaction = {
    ...globalThis.VSD.stateInspector,
    diffAndMergeCompactions,
    mergeCompactedSummaries,
    sanitizeCompactedSummaries,
    evaluateCompaction
  };
})();
