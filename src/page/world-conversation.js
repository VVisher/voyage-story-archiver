// MAIN-world DOM extractor for Voyage open NPC Conversation modals (1:1 messages + action/speech segments).
(() => {
  'use strict';

  function textHash(str) {
    const V = globalThis.VSD;
    if (V && V.compaction && typeof V.compaction.hashText === 'function') {
      return V.compaction.hashText(str);
    }
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function isConversationDialog(dialog) {
    const V = globalThis.VSD;
    if (!dialog || dialog.getAttribute('data-state') === 'closed') return false;
    return Boolean(
      dialog.querySelector(V.UI_SELECTORS.CONV_SCROLL)
      || dialog.querySelector(V.UI_SELECTORS.CONV_TEXTAREA)
      || dialog.querySelector(V.UI_SELECTORS.CONV_PORTRAIT_BTN)
    );
  }

  function findOpenConversationDialog() {
    const V = globalThis.VSD;
    const dialogs = [...document.querySelectorAll(V.UI_SELECTORS.CONV_DIALOG)];
    for (let i = dialogs.length - 1; i >= 0; i--) {
      if (isConversationDialog(dialogs[i])) return dialogs[i];
    }
    return null;
  }

  function isHiddenLayer(el, stopAt) {
    let cur = el;
    while (cur && cur !== stopAt) {
      if (cur.getAttribute && cur.getAttribute('aria-hidden') === 'true') return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function findMessageScrollContainer(dialog) {
    const V = globalThis.VSD;
    const scrolls = [...dialog.querySelectorAll(V.UI_SELECTORS.CONV_SCROLL)];
    if (scrolls.length === 0) return null;
    const visibleWithMessages = scrolls.find(
      (s) => !isHiddenLayer(s, dialog) && Boolean(s.querySelector(V.UI_SELECTORS.VOYAGE_TEXT_SPAN))
    );
    if (visibleWithMessages) return visibleWithMessages;
    const visibleScroll = scrolls.find((s) => !isHiddenLayer(s, dialog));
    if (visibleScroll) return visibleScroll;
    return scrolls[scrolls.length - 1];
  }

  function extractNpcName(dialog) {
    const V = globalThis.VSD;
    const portraitBtn = dialog.querySelector(V.UI_SELECTORS.CONV_PORTRAIT_BTN);
    if (portraitBtn) {
      const m = (portraitBtn.getAttribute('aria-label') || '').match(V.UI_SELECTORS.CONV_PORTRAIT_FOR_RE);
      if (m && m[1].trim()) return m[1].trim();
    }
    const heading = dialog.querySelector(V.UI_SELECTORS.CONV_TITLE_SPAN);
    if (heading && (heading.textContent || '').trim()) return heading.textContent.trim();
    const textarea = dialog.querySelector(V.UI_SELECTORS.CONV_TEXTAREA);
    if (textarea) {
      const m = (textarea.getAttribute('aria-label') || '').match(V.UI_SELECTORS.CONV_SAY_TO_RE);
      if (m && m[1].trim()) return m[1].trim();
    }
    return null;
  }

  function collectSegments(node, out, V) {
    if (!node) return;
    if (node.nodeType === 3) {
      const val = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (val) out.push({ kind: 'speech', text: val });
      return;
    }
    if (node.nodeType !== 1) return;
    const isAction = Boolean(
      (node.matches && node.matches(V.UI_SELECTORS.CONV_ITALIC_ACTION))
      || node.tagName === 'EM'
      || node.tagName === 'I'
    );
    if (isAction) {
      const val = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (val) out.push({ kind: 'action', text: val });
      return;
    }
    for (const child of node.childNodes) collectSegments(child, out, V);
  }

  function extractBubbleContent(row, V) {
    const textRoot = row.querySelector(V.UI_SELECTORS.VOYAGE_TEXT_SPAN) || row;
    const segments = [];
    collectSegments(textRoot, segments, V);
    const rawText = (textRoot.innerText || textRoot.textContent || '').trim();
    const rawHtml = textRoot.innerHTML || '';
    const text = segments.length > 0
      ? segments.map((s) => (s.kind === 'action' ? `*${s.text}*` : s.text)).join(' ')
      : rawText;
    return { text, segments, rawText, rawHtml };
  }

  function resolveMessageListRoot(scrollEl, V) {
    const first = scrollEl.firstElementChild;
    if (!first) return scrollEl;
    const looksLikeRow = first.classList.contains('justify-end')
      || first.classList.contains('justify-start')
      || Boolean(first.querySelector(`:scope > ${V.UI_SELECTORS.CONV_PLAYER_BUBBLE}`));
    return looksLikeRow ? scrollEl : first;
  }

  function extractMessages(scrollEl, npcName, playerName) {
    const V = globalThis.VSD;
    const root = resolveMessageListRoot(scrollEl, V);
    const rows = [...root.children];
    const messages = [];
    for (const row of rows) {
      const isPlayer = row.classList.contains('justify-end') || Boolean(row.querySelector(V.UI_SELECTORS.CONV_PLAYER_BUBBLE));
      const isNpc = row.classList.contains('justify-start') || Boolean(row.querySelector(V.UI_SELECTORS.CONV_AVATAR_SLOT));
      const bubble = extractBubbleContent(row, V);
      if (!bubble.rawText && bubble.segments.length === 0) continue;
      if (!isPlayer && !isNpc && !row.querySelector(V.UI_SELECTORS.VOYAGE_TEXT_SPAN)) continue;
      const role = isPlayer ? 'player' : 'npc';
      const speaker = isPlayer
        ? (playerName || V.i18n.t('convUnknownPlayer'))
        : (npcName || V.i18n.t('convUnknownNpc'));
      const contentHash = textHash(`${role}|${speaker}|${bubble.rawText}`);
      messages.push({
        index: messages.length,
        role,
        speaker,
        text: bubble.text,
        segments: bubble.segments,
        contentHash,
        raw: {
          text: bubble.rawText,
          html: bubble.rawHtml
        }
      });
    }
    return messages;
  }

  function summarizeActiveConversation(conv) {
    if (!conv) return null;
    return {
      npcName: conv.npcName,
      playerName: conv.playerName,
      storyTurn: conv.storyTurn,
      messageCount: conv.messageCount,
      signatureHash: conv.signatureHash,
      firstMessageHash: conv.firstMessageHash
    };
  }

  function readActiveConversation() {
    const V = globalThis.VSD;
    const dialog = findOpenConversationDialog();
    if (!dialog) return null;
    const npcName = extractNpcName(dialog) || V.i18n.t('convUnknownNpc');
    const scrollEl = findMessageScrollContainer(dialog);
    if (!scrollEl) return null;
    const domPlayer = V.worldDom && typeof V.worldDom.readDomPlayerName === 'function'
      ? V.worldDom.readDomPlayerName()
      : null;
    const messages = extractMessages(scrollEl, npcName, domPlayer);
    const portraitImg = dialog.querySelector(`${V.UI_SELECTORS.CONV_PORTRAIT_BTN} img`);
    const storyTurn = V.worldDom && typeof V.worldDom.latestVisibleTurn === 'function'
      ? V.worldDom.latestVisibleTurn()
      : null;
    const signatureHash = textHash(messages.map((m) => `${m.index}:${m.contentHash}`).join('\n'));
    return {
      saveId: new URLSearchParams(location.search).get('saveId') || null,
      npcName,
      playerName: domPlayer,
      portraitUrl: portraitImg ? portraitImg.src : null,
      storyTurn,
      messageCount: messages.length,
      signatureHash,
      firstMessageHash: messages.length > 0 ? messages[0].contentHash : null,
      lastMessageHash: messages.length > 0 ? messages[messages.length - 1].contentHash : null,
      url: location.href,
      capturedAt: new Date().toISOString(),
      messages
    };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.worldConversation = {
    findOpenConversationDialog,
    findMessageScrollContainer,
    extractNpcName,
    extractBubbleContent,
    readActiveConversation,
    summarizeActiveConversation
  };
})();
