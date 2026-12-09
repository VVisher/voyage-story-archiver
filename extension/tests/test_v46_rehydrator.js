// v4.6 tests: root anchor ledger (`voyage_archiver_anchor.json`) & deep depth-2 disk re-hydration.
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

module.exports = async function runV46RehydratorTests(VSD, makeFsDirHandle, tmpRoot) {
  const root = path.join(tmpRoot, 'v46_voyage_stories');
  fs.mkdirSync(root, { recursive: true });
  const rootHandle = makeFsDirHandle(root);

  // 1. Seed a top-level story + nested Lisandre/ story on disk (matching real Voyage Stories layout)
  const s1 = path.join(root, '109594_Baier');
  fs.mkdirSync(path.join(s1, 'gamestate', 'gst-diff'), { recursive: true });
  fs.mkdirSync(path.join(s1, 'conversations'), { recursive: true });
  fs.writeFileSync(path.join(s1, 'story.json'), JSON.stringify({
    source: { saveId: '109594', url: 'https://voyage.io/play?saveId=109594' },
    adventure: { character: 'Baier', title: 'Baier' },
    compaction: { reachedCompactionFloor: true, compactedThroughTurn: 809, summaryBlockCount: 4 }
  }));
  fs.writeFileSync(path.join(s1, 'turns_meta.json'), JSON.stringify({ saveId: '109594', firstTurn: 1, lastTurn: 920, turnCount: 920 }));
  fs.writeFileSync(path.join(s1, 'gamestate', 'state_meta.json'), JSON.stringify({ saveId: '109594', stateUuid: 'uuid-920', turn: 920, diffCount: 14 }));
  fs.writeFileSync(path.join(s1, 'conversations', 'conversations_meta.json'), JSON.stringify({
    saveId: '109594',
    conversations: { c1: { npcName: 'Miri', totalMessages: 6, latestTurn: 920, updatedAt: '2026-12-08T10:00:00Z' } }
  }));

  const s2 = path.join(root, 'Lisandre', '1717293_D4_-_Morning');
  fs.mkdirSync(s2, { recursive: true });
  fs.writeFileSync(path.join(s2, 'story.json'), JSON.stringify({
    source: { saveId: '1717293' },
    adventure: { title: 'D4 - Morning' },
    compaction: { reachedCompactionFloor: true, compactedThroughTurn: 208, summaryBlockCount: 7 }
  }));
  fs.writeFileSync(path.join(s2, 'turns_meta.json'), JSON.stringify({ saveId: '1717293', firstTurn: 208, lastTurn: 299, turnCount: 92 }));

  // 2. Empty extension storage -> scanAndRehydrateArchive rebuilds Catalogue, Bounds, Settings + writes anchor
  const res = await VSD.archiveRehydrator.scanAndRehydrateArchive(rootHandle, {
    existingCatalogue: {},
    existingBounds: {},
    existingSettings: {}
  });
  assert.strictEqual(res.discoveredCount, 2);
  assert.strictEqual(res.catalogue['109594'].lastTurn, 920);
  assert.strictEqual(res.catalogue['109594'].lastStateUuid, 'uuid-920');
  assert.strictEqual(res.catalogue['109594'].convCount, 1);
  assert.strictEqual(res.catalogue['1717293'].folderName, 'Lisandre/1717293_D4_-_Morning');
  assert.strictEqual(res.catalogue['1717293'].compactedThroughTurn, 208);
  assert.strictEqual(res.baselineBounds['1717293'].verified, true);
  assert.strictEqual(res.settings.destination, VSD.DEST_ARCHIVE);

  const anchorPath = path.join(root, VSD.ARCHIVE_ANCHOR_FILENAME);
  assert(fs.existsSync(anchorPath), 'voyage_archiver_anchor.json must be written at archive root');

  // 3. Re-reading when storage is wiped again preserves custom title from anchor
  const anchor = JSON.parse(fs.readFileSync(anchorPath, 'utf8'));
  anchor.catalogue['1717293'].customTitle = 'Lisandre (Main)';
  fs.writeFileSync(anchorPath, JSON.stringify(anchor, null, 2));
  const res2 = await VSD.archiveRehydrator.scanAndRehydrateArchive(rootHandle);
  assert.strictEqual(res2.anchorFound, true);
  assert.strictEqual(res2.catalogue['1717293'].title, 'Lisandre (Main)');

  // 4. resolveStoryDir finds depth-2 nested story folder instead of creating duplicate at root
  const resolvedNested = await VSD.archiveStore.resolveStoryDir(rootHandle, '1717293', 'Lisandre');
  assert.strictEqual(resolvedNested.folderName, 'Lisandre/1717293_D4_-_Morning');
};
