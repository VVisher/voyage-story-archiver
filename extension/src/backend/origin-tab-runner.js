// Backend Origin Tab Runner: asks the tab the player has open on a save to do a worker's job in place, so no second
// session of the room opens (Voyage cuts the played tab off from its replies while one runs). A null result tells the
// caller to fall back to the minimized worker window.
(() => {
  'use strict';

  function saveIdOf(url) {
    try {
      return new URL(url).searchParams.get('saveId');
    } catch (_) {
      return null;
    }
  }

  /** The origin tab's id when it is a live Voyage tab on the job's save and not a worker tab; otherwise null. */
  async function usableOriginTab(originTabId, saveId) {
    const V = globalThis.VSD;
    if (originTabId === undefined || originTabId === null || !saveId) return null;
    let tab;
    try {
      tab = await chrome.tabs.get(originTabId);
    } catch (_) {
      return null;
    }
    const url = String((tab && tab.url) || '');
    if (!V.VOYAGE_URL_RE.test(url) || url.includes(V.WORKER_HASH_FLAG) || saveIdOf(url) !== String(saveId)) return null;
    return tab.id;
  }

  /** Sends `action` with delivery 'origin' and resolves the tab's `readyAction` message, or null when the tab gives no
   *  answer, is busy with its own save, reports an error, is closed, or runs past `timeoutMs`. */
  function ask(tabId, action, readyAction, payload, timeoutMs) {
    const V = globalThis.VSD;
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => finish(null, 'no answer before the deadline'), timeoutMs);
      function onMessage(message, sender) {
        if (message && message.action === readyAction && sender.tab && sender.tab.id === tabId) {
          finish(message.error ? null : message, message.error);
        }
      }
      function onRemoved(removedTabId) {
        if (removedTabId === tabId) finish(null, 'the tab was closed');
      }
      function finish(value, why) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        chrome.runtime.onMessage.removeListener(onMessage);
        chrome.tabs.onRemoved.removeListener(onRemoved);
        if (!value) V.logger.log('info', 'origin-tab', `tab ${tabId} did not finish ${action} (${why}); a minimized window takes it`);
        resolve(value);
      }
      chrome.runtime.onMessage.addListener(onMessage);
      chrome.tabs.onRemoved.addListener(onRemoved);
      chrome.tabs.sendMessage(tabId, { action, ...payload, delivery: 'origin' }, (reply) => {
        if (chrome.runtime.lastError) return finish(null, chrome.runtime.lastError.message);
        if (!reply || !reply.started) finish(null, 'busy with its own save');
      });
    });
  }

  /** Runs a worker job in the job's origin tab when it can take it; null when the window must. */
  async function run(originTabId, saveId, action, readyAction, payload) {
    const V = globalThis.VSD;
    const tabId = await usableOriginTab(originTabId, saveId);
    if (tabId === null) return null;
    V.logger.log('info', 'origin-tab', `asking tab ${tabId} (save #${saveId}) to ${action} in place`);
    return ask(tabId, action, readyAction, payload, V.EXPORT_TIMEOUT_MS);
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.originTabRunner = { usableOriginTab, ask, run };
})();
