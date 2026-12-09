// Frontend Popup Action Dispatcher: Story Prose export vs. parallel GameState capture.
(() => {
  'use strict';

  async function syncCatalogueEntryState(ctx, item, liveTab) {
    const V = globalThis.VSD;
    const ready = await ctx.ensureArchiveReadyOrOpenPicker({
      kind: 'lockMultiple',
      sessions: [{
        saveId: item.saveId,
        title: item.title,
        character: item.character,
        url: (liveTab && liveTab.url) || item.url,
        tabId: liveTab && liveTab.tabId
      }]
    });
    if (!ready) return;
    const label = item.customTitle || item.character || item.title;
    if (liveTab && liveTab.tabId) {
      const reply = await V.tabScanner.sendTab(liveTab.tabId, {
        action: V.ACTION_SAVE_STATE,
        options: {
          mode: V.MODE_AUTO,
          preferredLabel: label,
          lockKey: liveTab.lockKey,
          save: { destination: V.DEST_ARCHIVE, folder: ctx.folder() }
        }
      });
      if (reply) return;
    }
    const targetUrl = V.catalogueStore.canonicalSaveUrl((liveTab && liveTab.url) || item.url, item.saveId);
    if (targetUrl) {
      ctx.sendBg({
        action: V.ACTION_STATE_SYNC_BG,
        url: targetUrl,
        originTabId: liveTab && liveTab.tabId,
        silentHud: false,
        options: { preferredLabel: label, save: { destination: V.DEST_ARCHIVE, folder: ctx.folder() } }
      });
    }
  }

  async function runExport(ctx, parsed, extraOptions = {}) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    if (parsed.error) return ctx.reportErrorToLog(parsed.error);
    const session = ctx.selectedSession();
    if (!session) return ctx.reportErrorToLog(t('lockMissing'));

    const dest = ctx.destination();
    ctx.saveSettings();
    const mode = ctx.mode();
    const options = {
      includeState: false,
      mode,
      format: ctx.format(),
      trackSave: parsed.range === null ? ctx.trackSave() : false,
      markBaselineComplete: parsed.range === null,
      preferredLabel: session.character || null,
      lockKey: session.lockKey,
      pageUuid: mode === V.MODE_WINDOW ? null : session.pageUuid,
      save: { destination: dest, folder: ctx.folder() },
      ...extraOptions
    };

    if (dest === V.DEST_ARCHIVE) {
      const tab = await chrome.tabs.get(session.tabId);
      const pendingJob = mode === V.MODE_WINDOW
        ? { kind: 'exportWindow', url: tab.url, range: parsed.range, options, originTabId: session.tabId }
        : { kind: 'exportTab', tabId: session.tabId, range: parsed.range, options };
      if (!(await ctx.ensureArchiveReadyOrOpenPicker(pendingJob))) return;
    }

    V.logger.log('info', 'popup', `quicksave prose: "${session.label}" mode=${mode} range=${JSON.stringify(parsed.range)} dest=${dest}`);
    if (mode === V.MODE_WINDOW) {
      const tab = await chrome.tabs.get(session.tabId);
      if (!V.VOYAGE_URL_RE.test(tab.url || '')) return ctx.reportErrorToLog(t('notVoyageUrl'));
      ctx.sendBg({ action: V.ACTION_EXPORT_BG, url: tab.url, range: parsed.range, options, originTabId: session.tabId });
      return;
    }
    const reply = await V.tabScanner.sendTab(session.tabId, { action: V.ACTION_SAVE, range: parsed.range, options });
    if (!reply) ctx.reportErrorToLog(`tab ${session.tabId} rejected save request`);
  }

  async function scanBaselineBounds(ctx) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const session = ctx.selectedSession();
    if (!session) return ctx.reportErrorToLog(t('lockMissing'));
    if (ctx.destination() === V.DEST_ARCHIVE) {
      return runExport(ctx, { range: null });
    }
    const tab = await chrome.tabs.get(session.tabId);
    if (!V.VOYAGE_URL_RE.test(tab.url || '')) return ctx.reportErrorToLog(t('notVoyageUrl'));
    V.logger.log('info', 'popup', `scanning baseline turn limits for "${session.label}"`);
    ctx.sendBg({ action: V.ACTION_SCAN_BASELINE_BG, url: tab.url, originTabId: session.tabId });
  }

  async function runManualRangeSave(ctx, req) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const session = ctx.selectedSession();
    if (!session || !session.saveId) return ctx.reportErrorToLog(t('lockMissing'));
    const dest = ctx.destination();
    ctx.saveSettings();

    if (req.source === V.RANGE_SOURCE_ARCHIVE) {
      if (!(await ctx.ensureArchiveReadyOrOpenPicker({ kind: 'none' }))) return;
      const reply = await ctx.sendBg({
        action: V.ACTION_EXTRACT_MANUAL_RANGE,
        req: {
          saveId: session.saveId,
          preferredLabel: session.character || null,
          fromTurn: req.from,
          toTurn: req.to,
          isCompactedSlice: Boolean(req.isCompactedSlice),
          format: ctx.format(),
          writeToArchiveManual: dest === V.DEST_ARCHIVE,
          save: { destination: dest, folder: ctx.folder() }
        }
      });
      if (!reply || !reply.ok) {
        return ctx.reportErrorToLog((reply && reply.error) || t('saveCancelled'));
      }
      await V.tabScanner.sendTab(session.tabId, { action: V.ACTION_TOAST, text: reply.summary, isError: false });
      return reply;
    }

    return runExport(ctx, { range: { from: req.from, to: req.to } }, {
      manualRange: true,
      manualRangeSpan: { from: req.from, to: req.to },
      isCompactedSlice: Boolean(req.isCompactedSlice),
      trackSave: false,
      markBaselineComplete: false
    });
  }

  async function runStateSave(ctx) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const session = ctx.selectedSession();
    if (!session) return ctx.reportErrorToLog(t('lockMissing'));
    const dest = ctx.destination();
    const mode = ctx.mode();
    ctx.saveSettings();
    const options = {
      mode,
      preferredLabel: session.character || null,
      lockKey: session.lockKey,
      pageUuid: mode === V.MODE_WINDOW ? null : session.pageUuid,
      save: { destination: dest, folder: ctx.folder() }
    };
    const tab = await chrome.tabs.get(session.tabId);
    if (dest === V.DEST_ARCHIVE) {
      const ready = await ctx.ensureArchiveReadyOrOpenPicker({
        kind: 'lockMultiple',
        sessions: [{ saveId: session.saveId, title: session.character || session.label, character: session.character, url: tab.url, tabId: session.tabId }]
      });
      if (!ready) return;
    }
    V.logger.log('info', 'popup', `quicksave gameState: "${session.label}" mode=${mode} dest=${dest}`);
    if (mode === V.MODE_WINDOW) {
      ctx.sendBg({ action: V.ACTION_STATE_SYNC_BG, url: tab.url, options, originTabId: session.tabId });
      return;
    }
    const reply = await V.tabScanner.sendTab(session.tabId, { action: V.ACTION_SAVE_STATE, options });
    if (!reply) ctx.reportErrorToLog(`tab ${session.tabId} rejected gameState request`);
  }

  async function runConvSave(ctx, item = null, liveTab = null) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const session = liveTab || (!item && ctx.selectedSession()) || null;
    if (!session || !session.tabId) return ctx.reportErrorToLog(t('lockMissing'));
    const dest = item ? V.DEST_ARCHIVE : ctx.destination();
    ctx.saveSettings();
    const tab = await chrome.tabs.get(session.tabId);
    const label = (item && (item.customTitle || item.character || item.title)) || session.character || session.label;
    if (dest === V.DEST_ARCHIVE) {
      const ready = await ctx.ensureArchiveReadyOrOpenPicker({
        kind: 'lockMultiple',
        sessions: [{ saveId: session.saveId, title: label, character: session.character || (item && item.character) || null, url: tab.url, tabId: session.tabId }]
      });
      if (!ready) return;
    }
    V.logger.log('info', 'popup', `quicksave conversation: "${session.label || label}" dest=${dest}`);
    const options = {
      preferredLabel: label,
      lockKey: session.lockKey,
      pageUuid: session.pageUuid,
      save: { destination: dest, folder: ctx.folder() }
    };
    const reply = await V.tabScanner.sendTab(session.tabId, { action: V.ACTION_SAVE_CONV, options });
    if (!reply) ctx.reportErrorToLog(`tab ${session.tabId} rejected conversation request`);
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.exportRunner = { syncCatalogueEntryState, runExport, scanBaselineBounds, runManualRangeSave, runStateSave, runConvSave };
})();
