// GPU-composited 60/120fps draggable HUD positioner & coordinate persistence (zero inline styles).
// Fixes `ObservableArray` `document.adoptedStyleSheets` check, scopes `translate3d` strictly to `#vsd-hud-root`
// (0 host-page style invalidations, 0 CSP blocks, 0 layout reflows during drag), and persists exact drop coords.
(() => {
  'use strict';

  const posState = {
    savedPos: null,
    posSheet: null,
    fallbackStyleEl: null,
    boundEl: null,
    isDragging: false,
    liveLeft: null,
    liveTop: null,
    rafId: null
  };

  function ensurePositionSheet() {
    if (posState.posSheet || posState.fallbackStyleEl || typeof document === 'undefined') return;
    // Note: Chromium `document.adoptedStyleSheets` is an ObservableArray (`Array.isArray` is false!).
    if (typeof CSSStyleSheet !== 'undefined' && document.adoptedStyleSheets !== undefined && document.adoptedStyleSheets !== null) {
      try {
        const sheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        posState.posSheet = sheet;
        return;
      } catch (_) { /* fall back only in non-browser VM mocks */ }
    }
    const tag = document.createElement('style');
    tag.id = 'vsd-hud-pos-vars';
    (document.head || document.documentElement).appendChild(tag);
    posState.fallbackStyleEl = tag;
  }

  function commitTransformRule(leftPx, topPx) {
    const V = globalThis.VSD;
    ensurePositionSheet();
    const x = Math.round(leftPx);
    const y = Math.round(topPx);
    const rule = `#${V.HUD_ROOT_ID}.vsd-hud--positioned { left: 0 !important; top: 0 !important; right: auto !important; bottom: auto !important; transform: translate3d(${x}px, ${y}px, 0) !important; }`;
    if (posState.posSheet) posState.posSheet.replaceSync(rule);
    else if (posState.fallbackStyleEl) posState.fallbackStyleEl.textContent = rule;
  }

  function clampWithSize(rawLeft, rawTop, boxW, boxH) {
    const V = globalThis.VSD;
    const margin = V.HUD_EDGE_MARGIN_PX;
    const vw = (typeof window !== 'undefined' && window.innerWidth) || V.HUD_FALLBACK_VIEWPORT_W_PX;
    const vh = (typeof window !== 'undefined' && window.innerHeight) || V.HUD_FALLBACK_VIEWPORT_H_PX;
    const w = Math.max(V.HUD_MIN_WIDTH_PX, boxW || V.HUD_DEFAULT_WIDTH_PX);
    const h = Math.max(V.HUD_MIN_HEIGHT_PX, boxH || V.HUD_DEFAULT_HEIGHT_PX);
    return {
      left: Math.max(margin, Math.min(vw - w - margin, rawLeft)),
      top: Math.max(margin, Math.min(vh - h - margin, rawTop))
    };
  }

  function storyColumnRect() {
    const V = globalThis.VSD;
    const col = typeof document !== 'undefined' ? document.querySelector(V.SCROLL_VIEW_SELECTOR) : null;
    const rect = col ? col.getBoundingClientRect() : null;
    return rect && rect.width > 0 ? { left: rect.left, width: rect.width } : null;
  }

  /** Where a dropped pill sits in the story column: its centre as a share of the column's width; null outside it. */
  function columnShareOf(left, width, colRect) {
    if (!colRect || !(colRect.width > 0)) return null;
    const centre = left + width / 2;
    if (centre < colRect.left || centre > colRect.left + colRect.width) return null;
    return (centre - colRect.left) / colRect.width;
  }

  /** The pill's left edge for a saved share of the column, in the column as it is now. */
  function leftFromShare(share, width, colRect) {
    return colRect.left + share * colRect.width - width / 2;
  }

  function applySavedPosition(el) {
    const V = globalThis.VSD;
    if (posState.isDragging) return;
    const target = el || posState.boundEl;
    if (!target || !posState.savedPos) return;
    if (!Number.isFinite(posState.savedPos.left) || !Number.isFinite(posState.savedPos.top)) return;
    const rect = target.getBoundingClientRect();
    const col = Number.isFinite(posState.savedPos.colShare) ? storyColumnRect() : null;
    const left = col ? leftFromShare(posState.savedPos.colShare, rect.width || V.HUD_DEFAULT_WIDTH_PX, col) : posState.savedPos.left;
    const clamped = clampWithSize(left, posState.savedPos.top, rect.width, rect.height);
    posState.liveLeft = clamped.left;
    posState.liveTop = clamped.top;
    commitTransformRule(clamped.left, clamped.top);
    target.classList.add('vsd-hud--positioned');
  }

  function persistPosition(left, top, width) {
    const V = globalThis.VSD;
    const colShare = columnShareOf(left, width, storyColumnRect());
    const clean = { left: Math.round(left), top: Math.round(top), colShare, updatedAt: Date.now() };
    posState.savedPos = clean;
    posState.liveLeft = clean.left;
    posState.liveTop = clean.top;
    V.ext.storageSet({ [V.HUD_POS_KEY]: clean });
  }

  function bindDraggable(el, { onDropFold, onClickToggle }) {
    const V = globalThis.VSD;
    posState.boundEl = el;
    let activePointerId = null;
    let startClientX = 0;
    let startClientY = 0;
    let originLeft = 0;
    let originTop = 0;
    let cachedW = V.HUD_DEFAULT_WIDTH_PX;
    let cachedH = V.HUD_DEFAULT_HEIGHT_PX;
    let pendingLeft = 0;
    let pendingTop = 0;
    let movedPastThreshold = false;

    const flushRaf = () => {
      posState.rafId = null;
      if (!posState.isDragging) return;
      commitTransformRule(pendingLeft, pendingTop);
      posState.liveLeft = pendingLeft;
      posState.liveTop = pendingTop;
    };

    const onWindowMove = (e) => {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      const dx = e.clientX - startClientX;
      const dy = e.clientY - startClientY;
      if (!movedPastThreshold && Math.hypot(dx, dy) >= V.HUD_DRAG_THRESHOLD_PX) {
        movedPastThreshold = true;
        posState.isDragging = true;
        commitTransformRule(originLeft, originTop);
        el.classList.add('vsd-hud--dragging', 'vsd-hud--positioned');
      }
      if (!movedPastThreshold) return;
      e.preventDefault();
      const clamped = clampWithSize(originLeft + dx, originTop + dy, cachedW, cachedH);
      pendingLeft = clamped.left;
      pendingTop = clamped.top;
      if (posState.rafId === null) {
        posState.rafId = window.requestAnimationFrame(flushRaf);
      }
    };

    const detachWindowListeners = () => {
      window.removeEventListener('pointermove', onWindowMove, true);
      window.removeEventListener('pointerup', onWindowUp, true);
      window.removeEventListener('pointercancel', onWindowUp, true);
    };

    function onWindowUp(e) {
      if (activePointerId === null || e.pointerId !== activePointerId) return;
      detachWindowListeners();
      if (posState.rafId !== null) {
        window.cancelAnimationFrame(posState.rafId);
        posState.rafId = null;
      }
      if (el.releasePointerCapture) {
        try { el.releasePointerCapture(activePointerId); } catch (_) { /* ignore */ }
      }
      activePointerId = null;
      el.classList.remove('vsd-hud--dragging');

      if (movedPastThreshold) {
        posState.isDragging = false;
        commitTransformRule(pendingLeft, pendingTop);
        persistPosition(pendingLeft, pendingTop, cachedW);
        if (onDropFold) onDropFold();
      } else {
        posState.isDragging = false;
        if (onClickToggle) onClickToggle();
      }
      movedPastThreshold = false;
    }

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      // Measure element bounds ONCE on pointerdown — zero layout reads during pointermove!
      const rect = el.getBoundingClientRect();
      activePointerId = e.pointerId;
      startClientX = e.clientX;
      startClientY = e.clientY;
      cachedW = rect.width || V.HUD_DEFAULT_WIDTH_PX;
      cachedH = rect.height || V.HUD_DEFAULT_HEIGHT_PX;
      originLeft = posState.savedPos && Number.isFinite(posState.savedPos.left) ? posState.savedPos.left : rect.left;
      originTop = posState.savedPos && Number.isFinite(posState.savedPos.top) ? posState.savedPos.top : rect.top;
      pendingLeft = originLeft;
      pendingTop = originTop;
      movedPastThreshold = false;
      if (el.setPointerCapture) {
        try { el.setPointerCapture(activePointerId); } catch (_) { /* ignore */ }
      }
      window.addEventListener('pointermove', onWindowMove, true);
      window.addEventListener('pointerup', onWindowUp, true);
      window.addEventListener('pointercancel', onWindowUp, true);
    });

    applySavedPosition(el);
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    const posKey = (globalThis.VSD && globalThis.VSD.HUD_POS_KEY) || 'vsdHudPosition';
    globalThis.VSD.ext.storageGet(posKey).then((res) => {
      if (res && res[posKey] && Number.isFinite(res[posKey].left) && Number.isFinite(res[posKey].top)) {
        posState.savedPos = res[posKey];
        applySavedPosition();
      }
    }).catch(() => {});
    chrome.storage.onChanged.addListener((changes) => {
      const k = (globalThis.VSD && globalThis.VSD.HUD_POS_KEY) || 'vsdHudPosition';
      if (!posState.isDragging && changes[k] && changes[k].newValue) {
        posState.savedPos = changes[k].newValue;
        applySavedPosition();
      }
    });
  }
  /**
   * A sidebar slides the story column without resizing the window: a pill kept in the column moves with it frame by
   * frame while it moves, and stops reading the column once it has stood still for HUD_COLUMN_SETTLE_MS. A click or a
   * layout transition starting wakes the follower before the column moves; the slow check catches any other mover.
   */
  function watchColumn() {
    const V = globalThis.VSD;
    const followsColumn = () => !posState.isDragging && posState.savedPos && Number.isFinite(posState.savedPos.colShare);
    const columnKey = () => {
      const col = storyColumnRect();
      return col ? `${Math.round(col.left)}:${Math.round(col.width)}` : '';
    };
    let last = '';
    let frame = null;
    let stillSince = 0;
    const step = (now) => {
      frame = null;
      if (!followsColumn()) return;
      const key = columnKey();
      if (key !== last) {
        last = key;
        stillSince = now;
        applySavedPosition();
      }
      if (now - stillSince < V.HUD_COLUMN_SETTLE_MS) frame = window.requestAnimationFrame(step);
    };
    const follow = () => {
      if (!followsColumn()) return;
      stillSince = performance.now();
      if (frame === null) frame = window.requestAnimationFrame(step);
    };
    // colour, opacity and shadow transitions (hover effects) never move the column
    const onTransition = (e) => { if (!V.HUD_PAINT_ONLY_TRANSITION_RE.test(e.propertyName || '')) follow(); };
    const timer = setInterval(() => {
      if (frame === null && followsColumn() && columnKey() !== last) follow();
    }, V.HUD_COLUMN_POLL_MS);
    window.addEventListener('pointerdown', follow, true);
    document.addEventListener('transitionrun', onTransition, true);
    if (V.ext && V.ext.onLost) {
      V.ext.onLost(() => {
        clearInterval(timer);
        window.removeEventListener('pointerdown', follow, true);
        document.removeEventListener('transitionrun', onTransition, true);
        if (frame !== null) window.cancelAnimationFrame(frame);
      });
    }
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('resize', () => applySavedPosition());
    if (typeof document !== 'undefined') watchColumn();
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.hudPosition = {
    bindDraggable,
    applySavedPosition,
    columnShareOf,
    leftFromShare,
    hasSavedPosition: () => Boolean(posState.savedPos),
    isDragging: () => posState.isDragging
  };
})();
