// Backend Catalogue Store: atomic serialized multi-story Catalogue state, 3-zone turn metrics, rename, pause & delete.
(() => {
  'use strict';

  let mutationChain = Promise.resolve();

  function sanitizeLegacyEntry(entry) {
    const V = globalThis.VSD;
    if (!entry || typeof entry !== 'object') return entry;
    const maxTurn = Math.max(entry.lastTurn ?? 0, entry.liveLastTurn ?? 0);
    if (maxTurn > 0 && maxTurn < V.MIN_COMPACTION_CAMPAIGN_TURNS && entry.compactedThroughTurn) {
      return {
        ...entry,
        compactedThroughTurn: null,
        compactedCount: 0,
        baselineComplete: Boolean(entry.firstTurn !== null && entry.firstTurn <= V.FIRST_TURN_MAX_NUMBER),
        incompleteWindback: entry.firstTurn !== null && entry.firstTurn > V.FIRST_TURN_MAX_NUMBER
      };
    }
    return entry;
  }

  async function readAll() {
    const V = globalThis.VSD;
    const raw = (await chrome.storage.local.get(V.CATALOGUE_KEY))[V.CATALOGUE_KEY] || {};
    return Object.fromEntries(Object.entries(raw).map(([id, entry]) => [id, sanitizeLegacyEntry(entry)]));
  }

  async function writeAll(catalogueMap) {
    const V = globalThis.VSD;
    await chrome.storage.local.set({ [V.CATALOGUE_KEY]: catalogueMap });
  }

  function mutate(mutator) {
    const next = mutationChain.then(async () => {
      const cat = await readAll();
      const result = await mutator(cat);
      await writeAll(cat);
      return result;
    });
    mutationChain = next.catch(() => {});
    return next;
  }

  function canonicalSaveUrl(rawUrl, saveId) {
    if (rawUrl) {
      try {
        const u = new URL(rawUrl);
        u.hash = '';
        if (u.pathname.startsWith('/play') && saveId) {
          return `${u.origin}${u.pathname}?saveId=${encodeURIComponent(saveId)}`;
        }
        return u.toString();
      } catch (_) {
        /* fall through */
      }
    }
    return saveId ? `https://voyage.io/play?saveId=${encodeURIComponent(saveId)}` : null;
  }

  function isGenericTitle(val) {
    if (!val) return true;
    const s = String(val).trim().toLowerCase();
    return s === 'voyage' || s === 'voyage story' || s === 'story';
  }

  function setBaselineQueued(saveId, queued) {
    if (!saveId) return Promise.resolve();
    return mutate((cat) => {
      if (!cat[saveId]) return;
      cat[saveId] = { ...cat[saveId], baselineQueued: Boolean(queued), updatedAt: new Date().toISOString() };
    });
  }

  function setBaselineRunning(saveId, running, errorMsg = null) {
    if (!saveId) return Promise.resolve();
    return mutate((cat) => {
      if (!cat[saveId]) return;
      const patch = {
        ...cat[saveId],
        baselineQueued: false,
        baselineRunning: Boolean(running),
        updatedAt: new Date().toISOString()
      };
      if (!running && errorMsg) {
        patch.baselineFailed = true;
        patch.lastBaselineError = String(errorMsg);
      }
      cat[saveId] = patch;
    });
  }

  function upsertAfterArchive(res, story, options = {}) {
    const V = globalThis.VSD;
    return mutate((cat) => {
      const prev = cat[res.saveId];
      if (!prev && !options.trackSave) return null;
      const basePrev = prev || {};
      const character = (story.adventure && story.adventure.character) || basePrev.character || null;
      const advTitle = story.adventure && story.adventure.title;
      const customTitle = basePrev.customTitle || null;
      const bestAutoTitle = character || (!isGenericTitle(advTitle) ? advTitle : null) || (!isGenericTitle(basePrev.title) ? basePrev.title : null) || res.folderName;
      const title = customTitle || bestAutoTitle;
      const enabled = basePrev.enabled !== undefined ? (Boolean(options.trackSave) || Boolean(basePrev.enabled)) : Boolean(options.trackSave);
      const saveGameState = basePrev.saveGameState !== undefined ? basePrev.saveGameState : true;
      const saveConversations = basePrev.saveConversations !== undefined ? basePrev.saveConversations : true;
      const maxCampaignTurn = Math.max(res.lastTurn ?? 0, res.liveLastTurn ?? 0, basePrev.lastTurn ?? 0, basePrev.liveLastTurn ?? 0);
      const clearCompaction = res.compactedThroughTurn === null
        && (res.reachedCompactionFloor || (maxCampaignTurn > 0 && maxCampaignTurn < V.MIN_COMPACTION_CAMPAIGN_TURNS));
      const compactedThroughTurn = clearCompaction ? null : (res.compactedThroughTurn ?? basePrev.compactedThroughTurn ?? null);
      const compactedCount = clearCompaction ? (res.compactedCount ?? 0) : (res.compactedCount ?? basePrev.compactedCount ?? 0);
      // Only mark/preserve baselineComplete when wind-back reached Turn 0/1 or the verified compaction floor!
      const baselineComplete = Boolean(
        res.reachedCompactionFloor
        || (basePrev.baselineComplete && !clearCompaction && (basePrev.firstTurn <= V.FIRST_TURN_MAX_NUMBER || Boolean(compactedThroughTurn)))
      );
      const liveFirstTurn = res.liveFloorAuthoritative
        ? (res.liveFirstTurn ?? basePrev.liveFirstTurn ?? res.firstTurn ?? null)
        : (basePrev.liveFirstTurn ?? res.liveFirstTurn ?? res.firstTurn ?? null);
      const liveLastTurn = Math.max(res.liveLastTurn ?? -1, basePrev.liveLastTurn ?? -1, res.lastTurn ?? -1);
      const cleanLiveLast = liveLastTurn >= 0 ? liveLastTurn : null;
      const liveTurnCount = liveFirstTurn !== null && cleanLiveLast !== null && cleanLiveLast >= liveFirstTurn
        ? cleanLiveLast - liveFirstTurn + 1
        : (res.liveTurnCount || basePrev.liveTurnCount || 0);
      const firstTurn = res.firstTurn ?? basePrev.firstTurn ?? null;
      const lastTurn = res.lastTurn ?? basePrev.lastTurn ?? null;
      const totalTurns = res.totalTurns ?? basePrev.totalTurns ?? 0;
      const fallbackRescued = firstTurn !== null && liveFirstTurn !== null && liveFirstTurn > firstTurn ? Math.min(totalTurns, liveFirstTurn - firstTurn) : 0;
      const rescuedTurnsCount = res.rescuedTurnsCount ?? fallbackRescued;

      cat[res.saveId] = {
        ...basePrev,
        saveId: res.saveId,
        folderName: res.folderName,
        title,
        customTitle,
        character,
        url: canonicalSaveUrl(story.source && story.source.url, res.saveId) || basePrev.url || canonicalSaveUrl(null, res.saveId),
        enabled,
        saveGameState,
        saveConversations,
        baselineComplete,
        baselineQueued: false,
        baselineRunning: false,
        baselineFailed: false,
        incompleteWindback: Boolean(options.markBaselineComplete && !baselineComplete),
        lastBaselineError: null,
        rebaselineToken: basePrev.rebaselineToken || 1,
        compactedThroughTurn,
        compactedCount,
        liveFirstTurn,
        liveLastTurn: cleanLiveLast,
        liveTurnCount,
        firstTurn,
        lastTurn,
        totalTurns,
        rescuedTurnsCount,
        lastStateTurn: res.stateResult ? res.stateResult.turn : (basePrev.lastStateTurn ?? null),
        lastStateUuid: res.stateResult ? res.stateResult.stateUuid : (basePrev.lastStateUuid ?? null),
        lastDiffFile: (res.stateResult && res.stateResult.diffFile) || basePrev.lastDiffFile || null,
        stateDiffCount: res.stateResult && Number.isFinite(res.stateResult.diffCount) ? res.stateResult.diffCount : (basePrev.stateDiffCount ?? 0),
        updatedAt: new Date().toISOString()
      };
      return cat[res.saveId];
    });
  }

  /** Atomically merge only GameState lane metadata without disturbing prose metrics. */
  function upsertAfterStateSync(res, statePayload = {}) {
    if (!res || !res.saveId || !res.stateResult) return Promise.resolve(null);
    return mutate((cat) => {
      const prev = cat[res.saveId];
      if (!prev) return null;
      const charName = (statePayload.adventure && statePayload.adventure.character) || prev.character || null;
      const title = prev.customTitle || (isGenericTitle(prev.title) && charName ? charName : prev.title);
      cat[res.saveId] = {
        ...prev,
        folderName: res.folderName || prev.folderName,
        character: charName,
        title,
        lastStateTurn: res.stateResult.turn,
        lastStateUuid: res.stateResult.stateUuid,
        lastDiffFile: res.stateResult.diffFile || prev.lastDiffFile || null,
        stateDiffCount: Number.isFinite(res.stateResult.diffCount) ? res.stateResult.diffCount : (prev.stateDiffCount ?? 0),
        updatedAt: new Date().toISOString()
      };
      return cat[res.saveId];
    });
  }

  function setEntryFlag(saveId, key, val) {
    if (!saveId) return Promise.resolve(null);
    return mutate((cat) => {
      if (!cat[saveId]) return null;
      cat[saveId] = { ...cat[saveId], [key]: Boolean(val), updatedAt: new Date().toISOString() };
      return cat[saveId];
    });
  }

  const setSaveGameState = (saveId, v) => setEntryFlag(saveId, 'saveGameState', v);
  const setSaveConversations = (saveId, v) => setEntryFlag(saveId, 'saveConversations', v);

  function upsertAfterConversationSync(res) {
    if (!res || !res.saveId) return Promise.resolve(null);
    return mutate((cat) => {
      const prev = cat[res.saveId];
      if (!prev) return null;
      cat[res.saveId] = {
        ...prev,
        folderName: res.folderName || prev.folderName,
        convCount: res.totalConversations ?? prev.convCount ?? 0,
        lastConvNpc: res.npcName || prev.lastConvNpc || null,
        lastConvTurn: res.storyTurn ?? prev.lastConvTurn ?? null,
        lastConvMsgs: res.totalMessages ?? prev.lastConvMsgs ?? 0,
        updatedAt: new Date().toISOString()
      };
      return cat[res.saveId];
    });
  }

  function setTrackedFromPopup(saveId, title, enabled, extra = {}) {
    return mutate((cat) => {
      const prev = cat[saveId] || { saveId, title, baselineComplete: false, rebaselineToken: 1 };
      const nextToken = enabled && (prev.baselineFailed || prev.incompleteWindback) ? (prev.rebaselineToken || 1) + 1 : (prev.rebaselineToken || 1);
      cat[saveId] = {
        ...prev,
        title: prev.customTitle || extra.character || prev.character || (!isGenericTitle(prev.title) ? prev.title : title),
        character: extra.character || prev.character || null,
        url: canonicalSaveUrl(extra.url, saveId) || prev.url || canonicalSaveUrl(null, saveId),
        enabled: Boolean(enabled),
        baselineFailed: enabled ? false : Boolean(prev.baselineFailed),
        rebaselineToken: nextToken,
        updatedAt: new Date().toISOString()
      };
      return cat[saveId];
    });
  }

  function lockSessions(sessions) {
    return mutate((cat) => {
      const nowIso = new Date().toISOString();
      const locked = [];
      for (const s of sessions || []) {
        if (!s || !s.saveId) continue;
        const prev = cat[s.saveId] || { saveId: s.saveId, baselineComplete: false, rebaselineToken: 1 };
        const nextToken = prev.baselineFailed || prev.incompleteWindback ? (prev.rebaselineToken || 1) + 1 : (prev.rebaselineToken || 1);
        const needsBaseline = !prev.baselineComplete && !prev.baselineRunning;
        cat[s.saveId] = {
          ...prev,
          saveId: s.saveId,
          title: prev.customTitle || s.character || prev.character || (!isGenericTitle(prev.title) ? prev.title : null) || s.title || s.label || s.saveId,
          character: s.character || prev.character || null,
          url: canonicalSaveUrl(s.url, s.saveId) || prev.url,
          enabled: true,
          saveGameState: prev.saveGameState !== undefined ? prev.saveGameState : true,
          saveConversations: prev.saveConversations !== undefined ? prev.saveConversations : true,
          baselineQueued: needsBaseline ? true : Boolean(prev.baselineQueued),
          baselineFailed: false,
          incompleteWindback: false,
          lastBaselineError: null,
          rebaselineToken: nextToken,
          updatedAt: nowIso
        };
        locked.push({ entry: cat[s.saveId], tabId: s.tabId, liveUrl: s.url, needsBaseline });
      }
      return locked;
    });
  }

  function renameSave(saveId, newTitle, newFolderName = null) {
    return mutate((cat) => {
      if (!cat[saveId]) return null;
      const trimmed = String(newTitle || '').trim();
      if (!trimmed) return cat[saveId];
      cat[saveId] = {
        ...cat[saveId],
        title: trimmed,
        customTitle: trimmed,
        folderName: newFolderName || cat[saveId].folderName,
        updatedAt: new Date().toISOString()
      };
      return cat[saveId];
    });
  }

  function updateFolderNames(folderMap) {
    return mutate((cat) => {
      for (const [saveId, folderName] of Object.entries(folderMap || {})) {
        if (cat[saveId] && folderName) cat[saveId] = { ...cat[saveId], folderName };
      }
      return cat;
    });
  }

  function requestRebaseline(saveId) {
    return mutate((cat) => {
      if (!cat[saveId]) return null;
      cat[saveId] = {
        ...cat[saveId],
        enabled: true,
        baselineComplete: false,
        baselineQueued: true,
        baselineRunning: false,
        baselineFailed: false,
        incompleteWindback: false,
        lastBaselineError: null,
        rebaselineToken: (cat[saveId].rebaselineToken || 1) + 1,
        updatedAt: new Date().toISOString()
      };
      return cat[saveId];
    });
  }

  function removeSave(saveId) {
    return mutate((cat) => {
      delete cat[saveId];
    });
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.catalogueStore = {
    readAll,
    writeAll,
    canonicalSaveUrl,
    setBaselineQueued,
    setBaselineRunning,
    upsertAfterArchive,
    upsertAfterStateSync,
    upsertAfterConversationSync,
    setSaveGameState,
    setSaveConversations,
    setTrackedFromPopup,
    lockSessions,
    renameSave,
    updateFolderNames,
    requestRebaseline,
    removeSave
  };
})();
