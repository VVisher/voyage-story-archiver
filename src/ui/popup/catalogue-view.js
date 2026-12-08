// Frontend Catalogue Tab renderer: open-page lock-in + parallel tracker list with disk health inspection.
(() => {
  'use strict';

  function uniqueSaveSessions(sessions) {
    const bySaveId = new Map();
    for (const s of sessions || []) {
      if (s && s.saveId && !bySaveId.has(String(s.saveId))) {
        bySaveId.set(String(s.saveId), s);
      }
    }
    return [...bySaveId.values()];
  }

  function renderOpenPagesSection({ openHost, lockAllBtn, saveSessions, cat, onLockSessions }) {
    const t = globalThis.VSD.i18n.t;
    if (!openHost) return;

    if (saveSessions.length === 0) {
      if (lockAllBtn) lockAllBtn.classList.add('hidden');
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = t('catalogueNoOpenPages');
      openHost.replaceChildren(hint);
      return;
    }

    // Only show truly unlocked stories in "Open Story Pages" (paused stories already live in Catalogue Trackers below)
    const unlocked = saveSessions.filter((s) => !cat[s.saveId]);
    if (unlocked.length === 0) {
      if (lockAllBtn) lockAllBtn.classList.add('hidden');
      const doneHint = document.createElement('p');
      doneHint.className = 'hint';
      doneHint.textContent = t('catalogueAllOpenLocked');
      openHost.replaceChildren(doneHint);
      return;
    }

    if (lockAllBtn) {
      if (unlocked.length > 1) {
        lockAllBtn.textContent = t('catalogueLockAllBtn', unlocked.length);
        lockAllBtn.classList.remove('hidden');
        lockAllBtn.onclick = () => onLockSessions && onLockSessions(unlocked);
      } else {
        lockAllBtn.classList.add('hidden');
      }
    }

    openHost.replaceChildren(...unlocked.map((s) => {
      const row = document.createElement('div');
      row.className = 'cat-open-row';

      const info = document.createElement('div');
      info.className = 'cat-open-info';
      const nameEl = document.createElement('span');
      nameEl.className = 'cat-open-label';
      nameEl.textContent = s.label;
      const idEl = document.createElement('span');
      idEl.className = 'cat-id';
      idEl.textContent = `#${s.saveId}`;
      info.append(nameEl, idEl);

      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = 'primary cat-open-btn';
      lockBtn.textContent = t('catalogueLockOneBtn');
      lockBtn.addEventListener('click', () => onLockSessions && onLockSessions([s]));

      row.append(info, lockBtn);
      return row;
    }));
  }

  function focusBrowserTab(liveSession) {
    if (!liveSession) return;
    chrome.tabs.update(liveSession.tabId, { active: true }).catch(() => {});
    if (liveSession.windowId !== undefined) {
      chrome.windows.update(liveSession.windowId, { focused: true }).catch(() => {});
    }
  }

  async function render(ctx) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const {
      openHost,
      trackedHost,
      lockAllBtn,
      sessions = [],
      healthMap = {},
      onLockSessions,
      onRebaseline,
      onToggleGst,
      onSyncGst,
      onToggleConv,
      onSyncConv,
      onRename,
      onDelete,
      onRecover,
      onMutate
    } = ctx;

    const cat = await V.catalogueStore.readAll();
    const saveSessions = uniqueSaveSessions(sessions);
    const liveBySaveId = new Map(saveSessions.map((s) => [String(s.saveId), s]));

    renderOpenPagesSection({ openHost, lockAllBtn, saveSessions, cat, onLockSessions });

    const items = Object.values(cat).sort((a, b) => {
      const aLive = liveBySaveId.has(String(a.saveId)) ? 1 : 0;
      const bLive = liveBySaveId.has(String(b.saveId)) ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });

    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = t('catalogueEmpty');
      trackedHost.replaceChildren(empty);
      return;
    }

    const callbacks = {
      onFocusTab: focusBrowserTab,
      onTogglePause: async (item, liveTab) => {
        if (!item.enabled && !item.baselineComplete && onLockSessions) {
          await onLockSessions([{
            saveId: item.saveId,
            title: item.title,
            character: item.character,
            url: (liveTab && liveTab.url) || item.url,
            tabId: liveTab && liveTab.tabId
          }]);
        } else {
          await V.catalogueStore.setTrackedFromPopup(item.saveId, item.title, !item.enabled);
        }
        if (onMutate) onMutate();
      },
      onRebaseline: async (item, liveTab) => {
        if (onRebaseline) await onRebaseline(item, liveTab);
        if (onMutate) onMutate();
      },
      onToggleGst: async (item) => {
        if (onToggleGst) await onToggleGst(item.saveId, item.saveGameState === false);
        if (onMutate) onMutate();
      },
      onSyncGst: async (item, liveTab) => {
        if (onSyncGst) await onSyncGst(item, liveTab);
      },
      onToggleConv: async (item) => {
        if (onToggleConv) await onToggleConv(item.saveId, item.saveConversations === false);
        if (onMutate) onMutate();
      },
      onSyncConv: async (item, liveTab) => {
        if (onSyncConv) await onSyncConv(item, liveTab);
      },
      onRename: async (saveId, newTitle) => {
        if (onRename) await onRename(saveId, newTitle);
        if (onMutate) onMutate();
      },
      onDelete: async (saveId, deleteFiles) => {
        if (onDelete) await onDelete(saveId, deleteFiles);
        if (onMutate) onMutate();
      },
      onRecover: async (saveId) => {
        if (onRecover) await onRecover(saveId);
        if (onMutate) onMutate();
      }
    };

    trackedHost.replaceChildren(...items.map((item) => V.catalogueItemCard.createTrackerCard(
      item,
      liveBySaveId.get(String(item.saveId)) || null,
      healthMap[item.saveId] || null,
      callbacks
    )));
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.catalogueView = { render };
})();
