// Cross-context logger helper (safe in popup, content script, service worker, and Node tests).
(() => {
  'use strict';

  function log(level, source, text) {
    const V = globalThis.VSD;
    const entry = { t: Date.now(), level, source, text: String(text) };
    try {
      if (typeof V.appendLog === 'function') {
        V.appendLog(entry);
      } else if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ action: V.ACTION_LOG, entry }, () => void chrome.runtime.lastError);
      }
    } catch (_) {
      /* safe no-op in MAIN world or Node tests */
    }
  }

  function formatEntry(entry) {
    const V = globalThis.VSD;
    const time = new Date(entry.t).toTimeString().slice(0, V.TIME_HHMMSS_CHARS);
    const lvl = String(entry.level).toUpperCase().padEnd(V.LOG_LEVEL_PAD_CHARS);
    return `${time} ${lvl} [${entry.source}] ${entry.text}`;
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.logger = { log, formatEntry };
})();
