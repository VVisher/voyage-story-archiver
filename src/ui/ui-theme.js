// Shared Frontend Theme & Typography Sync (`voyage` OG slate default vs. optional `ember` warm eye-comfort).
(() => {
  'use strict';

  function applyUiTheme(themeName) {
    const V = globalThis.VSD;
    const resolved = themeName === V.UI_THEME_EMBER ? V.UI_THEME_EMBER : V.UI_THEME_VOYAGE;
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.theme = resolved;
    }
    return resolved;
  }

  function updateToggleButton(btn, themeName) {
    const V = globalThis.VSD;
    if (!btn) return;
    const isEmber = themeName === V.UI_THEME_EMBER;
    btn.textContent = V.i18n.t(isEmber ? 'themeToggleEmber' : 'themeToggleVoyage');
    btn.title = V.i18n.t('themeToggleTooltip');
    btn.classList.toggle('theme-btn--ember', isEmber);
  }

  function init(toggleBtn = null) {
    const V = globalThis.VSD;
    applyUiTheme(V.UI_THEME_VOYAGE);
    if (toggleBtn) updateToggleButton(toggleBtn, V.UI_THEME_VOYAGE);
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;

    chrome.storage.local.get([V.THEME_TOKENS_KEY, V.SETTINGS_KEY]).then((res) => {
      const font = res && res[V.THEME_TOKENS_KEY] && res[V.THEME_TOKENS_KEY].fontFamily;
      if (font && document.adoptedStyleSheets !== undefined) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(`:root { --v-font-sans: ${font}; }`);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      const settings = (res && res[V.SETTINGS_KEY]) || {};
      const theme = applyUiTheme(settings.uiTheme);
      if (toggleBtn) updateToggleButton(toggleBtn, theme);
    }).catch(() => {});

    if (toggleBtn) {
      toggleBtn.addEventListener('click', async () => {
        const cur = document.documentElement.dataset.theme;
        const next = cur === V.UI_THEME_EMBER ? V.UI_THEME_VOYAGE : V.UI_THEME_EMBER;
        applyUiTheme(next);
        updateToggleButton(toggleBtn, next);
        const stored = (await chrome.storage.local.get(V.SETTINGS_KEY))[V.SETTINGS_KEY] || {};
        stored.uiTheme = next;
        await chrome.storage.local.set({ [V.SETTINGS_KEY]: stored });
      });
    }
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.uiTheme = { init, applyUiTheme, updateToggleButton };
})();
