// In-page unfoldable drawer panel hosting the full 4-tab popup UI anchored cleanly to the HUD pill.
(() => {
  'use strict';

  const drawerState = {
    el: null,
    frameEl: null,
    sheet: null,
    fallbackStyleEl: null,
    isOpen: false,
    onCloseCb: null
  };

  function ensureDrawerSheet() {
    if (drawerState.sheet || drawerState.fallbackStyleEl || typeof document === 'undefined') return;
    if (typeof CSSStyleSheet !== 'undefined' && document.adoptedStyleSheets !== undefined && document.adoptedStyleSheets !== null) {
      try {
        const sheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        drawerState.sheet = sheet;
        return;
      } catch (_) { /* fall back in VM */ }
    }
    const tag = document.createElement('style');
    tag.id = 'vsd-hud-drawer-vars';
    (document.head || document.documentElement).appendChild(tag);
    drawerState.fallbackStyleEl = tag;
  }

  function computePanelRect(pillRect, vw, vh) {
    const V = globalThis.VSD;
    const margin = V.HUD_EDGE_MARGIN_PX;
    const gap = V.HUD_DRAWER_GAP_PX;
    const width = Math.min(V.HUD_DRAWER_WIDTH_PX, Math.max(V.HUD_MIN_WIDTH_PX * 3, vw - margin * 2));
    const height = Math.min(V.HUD_DRAWER_MAX_HEIGHT_PX, Math.max(V.HUD_MIN_HEIGHT_PX * 6, vh - margin * 2));

    let left = pillRect ? (pillRect.right - width) : (vw - width - margin);
    left = Math.max(margin, Math.min(vw - width - margin, left));

    let top = vh - height - margin;
    if (pillRect) {
      const belowTop = pillRect.bottom + gap;
      const aboveTop = pillRect.top - gap - height;
      if (belowTop + height <= vh - margin) top = belowTop;
      else if (aboveTop >= margin) top = aboveTop;
      else top = Math.max(margin, Math.min(vh - height - margin, belowTop));
    }
    return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
  }

  function applyDrawerRect(rect) {
    const V = globalThis.VSD;
    ensureDrawerSheet();
    const rule = `#${V.HUD_DRAWER_ID} { left: ${rect.left}px; top: ${rect.top}px; width: ${rect.width}px; height: ${rect.height}px; }`;
    if (drawerState.sheet) drawerState.sheet.replaceSync(rule);
    else if (drawerState.fallbackStyleEl) drawerState.fallbackStyleEl.textContent = rule;
  }

  function buildPopupUrl() {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
      return chrome.runtime.getURL('src/ui/popup/popup.html?embedded=1');
    }
    return 'src/ui/popup/popup.html?embedded=1';
  }

  function onDocPointerDown(e) {
    const V = globalThis.VSD;
    if (!drawerState.isOpen) return;
    const target = e.target;
    const pillEl = document.getElementById(V.HUD_ROOT_ID);
    if (drawerState.el && drawerState.el.contains(target)) return;
    if (pillEl && pillEl.contains(target)) return;
    close();
  }

  function onWindowKeyDown(e) {
    if (drawerState.isOpen && e.key === 'Escape') close();
  }

  function open(pillEl, { onClose } = {}) {
    const V = globalThis.VSD;
    if (typeof document === 'undefined') return;
    drawerState.onCloseCb = onClose || null;
    if (!drawerState.el || !drawerState.el.isConnected) {
      const panel = document.createElement('div');
      panel.id = V.HUD_DRAWER_ID;
      panel.className = 'vsd-hud-drawer';

      const frame = document.createElement('iframe');
      frame.className = 'vsd-hud-drawer__frame';
      frame.title = V.i18n.t('hudDrawerTitle');
      frame.src = buildPopupUrl();
      panel.appendChild(frame);
      (document.documentElement || document.body).appendChild(panel);
      drawerState.el = panel;
      drawerState.frameEl = frame;
    } else if (drawerState.frameEl) {
      drawerState.frameEl.src = buildPopupUrl();
    }

    const vw = window.innerWidth || V.HUD_FALLBACK_VIEWPORT_W_PX;
    const vh = window.innerHeight || V.HUD_FALLBACK_VIEWPORT_H_PX;
    const pillRect = pillEl && pillEl.getBoundingClientRect ? pillEl.getBoundingClientRect() : null;
    applyDrawerRect(computePanelRect(pillRect, vw, vh));
    drawerState.el.classList.add('vsd-hud-drawer--open');

    if (!drawerState.isOpen) {
      drawerState.isOpen = true;
      document.addEventListener('pointerdown', onDocPointerDown, true);
      window.addEventListener('keydown', onWindowKeyDown, true);
    }
  }

  function close() {
    if (!drawerState.isOpen) return;
    drawerState.isOpen = false;
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    window.removeEventListener('keydown', onWindowKeyDown, true);
    if (drawerState.el) drawerState.el.classList.remove('vsd-hud-drawer--open');
    if (drawerState.onCloseCb) {
      const cb = drawerState.onCloseCb;
      drawerState.onCloseCb = null;
      cb();
    }
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.hudDrawer = { open, close, isOpen: () => drawerState.isOpen, computePanelRect };
})();
