// v4.8 tests: the prose lane waits for a settled turn. While Voyage writes a reply, the page's input card already
// carries the next turn's number but no "Turn N" footer exists yet; a lane that chases that number re-reads and
// re-archives the same turns every second (215 times in 3.5 min on save 1679534, turn 80).
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function loadAutoAppender(VSD, extRoot, entry) {
  const V = {
    ...VSD,
    PROSE_APPEND_SETTLE_MS: 0,
    ext: { storageGet: async () => ({ [VSD.CATALOGUE_KEY]: { 1679534: entry }, [VSD.SETTINGS_KEY]: {} }) },
    toastProgress: { syncTrackedState() {}, showSaveUpdate() {}, showToast() {}, showProgress() {} },
    logger: { log() {} },
    stateSyncLane: { notifyTurnObserved() {} }
  };
  const ctx = vm.createContext({
    VSD: V, URLSearchParams, setTimeout, clearTimeout, setInterval: () => 0,
    location: { pathname: '/play', search: '?saveId=1679534&room=TEST', href: 'https://alpha.voyage.io/play?saveId=1679534' }
  });
  const rel = 'src/page/auto-appender.js';
  vm.runInContext(fs.readFileSync(path.join(extRoot, rel), 'utf8'), ctx, { filename: rel });
  return ctx.VSD;
}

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
  await loadAutoAppender(VSD, extRoot, entry).autoAppender.tick(writing.deps);
  assert.strictEqual(writing.calls.collect, 0, 'no collect while the newest turn has no footer');
  assert.strictEqual(writing.calls.archive, 0, 'no archive write while the newest turn has no footer');

  // Turn 80 settled: one collect, one archive write.
  const settled = makeDeps({ latestTurn: 80, settledTurn: 80, lockKey }, [79, 80]);
  await loadAutoAppender(VSD, extRoot, entry).autoAppender.tick(settled.deps);
  assert.strictEqual(settled.calls.collect, 1, 'a settled new turn is collected');
  assert.strictEqual(settled.calls.archive, 1, 'a settled new turn is archived');

  // The collect came back without the new turn (it went pending in between): nothing new, so no archive write.
  const raced = makeDeps({ latestTurn: 80, settledTurn: 80, lockKey }, [78, 79]);
  await loadAutoAppender(VSD, extRoot, entry).autoAppender.tick(raced.deps);
  assert.strictEqual(raced.calls.archive, 0, 'a collect with nothing past the saved turn writes nothing');
};
