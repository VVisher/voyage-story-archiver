// Pure append-only planner for 1:1 NPC Conversations (.jsonl, .md, and reversible conv-diff/).
(() => {
  'use strict';

  function getVsd() {
    return globalThis.VSD || {};
  }

  function hashText(str) {
    const V = getVsd();
    if (V.compaction && typeof V.compaction.hashText === 'function') {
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

  function safeSlug(text, maxLen = 40) {
    return String(text || 'npc')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, maxLen) || 'npc';
  }

  function padTurn(turn) {
    const V = getVsd();
    const width = V.TURN_PAD_WIDTH_DIGITS || 4;
    return String(Math.max(0, Number(turn) || 0)).padStart(width, '0');
  }

  function makeDiffUuid() {
    const V = getVsd();
    if (V.stateDiff && typeof V.stateDiff.makeUuid === 'function') return V.stateDiff.makeUuid();
    return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
  }

  function computeConversationKey(conv) {
    if (conv && conv.convKey) return conv.convKey;
    const npcPart = safeSlug(conv && conv.npcName, 32).toLowerCase();
    const anchor = (conv && conv.firstMessageHash) || `t${conv && conv.storyTurn != null ? conv.storyTurn : 0}`;
    return hashText(`${npcPart}|${anchor}`);
  }

  function buildConversationIdentity(conv, existingMetaEntry) {
    const convKey = (existingMetaEntry && existingMetaEntry.convKey) || computeConversationKey(conv);
    if (existingMetaEntry && existingMetaEntry.stem) {
      return {
        convKey,
        stem: existingMetaEntry.stem,
        openingTurn: existingMetaEntry.openingTurn ?? conv.storyTurn ?? 0
      };
    }
    const openingTurn = conv && conv.storyTurn != null ? conv.storyTurn : 0;
    const npcSlug = safeSlug(conv && conv.npcName, 40);
    return {
      convKey,
      openingTurn,
      stem: `conv_t${padTurn(openingTurn)}_${npcSlug}_${convKey}`
    };
  }

  function parseExistingJsonl(rawText) {
    const byIndex = new Map();
    const order = [];
    if (!rawText) return { byIndex, order };
    const lines = String(rawText).split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed);
        if (typeof obj.index === 'number') {
          byIndex.set(obj.index, obj);
          order.push(obj);
        }
      } catch (_) {
        // Ignore truncated trailing partial line
      }
    }
    return { byIndex, order };
  }

  function formatConversationHeaderMarkdown(conv, identity, saveMeta) {
    const npc = (conv && conv.npcName) || 'NPC';
    const saveId = (saveMeta && saveMeta.saveId) || (conv && conv.saveId) || '?';
    const player = (conv && conv.playerName) || (saveMeta && saveMeta.playerName) || '?';
    const lines = [
      `# Conversation with ${npc}`,
      '',
      `- **Save ID:** ${saveId}`,
      `- **Player:** ${player}`,
      `- **Opened at Turn:** ${identity.openingTurn}`,
      `- **Conversation Key:** \`${identity.convKey}\``,
      ''
    ];
    if (conv && conv.url) lines.push(`- **Source:** ${conv.url}`, '');
    lines.push('---', '');
    return `${lines.join('\n')}\n`;
  }

  function formatMessageMarkdown(msg) {
    const tag = msg.storyTurn !== null && msg.storyTurn !== undefined ? ` *(t${msg.storyTurn})*` : '';
    const body = msg.text || (msg.raw && msg.raw.text) || '';
    return `### [${msg.index + 1}] ${msg.speaker}${tag}\n\n${body}\n\n`;
  }

  function planConversationWrite({ existingJsonl, hasExistingMd, conversation, existingMetaEntry, saveMeta }) {
    const V = getVsd();
    const conv = conversation || { messages: [] };
    const identity = buildConversationIdentity(conv, existingMetaEntry);
    const { byIndex, order } = parseExistingJsonl(existingJsonl);
    const nowIso = conv.capturedAt || new Date().toISOString();
    const jsonlLines = [];
    const mdChunks = [];
    const diffDocs = [];
    const addedMessages = [];

    for (const msg of (conv.messages || [])) {
      const prev = byIndex.get(msg.index);
      const record = {
        index: msg.index,
        role: msg.role,
        speaker: msg.speaker,
        text: msg.text,
        segments: msg.segments || [],
        contentHash: msg.contentHash,
        storyTurn: conv.storyTurn ?? null,
        recordedAt: nowIso,
        raw: msg.raw || { text: msg.text || '', html: '' }
      };
      if (!prev) {
        jsonlLines.push(JSON.stringify(record));
        mdChunks.push(formatMessageMarkdown(record));
        addedMessages.push(record);
        byIndex.set(msg.index, record);
      } else if (prev.contentHash && msg.contentHash && prev.contentHash !== msg.contentHash) {
        const uuid = makeDiffUuid();
        const shortId = uuid.slice(0, V.SHORT_UUID_CHARS || 8);
        const msgPad = padTurn(msg.index);
        diffDocs.push({
          relPath: `${V.CONV_DIFF_DIRNAME || 'conv-diff'}/${identity.stem}_m${msgPad}_diff_${shortId}.json`,
          payload: {
            schemaVersion: V.SCHEMA_VERSION || 2,
            diffUuid: uuid,
            convKey: identity.convKey,
            stem: identity.stem,
            npcName: conv.npcName,
            messageIndex: msg.index,
            storyTurn: conv.storyTurn ?? null,
            detectedAt: nowIso,
            oldRecord: prev,
            newRecord: record
          }
        });
      }
    }

    const mdInitHeaderText = !hasExistingMd && mdChunks.length > 0
      ? formatConversationHeaderMarkdown(conv, identity, saveMeta)
      : '';
    let summarySaved = false;
    const summaryText = typeof conv.summary === 'string' ? conv.summary.trim() : '';
    if (summaryText && (!existingMetaEntry || !existingMetaEntry.summaryRecorded)) {
      jsonlLines.push(JSON.stringify({
        type: 'summary',
        index: null,
        npcName: conv.npcName,
        speaker: 'Summary',
        text: summaryText,
        source: conv.summarySource || 'state-memory',
        recordedAt: nowIso
      }));
      mdChunks.push(`---\n\n## Conversation Summary\n\n${summaryText}\n\n`);
      summarySaved = true;
    }

    const metaEntry = {
      convKey: identity.convKey,
      stem: identity.stem,
      npcName: conv.npcName,
      playerName: conv.playerName || (existingMetaEntry && existingMetaEntry.playerName) || null,
      openingTurn: identity.openingTurn,
      latestTurn: conv.storyTurn ?? (existingMetaEntry && existingMetaEntry.latestTurn) ?? null,
      firstMessageHash: (conv.messages && conv.messages[0] && conv.messages[0].contentHash)
        || (existingMetaEntry && existingMetaEntry.firstMessageHash) || null,
      lastMessageHash: (conv.messages && conv.messages.length
        ? conv.messages[conv.messages.length - 1].contentHash
        : (existingMetaEntry && existingMetaEntry.lastMessageHash) || null),
      totalMessages: Math.max(order.length + addedMessages.length, (conv.messages || []).length),
      diffCount: ((existingMetaEntry && existingMetaEntry.diffCount) || 0) + diffDocs.length,
      summary: summaryText || (existingMetaEntry && existingMetaEntry.summary) || null,
      summaryRecorded: Boolean(summarySaved || (existingMetaEntry && existingMetaEntry.summaryRecorded)),
      updatedAt: nowIso
    };

    return {
      convKey: identity.convKey,
      stem: identity.stem,
      jsonlRelPath: `${identity.stem}.jsonl`,
      mdRelPath: `${identity.stem}.md`,
      jsonlAppendText: jsonlLines.length > 0 ? `${jsonlLines.join('\n')}\n` : '',
      mdAppendText: `${mdInitHeaderText}${mdChunks.join('')}`,
      addedCount: addedMessages.length,
      editedCount: diffDocs.length,
      summarySaved,
      totalMessages: metaEntry.totalMessages,
      diffDocs,
      metaEntry
    };
  }

  function buildConversationDownloadFiles(conv, saveMeta) {
    const identity = buildConversationIdentity(conv, null);
    const header = formatConversationHeaderMarkdown(conv, identity, saveMeta);
    const mdBody = (conv.messages || []).map((m) => formatMessageMarkdown({
      ...m,
      storyTurn: conv.storyTurn ?? null
    })).join('');
    const jsonPayload = {
      schemaVersion: (getVsd().SCHEMA_VERSION) || 2,
      exportedAt: new Date().toISOString(),
      convKey: identity.convKey,
      stem: identity.stem,
      conversation: conv
    };
    return {
      convKey: identity.convKey,
      stem: identity.stem,
      mdText: `${header}${mdBody}`,
      jsonText: JSON.stringify(jsonPayload, null, 2)
    };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.conversationLedger = {
    computeConversationKey,
    buildConversationIdentity,
    parseExistingJsonl,
    formatConversationHeaderMarkdown,
    formatMessageMarkdown,
    planConversationWrite,
    buildConversationDownloadFiles
  };
  if (typeof module !== 'undefined') module.exports = globalThis.VSD.conversationLedger;
})();
