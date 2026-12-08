// Frontend Custom Turn Range Card Controller:
//  - Enforces baseline-scan discovery before unlocking custom from/to turn inputs
//  - Lets users extract either saved turns from `turns.jsonl` or reachable live turns into `/manual/`
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  let activeBounds = { archive: null, live: null, compacted: null, baselineComplete: false };

  function resolveSessionBounds(session, catEntry, boundEntry) {
    const firstTurn = catEntry && Number.isFinite(catEntry.firstTurn) ? catEntry.firstTurn : (boundEntry && boundEntry.firstTurn);
    const lastTurn = catEntry && Number.isFinite(catEntry.lastTurn) ? catEntry.lastTurn : (boundEntry && boundEntry.lastTurn);
    const totalTurns = (catEntry && catEntry.totalTurns) || (boundEntry && boundEntry.totalTurns) || 0;
    const hasArchive = Number.isFinite(firstTurn) && Number.isFinite(lastTurn) && totalTurns > 0;

    const liveFirst = (catEntry && Number.isFinite(catEntry.liveFirstTurn) ? catEntry.liveFirstTurn : null)
      ?? (boundEntry && Number.isFinite(boundEntry.liveFirstTurn) ? boundEntry.liveFirstTurn : null)
      ?? firstTurn;
    const liveLastRaw = Math.max(
      (catEntry && Number.isFinite(catEntry.liveLastTurn) ? catEntry.liveLastTurn : -1),
      (boundEntry && Number.isFinite(boundEntry.liveLastTurn) ? boundEntry.liveLastTurn : -1),
      (session && Number.isFinite(session.latestTurn) ? session.latestTurn : -1),
      (lastTurn ?? -1)
    );
    const hasLive = Number.isFinite(liveFirst) && liveLastRaw >= liveFirst;
    const baselineComplete = Boolean((catEntry && catEntry.baselineComplete) || (boundEntry && boundEntry.baselineComplete));

    const compThrough = (catEntry && catEntry.compactedThroughTurn) || (boundEntry && boundEntry.compactedThroughTurn) || null;
    const wallEnd = hasArchive ? Math.max(compThrough ?? -1, Number.isFinite(liveFirst) ? liveFirst - 1 : -1) : -1;
    const compacted = hasArchive && wallEnd >= firstTurn
      ? { from: firstTurn, to: Math.min(lastTurn, wallEnd) }
      : null;

    return {
      baselineComplete,
      archive: hasArchive ? { min: firstTurn, max: lastTurn, count: totalTurns, label: 'Saved Archive' } : null,
      live: hasLive ? { min: liveFirst, max: liveLastRaw, label: 'Live Page' } : null,
      compacted
    };
  }

  function applySourceLimits() {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const src = $('range-source').value;
    const span = src === V.RANGE_SOURCE_ARCHIVE ? activeBounds.archive : activeBounds.live;
    if (!span) {
      $('save-range').disabled = true;
      return;
    }
    $('from').min = String(span.min);
    $('from').max = String(span.max);
    $('from').placeholder = String(span.min);
    $('to').min = String(span.min);
    $('to').max = String(span.max);
    $('to').placeholder = String(span.max);
    $('range-limit-badge').textContent = t('rangeBadgeBounds', span.min, span.max);
    $('range-limit-badge').className = 'cat-badge cat-badge--ready';
    $('save-range').disabled = false;
  }

  function sync({ session, catEntry, boundEntry }) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    activeBounds = resolveSessionBounds(session, catEntry, boundEntry);

    if (!session || !session.saveId) {
      $('range-gate-box').classList.remove('hidden');
      $('range-controls').classList.add('hidden');
      $('scan-baseline-btn').disabled = true;
      $('range-limit-badge').textContent = t('rangeBadgeLocked');
      $('range-limit-badge').className = 'cat-badge';
      return;
    }

    if (!activeBounds.baselineComplete) {
      const running = Boolean(catEntry && (catEntry.baselineRunning || catEntry.baselineQueued));
      $('range-gate-box').classList.remove('hidden');
      $('range-controls').classList.add('hidden');
      $('scan-baseline-btn').disabled = running;
      $('range-gate-hint').textContent = running ? t('rangeGateScanning') : t('rangeGateHint');
      $('range-limit-badge').textContent = running ? t('rangeBadgeScanning') : t('rangeBadgeLocked');
      $('range-limit-badge').className = running ? 'cat-badge cat-badge--running' : 'cat-badge cat-badge--paused';
      return;
    }

    $('range-gate-box').classList.add('hidden');
    $('range-controls').classList.remove('hidden');

    const prevSource = $('range-source').value;
    const arch = activeBounds.archive;
    const live = activeBounds.live;
    const archOpt = new Option(
      arch ? t('rangeSourceArchive', arch.min, arch.max, arch.count) : t('rangeSourceArchiveEmpty'),
      V.RANGE_SOURCE_ARCHIVE
    );
    archOpt.disabled = !arch;
    const liveOpt = new Option(
      live ? t('rangeSourceLive', live.min, live.max) : t('rangeBadgeLocked'),
      V.RANGE_SOURCE_LIVE
    );
    liveOpt.disabled = !live;
    $('range-source').replaceChildren(archOpt, liveOpt);

    if (prevSource === V.RANGE_SOURCE_LIVE && live) $('range-source').value = V.RANGE_SOURCE_LIVE;
    else if (prevSource === V.RANGE_SOURCE_ARCHIVE && arch) $('range-source').value = V.RANGE_SOURCE_ARCHIVE;
    else $('range-source').value = arch ? V.RANGE_SOURCE_ARCHIVE : V.RANGE_SOURCE_LIVE;

    const compBtn = $('fill-compacted-range');
    if (activeBounds.compacted) {
      compBtn.textContent = t('rangeSelectCompactedBtn', activeBounds.compacted.from, activeBounds.compacted.to);
      compBtn.classList.remove('hidden');
    } else {
      compBtn.classList.add('hidden');
    }
    applySourceLimits();
  }

  function bindEvents(runnerCtx, guardClick) {
    const V = globalThis.VSD;
    const t = V.i18n.t;

    $('range-source').addEventListener('change', applySourceLimits);

    $('scan-baseline-btn').addEventListener('click', guardClick(async () => {
      $('scan-baseline-btn').disabled = true;
      $('range-limit-badge').textContent = t('rangeBadgeScanning');
      $('range-limit-badge').className = 'cat-badge cat-badge--running';
      $('range-gate-hint').textContent = t('rangeGateScanning');
      await V.exportRunner.scanBaselineBounds(runnerCtx);
    }));

    $('fill-compacted-range').addEventListener('click', () => {
      if (!activeBounds.compacted || !activeBounds.archive) return;
      $('range-source').value = V.RANGE_SOURCE_ARCHIVE;
      applySourceLimits();
      $('from').value = String(activeBounds.compacted.from);
      $('to').value = String(activeBounds.compacted.to);
    });

    $('save-range').addEventListener('click', guardClick(async () => {
      if (!activeBounds.baselineComplete) return runnerCtx.reportErrorToLog(t('rangeNeedsBaselineError'));
      const parsed = V.parseRange($('from').value, $('to').value);
      if (parsed.error) return runnerCtx.reportErrorToLog(parsed.error);
      if (!parsed.range) return runnerCtx.reportErrorToLog(t('rangeRequiredError'));

      const src = $('range-source').value;
      const span = src === V.RANGE_SOURCE_ARCHIVE ? activeBounds.archive : activeBounds.live;
      if (!span || parsed.range.from < span.min || parsed.range.to > span.max) {
        return runnerCtx.reportErrorToLog(t('rangeOutOfBounds', parsed.range.from, parsed.range.to, span ? span.label : src, span ? span.min : '?', span ? span.max : '?'));
      }
      const isCompactedSlice = Boolean(
        activeBounds.compacted
        && parsed.range.from === activeBounds.compacted.from
        && parsed.range.to <= activeBounds.compacted.to
      );
      await V.exportRunner.runManualRangeSave(runnerCtx, {
        source: src,
        from: parsed.range.from,
        to: parsed.range.to,
        isCompactedSlice
      });
    }));
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.rangeCard = { sync, bindEvents, resolveSessionBounds };
})();
