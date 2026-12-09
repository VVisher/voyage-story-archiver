// Backend Tab Reviver: when the extension is installed or updated, every open Voyage tab gets the page scripts again.
// Chromium runs manifest content scripts only when a page loads, and the copy left from before an update takes its
// pill down once its extension context is gone, so without this an open tab has no archiver until F5.
(() => {
  'use strict';

  function answers(tabId) {
    const V = globalThis.VSD;
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, { action: V.ACTION_PING }, (reply) => resolve(!chrome.runtime.lastError && Boolean(reply)));
    });
  }

  /** Attach the page scripts to each open Voyage tab (worker windows aside) where no live copy answers a ping. */
  async function reviveOpenTabs(reason) {
    const V = globalThis.VSD;
    const tabs = await chrome.tabs.query({ url: V.VOYAGE_URL_PATTERNS });
    for (const tab of tabs) {
      if (String(tab.url || '').includes(V.WORKER_HASH_FLAG) || await answers(tab.id)) continue;
      try {
        await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: V.INJECT_CSS_FILES });
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: V.INJECT_MAIN_FILES, world: 'MAIN' });
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: V.INJECT_ISOLATED_FILES });
        V.logger.log('info', 'background', `tab ${tab.id}: archiver attached again after the extension's ${reason}`);
      } catch (error) {
        V.logger.log('warn', 'background', `tab ${tab.id}: could not attach after the extension's ${reason}: ${error.message}`);
      }
    }
  }

  chrome.runtime.onInstalled.addListener((details) => {
    reviveOpenTabs(details.reason).catch(() => {});
  });

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.tabReviver = { reviveOpenTabs };
})();
