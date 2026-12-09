// Extension-context guard for page-side scripts. After the extension is reloaded or updated, the copy left running in
// an open tab loses chrome.* and every call throws "Extension context invalidated". These helpers turn that into a quiet
// no-op and run the onLost handlers once, so the orphaned copy takes its UI down instead of throwing.
(() => {
  'use strict';

  const lostHandlers = [];
  let lost = false;
  let watchTimer = null;

  function alive() {
    try {
      return typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function markLost() {
    if (lost) return;
    lost = true;
    clearInterval(watchTimer);
    for (const fn of lostHandlers.splice(0)) {
      try { fn(); } catch (_) { /* teardown is best effort on a dead context */ }
    }
  }

  function check() {
    if (!lost && !alive()) markLost();
    return !lost;
  }

  function onLost(fn) {
    if (lost) {
      try { fn(); } catch (_) { /* teardown is best effort on a dead context */ }
      return;
    }
    lostHandlers.push(fn);
  }

  function noteFailure(error) {
    if (!alive() || /context invalidated/i.test(String((error && error.message) || error))) markLost();
  }

  function send(message) {
    if (!check()) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (reply) => resolve(chrome.runtime.lastError ? null : reply));
      } catch (error) {
        noteFailure(error);
        resolve(null);
      }
    });
  }

  async function storageGet(keys) {
    if (!check()) return {};
    try {
      return (await chrome.storage.local.get(keys)) || {};
    } catch (error) {
      noteFailure(error);
      return {};
    }
  }

  async function storageSet(items) {
    if (!check()) return;
    try {
      await chrome.storage.local.set(items);
    } catch (error) {
      noteFailure(error);
    }
  }

  /** Poll for a lost context so an idle orphaned tab cleans up even when nothing calls chrome.*. */
  function watch(intervalMs) {
    if (watchTimer || lost) return;
    watchTimer = setInterval(check, intervalMs);
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.ext = { alive, check, onLost, send, storageGet, storageSet, watch };
})();
