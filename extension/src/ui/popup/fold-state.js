// Shared fold/collapse state persistence for Quicksave cards and Catalogue story/stats sections.
(() => {
  'use strict';

  let foldMap = {};
  let loaded = false;

  async function loadFoldMap() {
    const V = globalThis.VSD;
    if (loaded) return foldMap;
    loaded = true;
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const res = await chrome.storage.local.get(V.FOLD_STATE_KEY);
        if (res && res[V.FOLD_STATE_KEY] && typeof res[V.FOLD_STATE_KEY] === 'object') {
          foldMap = { ...res[V.FOLD_STATE_KEY] };
        }
      }
    } catch (_) { /* ignore in tests */ }
    return foldMap;
  }

  function isCollapsed(key) {
    return Boolean(key && foldMap[key]);
  }

  function persist() {
    const V = globalThis.VSD;
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ [V.FOLD_STATE_KEY]: foldMap }).catch(() => {});
    }
  }

  function applyState(containerEl, btnEl, collapsedCls, key) {
    const collapsed = isCollapsed(key);
    containerEl.classList.toggle(collapsedCls, collapsed);
    if (btnEl) btnEl.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  }

  function bindFold(containerEl, btnEl, key, collapsedCls = 'card--collapsed') {
    if (!containerEl || !btnEl || !key) return;
    applyState(containerEl, btnEl, collapsedCls, key);
    btnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      foldMap[key] = !isCollapsed(key);
      if (!foldMap[key]) delete foldMap[key];
      applyState(containerEl, btnEl, collapsedCls, key);
      persist();
    });
  }

  async function initQuicksaveFolds(root = document) {
    await loadFoldMap();
    root.querySelectorAll('[data-fold-key]').forEach((btn) => {
      const card = btn.closest('.card');
      if (card) bindFold(card, btn, btn.getAttribute('data-fold-key'), 'card--collapsed');
    });
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.foldState = { loadFoldMap, isCollapsed, bindFold, initQuicksaveFolds };
})();
