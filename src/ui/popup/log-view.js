// Frontend Log Tab renderer & clipboard helper (structured aligned columns).
(() => {
  'use strict';

  async function readEntries() {
    const V = globalThis.VSD;
    return (await chrome.storage.local.get(V.LOG_KEY))[V.LOG_KEY] || [];
  }

  async function render(viewEl, countEl = null) {
    const V = globalThis.VSD;
    const entries = await readEntries();
    if (countEl) countEl.textContent = V.i18n.t('logCountLabel', entries.length);
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'hint';
      empty.textContent = V.i18n.t('logEmpty');
      viewEl.replaceChildren(empty);
      return;
    }
    viewEl.replaceChildren(...entries.map((entry) => {
      const row = document.createElement('div');
      row.className = `log-line log-line--${entry.level}`;

      const ts = document.createElement('span');
      ts.className = 'log-ts';
      ts.textContent = new Date(entry.t).toTimeString().slice(0, V.TIME_HHMMSS_CHARS);

      const src = document.createElement('span');
      src.className = 'log-src';
      src.textContent = `[${entry.source}]`;

      const msg = document.createElement('span');
      msg.className = 'log-msg';
      msg.textContent = entry.text;

      row.append(ts, src, msg);
      return row;
    }));
    viewEl.scrollTop = viewEl.scrollHeight;
  }

  async function copyToClipboard() {
    const V = globalThis.VSD;
    const entries = await readEntries();
    await navigator.clipboard.writeText(entries.map(V.logger.formatEntry).join('\n'));
  }

  async function clearAll() {
    const V = globalThis.VSD;
    await chrome.storage.local.set({ [V.LOG_KEY]: [] });
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.logView = { render, copyToClipboard, clearAll };
})();
