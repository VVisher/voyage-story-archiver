// Frontend Popup Controller: Quicksave + Initial Load (Tab 1) & Parallel Multi-Story Catalogue Manager (Tab 2).
// All operational diagnostics and errors are recorded exclusively in the Log tab (zero inline status banners).
(() => {
  'use strict';

  const V = globalThis.VSD;
  const t = V.i18n.t;
  if (typeof location !== 'undefined' && location.search.includes('embedded=1')) {
    document.documentElement.classList.add('is-embedded');
  }
  const $ = (id) => document.getElementById(id);
  const log = (level, text) => V.logger.log(level, 'popup', text);

  const STATIC_TEXT_IDS = {
    title: 'popupTitle', 'section-story': 'popupSectionStory', 'section-turns': 'popupSectionTurns',
    'section-range': 'popupSectionRange', 'section-state': 'popupSectionState', 'section-conv': 'popupSectionConv',
    'section-cat-folder': 'catalogueFolderHeading', 'cat-scan-archive': 'catalogueScanBtn', 'cat-move-folder': 'catalogueMoveFolderBtn',
    'cat-grant-folder': 'grantArchiveBtn', 'section-cat-open': 'catalogueOpenSection',
    'section-cat-tracked': 'catalogueTrackedSection', 'target-label': 'popupTarget', 'mode-label': 'popupMode',
    'track-save-label': 'popupTrackSave', 'from-label': 'popupFrom', 'to-label': 'popupTo', hint: 'popupHint',
    'range-gate-hint': 'rangeGateHint', 'scan-baseline-btn': 'rangeScanBaselineBtn',
    'range-source-label': 'rangeSourceLabel', 'range-hint': 'rangeHintUnlocked', 'save-range': 'rangeSaveManualBtn',
    'include-state-label': 'popupIncludeState', 'state-hint': 'popupStateHint',
    'include-conv-label': 'popupIncludeConv', 'conv-hint': 'popupConvHint', 'save-conv-only': 'popupSaveConvNow',
    'format-label': 'popupFormat', 'dest-select-label': 'popupSectionSave', 'folder-label': 'popupFolderName',
    'choose-archive': 'chooseArchiveBtn', 'grant-archive': 'grantArchiveBtn', 'dest-hint': 'destHint',
    save: 'popupSave', 'first-turn': 'popupFirstTurn', 'save-state-only': 'popupSaveStateNow',
    'tab-export': 'popupTabExport', 'tab-catalogue': 'popupTabCatalogue', 'tab-log': 'popupTabLog', 'tab-changes': 'popupTabChanges', 'changes-heading': 'changesHeading',
    'log-copy': 'logCopy', 'log-clear': 'logClear'
  };
  for (const [id, key] of Object.entries(STATIC_TEXT_IDS)) $(id).textContent = t(key);

  const fillSelect = (id, pairs) => pairs.forEach(([val, key]) => $(id).add(new Option(t(key), val)));
  fillSelect('mode', [
    [V.MODE_AUTO, 'modeAuto'], [V.MODE_PASSIVE, 'modePassive'],
    [V.MODE_INTERACTIVE, 'modeInteractive'], [V.MODE_WINDOW, 'modeWindow']
  ]);
  fillSelect('format', [
    [V.FORMAT_BOTH, 'formatBoth'], [V.FORMAT_MD, 'formatMd'],
    [V.FORMAT_JSON, 'formatJson'], [V.FORMAT_TXT, 'formatTxt']
  ]);
  fillSelect('destination', [
    [V.DEST_ARCHIVE, 'destArchive'], [V.DEST_FOLDER, 'destFolder'],
    [V.DEST_STORY, 'destStory'], [V.DEST_ROOT, 'destRoot'], [V.DEST_ASK, 'destAsk']
  ]);

  const SETTING_FIELDS = ['mode', 'format', 'destination', 'folder'];
  let describedTabs = [];
  let sessions = [];

  const sendBg = (msg) =>
    new Promise((resolve) => chrome.runtime.sendMessage(msg, (reply) => resolve(chrome.runtime.lastError ? null : reply)));

  async function renderCataloguePane() {
    const healthReply = await sendBg({ action: V.ACTION_CATALOGUE_HEALTH });
    const healthMap = (healthReply && healthReply.health) || {};
    return V.catalogueView.render({
      openHost: $('catalogue-open-list'),
      trackedHost: $('catalogue-list'),
      lockAllBtn: $('lock-all-open'),
      sessions,
      healthMap,
      onLockSessions: lockSessionsIntoCatalogue,
      onRebaseline: rebaselineCatalogueEntry,
      onToggleGst: (saveId, saveGameState) => sendBg({ action: V.ACTION_TOGGLE_TRACKER_GST, saveId, saveGameState }),
      onSyncGst: (item, liveTab) => V.exportRunner.syncCatalogueEntryState(runnerCtx, item, liveTab),
      onToggleConv: (saveId, saveConversations) => sendBg({ action: V.ACTION_TOGGLE_TRACKER_CONV, saveId, saveConversations }),
      onSyncConv: (item, liveTab) => V.exportRunner.runConvSave(runnerCtx, item, liveTab),
      onRename: (saveId, newTitle) => sendBg({ action: V.ACTION_CATALOGUE_RENAME, saveId, newTitle }),
      onDelete: (saveId, deleteFiles) => sendBg({ action: V.ACTION_CATALOGUE_DELETE, saveId, deleteFiles }),
      onRecover: (saveId) => sendBg({ action: V.ACTION_CATALOGUE_RECOVER, saveId }),
      onMutate: refreshCatalogueUiState
    });
  }

  function showView(viewName) {
    for (const name of ['export', 'catalogue', 'log', 'changes']) {
      $(`view-${name}`).classList.toggle('hidden', name !== viewName);
      $(`tab-${name}`).classList.toggle('tab--active', name === viewName);
    }
    if (viewName === 'catalogue') renderCataloguePane();
    if (viewName === 'log') V.logView.render($('log-view'), $('log-count'));
    if (viewName === 'changes') V.changelogView.render($('changes-list'), $('changes-subhead'));
  }

  function reportErrorToLog(message) {
    log('error', message);
    showView('log');
  }

  async function openFolderWindow(mode) {
    const cat = await V.catalogueStore.readAll();
    const hasTracked = Object.keys(cat).length > 0;
    const height = mode !== 'grant' && hasTracked ? V.PICKER_MIGRATE_HEIGHT_PX : V.PICKER_WINDOW_HEIGHT_PX;
    chrome.windows.create({
      url: chrome.runtime.getURL(`src/ui/picker/picker.html?mode=${encodeURIComponent(mode)}`),
      type: 'popup',
      width: V.PICKER_WINDOW_WIDTH_PX,
      height
    });
  }

  async function refreshArchiveStatus() {
    const st = await V.archiveStore.getHandleStatus();
    const cat = await V.catalogueStore.readAll();
    const hasTracked = Object.keys(cat).length > 0;
    const isArchive = $('destination').value === V.DEST_ARCHIVE;
    $('archive-box').classList.toggle('hidden', !isArchive);
    const needsDownloadsSubfolder = [V.DEST_FOLDER, V.DEST_STORY].includes($('destination').value);
    $('folder-field').classList.toggle('hidden', !needsDownloadsSubfolder);
    $('dest-hint').classList.toggle('hidden', isArchive);
    $('dest-hint').textContent = !isArchive && hasTracked ? t('destCatalogueSwitchWarn') : t('destHint');

    let statusText = t('archiveNoneSelected');
    let needsGrant = false;
    if (st.configured && st.permission === 'granted') {
      statusText = t('archiveReady', st.folderName);
      sendBg({ action: V.ACTION_ENSURE_OFFSCREEN });
    } else if (st.configured) {
      statusText = t('archiveNeedsGrant', st.folderName);
      needsGrant = true;
    }
    $('archive-status').textContent = statusText;
    $('cat-archive-status').textContent = statusText;
    $('grant-archive').classList.toggle('hidden', !needsGrant);
    $('cat-grant-folder').classList.toggle('hidden', !needsGrant);
    watchForGrant(needsGrant);
    return st;
  }

  // A grant in the picker window can write back the settings already stored, which fires no change event: while a
  // grant is due, the folder's own permission is asked until it says granted.
  let grantWatch = null;
  function watchForGrant(due) {
    if (!due || grantWatch) {
      if (!due) { clearInterval(grantWatch); grantWatch = null; }
      return;
    }
    grantWatch = setInterval(async () => {
      if ((await V.archiveStore.getHandleStatus()).permission === 'granted') refreshArchiveStatus();
    }, V.GRANT_RECHECK_MS);
  }

  async function ensureArchiveReadyOrOpenPicker(pendingJob) {
    const st = await refreshArchiveStatus();
    if (st.configured && st.permission === 'granted') return true;
    await chrome.storage.local.set({ [V.PENDING_GRANT_ACTION_KEY]: pendingJob });
    const mode = st.configured ? 'grant' : 'pick';
    log('info', st.configured
      ? `folder "${st.folderName}" permission=${st.permission}; opening grant window`
      : 'no archive folder configured; opening folder picker');
    await openFolderWindow(mode);
    return false;
  }

  async function loadSettings() {
    const stored = (await chrome.storage.local.get(V.SETTINGS_KEY))[V.SETTINGS_KEY] || {};
    const handleStatus = await V.archiveStore.getHandleStatus();
    $('mode').value = stored.mode || V.MODE_AUTO;
    $('format').value = stored.format || V.FORMAT_BOTH;
    $('destination').value = stored.destination || (handleStatus.configured ? V.DEST_ARCHIVE : V.DEST_FOLDER);
    $('folder').value = stored.folder ?? V.DEFAULT_DOWNLOADS_SUBFOLDER;
    $('include-state').checked = stored.includeState !== false;
    $('include-conv').checked = stored.includeConversations !== false;
    await refreshArchiveStatus();
  }

  function saveSettings() {
    const settings = Object.fromEntries(SETTING_FIELDS.map((id) => [id, $(id).value]));
    settings.includeState = $('include-state').checked;
    settings.includeConversations = $('include-conv').checked;
    settings.uiTheme = document.documentElement.dataset.theme || V.UI_THEME_VOYAGE;
    chrome.storage.local.set({ [V.SETTINGS_KEY]: settings });
  }

  function selectedSession() {
    return sessions.find((s) => String(s.tabId) === $('target').value) || null;
  }

  async function populateTargetDropdown(cat) {
    const prevValue = $('target').value;
    const storyCandidates = describedTabs.filter((s) => s.state !== 'other');
    const options = storyCandidates.map((s) => {
      const catItem = s.saveId ? cat[s.saveId] : null;
      const isTracked = Boolean(catItem && catItem.enabled);
      const okLabel = isTracked ? t('catalogueTargetTrackedTag', s.label, catItem.customTitle || catItem.title) : s.label;
      const opt = new Option(s.state === 'ok' ? okLabel : t('reloadTabOption', s.title), String(s.tabId));
      opt.disabled = s.state !== 'ok';
      return opt;
    });
    $('target').replaceChildren(...(options.length ? options : [new Option(t('noSessionsOption'), '')]));
    if (sessions.some((s) => String(s.tabId) === prevValue)) $('target').value = prevValue;
    else if (sessions.length) $('target').value = String(sessions[0].tabId);
  }

  function setStatusBadge(id, text, ready) {
    $(id).textContent = text;
    $(id).className = ready ? 'cat-badge cat-badge--ready' : 'cat-badge';
  }

  async function refreshCatalogueUiState() {
    const cat = await V.catalogueStore.readAll();
    const boundsMap = await V.manualRangeStore.readAllBaselineBounds();
    $('tab-catalogue').textContent = t('popupTabCatalogueCount', Object.keys(cat).length);
    await populateTargetDropdown(cat);
    const session = selectedSession();
    const entry = session && session.saveId ? cat[session.saveId] : null;
    $('track-save').disabled = !(session && session.saveId);
    $('track-save').checked = Boolean(entry && entry.enabled);
    setStatusBadge(
      'qs-state-badge',
      entry && entry.lastStateUuid ? t('popupStateMetaSaved', entry.lastStateTurn, entry.lastStateUuid, entry.stateDiffCount || 0) : t('popupStateMetaIdle'),
      Boolean(entry && entry.lastStateUuid)
    );
    const ac = session && session.activeConversation;
    const convText = ac ? t('convBadgeLive', ac.npcName, ac.messageCount || 0) : (entry && entry.convCount ? t('catalogueConvSavedCount', entry.convCount) : t('convBadgeNone'));
    setStatusBadge('qs-conv-badge', convText, Boolean(ac));
    V.rangeCard.sync({
      session,
      catEntry: session && session.saveId ? cat[session.saveId] : null,
      boundEntry: session && session.saveId ? boundsMap[session.saveId] : null
    });
    if (!$('view-catalogue').classList.contains('hidden')) await renderCataloguePane();
  }

  async function lockSessionsIntoCatalogue(targetList) {
    const cleanList = (targetList || []).filter((s) => s && s.saveId).map((s) => ({
      saveId: s.saveId,
      title: s.character || s.title || s.label || s.saveId,
      character: s.character || null,
      url: s.url || null,
      tabId: s.tabId
    }));
    if (cleanList.length === 0) return false;
    if ($('destination').value !== V.DEST_ARCHIVE) {
      $('destination').value = V.DEST_ARCHIVE;
      await refreshArchiveStatus();
      saveSettings();
    }
    const ready = await ensureArchiveReadyOrOpenPicker({ kind: 'lockMultiple', sessions: cleanList });
    if (!ready) return false;
    await sendBg({ action: V.ACTION_LOCK_SAVES, sessions: cleanList });
    log('info', `locked ${cleanList.length} story page(s) into Catalogue: ${cleanList.map((s) => `#${s.saveId}`).join(', ')}`);
    await refreshCatalogueUiState();
    return true;
  }

  async function rebaselineCatalogueEntry(item, liveTab) {
    const ready = await ensureArchiveReadyOrOpenPicker({
      kind: 'lockMultiple',
      sessions: [{ saveId: item.saveId, title: item.title, character: item.character, url: (liveTab && liveTab.url) || item.url, tabId: liveTab && liveTab.tabId }]
    });
    if (!ready) return;
    await sendBg({ action: V.ACTION_REBASELINE_SAVE, saveId: item.saveId, originTabId: liveTab && liveTab.tabId, liveUrl: liveTab && liveTab.url });
  }

  const runnerCtx = {
    selectedSession,
    mode: () => $('mode').value,
    format: () => $('format').value,
    destination: () => $('destination').value,
    folder: () => $('folder').value,
    trackSave: () => $('track-save').checked,
    saveSettings,
    ensureArchiveReadyOrOpenPicker,
    reportErrorToLog,
    sendBg
  };

  async function loadSessions() {
    $('target').replaceChildren(new Option(t('loadingSessions'), ''));
    log('info', `--- scanning story pages (v${V.VERSION}) ---`);
    describedTabs = await V.tabScanner.scanVoyageTabs();
    sessions = describedTabs.filter((s) => s.state === 'ok');

    const unattached = describedTabs.find((s) => s.state === 'unattached');
    if (sessions.length === 0 && describedTabs.some((s) => s.state === 'stale')) log('warn', t('reloadTabsBanner'));
    else if (sessions.length === 0 && unattached) log('error', t('injectFailed', unattached.reason));
    else if (sessions.length === 0) log('info', t('noSessions'));

    for (const id of ['save', 'first-turn', 'save-state-only', 'save-conv-only']) $(id).disabled = sessions.length === 0;
    await refreshCatalogueUiState();
  }

  $('tab-export').addEventListener('click', () => showView('export'));
  $('tab-catalogue').addEventListener('click', () => showView('catalogue'));
  $('tab-log').addEventListener('click', () => showView('log'));
  $('tab-changes').addEventListener('click', () => showView('changes'));
  $('log-clear').addEventListener('click', () => V.logView.clearAll());
  $('log-copy').addEventListener('click', async () => { await V.logView.copyToClipboard(); log('info', t('logCopied')); });

  $('choose-archive').addEventListener('click', () => openFolderWindow('migrate'));
  $('cat-scan-archive').addEventListener('click', async () => {
    const st = await V.archiveStore.getHandleStatus();
    if (!st.configured) { await openFolderWindow('pick'); return; }
    if (st.permission !== 'granted') { await openFolderWindow('grant'); return; }
    const res = await sendBg({ action: V.ACTION_REHYDRATE_ARCHIVE });
    if (res && res.ok) await refreshCatalogueUiState();
    else await openFolderWindow('grant');
  });
  $('cat-move-folder').addEventListener('click', () => openFolderWindow('migrate'));
  $('grant-archive').addEventListener('click', () => openFolderWindow('grant'));
  $('cat-grant-folder').addEventListener('click', () => openFolderWindow('grant'));
  $('target').addEventListener('change', () => refreshCatalogueUiState());

  $('track-save').addEventListener('change', async () => {
    const session = selectedSession();
    if (!session || !session.saveId) return;
    if ($('track-save').checked) {
      const ok = await lockSessionsIntoCatalogue([session]);
      if (!ok) $('track-save').checked = false;
    } else {
      await V.catalogueStore.setTrackedFromPopup(session.saveId, session.character || session.label, false);
      await refreshCatalogueUiState();
    }
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes[V.LOG_KEY] && !$('view-log').classList.contains('hidden')) V.logView.render($('log-view'), $('log-count'));
    if (changes[V.CATALOGUE_KEY] || changes[V.BASELINE_BOUNDS_KEY]) refreshCatalogueUiState();
    if (changes[V.SETTINGS_KEY]) { refreshArchiveStatus(); refreshCatalogueUiState(); }
  });

  const guardClick = (fn) => () => fn().catch((err) => reportErrorToLog(`click failed: ${(err && err.stack) || err}`));
  $('save').addEventListener('click', guardClick(() => V.exportRunner.runExport(runnerCtx, { range: null })));
  $('first-turn').addEventListener('click', guardClick(() => V.exportRunner.runExport(runnerCtx, { range: V.FIRST_TURN_RANGE })));
  V.rangeCard.bindEvents(runnerCtx, guardClick);
  $('save-state-only').addEventListener('click', guardClick(() => V.exportRunner.runStateSave(runnerCtx)));
  $('save-conv-only').addEventListener('click', guardClick(() => V.exportRunner.runConvSave(runnerCtx)));
  ['include-state', 'include-conv'].forEach((id) => $(id).addEventListener('change', () => saveSettings()));
  $('destination').addEventListener('change', () => { refreshArchiveStatus(); saveSettings(); });

  V.uiTheme.init($('theme-toggle'));
  if (V.foldState) V.foldState.initQuicksaveFolds(document);
  loadSettings().then(loadSessions).catch((err) => reportErrorToLog(`popup init failed: ${(err && err.stack) || err}`));
})();
