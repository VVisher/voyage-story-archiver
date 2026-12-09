// Regression & Concurrency Tests for v4.0:
//  1. 61-turn uncompacted campaign false compaction wall (`1-50 (27 summaries)`) + legacy self-heal
//  2. React 18 useSyncExternalStore (`_value`), Zustand `.getState()`, Fiber `.return` root, & tick tolerance
//  3. Parallel Prose Lane + Parallel GameState Lane (`writeStateOnlyArchive`, `gst-diff/`, zero race clobbering)
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

module.exports = async function runV40LanesAndCompactionTests(VSD, makeFsDirHandle) {
  // ---- 1. False Compaction Wall on 61-Turn Campaign & Legacy Polluted Manifest/Catalogue Self-Heal ----
  const turns51to61 = Array.from({ length: 11 }, (_, idx) => ({ number: 51 + idx, tick: 51 + idx, text: `Turn ${51 + idx} prose.` }));
  const bogus27HeaderSummaries = Array.from({ length: 27 }, (_, idx) => ({
    kind: 'chapter',
    fromTurn: null,
    toTurn: null,
    title: idx % 2 === 0 ? 'Inventory & Status' : `Sidebar Panel ${idx + 1}`,
    text: 'HP 100/100'
  }));

  const eval61 = VSD.compaction.evaluateCompaction(turns51to61, bogus27HeaderSummaries, {
    hasShowPreviousButton: false,
    windbackExhausted: true
  });
  assert.strictEqual(eval61.compactedThroughTurn, null, '61-turn campaign must NEVER fabricate compaction wall 1-50');
  assert.strictEqual(eval61.isCompacted, false, 'campaign < 95 turns without ranged cards is NOT compacted');
  assert.strictEqual(eval61.summaryBlockCount, 0, '27 bogus UI header headings must be stripped');
  assert.strictEqual(eval61.reachedCompactionFloor, false, 'stopping at Turn 51 without Turn 0/1 must NOT claim floor');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vsd-v40-'));
  try {
    const rootHandle = makeFsDirHandle(tmpRoot);
    const pollutedDir = path.join(tmpRoot, '1700061_Rael');
    fs.mkdirSync(pollutedDir, { recursive: true });
    // Seed a polluted v3.9 `story.json` with `compactedThroughTurn: 50` and 27 bogus chapter cards
    fs.writeFileSync(path.join(pollutedDir, 'story.json'), JSON.stringify({
      schemaVersion: VSD.SCHEMA_VERSION,
      saveId: '1700061',
      compaction: { isCompacted: true, reachedCompactionFloor: true, earliestFullTurn: 51, compactedThroughTurn: 50, summaryBlockCount: 27 },
      compactedSummaries: bogus27HeaderSummaries,
      expectedActionCount: 61,
      turns: turns51to61.map((t) => ({ ...t, turn: t.tick }))
    }, null, 2));

    // Subsequent prose write heals the manifest and clears the false compaction wall!
    const healed = await VSD.archiveStore.writeSaveArchive(rootHandle, {
      schemaVersion: VSD.SCHEMA_VERSION,
      exportedAt: '2026-12-07T07:30:00Z',
      kind: 'world-save',
      source: { saveId: '1700061' },
      adventure: { character: 'Rael' },
      turns: [{ number: 62, tick: 62, text: 'Rael: Check compass.\nThe needle spins north.' }],
      diagnostics: { complete: false }
    }, { format: VSD.FORMAT_BOTH, includeState: false });
    assert.strictEqual(healed.compactedCount, 0);
    assert.strictEqual(healed.compactedThroughTurn, null);

    // Verify catalogueStore readAll() also self-heals a previously polluted Catalogue entry in storage
    await VSD.catalogueStore.writeAll({
      1700061: {
        saveId: '1700061',
        folderName: '1700061_Rael',
        title: 'Rael',
        enabled: true,
        baselineComplete: true,
        compactedThroughTurn: 50,
        compactedCount: 27,
        firstTurn: 51,
        lastTurn: 61,
        liveFirstTurn: 51,
        liveLastTurn: 61
      }
    });
    const healedCat = await VSD.catalogueStore.readAll();
    assert.strictEqual(healedCat['1700061'].compactedThroughTurn, null, 'catalogueStore must heal legacy false 1-50 compaction wall');
    assert.strictEqual(healedCat['1700061'].compactedCount, 0);
    assert.strictEqual(healedCat['1700061'].incompleteWindback, true);

    // ---- 2. React 18 useSyncExternalStore (`_value`), Zustand `.getState()`, & HostRoot `.return` Walk ----
    const liveEcs61 = {
      entities: {
        parties: {
          p61: {
            id: 'p61',
            components: {
              Party: { engineState: { ticks: 60 }, turnData: [] }
            }
          }
        },
        characters: { Rael: { name: 'Rael' } }
      },
      world: { day: 3 }
    };
    const childBtn = {
      __reactFiber$v40: {
        memoizedState: {
          // React 18 useSyncExternalStore stores the store snapshot inside `_value`
          memoizedState: {
            _value: {
              getState: () => ({ gameState: liveEcs61 })
            }
          },
          next: null
        },
        return: { child: null, sibling: null }
      }
    };
    childBtn.__reactFiber$v40.return.child = childBtn.__reactFiber$v40;

    const prevDoc = globalThis.document;
    globalThis.document = {
      documentElement: {},
      body: { children: [] },
      getElementById: () => null,
      querySelector: (sel) => (sel === '[aria-label="Settings"]' ? childBtn : null),
      querySelectorAll: () => []
    };
    try {
      const discovered = VSD.reactStateProbe.findStateInReactTree();
      assert(discovered && discovered.entities && discovered.entities.parties.p61, 'must discover Zustand/useSyncExternalStore state via _value + .getState() + .return');
      const diag = { warnings: [] };
      const fresh = VSD.worldSave.acceptFresh({ state: discovered, via: 'react-fiber' }, 61, diag, 'react-fiber');
      assert(fresh, 'must accept 0-indexed ticks=60 against 1-indexed Turn 61');
    } finally {
      globalThis.document = prevDoc;
    }

    // ---- 3. Parallel Prose Lane + Parallel GameState Lane Concurrency Without Clobbering ----
    await VSD.catalogueStore.lockSessions([{ saveId: '1700061', character: 'Rael', url: 'https://voyage.io/play?saveId=1700061' }]);
    const st62 = JSON.parse(JSON.stringify(liveEcs61));
    st62.entities.parties.p61.components.Party.engineState.ticks = 62;
    const st63 = JSON.parse(JSON.stringify(liveEcs61));
    st63.entities.parties.p61.components.Party.engineState.ticks = 63;

    // Initial GameState write @ t61, then concurrent Prose Turn 63 + GameState t62 -> t63
    const gst1 = await VSD.stateArchiveStore.writeStateOnlyArchive(rootHandle, {
      saveId: '1700061', stateTurn: 61, exportedAt: '2026-12-07T07:31:00Z',
      adventure: { character: 'Rael' }, pristineState: liveEcs61
    });
    assert.strictEqual(gst1.stateResult.outcome, 'initial');
    await VSD.catalogueStore.upsertAfterStateSync(gst1, { adventure: { character: 'Rael' } });

    const [proseRes, gst2] = await Promise.all([
      VSD.archiveStore.writeSaveArchive(rootHandle, {
        schemaVersion: VSD.SCHEMA_VERSION,
        exportedAt: '2026-12-07T07:32:00Z',
        kind: 'world-save',
        source: { saveId: '1700061' },
        adventure: { character: 'Rael' },
        turns: [{ number: 63, tick: 63, text: 'Turn 63 rapid Continue.' }],
        diagnostics: { complete: false }
      }, { format: VSD.FORMAT_BOTH, includeState: false }),
      VSD.stateArchiveStore.writeStateOnlyArchive(rootHandle, {
        saveId: '1700061', stateTurn: 62, exportedAt: '2026-12-07T07:32:00Z',
        adventure: { character: 'Rael' }, pristineState: st62
      })
    ]);

    assert.strictEqual(proseRes.addedTurns, 1);
    assert.strictEqual(gst2.stateResult.outcome, 'diffed');
    assert.strictEqual(gst2.stateResult.diffCount, 1);

    // Concurrent catalogueStore updates must never clobber each other's lane metadata!
    await Promise.all([
      VSD.catalogueStore.upsertAfterArchive(proseRes, { adventure: { character: 'Rael' }, source: { saveId: '1700061' } }, { trackSave: true }),
      VSD.catalogueStore.upsertAfterStateSync(gst2, { adventure: { character: 'Rael' } })
    ]);
    await VSD.catalogueStore.setSaveGameState('1700061', false);

    const finalEntry = (await VSD.catalogueStore.readAll())['1700061'];
    assert.strictEqual(finalEntry.lastTurn, 63, 'Prose lane turn preserved');
    assert.strictEqual(finalEntry.lastStateTurn, 62, 'Parallel GameState lane turn preserved');
    assert.strictEqual(finalEntry.stateDiffCount, 1);
    assert.strictEqual(finalEntry.saveGameState, false, 'Per-tracker GST toggle persisted cleanly');

    const latestDiskState = JSON.parse(fs.readFileSync(path.join(pollutedDir, 'gamestate', 'state_latest.json'), 'utf8'));
    assert.deepStrictEqual(latestDiskState, st62, 'state_latest.json holds exact 1:1 GameState');
    const gstDiff = JSON.parse(fs.readFileSync(path.join(pollutedDir, gst2.stateResult.diffFile), 'utf8'));
    assert.deepStrictEqual(VSD.stateDiff.applyStateDiff(latestDiskState, gstDiff, 'backward'), liveEcs61);

    // ---- 4. Custom Turn Range -> /manual/ Extraction & Baseline Bounds Enforcement ----
    const storyMdBeforeManual = fs.readFileSync(path.join(pollutedDir, 'story.md'));
    const jsonlBeforeManual = fs.readFileSync(path.join(pollutedDir, 'turns.jsonl'));

    // Extract saved turns 52..55 (leaving story.md & turns.jsonl untouched!)
    const man1 = await VSD.manualRangeStore.extractSavedRange(rootHandle, {
      saveId: '1700061',
      preferredLabel: 'Rael',
      fromTurn: 52,
      toTurn: 55,
      isCompactedSlice: false,
      format: VSD.FORMAT_BOTH,
      writeToArchiveManual: true
    });
    assert.strictEqual(man1.relDir, '1700061_Rael/manual/');
    assert.strictEqual(man1.turnCount, 4);
    const manMd = fs.readFileSync(path.join(pollutedDir, 'manual', 'Rael_turns_0052-0055.md'), 'utf8');
    const manJson = JSON.parse(fs.readFileSync(path.join(pollutedDir, 'manual', 'Rael_turns_0052-0055.json'), 'utf8'));
    assert(manMd.includes('## Turn 52') && manMd.includes('## Turn 55') && !manMd.includes('## Turn 51') && !manMd.includes('## Turn 56'));
    assert.strictEqual(manJson.turns.length, 4);
    assert.strictEqual(manJson.compactedSummaries.length, 0);

    // Compacted slice preset naming
    const manComp = await VSD.manualRangeStore.extractSavedRange(rootHandle, {
      saveId: '1700061',
      preferredLabel: 'Rael',
      fromTurn: 51,
      toTurn: 54,
      isCompactedSlice: true,
      format: VSD.FORMAT_BOTH,
      writeToArchiveManual: true
    });
    assert(manComp.filesWritten.includes('Rael_compacted_turns_0051-0054.md'));
    assert(fs.existsSync(path.join(pollutedDir, 'manual', 'Rael_compacted_turns_0051-0054.json')));

    // Story.md and turns.jsonl MUST remain byte-identical after manual extracts!
    assert.strictEqual(Buffer.compare(fs.readFileSync(path.join(pollutedDir, 'story.md')), storyMdBeforeManual), 0);
    assert.strictEqual(Buffer.compare(fs.readFileSync(path.join(pollutedDir, 'turns.jsonl')), jsonlBeforeManual), 0);

    // Out-of-bounds range (e.g. 1..300 when saved archive holds 51..63) MUST be rejected!
    await assert.rejects(
      () => VSD.manualRangeStore.extractSavedRange(rootHandle, { saveId: '1700061', preferredLabel: 'Rael', fromTurn: 1, toTurn: 300 }),
      /outside available/i
    );

    // Bounds persistence + resolveSessionBounds gating verification
    await VSD.manualRangeStore.recordBaselineBounds('1700061', {
      baselineComplete: true,
      liveFirstTurn: 60,
      liveLastTurn: 63,
      firstTurn: 51,
      lastTurn: 63,
      totalTurns: 13,
      compactedThroughTurn: 59
    });
    const boundsMap = await VSD.manualRangeStore.readAllBaselineBounds();
    assert.strictEqual(boundsMap['1700061'].baselineComplete, true);
    assert.strictEqual(boundsMap['1700061'].compactedThroughTurn, 59);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
};
