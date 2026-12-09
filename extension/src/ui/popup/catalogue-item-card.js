// Frontend Catalogue Tracker Card component:
//  - Renders tracker status (`Active`, `Missing`, `Paused`, `Incomplete`, `Baselining…`, `Queued…`, `Failed`)
//  - Highlights 3 turn zones: Behind Compaction Wall | Full Currently (Voyage) | Full Preserved (Disk + rescued)
//  - Provides inline Rename, inline Delete (`Untrack only` vs `Delete + Files`), Pause/Resume, Re-baseline, and 1-click Folder Recovery.
(() => {
  'use strict';

  function resolveTrackerStatus(item, diskInfo) {
    const t = globalThis.VSD.i18n.t;
    const isMissingOnDisk = Boolean(
      diskInfo
      && diskInfo.permissionGranted
      && !diskInfo.existsInCurrent
      && ((item.totalTurns || 0) > 0 || item.baselineComplete)
    );
    if (isMissingOnDisk) return { code: 'missing', text: t('catalogueStatusMissing'), cls: 'cat-badge cat-badge--failed' };
    if (!item.enabled) return { code: 'paused', text: t('catalogueStatusPaused'), cls: 'cat-badge cat-badge--paused' };
    if (item.baselineRunning) return { code: 'running', text: t('catalogueStatusRunning'), cls: 'cat-badge cat-badge--running' };
    if (item.baselineQueued) return { code: 'queued', text: t('catalogueStatusQueued'), cls: 'cat-badge cat-badge--running' };
    if (item.baselineFailed) return { code: 'failed', text: t('catalogueStatusFailed'), cls: 'cat-badge cat-badge--failed' };
    if (item.incompleteWindback || !item.baselineComplete) {
      return { code: 'incomplete', text: t('catalogueStatusIncomplete'), cls: 'cat-badge cat-badge--paused' };
    }
    return { code: 'active', text: t('catalogueStatusReady'), cls: 'cat-badge cat-badge--ready' };
  }

  function makeZoneRow(labelText, valueText, modifierCls) {
    const row = document.createElement('div');
    row.className = `cat-zone ${modifierCls}`;
    const k = document.createElement('span');
    k.className = 'cat-zone__key';
    k.textContent = labelText;
    const v = document.createElement('span');
    v.className = 'cat-zone__val';
    v.textContent = valueText;
    row.append(k, v);
    return row;
  }

  function buildZonesSection(item) {
    const t = globalThis.VSD.i18n.t;
    const box = document.createElement('div');
    box.className = 'cat-zones';

    const wallVal = item.compactedThroughTurn
      ? t('catalogueZoneWallSpan', item.compactedThroughTurn, item.compactedCount || 0)
      : t('catalogueZoneWallNone');
    const wallCls = item.compactedThroughTurn ? 'cat-zone--wall' : 'cat-zone--neutral';

    const hasLive = item.liveFirstTurn !== null && item.liveFirstTurn !== undefined && item.liveLastTurn !== null && item.liveLastTurn !== undefined;
    const liveCount = hasLive ? (item.liveTurnCount || (item.liveLastTurn - item.liveFirstTurn + 1)) : 0;
    const liveVal = hasLive
      ? t('catalogueZoneLiveSpan', item.liveFirstTurn, item.liveLastTurn, liveCount)
      : t('catalogueZoneLiveNone');

    const hasPreserved = item.firstTurn !== null && item.firstTurn !== undefined && item.lastTurn !== null && item.lastTurn !== undefined && (item.totalTurns || 0) > 0;
    const rescued = Number.isFinite(item.rescuedTurnsCount)
      ? item.rescuedTurnsCount
      : (hasPreserved && hasLive && item.liveFirstTurn > item.firstTurn ? Math.min(item.totalTurns, item.liveFirstTurn - item.firstTurn) : 0);
    const preservedVal = hasPreserved
      ? t('catalogueZonePreservedSpan', item.firstTurn, item.lastTurn, item.totalTurns, rescued)
      : t('catalogueZonePreservedNone');

    box.append(
      makeZoneRow(t('catalogueZoneWallLabel'), wallVal, wallCls),
      makeZoneRow(t('catalogueZoneLiveLabel'), liveVal, 'cat-zone--live'),
      makeZoneRow(t('catalogueZonePreservedLabel'), preservedVal, hasPreserved ? 'cat-zone--preserved' : 'cat-zone--neutral')
    );
    return box;
  }

  function buildLaneSubcard({ cardClass, labelText, metaText, metaOk, toggleOn, toggleClass, toggleText, syncText, onToggle, onSync, syncDisabled }) {
    const card = document.createElement('div');
    card.className = cardClass;
    const info = document.createElement('div');
    info.className = 'cat-gst-card__info';
    const label = document.createElement('span');
    label.className = 'cat-gst-card__label';
    label.textContent = labelText;
    const meta = document.createElement('span');
    meta.className = `cat-gst-card__meta${metaOk ? ' cat-gst-card__meta--ok' : ''}`;
    meta.textContent = metaText;
    info.append(label, meta);

    const btns = document.createElement('div');
    btns.className = 'cat-gst-card__btns';
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = `btn-compact ${toggleClass}${toggleOn ? ` ${toggleClass}--on` : ''}`;
    toggleBtn.textContent = toggleText;
    toggleBtn.addEventListener('click', onToggle);

    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.className = 'btn-compact';
    syncBtn.textContent = syncText;
    syncBtn.disabled = Boolean(syncDisabled);
    syncBtn.addEventListener('click', onSync);

    btns.append(toggleBtn, syncBtn);
    card.append(info, btns);
    return card;
  }

  /** Separate parallel GameState card inside each Catalogue tracker item (`GST ON/OFF` + `Sync GST`). */
  function buildGameStateSubcard(item, liveTab, callbacks) {
    const t = globalThis.VSD.i18n.t;
    const gstEnabled = item.saveGameState !== false;
    let metaText = t('catalogueGstPending');
    let metaOk = false;
    if (!gstEnabled) metaText = t('catalogueGstPaused');
    else if (item.lastStateUuid) {
      metaOk = true;
      metaText = t('catalogueGstSynced', item.lastStateTurn, item.lastStateUuid.slice(0, 8), item.stateDiffCount || 0);
    } else if (item.baselineRunning || item.baselineQueued) metaText = t('catalogueGstSyncing');
    return buildLaneSubcard({
      cardClass: 'cat-gst-card',
      labelText: t('catalogueGstLabel'),
      metaText,
      metaOk,
      toggleOn: gstEnabled,
      toggleClass: 'cat-gst-toggle',
      toggleText: gstEnabled ? t('catalogueGstToggleOn') : t('catalogueGstToggleOff'),
      syncText: t('catalogueGstSyncNowBtn'),
      onToggle: () => callbacks.onToggleGst && callbacks.onToggleGst(item),
      onSync: () => callbacks.onSyncGst && callbacks.onSyncGst(item, liveTab)
    });
  }

  /** Parallel Conversations subcard inside each Catalogue tracker item (`CONV ON/OFF` + `Save Chat`). */
  function buildConvSubcard(item, liveTab, callbacks) {
    const t = globalThis.VSD.i18n.t;
    const convEnabled = item.saveConversations !== false;
    const ac = liveTab && liveTab.activeConversation;
    let metaText = t('catalogueConvPending');
    let metaOk = false;
    if (!convEnabled) metaText = t('catalogueConvPaused');
    else if (ac) {
      metaOk = true;
      metaText = t('catalogueConvLive', ac.npcName, ac.messageCount || 0, item.convCount || 0);
    } else if (item.convCount) {
      metaOk = true;
      metaText = t('catalogueConvSavedCount', item.convCount);
    }
    return buildLaneSubcard({
      cardClass: 'cat-gst-card cat-conv-card',
      labelText: t('catalogueConvLabel'),
      metaText,
      metaOk,
      toggleOn: convEnabled,
      toggleClass: 'cat-conv-toggle',
      toggleText: convEnabled ? t('catalogueConvToggleOn') : t('catalogueConvToggleOff'),
      syncText: t('catalogueConvSyncNowBtn'),
      syncDisabled: !liveTab,
      onToggle: () => callbacks.onToggleConv && callbacks.onToggleConv(item),
      onSync: () => callbacks.onSyncConv && callbacks.onSyncConv(item, liveTab)
    });
  }

  function buildRenameDrawer(item, callbacks) {
    const t = globalThis.VSD.i18n.t;
    const drawer = document.createElement('div');
    drawer.className = 'cat-drawer hidden';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'cat-inline-input';
    input.placeholder = t('catalogueRenamePlaceholder');
    input.value = item.title || '';

    const row = document.createElement('div');
    row.className = 'cat-actions';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'primary';
    saveBtn.textContent = t('catalogueRenameSaveBtn');

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = t('catalogueRenameCancelBtn');

    const commit = async () => {
      const val = input.value.trim();
      if (!val) return;
      saveBtn.disabled = true;
      await callbacks.onRename(item.saveId, val);
    };
    saveBtn.addEventListener('click', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commit();
      if (e.key === 'Escape') drawer.classList.add('hidden');
    });
    cancelBtn.addEventListener('click', () => drawer.classList.add('hidden'));

    row.append(saveBtn, cancelBtn);
    drawer.append(input, row);
    return { drawer, focusInput: () => { input.focus(); input.select(); } };
  }

  function buildDeleteDrawer(item, callbacks) {
    const t = globalThis.VSD.i18n.t;
    const drawer = document.createElement('div');
    drawer.className = 'cat-drawer cat-drawer--danger hidden';

    const prompt = document.createElement('p');
    prompt.className = 'cat-drawer__prompt';
    prompt.textContent = t('catalogueDeletePrompt');

    const row = document.createElement('div');
    row.className = 'cat-actions';
    const keepBtn = document.createElement('button');
    keepBtn.type = 'button';
    keepBtn.textContent = t('catalogueDeleteKeepFilesBtn');
    keepBtn.addEventListener('click', () => callbacks.onDelete(item.saveId, false));

    const wipeBtn = document.createElement('button');
    wipeBtn.type = 'button';
    wipeBtn.className = 'danger';
    wipeBtn.textContent = t('catalogueDeleteWithFilesBtn');
    wipeBtn.addEventListener('click', () => callbacks.onDelete(item.saveId, true));

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = t('catalogueRenameCancelBtn');
    cancelBtn.addEventListener('click', () => drawer.classList.add('hidden'));

    row.append(keepBtn, wipeBtn, cancelBtn);
    drawer.append(prompt, row);
    return drawer;
  }

  function createTrackerCard(item, liveTab, diskInfo, callbacks) {
    const t = globalThis.VSD.i18n.t;
    const status = resolveTrackerStatus(item, diskInfo);
    const card = document.createElement('div');
    card.className = 'cat-item'
      + (status.code === 'missing' ? ' cat-item--missing' : (liveTab && item.enabled ? ' cat-item--live' : ''));

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'cat-head cat-head--fold';
    head.title = t('hudFoldTooltip');
    const headLeft = document.createElement('span');
    headLeft.className = 'cat-head__left';
    const chev = document.createElement('span');
    chev.className = 'fold-chevron';
    chev.textContent = '▾';
    const titleEl = document.createElement('span');
    titleEl.className = 'cat-title';
    titleEl.textContent = item.title || item.folderName || item.saveId;
    headLeft.append(chev, titleEl);

    const badges = document.createElement('div');
    badges.className = 'cat-badges';
    const statusBadge = document.createElement('span');
    statusBadge.className = status.cls;
    statusBadge.textContent = status.text;

    const livePill = document.createElement('span');
    livePill.className = liveTab ? 'cat-badge cat-badge--ready' : 'cat-badge';
    livePill.textContent = liveTab ? t('catalogueLiveTabPill') : t('catalogueClosedTabPill');

    const idEl = document.createElement('span');
    idEl.className = 'cat-id';
    idEl.textContent = `#${item.saveId}`;
    badges.append(statusBadge, livePill, idEl);
    head.append(headLeft, badges);

    const statsWrap = document.createElement('div');
    statsWrap.className = 'cat-stats-wrap';
    const statsBtn = document.createElement('button');
    statsBtn.type = 'button';
    statsBtn.className = 'cat-stats-head';
    const statsLeft = document.createElement('span');
    statsLeft.className = 'card-fold-head__left';
    const statsChev = document.createElement('span');
    statsChev.className = 'fold-chevron';
    statsChev.textContent = '▾';
    const statsLbl = document.createElement('span');
    statsLbl.className = 'cat-stats-head__label';
    statsLbl.textContent = t('catalogueStatsHeading');
    statsLeft.append(statsChev, statsLbl);
    const statsSum = document.createElement('span');
    statsSum.className = 'cat-stats-head__sum';
    statsSum.textContent = t('catalogueStatsToggle', item.firstTurn, item.lastTurn, item.totalTurns || 0);
    statsBtn.append(statsLeft, statsSum);
    const zones = buildZonesSection(item);
    statsWrap.append(statsBtn, zones);
    const gstSubcard = buildGameStateSubcard(item, liveTab, callbacks);
    const convSubcard = buildConvSubcard(item, liveTab, callbacks);
    const { drawer: renameDrawer, focusInput } = buildRenameDrawer(item, callbacks);
    const deleteDrawer = buildDeleteDrawer(item, callbacks);

    const actions = document.createElement('div');
    actions.className = 'cat-actions cat-actions--wrap';
    const makeBtn = (label, onClick, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      if (cls) b.className = cls;
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    };

    if (status.code === 'missing' && diskInfo && diskInfo.canRecoverFromPrev) {
      actions.appendChild(makeBtn(t('catalogueRecoverBtn'), () => callbacks.onRecover(item.saveId), 'primary'));
    }
    actions.appendChild(makeBtn(item.enabled ? t('cataloguePauseBtn') : t('catalogueResumeBtn'), () => callbacks.onTogglePause(item, liveTab), !item.enabled ? 'primary' : ''));
    if (liveTab) actions.appendChild(makeBtn(t('catalogueFocusTabBtn'), () => callbacks.onFocusTab(liveTab)));
    else if (item.url) actions.appendChild(makeBtn(t('catalogueOpenUrlBtn'), () => chrome.tabs.create({ url: item.url })));

    actions.append(
      makeBtn(t('catalogueBaselineBtn'), () => callbacks.onRebaseline(item, liveTab)),
      makeBtn(t('catalogueRenameBtn'), () => {
        deleteDrawer.classList.add('hidden');
        renameDrawer.classList.toggle('hidden');
        if (!renameDrawer.classList.contains('hidden')) focusInput();
      }),
      makeBtn(t('catalogueDeleteBtn'), () => {
        renameDrawer.classList.add('hidden');
        deleteDrawer.classList.toggle('hidden');
      })
    );
    const body = document.createElement('div');
    body.className = 'cat-item__body';
    body.append(statsWrap, gstSubcard, convSubcard, renameDrawer, deleteDrawer, actions);
    card.append(head, body);
    const FS = globalThis.VSD.foldState;
    if (FS) {
      FS.bindFold(card, head, `cat:story:${item.saveId}`, 'cat-item--collapsed');
      FS.bindFold(statsWrap, statsBtn, `cat:zones:${item.saveId}`, 'cat-stats-wrap--collapsed');
    }
    return card;
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.catalogueItemCard = { createTrackerCard, resolveTrackerStatus };
})();
