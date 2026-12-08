// Atomic parallel Catalogue, 3-zone turn breakdown, wind-back floor guard, and Archive Migrator tests.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

function enrichDirHandleWithRemove(makeFsDirHandle, rootPath) {
  const base = makeFsDirHandle(rootPath);
  return {
    ...base,
    async isSameEntry(other) {
      return other && other._diskPath === rootPath;
    },
    _diskPath: rootPath,
    async getDirectoryHandle(name, opts = {}) {
      const sub = path.join(rootPath, name);
      if (!fs.existsSync(sub)) {
        if (!opts.create) throw new Error('ENOENT');
        fs.mkdirSync(sub, { recursive: true });
      }
      return enrichDirHandleWithRemove(makeFsDirHandle, sub);
    },
    async getFileHandle(name, opts = {}) {
      const fh = await base.getFileHandle(name, opts);
      const fp = path.join(rootPath, name);
      return {
        ...fh,
        async getFile() {
          const buf = fs.readFileSync(fp);
          return {
            size: buf.length,
            async text() { return buf.toString('utf8'); },
            async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); }
          };
        },
        async createWritable(wOpts = {}) {
          const orig = await fh.createWritable(wOpts);
          return {
            ...orig,
            async write(chunk) {
              if (chunk instanceof ArrayBuffer) return orig.write(Buffer.from(chunk));
              return orig.write(chunk);
            }
          };
        }
      };
    },
    async *entries() {
      for (const dirent of fs.readdirSync(rootPath, { withFileTypes: true })) {
        const child = path.join(rootPath, dirent.name);
        yield [dirent.name, dirent.isDirectory()
          ? enrichDirHandleWithRemove(makeFsDirHandle, child)
          : { kind: 'file', name: dirent.name }];
      }
    },
    async removeEntry(name, opts = {}) {
      fs.rmSync(path.join(rootPath, name), { recursive: Boolean(opts.recursive), force: true });
    }
  };
}

module.exports = async function runParallelCatalogueAndMigrationTests(VSD, makeFsDirHandle) {
  const memStorage = {};
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          if (Array.isArray(key)) return Object.fromEntries(key.map((k) => [k, memStorage[k]]));
          return { [key]: memStorage[key] };
        },
        async set(patch) {
          await new Promise((r) => setTimeout(r, 4));
          Object.assign(memStorage, patch);
        }
      }
    }
  };

  // 1. Regression check for #1679534: uncompacted 19-turn story stopped at Turns 10..19 MUST NOT invent Compacted <=t9!
  const uncompactedPartial = VSD.compaction.evaluateCompaction(
    Array.from({ length: 10 }, (_, i) => ({ number: 10 + i })),
    [],
    { hasShowPreviousButton: false, windbackExhausted: true }
  );
  assert.strictEqual(uncompactedPartial.reachedCompactionFloor, false, 'Turns 10..19 with 0 summary cards must NOT claim compaction floor');
  assert.strictEqual(uncompactedPartial.compactedThroughTurn, null, 'Must never fabricate Compacted <=t9');

  // 2. Atomic parallel multi-story Catalogue locking & 3-zone metrics (`rescuedTurnsCount`)
  const lockedBatch = await VSD.catalogueStore.lockSessions([
    { saveId: '1623613', character: 'Baier', url: 'https://voyage.io/play?saveId=1623613&room=AAA', tabId: 11 },
    { saveId: '399535', character: 'Rael', url: 'https://voyage.io/play?saveId=399535&room=BBB', tabId: 12 }
  ]);
  assert.strictEqual(lockedBatch.length, 2);
  assert.strictEqual(lockedBatch[0].entry.url, 'https://voyage.io/play?saveId=1623613');

  // Simulate story archived from t345..t672 while Voyage's current live window is t573..t672 (wall <=t636) -> 228 rescued!
  await Promise.all([
    VSD.catalogueStore.upsertAfterArchive(
      {
        saveId: '1623613', folderName: '1623613_Baier',
        firstTurn: 345, lastTurn: 672, totalTurns: 328,
        liveFirstTurn: 573, liveLastTurn: 672, liveTurnCount: 100, liveFloorAuthoritative: true,
        compactedThroughTurn: 636, compactedCount: 4, reachedCompactionFloor: true,
        stateResult: { turn: 672, stateUuid: 'uuid-baier' }
      },
      { adventure: { character: 'Baier' }, source: { url: 'https://voyage.io/play?saveId=1623613' } },
      { trackSave: true, markBaselineComplete: true }
    ),
    VSD.catalogueStore.upsertAfterArchive(
      {
        saveId: '399535', folderName: '399535_Rael',
        firstTurn: 0, lastTurn: 84, totalTurns: 85,
        liveFirstTurn: 0, liveLastTurn: 84, liveTurnCount: 85, liveFloorAuthoritative: true,
        compactedThroughTurn: null, compactedCount: 0, reachedCompactionFloor: true,
        stateResult: { turn: 84, stateUuid: 'uuid-rael' }
      },
      { adventure: { character: 'Rael' }, source: { url: 'https://voyage.io/play?saveId=399535' } },
      { trackSave: true, markBaselineComplete: true }
    )
  ]);

  const cat1 = await VSD.catalogueStore.readAll();
  assert.strictEqual(cat1['1623613'].rescuedTurnsCount, 228, '573 - 345 = 228 turns preserved on disk past Voyage live floor');
  assert.strictEqual(cat1['1623613'].liveFirstTurn, 573);
  assert.strictEqual(cat1['1623613'].compactedThroughTurn, 636);
  assert.strictEqual(cat1['399535'].rescuedTurnsCount, 0);

  // 3. Rename, Pause/Resume, and Status Resolution (`Active`, `Paused`, `Missing`)
  await VSD.catalogueStore.renameSave('1623613', 'Baier — Willowford', '1623613_Baier_Willowford');
  // Subsequent auto-save must NOT overwrite user's customTitle!
  await VSD.catalogueStore.upsertAfterArchive(
    { saveId: '1623613', folderName: '1623613_Baier_Willowford', firstTurn: 345, lastTurn: 673, totalTurns: 329, reachedCompactionFloor: false },
    { adventure: { title: 'Voyage Story' }, source: { url: 'https://voyage.io/play?saveId=1623613' } },
    { trackSave: true }
  );
  const afterRename = (await VSD.catalogueStore.readAll())['1623613'];
  assert.strictEqual(afterRename.title, 'Baier — Willowford', 'customTitle must survive subsequent Voyage Story auto-saves');

  await VSD.catalogueStore.setTrackedFromPopup('399535', 'Rael', false);
  const pausedEntry = (await VSD.catalogueStore.readAll())['399535'];
  assert.strictEqual(VSD.catalogueItemCard.resolveTrackerStatus(pausedEntry, { permissionGranted: true, existsInCurrent: true }).code, 'paused');
  assert.strictEqual(VSD.catalogueItemCard.resolveTrackerStatus(afterRename, { permissionGranted: true, existsInCurrent: false }).code, 'missing');
  assert.strictEqual(VSD.catalogueItemCard.resolveTrackerStatus(afterRename, { permissionGranted: true, existsInCurrent: true }).code, 'active');

  // 4. Archive Folder Move, Empty-Switch `Missing` Detection, 1-Click Recovery, Rename & Delete on Disk
  const oldTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsd-mig-old-'));
  const newTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsd-mig-new-'));
  const emptyTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsd-mig-empty-'));
  try {
    const oldRoot = enrichDirHandleWithRemove(makeFsDirHandle, oldTmp);
    const newRoot = enrichDirHandleWithRemove(makeFsDirHandle, newTmp);
    const emptyRoot = enrichDirHandleWithRemove(makeFsDirHandle, emptyTmp);

    await VSD.archiveStore.writeSaveArchive(oldRoot, {
      schemaVersion: VSD.SCHEMA_VERSION,
      exportedAt: '2026-12-06T09:00:00Z',
      kind: 'world-save',
      source: { saveId: '1623613' },
      adventure: { character: 'Baier' },
      turns: [{ number: 345, text: 'Baier: Keep this pre-compaction turn safe.' }],
      diagnostics: { complete: true }
    }, { format: VSD.FORMAT_BOTH, preferredLabel: 'Baier_Willowford' });

    const renamedFolder = await VSD.archiveMigrator.renameStoryFolder(oldRoot, '1623613', '1623613_Baier_Willowford', 'Baier Manor');
    assert.strictEqual(renamedFolder, '1623613_Baier_Manor');
    assert(fs.existsSync(path.join(oldTmp, '1623613_Baier_Manor', 'turns.jsonl')));
    assert(!fs.existsSync(path.join(oldTmp, '1623613_Baier_Willowford')));

    // Move oldRoot -> newRoot (`deleteSource: true`)
    const mig = await VSD.archiveMigrator.migrateArchiveRoot(oldRoot, newRoot, await VSD.catalogueStore.readAll(), { deleteSource: true });
    assert.strictEqual(mig.movedFolders, 1);
    assert(fs.existsSync(path.join(newTmp, '1623613_Baier_Manor', 'turns.jsonl')), 'moved folder exists in newRoot');
    assert(!fs.existsSync(path.join(oldTmp, '1623613_Baier_Manor')), 'old folder removed after byte-verified move');

    // Simulate switching to emptyRoot without moving -> health detects Missing + canRecoverFromPrev!
    const health = await VSD.archiveMigrator.inspectCatalogueHealth(emptyRoot, newRoot, {
      '1623613': { saveId: '1623613', folderName: '1623613_Baier_Manor', totalTurns: 1 }
    });
    assert.strictEqual(health['1623613'].existsInCurrent, false);
    assert.strictEqual(health['1623613'].canRecoverFromPrev, true);

    // 1-click recover from prev (`newRoot`) into `emptyRoot`
    const rec = await VSD.archiveMigrator.recoverStoryFromPrev(newRoot, emptyRoot, { saveId: '1623613', folderName: '1623613_Baier_Manor' }, { deleteSource: true });
    assert.strictEqual(rec.folderName, '1623613_Baier_Manor');
    assert(fs.existsSync(path.join(emptyTmp, '1623613_Baier_Manor', 'turns.jsonl')));

    // Delete on disk
    const deleted = await VSD.archiveMigrator.deleteStoryFolder(emptyRoot, '1623613', '1623613_Baier_Manor');
    assert.strictEqual(deleted, true);
    assert(!fs.existsSync(path.join(emptyTmp, '1623613_Baier_Manor')));
  } finally {
    fs.rmSync(oldTmp, { recursive: true, force: true });
    fs.rmSync(newTmp, { recursive: true, force: true });
    fs.rmSync(emptyTmp, { recursive: true, force: true });
  }
};
