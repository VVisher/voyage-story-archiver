// Auto-folding comfort stripe HUD, watchdog-guarded loading bar, and live turn/game-state update notifier.
(() => {
  'use strict';

  const state = {
    el: null,
    labelEl: null,
    barEl: null,
    ticker: null,
    foldTimer: null,
    mode: 'hidden', // 'hidden' | 'idle' | 'working' | 'flash'
    pinnedOpen: false,
    tracked: false,
    onStoryPage: false,
    saveId: null,
    lastTurn: null,
    hasState: false,
    stateTurn: null,
    startedAt: 0,
    lastPulseAt: 0,
    workText: '',
    percent: null,
    flashText: '',
    flashKind: 'updated'
  };

  if (typeof document !== 'undefined' && document.querySelectorAll) {
    document.querySelectorAll('.vsd-toast, .vsd-hud').forEach((node) => node.remove());
  }

  function createArchiveIcon() {
    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('class', 'vsd-hud__icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.75');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z']) {
      const p = document.createElementNS(svgNs, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  function ensureElement() {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    if (state.el && state.el.isConnected) return state.el;

    const el = document.createElement('div');
    el.id = V.HUD_ROOT_ID;
    el.className = 'vsd-hud vsd-hud--folded';
    el.title = t('hudTooltip');

    const row = document.createElement('div');
    row.className = 'vsd-hud__row';

    const icon = createArchiveIcon();

    const dot = document.createElement('span');
    dot.className = 'vsd-hud__dot';

    const label = document.createElement('span');
    label.className = 'vsd-hud__label';

    const bar = document.createElement('progress');
    bar.className = 'vsd-progress-bar';
    bar.max = V.PERCENT_FULL;

    row.append(icon, dot, label);
    el.append(row, bar);
    if (V.hudPosition) {
      V.hudPosition.bindDraggable(el, {
        onDropFold: () => {
          state.pinnedOpen = false;
          if (V.hudDrawer) V.hudDrawer.close();
          if (state.mode === 'idle') render();
        },
        onClickToggle: () => {
          if (state.mode !== 'idle' && state.mode !== 'flash') return;
          state.pinnedOpen = !state.pinnedOpen;
          if (state.mode === 'flash' && !state.pinnedOpen) {
            clearTimeout(state.foldTimer);
            state.mode = (state.tracked || state.onStoryPage) ? 'idle' : 'hidden';
          }
          render();
          if (V.hudDrawer) {
            if (state.pinnedOpen) {
              V.hudDrawer.open(state.el, {
                onClose: () => {
                  state.pinnedOpen = false;
                  render();
                }
              });
            } else {
              V.hudDrawer.close();
            }
          }
        }
      });
    }
    (document.documentElement || document.body).appendChild(el);

    state.el = el;
    state.labelEl = label;
    state.barEl = bar;
    return el;
  }

  function formatElapsed(ms) {
    const V = globalThis.VSD;
    const totalSecs = Math.max(0, Math.round(ms / V.MILLISECONDS_PER_SECOND));
    const mins = Math.floor(totalSecs / V.SECONDS_PER_MINUTE);
    const secs = String(totalSecs % V.SECONDS_PER_MINUTE).padStart(2, '0');
    return V.i18n.t('elapsedFormat', mins, secs);
  }

  function describeProgress(payload) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    if (!payload) return { text: t('working'), percent: null };
    switch (payload.phase) {
      case 'opening': return { text: t('progressOpening'), percent: null };
      case 'loadingPage': return { text: t('progressLoadingPage'), percent: null };
      case 'waiting': return { text: t('progressWaiting'), percent: null };
      case 'state': return { text: t('progressState'), percent: null };
      case 'saving': return { text: t('progressSaving'), percent: V.PERCENT_FULL };
      case 'windback': {
        const span = payload.latest - payload.target;
        const pct = span > 0
          ? Math.max(0, Math.min(V.PERCENT_FULL, Math.round(((payload.latest - payload.current) / span) * V.PERCENT_FULL)))
          : V.PERCENT_FULL;
        return { text: t('progressWindback', payload.current, payload.target, pct), percent: pct };
      }
      default:
        return { text: t('working'), percent: null };
    }
  }

  function render() {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    if (V.ext && !V.ext.check()) state.mode = 'hidden';
    if (state.mode === 'hidden') {
      if (state.el) state.el.remove();
      state.el = null;
      state.labelEl = null;
      state.barEl = null;
      return;
    }

    const el = ensureElement();
    el.classList.remove('vsd-hud--folded', 'vsd-hud--selected', 'vsd-hud--untracked', 'vsd-hud--working', 'vsd-hud--updated', 'vsd-hud--error');

    if (state.mode === 'working') {
      el.classList.add('vsd-hud--working');
      const elapsed = formatElapsed(Date.now() - state.startedAt);
      state.labelEl.textContent = t('progressLine', state.workText, elapsed);
      if (state.percent === null) state.barEl.removeAttribute('value');
      else {
        state.barEl.max = V.PERCENT_FULL;
        state.barEl.value = state.percent;
      }
    } else if (state.mode === 'flash') {
      if (state.flashKind === 'error') el.classList.add('vsd-hud--error');
      else if (state.flashKind === 'updated') el.classList.add('vsd-hud--updated');
      state.labelEl.textContent = state.flashText;
    } else {
      const selected = Boolean(state.pinnedOpen);
      el.classList.add(selected ? 'vsd-hud--selected' : 'vsd-hud--folded');
      if (!state.tracked) el.classList.add('vsd-hud--untracked');
      state.labelEl.textContent = t('hudStripeIdle', state.lastTurn, state.tracked && state.hasState);
    }

    if (V.hudPosition && V.hudPosition.hasSavedPosition()) V.hudPosition.applySavedPosition(el);
  }

  function tickWorking() {
    const V = globalThis.VSD;
    if (state.mode !== 'working') return;
    if (Date.now() - state.lastPulseAt > V.HUD_ACTIVE_WATCHDOG_MS) {
      if (V.logger) V.logger.log('warn', 'hud', V.i18n.t('hudWatchdogStopped'));
      stopProgress();
      return;
    }
    render();
  }

  function showProgress(payload) {
    const V = globalThis.VSD;
    clearTimeout(state.foldTimer);
    const now = Date.now();
    if (state.mode !== 'working') {
      state.startedAt = now;
      state.mode = 'working';
      clearInterval(state.ticker);
      state.ticker = setInterval(tickWorking, V.PROGRESS_TICK_MS);
    }
    state.lastPulseAt = now;
    const desc = describeProgress(payload);
    state.workText = desc.text;
    state.percent = desc.percent;
    render();
  }

  function stopProgress() {
    clearInterval(state.ticker);
    state.ticker = null;
    state.percent = null;
    if (state.mode === 'working') {
      state.mode = (state.tracked || state.onStoryPage) ? 'idle' : 'hidden';
      render();
    }
  }

  function scheduleFoldAfterFlash(delayMs) {
    const V = globalThis.VSD;
    clearTimeout(state.foldTimer);
    state.foldTimer = setTimeout(() => {
      if (state.pinnedOpen && V.hudDrawer && V.hudDrawer.isOpen()) return;
      state.mode = (state.tracked || state.onStoryPage) ? 'idle' : 'hidden';
      state.pinnedOpen = false;
      render();
    }, delayMs);
  }

  function showToast(text, isError = false, sticky = false) {
    const V = globalThis.VSD;
    clearInterval(state.ticker);
    state.ticker = null;
    state.mode = 'flash';
    state.flashText = text;
    state.flashKind = isError ? 'error' : 'info';
    render();
    if (!sticky) scheduleFoldAfterFlash(state.tracked && !isError ? V.HUD_FOLD_DELAY_MS : V.TOAST_DURATION_MS);
    return state.el;
  }

  function showSaveUpdate(res, isError = false) {
    const V = globalThis.VSD;
    if (!res) return;
    if (!res.stateOnly && !res.conversationOnly && Number.isFinite(res.lastTurn)) state.lastTurn = res.lastTurn;
    if (res.stateResult) {
      state.hasState = true;
      if (Number.isFinite(res.stateResult.turn)) state.stateTurn = res.stateResult.turn;
    }
    clearInterval(state.ticker);
    state.ticker = null;
    state.mode = 'flash';
    state.flashText = res.stateOnly ? V.i18n.t('stateArchiveSummary', res) : V.i18n.t('hudSaveUpdateLine', res);
    state.flashKind = isError ? 'error' : 'updated';
    render();
    scheduleFoldAfterFlash(V.HUD_FOLD_DELAY_MS);
  }

  function syncTrackedState({ tracked, onStoryPage, saveId, lastTurn, hasState, stateTurn }) {
    state.tracked = Boolean(tracked);
    state.onStoryPage = Boolean(onStoryPage || tracked);
    if (saveId !== undefined && saveId !== state.saveId) {
      state.saveId = saveId;
      state.lastTurn = lastTurn ?? null;
      state.hasState = Boolean(hasState);
      state.stateTurn = stateTurn ?? null;
    } else {
      if (lastTurn !== undefined && lastTurn !== null) state.lastTurn = lastTurn;
      if (hasState !== undefined) state.hasState = Boolean(hasState);
      if (stateTurn !== undefined && stateTurn !== null) state.stateTurn = stateTurn;
    }
    if (state.mode === 'working' || state.mode === 'flash') return;
    state.mode = (state.tracked || state.onStoryPage) ? 'idle' : 'hidden';
    render();
  }

  function teardownOrphan() {
    const V = globalThis.VSD;
    clearInterval(state.ticker);
    clearTimeout(state.foldTimer);
    state.ticker = null;
    state.pinnedOpen = false;
    state.mode = 'hidden';
    if (V.hudDrawer) V.hudDrawer.close();
    render();
  }

  globalThis.VSD = globalThis.VSD || {};
  if (globalThis.VSD.ext) globalThis.VSD.ext.onLost(teardownOrphan);
  globalThis.VSD.toastProgress = {
    showToast,
    showProgress,
    stopProgress,
    showSaveUpdate,
    syncTrackedState,
    describeProgress,
    formatElapsed
  };
})();
