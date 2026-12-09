// v4.8 tests: the prose lane waits for a settled turn. While Voyage writes a reply, the page's input card already
// carries the next turn's number but no "Turn N" footer exists yet; a lane that chases that number re-reads and
// re-archives the same turns every second (215 times in 3.5 min on save 1679534, turn 80).
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function loadPageModule(VSD, extRoot, rel, entry, extra = {}) {
  const V = {
    ...VSD,
    PROSE_APPEND_SETTLE_MS: 0,
    STATE_LANE_SETTLE_MS: 0,
    ext: { storageGet: async () => ({ [VSD.CATALOGUE_KEY]: { 1679534: entry }, [VSD.SETTINGS_KEY]: {} }) },
    toastProgress: { syncTrackedState() {}, showSaveUpdate() {}, showToast() {}, showProgress() {} },
    logger: { log() {} },
    stateSyncLane: { notifyTurnObserved(_saveId, turn) { V.notifiedTurns.push(turn); } },
    notifiedTurns: []
  };
  const ctx = vm.createContext({
    VSD: V, URLSearchParams, setTimeout, clearTimeout, setInterval: () => 0, Date: extra.Date || Date,
    location: { pathname: '/play', search: '?saveId=1679534&room=TEST', href: 'https://alpha.voyage.io/play?saveId=1679534' }
  });
  vm.runInContext(fs.readFileSync(path.join(extRoot, rel), 'utf8'), ctx, { filename: rel });
  return ctx.VSD;
}

const loadAutoAppender = (VSD, extRoot, entry) => loadPageModule(VSD, extRoot, 'src/page/auto-appender.js', entry);

function makeDeps(status, collectedTurns) {
  const calls = { collect: 0, archive: 0 };
  const deps = {
    isWorkerTab: () => false,
    isBusy: () => false,
    callHook: async (req) => {
      if (req.type === 'status') return { status };
      calls.collect += 1;
      return { story: { turns: collectedTurns.map((n) => ({ number: n, text: `turn ${n}` })) } };
    },
    sendRuntime: async () => {
      calls.archive += 1;
      return { ok: true, res: { lastTurn: Math.max(...collectedTurns), addedTurns: 1, diffedTurns: 0 } };
    }
  };
  return { deps, calls };
}

module.exports = async function runV48SettledTurnTests(VSD, extRoot) {
  const entry = { enabled: true, baselineComplete: true, lastTurn: 79 };
  const lockKey = 'save|1679534';

  // Reply still being written: the input card says 80, the last footer is 79.
  const writing = makeDeps({ latestTurn: 80, settledTurn: 79, lockKey }, [78, 79]);
  const writingV = loadAutoAppender(VSD, extRoot, entry);
  await writingV.autoAppender.tick(writing.deps);
  assert.strictEqual(writing.calls.collect, 0, 'no collect while the newest turn has no footer');
  assert.strictEqual(writing.calls.archive, 0, 'no archive write while the newest turn has no footer');
  assert.deepStrictEqual([...writingV.notifiedTurns], [79], 'the Game State lane hears the finished turn, not the one being written');

  // Turn 80 settled: one collect, one archive write.
  const settled = makeDeps({ latestTurn: 80, settledTurn: 80, lockKey }, [79, 80]);
  await loadAutoAppender(VSD, extRoot, entry).autoAppender.tick(settled.deps);
  assert.strictEqual(settled.calls.collect, 1, 'a settled new turn is collected');
  assert.strictEqual(settled.calls.archive, 1, 'a settled new turn is archived');

  // The collect came back without the new turn (it went pending in between): nothing new, so no archive write.
  const raced = makeDeps({ latestTurn: 80, settledTurn: 80, lockKey }, [78, 79]);
  await loadAutoAppender(VSD, extRoot, entry).autoAppender.tick(raced.deps);
  assert.strictEqual(raced.calls.archive, 0, 'a collect with nothing past the saved turn writes nothing');

  // Game State lane: the background answers {started:true} at once, so a failed worker is seen only as state that
  // never reached the turn. It is dispatched again after a wait, a bounded number of times.
  let now = 1_000_000;
  const FakeDate = { now: () => now };
  const gstEntry = { enabled: true, saveGameState: true, lastStateUuid: 'u79', lastStateTurn: 79 };
  const lane = loadPageModule(VSD, extRoot, 'src/page/state-sync-lane.js', gstEntry, { Date: FakeDate }).stateSyncLane;
  let dispatches = 0;
  const gstDeps = {
    callHook: async () => ({}),
    sendRuntime: async (msg) => { if (msg.action === VSD.ACTION_STATE_SYNC_BG) dispatches += 1; return { started: true }; }
  };
  const observe = async (turn) => {
    lane.notifyTurnObserved('1679534', turn, lockKey, gstDeps);
    await new Promise((r) => setTimeout(r, 30));
  };
  await observe(80);
  assert.strictEqual(dispatches, 1, 'state unavailable on the page: one worker for turn 80');
  await observe(80);
  assert.strictEqual(dispatches, 1, 'no second worker while the first may still be running');
  now += VSD.STATE_WORKER_RETRY_MS + 1;
  await observe(80);
  assert.strictEqual(dispatches, 2, 'state still short of turn 80 after the wait: the worker is sent again');
  for (let i = 0; i < 5; i++) {
    now += VSD.STATE_WORKER_RETRY_MS + 1;
    await observe(80);
  }
  assert.strictEqual(dispatches, VSD.STATE_WORKER_MAX_ATTEMPTS, 'retries stop at the attempt cap');
  await observe(81);
  assert.strictEqual(dispatches, VSD.STATE_WORKER_MAX_ATTEMPTS + 1, 'a new turn gets its own worker');
};
