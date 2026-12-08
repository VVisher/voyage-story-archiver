// Live Voyage CSS token harvester (ISOLATED world, zero inline styles).
// Samples `voyage.io` computed typography and smoked-glass pill tokens via Constructable CSSStyleSheet.
(() => {
  'use strict';

  const SVG_TRANSPARENT = 'rgba(0, 0, 0, 0)';
  let themeSheet = null;
  let fallbackStyleEl = null;

  function ensureThemeSheet() {
    if (themeSheet || fallbackStyleEl || typeof document === 'undefined') return;
    if (typeof CSSStyleSheet !== 'undefined' && document.adoptedStyleSheets !== undefined && document.adoptedStyleSheets !== null) {
      try {
        const sheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        themeSheet = sheet;
        return;
      } catch (_) { /* non-browser VM mock fallback */ }
    }
    const tag = document.createElement('style');
    tag.id = 'vsd-voyage-theme-vars';
    (document.head || document.documentElement).appendChild(tag);
    fallbackStyleEl = tag;
  }

  function isOpaqueOrTranslucentColor(val) {
    return Boolean(val) && val !== 'transparent' && val !== SVG_TRANSPARENT;
  }

  function parseRgbSum(val) {
    const m = String(val || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    return m ? Number(m[1]) + Number(m[2]) + Number(m[3]) : null;
  }

  function isUnselectedPill(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    return el.getAttribute('aria-pressed') !== 'true'
      && el.getAttribute('aria-expanded') !== 'true'
      && el.getAttribute('data-state') !== 'open'
      && el.getAttribute('data-state') !== 'active';
  }

  function applyTokensRule(tokens) {
    const V = globalThis.VSD;
    const decls = [];
    if (tokens.fontFamily) decls.push(`--vsd-font-sans: ${tokens.fontFamily};`);
    if (tokens.pillBg) decls.push(`--vsd-pill-bg: ${tokens.pillBg};`);
    if (tokens.pillBorder) decls.push(`--vsd-pill-border: ${tokens.pillBorder};`);
    if (tokens.pillFg) decls.push(`--vsd-pill-fg: ${tokens.pillFg};`);
    if (decls.length === 0) return;

    ensureThemeSheet();
    const rule = `#${V.HUD_ROOT_ID} { ${decls.join(' ')} }`;
    if (themeSheet) themeSheet.replaceSync(rule);
    else if (fallbackStyleEl) fallbackStyleEl.textContent = rule;
  }

  function sampleVoyageTokens() {
    const V = globalThis.VSD;
    if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return null;

    const pillCandidates = [...document.querySelectorAll(V.UI_SELECTORS.VOYAGE_HUD_PILL)];
    for (const btn of document.querySelectorAll('button')) {
      if (/^Settings$/i.test((btn.textContent || '').trim()) && !pillCandidates.includes(btn)) {
        pillCandidates.push(btn);
      }
    }
    const bodyEl = document.body;
    const bodyCs = bodyEl ? getComputedStyle(bodyEl) : null;
    const firstCs = pillCandidates.length > 0 ? getComputedStyle(pillCandidates[0]) : null;

    const tokens = {};
    const fontFamily = (firstCs && firstCs.fontFamily) || (bodyCs && bodyCs.fontFamily);
    if (fontFamily) tokens.fontFamily = fontFamily;

    for (const pillEl of pillCandidates) {
      const cs = getComputedStyle(pillEl);
      const bg = cs.backgroundColor;
      const rgbSum = parseRgbSum(bg);
      if (!isOpaqueOrTranslucentColor(bg) || rgbSum === null) continue;

      if (isUnselectedPill(pillEl) && rgbSum <= V.DARK_PILL_MAX_RGB_SUM && !tokens.pillBg) {
        tokens.pillBg = bg;
        if (isOpaqueOrTranslucentColor(cs.borderTopColor || cs.borderColor)) {
          tokens.pillBorder = cs.borderTopColor || cs.borderColor;
        }
        const fgSum = parseRgbSum(cs.color);
        if (isOpaqueOrTranslucentColor(cs.color) && (fgSum === null || fgSum > V.DARK_PILL_MAX_RGB_SUM)) {
          tokens.pillFg = cs.color;
        }
      }
    }

    if (Object.keys(tokens).length === 0) return null;
    tokens.updatedAt = Date.now();
    applyTokensRule(tokens);

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ [V.THEME_TOKENS_KEY]: tokens }).catch(() => {});
    }
    return tokens;
  }

  function start() {
    const V = globalThis.VSD;
    const run = () => { sampleVoyageTokens(); };
    if (typeof document !== 'undefined' && document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', run, { once: true });
    } else {
      run();
    }
    setTimeout(run, V.THEME_RESAMPLE_DELAY_MS);
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.voyageThemeSync = { start, sampleVoyageTokens };
})();
