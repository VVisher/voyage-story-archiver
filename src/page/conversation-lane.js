// Parallel 3rd Lane: watches open NPC Conversation modals and streams 1:1 messages -> conversations/.
(() => {
  'use strict';

  const inFlightBySave = {};
  const lastSavedSigByKey = {};
  const openSessionBySave = {};
  let warnedNeedGrant = false;
  let observer = null;
  let debounceTimer = null;

  function currentSaveId() {
    if (!location.pathname.startsWith('/play')) return null;
    return new URLSearchParams(location.search).get('saveId');
  }

  function isConvEnabled(entry, settings) {
    if (!entry || !entry.enabled) return false;
    return entry.saveConversations !== undefined ? Boolean(entry.saveConversations) : settings.includeConversations !== false;
  }

  function convKeyOf(conv) {
    const V = globalThis.VSD;
    return V.conversationLedger ? V.conversationLedger.computeConversationKey(conv) : `${conv.npcName}|${conv.firstMessageHash || ''}`;
  }

  async function collectStableConversation(lockKey, deps) {
    const V = globalThis.VSD;
    const first = await deps.callHook({
      type: V.ACTION_COLLECT_CONV,
      options: { lockKey }
    }).then((d) => d && d.conversation, () => null);
    if (!first || !first.messages || first.messages.length === 0) return null;

    // Settle briefly so streaming NPC bubbles finish before appending to disk / conv-diff
    let latest = first;
    for (let hop = 0; hop < 3; hop++) {
      await new Promise((r) => setTimeout(r, V.CONV_LANE_SETTLE_MS));
      const next = await deps.callHook({
        type: V.ACTION_COLLECT_CONV,
        options: { lockKey }
      }).then((d) => d && d.conversation, () => null);
      if (!next || !next.messages || next.messages.length === 0) return latest;
      if (next.signatureHash === latest.signatureHash) return next;
      latest = next;
    }
    return latest;
  }

  async function probeAndSync(deps) {
    const V = globalThis.VSD;
    if (!deps || deps.isWorkerTab()) return;
    const saveId = currentSaveId();
    if (!saveId || inFlightBySave[saveId]) return;

    const stored = await chrome.storage.local.get([V.CATALOGUE_KEY, V.SETTINGS_KEY]);
    const entry = (stored[V.CATALOGUE_KEY] || {})[saveId];
    const settings = stored[V.SETTINGS_KEY] || {};
    if (!isConvEnabled(entry, settings)) return;

    const st = await deps.callHook({ type: 'status' }, null, V.STATUS_TIMEOUT_MS).then((d) => d && d.status, () => null);
    if (!st || !st.activeConversation || !st.activeConversation.messageCount) {
      const closedSession = openSessionBySave[saveId];
      if (closedSession && (!st || !st.activeConversation)) {
        delete openSessionBySave[saveId];
        captureClosedSummary(saveId, closedSession, entry, st, deps).catch(() => {});
      }
      return;
    }

    const key = convKeyOf(st.activeConversation);
    if (!openSessionBySave[saveId] || openSessionBySave[saveId].convKey !== key) {
      const snap = await deps.callHook({ type: V.ACTION_COLLECT_CONV, options: { lockKey: st.lockKey } }).catch(() => null);
      openSessionBySave[saveId] = {
        convKey: key,
        conv: (snap && snap.conversation) || st.activeConversation,
        memoryKeys: (snap && snap.memoryKeys) || [],
        openedAt: Date.now()
      };
    }
    if (lastSavedSigByKey[key] === st.activeConversation.signatureHash) return;

    inFlightBySave[saveId] = true;
    try {
      const conv = await collectStableConversation(st.lockKey, deps);
      if (!conv || currentSaveId() !== saveId) return;
      const fallbackPlayer = (entry && entry.character && !/^[a-zA-Z0-9]{6,14}$/.test(entry.character)) ? entry.character : null;
      if (!conv.playerName && fallbackPlayer) {
        conv.playerName = fallbackPlayer;
        conv.messages = (conv.messages || []).map((m) => (m.role === 'player' ? { ...m, speaker: fallbackPlayer } : m));
      }
      const finalKey = convKeyOf(conv);
      if (lastSavedSigByKey[finalKey] === conv.signatureHash) return;

      const preferredLabel = entry.customTitle || entry.character || conv.playerName || entry.title;
      const reply = await deps.sendRuntime({
        action: V.ACTION_ARCHIVE_CONV_ONLY,
        conversation: conv,
        options: { preferredLabel }
      });
      if (reply && reply.ok && reply.res) {
        warnedNeedGrant = false;
        lastSavedSigByKey[finalKey] = conv.signatureHash;
        if (openSessionBySave[saveId]) openSessionBySave[saveId].conv = conv;
        if (reply.res.addedCount > 0 || reply.res.editedCount > 0) {
          V.toastProgress.showSaveUpdate(reply.res);
        }
      } else if (reply && reply.needsGrant && !warnedNeedGrant) {
        warnedNeedGrant = true;
        V.toastProgress.showToast(V.i18n.t('archiveRegrantToast'), true);
      }
    } catch (err) {
      V.logger.log('warn', 'conv-lane', `conversation sync error: ${err && err.message}`);
    } finally {
      inFlightBySave[saveId] = false;
    }
  }

  async function captureClosedSummary(saveId, closedSession, entry, st, deps) {
    const V = globalThis.VSD;
    await new Promise((r) => setTimeout(r, V.CONV_SUMMARY_SETTLE_MS));
    if (currentSaveId() !== saveId) return;
    const sumReply = await deps.callHook({
      type: V.ACTION_COLLECT_CONV_SUMMARY,
      options: {
        lockKey: st && st.lockKey,
        sinceAt: closedSession.openedAt,
        knownMemoryKeys: closedSession.memoryKeys,
        npcName: closedSession.conv && closedSession.conv.npcName
      }
    }).catch(() => null);
    const hit = sumReply && sumReply.summary;
    if (!hit || !hit.summary) return;

    const baseConv = closedSession.conv || {};
    const convPayload = {
      ...baseConv,
      convKey: closedSession.convKey,
      saveId,
      summary: hit.summary,
      summarySource: hit.source || 'state-memory',
      capturedAt: hit.capturedAt || new Date().toISOString(),
      messages: []
    };
    const preferredLabel = entry.customTitle || entry.character || baseConv.playerName || entry.title;
    const reply = await deps.sendRuntime({
      action: V.ACTION_ARCHIVE_CONV_ONLY,
      conversation: convPayload,
      options: { preferredLabel }
    });
    if (reply && reply.ok && reply.res && reply.res.summarySaved) {
      V.toastProgress.showSaveUpdate(reply.res);
    }
  }

  async function saveActiveNow(options = {}, deps) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const useArchive = !options.save || options.save.destination === V.DEST_ARCHIVE;
    try {
      const { conversation } = await deps.callHook({ type: V.ACTION_COLLECT_CONV, options });
      if (!conversation) {
        V.toastProgress.showToast(t('convNoneOpen'), true);
        return;
      }
      if (!conversation.messages || conversation.messages.length === 0) {
        V.toastProgress.showToast(t('convNoMessages'), true);
        return;
      }
      const key = convKeyOf(conversation);
      if (useArchive) {
        const reply = await deps.sendRuntime({
          action: V.ACTION_ARCHIVE_CONV_ONLY,
          conversation,
          options
        });
        if (reply && reply.ok && reply.res) {
          lastSavedSigByKey[key] = conversation.signatureHash;
          V.toastProgress.showSaveUpdate(reply.res);
        } else {
          V.toastProgress.showToast(t('failed', (reply && reply.error) || t('saveCancelled')), true);
        }
        return;
      }
      const built = V.conversationLedger.buildConversationDownloadFiles(conversation, {
        saveId: conversation.saveId,
        playerName: conversation.playerName
      });
      const storyFolder = deps.safeName(options.preferredLabel || conversation.playerName || `save_${conversation.saveId || 'story'}`);
      const files = [
        { filename: `${built.stem}.md`, mime: 'text/markdown', text: built.mdText },
        { filename: `${built.stem}.json`, mime: 'application/json', text: built.jsonText }
      ];
      let lastPath = '';
      for (const f of files) {
        const url = URL.createObjectURL(new Blob([f.text], { type: f.mime }));
        const reply = await deps.sendRuntime({
          action: V.ACTION_DELIVER,
          save: options.save,
          storyFolder,
          subFolder: V.CONVERSATIONS_DIRNAME,
          filename: f.filename,
          url
        });
        setTimeout(() => URL.revokeObjectURL(url), V.BLOB_REVOKE_DELAY_MS);
        if (!reply || !reply.ok) {
          V.toastProgress.showToast(t('failed', (reply && reply.error) || t('saveCancelled')), true);
          return;
        }
        lastPath = reply.path;
      }
      V.toastProgress.showToast(t('savedTo', t('convDownloadDone', conversation.npcName, conversation.messages.length), lastPath));
    } catch (error) {
      V.logger.log('error', 'conv-lane', error.message);
      V.toastProgress.showToast(t('failed', error.message), true);
    }
  }

  function scheduleDialogCheck(deps) {
    const V = globalThis.VSD;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => { probeAndSync(deps).catch(() => {}); }, V.CONV_LANE_SETTLE_MS);
  }

  function start(deps) {
    const V = globalThis.VSD;
    setInterval(() => { probeAndSync(deps).catch(() => {}); }, V.CONV_LANE_POLL_MS);
    setTimeout(() => { probeAndSync(deps).catch(() => {}); }, V.READY_GRACE_MS);

    if (typeof MutationObserver === 'function' && !observer) {
      observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          const target = m.target && m.target.nodeType === 1 ? m.target : m.target && m.target.parentElement;
          if (target && target.closest && target.closest(V.UI_SELECTORS.CONV_DIALOG)) {
            scheduleDialogCheck(deps);
            return;
          }
          for (const added of (m.addedNodes || [])) {
            if (added.nodeType === 1 && (added.matches?.(V.UI_SELECTORS.CONV_DIALOG) || added.querySelector?.(V.UI_SELECTORS.CONV_DIALOG))) {
              scheduleDialogCheck(deps);
              return;
            }
          }
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    }
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.conversationLane = { start, probeAndSync, saveActiveNow };
})();
