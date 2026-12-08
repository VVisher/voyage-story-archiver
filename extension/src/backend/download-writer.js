// Backend `chrome.downloads` one-off file writer with automatic Downloads-root fallback.
(() => {
  'use strict';

  async function startDownloadAndWait(url, filename, saveAs) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const id = await chrome.downloads.download({ url, filename, saveAs, conflictAction: 'uniquify' });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(reject, new Error(t('bgTimeout', 'download'))), V.DOWNLOAD_TIMEOUT_MS);
      function onChanged(delta) {
        if (delta.id !== id || !delta.state) return;
        if (delta.state.current === 'complete') finish(resolve);
        if (delta.state.current === 'interrupted') {
          const reason = (delta.error && delta.error.current) || t('downloadInterrupted');
          finish(reject, new Error(reason));
        }
      }
      function finish(settle, value) {
        clearTimeout(timer);
        chrome.downloads.onChanged.removeListener(onChanged);
        settle(value);
      }
      chrome.downloads.onChanged.addListener(onChanged);
    });
    const [item] = await chrome.downloads.search({ id });
    return item ? item.filename : filename;
  }

  async function saveDownloadFile(url, save, file) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const log = (lvl, txt) => V.logger.log(lvl, 'downloads', txt);
    const target = V.downloadTarget(save, file);
    log('info', `download -> ${target.filename}${target.saveAs ? ' (Save As)' : ''}`);
    try {
      const saved = await startDownloadAndWait(url, target.filename, target.saveAs);
      log('info', `saved: ${saved}`);
      return saved;
    } catch (error) {
      const inSubfolder = !target.saveAs && target.filename.includes('/');
      if (!inSubfolder || /cancel/i.test(error.message)) throw error;
      log('warn', t('downloadFallbackRoot', target.filename, error.message));
      const saved = await startDownloadAndWait(url, file.filename, false);
      log('info', `saved (root fallback): ${saved}`);
      return saved;
    }
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.downloadWriter = { saveDownloadFile };
})();
