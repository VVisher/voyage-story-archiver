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

  const networkSummaryCaptures = [];

  function resolvePlayerName(domPlayer) {
    const V = globalThis.VSD;
    const SI = V && V.stateInspector;
    const found = V && V.worldState && typeof V.worldState.discoverLiveState === 'function'
      ? V.worldState.discoverLiveState({ clone: false })
      : null;
    if (found && found.state && SI && typeof SI.resolveCharacterNameById === 'function') {
      const resolved = SI.resolveCharacterNameById(found.state, domPlayer);
      if (resolved) return resolved;
    }
    if (domPlayer && !(SI && SI.looksLikeEntityId && SI.looksLikeEntityId(domPlayer))) return domPlayer;
    return null;
  }

  function snapshotMemoryKeys() {
    const V = globalThis.VSD;
    const SI = V && V.stateInspector;
    const found = V && V.worldState && typeof V.worldState.discoverLiveState === 'function'
      ? V.worldState.discoverLiveState({ clone: false })
      : null;
    if (!found || !found.state || !SI) return [];
    const info = SI.inspectStateParty(found.state);
    if (!info || !info.memory) return [];
    return SI.extractStateMemories(info.memory).map((m) => SI.hashText(`${m.id || ''}|${m.text}`));
  }

  function findSummaryStrings(node, depth = 0, out = []) {
    if (!node || typeof node !== 'object' || depth > 5) return out;
    if (Array.isArray(node)) {
      for (const x of node) findSummaryStrings(x, depth + 1, out);
      return out;
    }
    for (const key of ['conversationSummary', 'summary', 'memorySummary', 'narrativeSummary']) {
      if (typeof node[key] === 'string' && node[key].trim().length >= 20) out.push(node[key].trim());
    }
    for (const [k, v] of Object.entries(node)) {
      if (v && typeof v === 'object' && /conv|summary|memor|end|finish|result|data/i.test(k)) {
        findSummaryStrings(v, depth + 1, out);
      }
    }
    return out;
  }

  function recordNetworkSummaryCandidate(url, body) {
    const V = globalThis.VSD;
    if (!body || typeof body !== 'object') return;
    if (!/conv|summary|memor|graphql/i.test(String(url || '')) && !JSON.stringify(body).includes('Summary')) return;
    const hits = findSummaryStrings(body);
    if (hits.length === 0) return;
    for (const text of hits) {
      networkSummaryCaptures.push({ at: Date.now(), url: String(url || ''), text });
    }
    while (networkSummaryCaptures.length > (V.MAX_CONV_SUMMARY_CAPTURES_COUNT || 10)) {
      networkSummaryCaptures.shift();
    }
  }

  function collectConversationSummary({ sinceAt = 0, knownMemoryKeys = [], npcName = '' } = {}) {
    const V = globalThis.VSD;
    const SI = V && V.stateInspector;
    const known = new Set(knownMemoryKeys || []);
    const npcLower = String(npcName || '').toLowerCase();

    const found = V && V.worldState && typeof V.worldState.discoverLiveState === 'function'
      ? V.worldState.discoverLiveState({ clone: false })
      : null;
    if (found && found.state && SI) {
      const info = SI.inspectStateParty(found.state);
      const memories = info && info.memory ? SI.extractStateMemories(info.memory) : [];
      const added = memories.filter((m) => !known.has(SI.hashText(`${m.id || ''}|${m.text}`)));
      const hit = (npcLower && added.find((m) => m.text.toLowerCase().includes(npcLower)))
        || added[added.length - 1];
      if (hit && hit.text) return { summary: hit.text.trim(), source: 'state-memory', capturedAt: new Date().toISOString() };
    }

    const cutoff = sinceAt ? sinceAt - 4000 : 0;
    const netHits = networkSummaryCaptures.filter((c) => c.at >= cutoff);
    const netPick = (npcLower && netHits.find((c) => c.text.toLowerCase().includes(npcLower))) || netHits[netHits.length - 1];
    if (netPick) return { summary: netPick.text, source: 'network', capturedAt: new Date().toISOString() };
    return null;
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
    const playerName = resolvePlayerName(domPlayer);
    const messages = extractMessages(scrollEl, npcName, playerName);
    const portraitImg = dialog.querySelector(`${V.UI_SELECTORS.CONV_PORTRAIT_BTN} img`);
    const storyTurn = V.worldDom && typeof V.worldDom.latestVisibleTurn === 'function'
      ? V.worldDom.latestVisibleTurn()
      : null;
    const signatureHash = textHash(messages.map((m) => `${m.index}:${m.contentHash}`).join('\n'));
    return {
      saveId: new URLSearchParams(location.search).get('saveId') || null,
      npcName,
      playerName,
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
    summarizeActiveConversation,
    snapshotMemoryKeys,
    recordNetworkSummaryCandidate,
    collectConversationSummary
  };
})();
