// Frontend Tab Scanner: discovers open voyage.io tabs, attaches content scripts if needed, and returns lock descriptors.
(() => {
  'use strict';

  function sendTab(tabId, message) {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (response) => resolve(chrome.runtime.lastError ? null : response));
    });
  }

  async function injectIntoTab(tabId) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    if (!chrome.scripting) return t('needsReload');
    try {
      await chrome.scripting.insertCSS({ target: { tabId }, files: V.INJECT_CSS_FILES });
      await chrome.scripting.executeScript({ target: { tabId }, files: V.INJECT_MAIN_FILES, world: 'MAIN' });
      await chrome.scripting.executeScript({ target: { tabId }, files: V.INJECT_ISOLATED_FILES });
      return null;
    } catch (error) {
      return String(error.message || error);
    }
  }

  async function ensureAttached(tabId) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    if (await sendTab(tabId, { action: V.ACTION_PING })) return null;
    V.logger.log('info', 'popup', `tab ${tabId}: no content script answered, injecting`);
    const error = await injectIntoTab(tabId);
    if (error) return error;
    return (await sendTab(tabId, { action: V.ACTION_PING })) ? null : t('notVoyagePage');
  }

  async function describeTab(tab) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const log = (lvl, txt) => V.logger.log(lvl, 'popup', txt);
    const title = tab.title || tab.url;
    log('info', `tab ${tab.id}: ${tab.url}`);
    const attachError = await ensureAttached(tab.id);
    if (attachError) {
      log('error', `tab ${tab.id}: cannot attach: ${attachError}`);
      return { tabId: tab.id, state: 'unattached', title, reason: attachError };
    }
    const info = await sendTab(tab.id, { action: V.ACTION_STATUS });
    if (!info || info.version !== V.VERSION) {
      log('warn', `tab ${tab.id}: version mismatch (got ${info ? info.version : 'none'}); reload tab`);
      return { tabId: tab.id, state: 'stale', title };
    }
    if (info.kind === 'other' || !info.lockKey) {
      log('info', `tab ${tab.id}: non-story Voyage route (${info.kind})`);
      return { tabId: tab.id, state: 'other', title };
    }
    const label = t('sessionLabel', info);
    log('info', `tab ${tab.id}: "${label}" lock=${info.lockKey}`);
    return {
      tabId: tab.id,
      windowId: tab.windowId,
      url: tab.url || null,
      state: 'ok',
      saveId: info.saveId || null,
      character: info.character || null,
      scene: info.scene || null,
      latestTurn: info.latestTurn ?? null,
      activeConversation: info.activeConversation || null,
      lockKey: info.lockKey,
      pageUuid: info.pageUuid,
      title,
      label
    };
  }

  async function scanVoyageTabs() {
    const V = globalThis.VSD;
    const rawTabs = await chrome.tabs.query({ url: V.VOYAGE_URL_PATTERNS });
    const tabs = rawTabs.filter((tab) => !String(tab.url || '').includes(V.WORKER_HASH_FLAG));
    const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
    const isCurrent = (tab) => (current && tab.id === current.id ? 1 : 0);
    tabs.sort((a, b) => isCurrent(b) - isCurrent(a) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
    V.logger.log('info', 'popup', `found ${tabs.length} voyage.io tab(s)`);
    return Promise.all(tabs.map(describeTab));
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.tabScanner = { sendTab, scanVoyageTabs };
})();
