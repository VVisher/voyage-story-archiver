// Parallel 3rd-lane backend archive store for NPC Conversations (<storyDir>/conversations/).
(() => {
  'use strict';

  const META_FILENAME = 'conversations_meta.json';

  async function ensureSubdir(dirHandle, name) {
    return dirHandle.getDirectoryHandle(name, { create: true });
  }

  async function writeNestedText(rootDir, relPath, text) {
    const parts = String(relPath).split('/').filter(Boolean);
    const fileName = parts.pop();
    let dir = rootDir;
    for (const seg of parts) dir = await ensureSubdir(dir, seg);
    await globalThis.VSD.archiveStore.writeTextFile(dir, fileName, text);
  }

  async function readExistingConvMeta(convDir, saveId) {
    const V = globalThis.VSD;
    const raw = await V.archiveStore.readJsonFile(convDir, META_FILENAME);
    if (raw && typeof raw === 'object' && raw.conversations) return raw;
    return { schemaVersion: V.SCHEMA_VERSION, saveId, conversations: {} };
  }

  async function writeConversationArchive(rootHandle, { conversation, saveMeta }) {
    const V = globalThis.VSD;
    const store = V.archiveStore;
    const saveId = (saveMeta && saveMeta.saveId) || (conversation && conversation.saveId);
    if (!saveId) throw new Error('Missing saveId for conversation archive write.');

    const storyDirMeta = {
      saveId,
      title: (saveMeta && saveMeta.title) || (conversation && conversation.npcName) || 'Story',
      character: (saveMeta && saveMeta.character) || (conversation && conversation.playerName) || ''
    };
    const preferredLabel = storyDirMeta.character || storyDirMeta.title || 'story';
    const { dir: storyDir, folderName } = await store.resolveStoryDir(rootHandle, saveId, preferredLabel);
    const convDir = await ensureSubdir(storyDir, V.CONVERSATIONS_DIRNAME);
    const meta = await readExistingConvMeta(convDir, saveId);

    const candidateKey = V.conversationLedger.computeConversationKey(conversation);
    const existingMetaEntry = meta.conversations[candidateKey] || null;
    const identity = V.conversationLedger.buildConversationIdentity(conversation, existingMetaEntry);

    const existingJsonl = await store.readTextFile(convDir, `${identity.stem}.jsonl`);
    const existingMd = await store.readTextFile(convDir, `${identity.stem}.md`);

    const plan = V.conversationLedger.planConversationWrite({
      existingJsonl,
      hasExistingMd: Boolean(existingMd && existingMd.length > 0),
      conversation,
      existingMetaEntry,
      saveMeta: storyDirMeta
    });

    if (plan.jsonlAppendText) {
      await store.appendTextFile(convDir, plan.jsonlRelPath, plan.jsonlAppendText);
    }
    if (plan.mdAppendText) {
      await store.appendTextFile(convDir, plan.mdRelPath, plan.mdAppendText);
    }
    for (const diff of plan.diffDocs) {
      await writeNestedText(convDir, diff.relPath, JSON.stringify(diff.payload, null, 2));
    }

    meta.conversations[plan.convKey] = plan.metaEntry;
    meta.updatedAt = new Date().toISOString();
    meta.totalConversations = Object.keys(meta.conversations).length;
    await store.writeTextFile(convDir, META_FILENAME, JSON.stringify(meta, null, 2));

    return {
      conversationOnly: true,
      folderName,
      saveId,
      convKey: plan.convKey,
      stem: plan.stem,
      npcName: conversation.npcName,
      storyTurn: conversation.storyTurn ?? null,
      addedCount: plan.addedCount,
      editedCount: plan.editedCount,
      summarySaved: plan.summarySaved,
      totalMessages: plan.totalMessages,
      totalConversations: meta.totalConversations,
      firstMessageHash: plan.metaEntry.firstMessageHash
    };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.conversationArchiveStore = {
    writeConversationArchive,
    META_FILENAME
  };
})();
