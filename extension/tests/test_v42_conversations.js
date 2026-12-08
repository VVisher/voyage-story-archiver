// Automated tests for v4.2 Parallel NPC Conversations Lane (`conversations/` + `conv-diff/` + Catalogue card).
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

module.exports = async function runV42ConversationTests(VSD, makeFsDirHandle, tmpRoot) {
  const convRoot = path.join(tmpRoot, 'conv_tests');
  fs.mkdirSync(convRoot, { recursive: true });
  const rootHandle = makeFsDirHandle(convRoot);

  const sampleMiriMsgs = [
    {
      index: 0,
      role: 'npc',
      speaker: 'Miri',
      text: '*closes the apothecary door behind her* Wait until everyone leaves the courtyard, Baier.',
      segments: [
        { kind: 'action', text: 'closes the apothecary door behind her' },
        { kind: 'speech', text: 'Wait until everyone leaves the courtyard, Baier.' }
      ],
      contentHash: VSD.compaction.hashText('npc|Miri|closes the apothecary door behind her Wait'),
      raw: {
        text: 'closes the apothecary door behind her Wait until everyone leaves the courtyard, Baier.',
        html: '<span data-slot="voyage-text" class="italic opacity-[0.8]">closes the apothecary door behind her</span> Wait until everyone leaves the courtyard, Baier.'
      }
    },
    {
      index: 1,
      role: 'player',
      speaker: 'Baier',
      text: 'The silver-leaf shipments can wait ten minutes.',
      segments: [{ kind: 'speech', text: 'The silver-leaf shipments can wait ten minutes.' }],
      contentHash: VSD.compaction.hashText('player|Baier|The silver-leaf shipments can wait ten minutes.'),
      raw: { text: 'The silver-leaf shipments can wait ten minutes.', html: 'The silver-leaf shipments can wait ten minutes.' }
    }
  ];

  // 1. Initial write (2 messages at Turn 920)
  const r1 = await VSD.conversationArchiveStore.writeConversationArchive(rootHandle, {
    saveMeta: { saveId: '109594', character: 'Baier' },
    conversation: {
      saveId: '109594',
      npcName: 'Miri',
      playerName: 'Baier',
      storyTurn: 920,
      messageCount: 2,
      signatureHash: 'sig_2',
      firstMessageHash: sampleMiriMsgs[0].contentHash,
      url: 'https://voyage.io/play?saveId=109594',
      capturedAt: '2026-12-08T03:00:00Z',
      messages: sampleMiriMsgs
    }
  });
  assert.strictEqual(r1.addedCount, 2);
  assert.strictEqual(r1.editedCount, 0);
  assert.strictEqual(r1.totalConversations, 1);

  const convDir = path.join(convRoot, r1.folderName, 'conversations');
  const jsonlPath = path.join(convDir, `${r1.stem}.jsonl`);
  const mdPath = path.join(convDir, `${r1.stem}.md`);
  assert(fs.existsSync(jsonlPath) && fs.existsSync(mdPath), 'conversation .jsonl and .md files written');

  const jsonlBytes2 = fs.readFileSync(jsonlPath, 'utf8');
  const mdBytes2 = fs.readFileSync(mdPath, 'utf8');
  assert(mdBytes2.includes('# Conversation with Miri'), 'markdown header present');
  assert(mdBytes2.includes('*closes the apothecary door behind her*'), 'italic action formatted');

  // 2. Append messages 2..3 (now 4 total) -> prior bytes must remain prefix-identical!
  const msgs4 = [
    ...sampleMiriMsgs,
    {
      index: 2, role: 'npc', speaker: 'Miri',
      text: '*leans against the oak table* Good. Because Hobb nearly caught us by the cellar.',
      segments: [{ kind: 'action', text: 'leans against the oak table' }, { kind: 'speech', text: 'Good. Because Hobb nearly caught us by the cellar.' }],
      contentHash: VSD.compaction.hashText('npc|Miri|m3'),
      raw: { text: 'leans against the oak table Good. Because Hobb nearly caught us by the cellar.', html: '' }
    },
    {
      index: 3, role: 'player', speaker: 'Baier',
      text: 'Then keep your voice low.',
      segments: [{ kind: 'speech', text: 'Then keep your voice low.' }],
      contentHash: VSD.compaction.hashText('player|Baier|m4'),
      raw: { text: 'Then keep your voice low.', html: '' }
    }
  ];
  const r2 = await VSD.conversationArchiveStore.writeConversationArchive(rootHandle, {
    saveMeta: { saveId: '109594', character: 'Baier' },
    conversation: {
      saveId: '109594', npcName: 'Miri', playerName: 'Baier', storyTurn: 920,
      messageCount: 4, signatureHash: 'sig_4', firstMessageHash: msgs4[0].contentHash,
      messages: msgs4
    }
  });
  assert.strictEqual(r2.stem, r1.stem, 'same conversation keeps exact file stem');
  assert.strictEqual(r2.addedCount, 2);
  const jsonlBytes4 = fs.readFileSync(jsonlPath, 'utf8');
  const mdBytes4 = fs.readFileSync(mdPath, 'utf8');
  assert(jsonlBytes4.startsWith(jsonlBytes2), '.jsonl prior bytes strictly untouched on append');
  assert(mdBytes4.startsWith(mdBytes2), '.md prior bytes strictly untouched on append');

  // 3. Idempotent re-sync of same 4 messages -> zero writes/diffs
  const rIdem = await VSD.conversationArchiveStore.writeConversationArchive(rootHandle, {
    saveMeta: { saveId: '109594', character: 'Baier' },
    conversation: {
      saveId: '109594', npcName: 'Miri', playerName: 'Baier', storyTurn: 920,
      messageCount: 4, signatureHash: 'sig_4', firstMessageHash: msgs4[0].contentHash,
      messages: msgs4
    }
  });
  assert.strictEqual(rIdem.addedCount, 0);
  assert.strictEqual(rIdem.editedCount, 0);

  // 4. Edited message index 3 -> reversible conv-diff/ created without mutating jsonl prefix
  const editedMsgs = msgs4.map((m) => (m.index === 3 ? {
    ...m,
    text: 'Then lock the shutters first.',
    contentHash: VSD.compaction.hashText('player|Baier|m4-edited'),
    raw: { text: 'Then lock the shutters first.', html: '' }
  } : m));
  const rEdit = await VSD.conversationArchiveStore.writeConversationArchive(rootHandle, {
    saveMeta: { saveId: '109594', character: 'Baier' },
    conversation: {
      saveId: '109594', npcName: 'Miri', playerName: 'Baier', storyTurn: 920,
      messageCount: 4, signatureHash: 'sig_4e', firstMessageHash: editedMsgs[0].contentHash,
      messages: editedMsgs
    }
  });
  assert.strictEqual(rEdit.editedCount, 1);
  const diffDir = path.join(convDir, 'conv-diff');
  const diffs = fs.readdirSync(diffDir).filter((f) => f.endsWith('.json'));
  assert.strictEqual(diffs.length, 1);
  const diffObj = JSON.parse(fs.readFileSync(path.join(diffDir, diffs[0]), 'utf8'));
  assert.strictEqual(diffObj.oldRecord.text, 'Then keep your voice low.');
  assert.strictEqual(diffObj.newRecord.text, 'Then lock the shutters first.');
  assert.strictEqual(fs.readFileSync(jsonlPath, 'utf8'), jsonlBytes4, 'diff preserves immutable jsonl bytes');

  // 5. Distinct second Conversation at Turn 925 -> separate file, meta totalConversations=2
  const elspethMsg = [{
    index: 0, role: 'npc', speaker: 'Elspeth',
    text: 'Ardan Watch brokers confirmed six silver vials arrived intact.',
    segments: [{ kind: 'speech', text: 'Ardan Watch brokers confirmed six silver vials arrived intact.' }],
    contentHash: VSD.compaction.hashText('npc|Elspeth|t925'),
    raw: { text: 'Ardan Watch brokers confirmed six silver vials arrived intact.', html: '' }
  }];
  const rElspeth = await VSD.conversationArchiveStore.writeConversationArchive(rootHandle, {
    saveMeta: { saveId: '109594', character: 'Baier' },
    conversation: {
      saveId: '109594', npcName: 'Elspeth', playerName: 'Baier', storyTurn: 925,
      messageCount: 1, signatureHash: 'sig_e1', firstMessageHash: elspethMsg[0].contentHash,
      messages: elspethMsg
    }
  });
  assert.notStrictEqual(rElspeth.stem, r1.stem);
  assert.strictEqual(rElspeth.totalConversations, 2);

  // 6. Downloads builder & i18n HUD update formatting
  const dl = VSD.conversationLedger.buildConversationDownloadFiles({
    saveId: '109594', npcName: 'Miri', playerName: 'Baier', storyTurn: 920,
    firstMessageHash: msgs4[0].contentHash, messages: msgs4
  });
  assert(dl.mdText.includes('Hobb nearly caught us') && JSON.parse(dl.jsonText).conversation.messages.length === 4);
  assert(VSD.i18n.t('hudSaveUpdateLine', r2).includes('+2 msg saved'));

  // 7. Catalogue store conversation sync metadata preserves story metrics
  await VSD.catalogueStore.upsertAfterConversationSync(rElspeth);
  const allCat = await VSD.catalogueStore.readAll();
  if (allCat['109594']) {
    assert.strictEqual(allCat['109594'].convCount, 2);
  }
  await VSD.catalogueStore.setSaveConversations('109594', false);
  const updatedCat = await VSD.catalogueStore.readAll();
  if (updatedCat['109594']) {
    assert.strictEqual(updatedCat['109594'].saveConversations, false);
  }

  // 8. End-of-conversation summary append + idempotency
  const rSum = await VSD.conversationArchiveStore.writeConversationArchive(rootHandle, {
    saveMeta: { saveId: '109594', character: 'Baier' },
    conversation: {
      saveId: '109594', convKey: r1.convKey, npcName: 'Miri', playerName: 'Baier',
      summary: 'Baier and Miri agreed to inspect the silver-leaf vials after sundown.',
      summarySource: 'state-memory',
      messages: []
    }
  });
  assert.strictEqual(rSum.summarySaved, true);
  assert(fs.readFileSync(mdPath, 'utf8').includes('## Conversation Summary'));
  const rSumDup = await VSD.conversationArchiveStore.writeConversationArchive(rootHandle, {
    saveMeta: { saveId: '109594', character: 'Baier' },
    conversation: {
      saveId: '109594', convKey: r1.convKey, npcName: 'Miri', playerName: 'Baier',
      summary: 'Duplicate summary',
      messages: []
    }
  });
  assert.strictEqual(rSumDup.summarySaved, false);

  // 9. Resolve ECS entity UUID (`dqa5bEqA`) -> real character name (`Lisandre`)
  const ecsChars = { entities: { characters: { dqa5bEqA: { components: { Character: { name: 'Lisandre' } } } } } };
  assert.strictEqual(VSD.stateInspector.resolveCharacterNameById(ecsChars, 'dqa5bEqA'), 'Lisandre');
  assert.deepStrictEqual(VSD.stateInspector.extractCharacterNames(ecsChars), ['Lisandre']);
};
