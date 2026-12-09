// v4.5 tests: Game State lane writes into its own `gamestate/` folder and migrates legacy root-level state files.
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

module.exports = async function runV45GamestateTests(VSD, makeFsDirHandle, tmpRoot) {
  const root = path.join(tmpRoot, 'v45_gamestate');
  fs.mkdirSync(root, { recursive: true });
  const rootHandle = makeFsDirHandle(root);
  const stateV1 = { heroesVersion: 1, parties: { p1: { turnData: [{ tick: 0 }, { tick: 1 }], engineState: { ticks: 1 } } } };
  const stateV2 = { heroesVersion: 1, parties: { p1: { turnData: [{ tick: 0 }, { tick: 1 }, { tick: 2 }], engineState: { ticks: 2 } } } };

  // 1. Fresh write lands in <story>/gamestate/, never at the story root
  const r1 = await VSD.stateArchiveStore.writeStateOnlyArchive(rootHandle, { saveId: '777', pristineState: stateV1, stateTurn: 1 }, { preferredLabel: 'Test' });
  const storyDir = path.join(root, r1.folderName);
  assert.strictEqual(r1.stateResult.outcome, 'initial');
  assert(fs.existsSync(path.join(storyDir, 'gamestate', 'state_latest.json')));
  assert(fs.existsSync(path.join(storyDir, 'gamestate', 'state_meta.json')));
  assert(!fs.existsSync(path.join(storyDir, 'state_latest.json')), 'no root-level state_latest.json');

  // 2. Second state writes a reversible diff inside gamestate/gst-diff/
  const r2 = await VSD.stateArchiveStore.writeStateOnlyArchive(rootHandle, { saveId: '777', pristineState: stateV2, stateTurn: 2 }, { preferredLabel: 'Test' });
  assert.strictEqual(r2.stateResult.outcome, 'diffed');
  assert(r2.stateResult.diffFile.startsWith('gamestate/gst-diff/'));
  assert(fs.existsSync(path.join(storyDir, r2.stateResult.diffFile)));
  const reverted = VSD.stateDiff.applyStateDiff(stateV2, JSON.parse(fs.readFileSync(path.join(storyDir, r2.stateResult.diffFile), 'utf8')), 'backward');
  assert.deepStrictEqual(reverted, stateV1, 'gamestate diff reverses to the prior state');

  // 3. Legacy root-level files are migrated into gamestate/ (diffs preserved, meta paths rewritten)
  const legacyRoot = path.join(root, '888_Legacy');
  fs.mkdirSync(path.join(legacyRoot, 'gst-diff'), { recursive: true });
  fs.writeFileSync(path.join(legacyRoot, 'state_latest.json'), JSON.stringify(stateV1));
  fs.writeFileSync(path.join(legacyRoot, 'state_meta.json'), JSON.stringify({ stateUuid: 'u1', turn: 1, diffCount: 1, history: [{ diffFile: 'gst-diff/old.json' }] }));
  fs.writeFileSync(path.join(legacyRoot, 'gst-diff', 'old.json'), '{"legacy":true}');
  const r3 = await VSD.stateArchiveStore.writeStateOnlyArchive(rootHandle, { saveId: '888', pristineState: stateV2, stateTurn: 2 }, { preferredLabel: 'Legacy' });
  assert.strictEqual(r3.stateResult.outcome, 'diffed', 'legacy latest state is used as the diff base');
  assert(!fs.existsSync(path.join(legacyRoot, 'state_latest.json')), 'legacy latest removed');
  assert(!fs.existsSync(path.join(legacyRoot, 'gst-diff')), 'legacy gst-diff removed');
  assert(fs.existsSync(path.join(legacyRoot, 'gamestate', 'gst-diff', 'old.json')), 'legacy diff migrated');
  const meta = JSON.parse(fs.readFileSync(path.join(legacyRoot, 'gamestate', 'state_meta.json'), 'utf8'));
  assert(meta.history.some((h) => h.diffFile === 'gamestate/gst-diff/old.json'), 'legacy meta path rewritten');
};
