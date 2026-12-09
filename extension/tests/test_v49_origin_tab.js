// v4.9 tests: a story's baseline and its first Game State come from the tab the player has open on that save.
// A second session of the same room (the minimized worker window) cuts the played tab off from Voyage's replies until
// F5, so the window is only the fallback: no origin tab, another save, a busy tab, an error, a closed tab.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const SAVE_URL = 'https://voyage.io/play?saveId=1748875';
const PLAYED_TAB = 7;
const WORKER_WINDOW = 900;
const WORKER_TAB = 901;

function makeChrome(VSD, playedTab) {
  const listeners = new Set();
  const removedListeners = new Set();
  const log = { sent: [], windowsCreated: 0, windowsRemoved: 0 };
  const story = (from) => ({ kind: 'world-save', source: { saveId: '1748875' }, turns: [{ number: 85, text: from }] });
  const statePayload = (from) => ({ pristineState: { from }, stateTurn: 85, diagnostics: { stateTrace: [] } });
  const fire = (tabId, message) => setTimeout(() => {
    for (const fn of [...listeners]) fn(message, { tab: { id: tabId } });
  }, 5);

  const answer = (tabId, message) => {
    if (tabId === WORKER_TAB) {
      if (message.action === VSD.ACTION_PING) return { ok: true };
      if (message.action === VSD.ACTION_SAVE) fire(tabId, { action: VSD.ACTION_EXPORT_READY, story: story('window') });
      if (message.action === VSD.ACTION_SAVE_STATE) fire(tabId, { action: VSD.ACTION_STATE_READY, statePayload: statePayload('window') });
      return { started: true };
    }
    if (tabId !== PLAYED_TAB || !playedTab || playedTab.behavior === 'silent') return undefined;
    if (message.action !== VSD.ACTION_SAVE && message.action !== VSD.ACTION_SAVE_STATE) return { ok: true };
    if (playedTab.behavior === 'busy') return { started: false };
    if (playedTab.behavior === 'closes') {
      setTimeout(() => { for (const fn of [...removedListeners]) fn(PLAYED_TAB); }, 5);
      return { started: true };
    }
    const isState = message.action === VSD.ACTION_SAVE_STATE;
    const ready = isState ? VSD.ACTION_STATE_READY : VSD.ACTION_EXPORT_READY;
    if (playedTab.behavior === 'error') fire(tabId, { action: ready, error: 'No "Turn N" blocks found on this page.' });
    else fire(tabId, isState ? { action: ready, statePayload: statePayload('tab') } : { action: ready, story: story('tab') });
    return { started: true };
  };

  globalThis.chrome = {
    runtime: {
      lastError: null,
      getPlatformInfo() {},
      onMessage: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) }
    },
    tabs: {
      async get(id) {
        if (id === WORKER_TAB) return { id, status: 'complete', url: `${SAVE_URL}${VSD.WORKER_HASH_FLAG}` };
        if (id === PLAYED_TAB && playedTab) return { id, status: 'complete', url: playedTab.url };
        throw new Error(`No tab with id: ${id}`);
      },
      sendMessage(id, message, cb) {
        log.sent.push({ id, message });
        const reply = answer(id, message);
        if (reply === undefined) globalThis.chrome.runtime.lastError = { message: 'Receiving end does not exist.' };
        try { cb(reply); } finally { globalThis.chrome.runtime.lastError = null; }
      },
      async create() { throw new Error('tabs.create not expected'); },
      async remove() {},
      onRemoved: { addListener: (fn) => removedListeners.add(fn), removeListener: (fn) => removedListeners.delete(fn) }
    },
    windows: {
      async create() { log.windowsCreated += 1; return { id: WORKER_WINDOW, state: 'minimized', tabs: [{ id: WORKER_TAB }] }; },
      async update() {},
      async remove() { log.windowsRemoved += 1; }
    },
    scripting: { async insertCSS() {}, async executeScript() {} }
  };
  return log;
}

function makeHandlers() {
  const saved = { stories: [], states: [] };
  return {
    saved,
    handlers: {
      enqueueArchiveSave: async (story) => { saved.stories.push(story); return { res: { lastTurn: 85 } }; },
      enqueueStateArchiveSave: async (payload) => { saved.states.push(payload); return { res: { stateResult: { outcome: 'updated' } } }; },
      saveDownloadFile: async () => 'unused'
    }
  };
}

const baselineJob = () => ({
  url: SAVE_URL,
  range: null,
  options: { mode: globalThis.VSD.MODE_WINDOW, markBaselineComplete: true, save: { destination: globalThis.VSD.DEST_ARCHIVE } },
  originTabId: PLAYED_TAB
});

async function runProse(VSD, playedTab) {
  const log = makeChrome(VSD, playedTab);
  const { saved, handlers } = makeHandlers();
  await VSD.workerRunner.runWindowExport(baselineJob(), handlers);
  return { log, saved, toPlayed: log.sent.filter((s) => s.id === PLAYED_TAB && s.message.action === VSD.ACTION_SAVE) };
}

async function runState(VSD, playedTab, preferOriginTab) {
  const log = makeChrome(VSD, playedTab);
  const { saved, handlers } = makeHandlers();
  const job = { url: SAVE_URL, options: { save: { destination: VSD.DEST_ARCHIVE } }, originTabId: PLAYED_TAB, silentHud: true };
  if (preferOriginTab) job.preferOriginTab = true;
  await VSD.workerRunner.runStateWindowSync(job, handlers);
  return { log, saved, toPlayed: log.sent.filter((s) => s.id === PLAYED_TAB && s.message.action === VSD.ACTION_SAVE_STATE) };
}

module.exports = async function runV49OriginTabTests(VSD, extRoot) {
  const realCatalogue = VSD.catalogueStore;
  const realLogger = VSD.logger;
  VSD.catalogueStore = { ...realCatalogue, async setBaselineRunning() {}, async setBaselineQueued() {} };
  VSD.logger = { log() {} };
  try {
    for (const rel of ['src/backend/origin-tab-runner.js', 'src/backend/worker-runner.js']) {
      vm.runInThisContext(fs.readFileSync(path.join(extRoot, rel), 'utf8'), { filename: rel });
    }
    const live = { url: `${SAVE_URL}&room=44KG4DSP`, behavior: 'answers' };

    // The played tab answers: the baseline is read there, in place, and no window opens.
    const inTab = await runProse(VSD, live);
    assert.strictEqual(inTab.log.windowsCreated, 0, 'no worker window while the played tab can read its own story');
    assert.strictEqual(inTab.saved.stories.length, 1, 'the played tab\'s story is archived');
    assert.strictEqual(inTab.saved.stories[0].turns[0].text, 'tab');
    assert.strictEqual(inTab.toPlayed.length, 1, 'the played tab is asked once');
    const ask = inTab.toPlayed[0].message;
    assert.strictEqual(ask.delivery, 'origin', 'the played tab answers without becoming a worker tab');
    assert.strictEqual(ask.options.inPlace, true, 'the played tab winds back without scrolling its feed');
    assert.strictEqual(ask.options.mode, VSD.MODE_INTERACTIVE, 'the played tab winds back to turn 0, not passively');

    // Every way the played tab cannot do it falls back to the minimized window, as before.
    const fallbacks = {
      'no such tab': null,
      'another save': { url: 'https://voyage.io/play?saveId=399535&room=AAAA', behavior: 'answers' },
      'a worker tab': { url: `${SAVE_URL}${VSD.WORKER_HASH_FLAG}`, behavior: 'answers' },
      'no content script': { url: live.url, behavior: 'silent' },
      'busy with its own save': { url: live.url, behavior: 'busy' },
      'collect failed': { url: live.url, behavior: 'error' },
      'tab closed mid-run': { url: live.url, behavior: 'closes' }
    };
    for (const [why, tab] of Object.entries(fallbacks)) {
      const started = Date.now();
      const out = await runProse(VSD, tab);
      assert.strictEqual(out.log.windowsCreated, 1, `${why}: the minimized window takes the baseline`);
      assert.strictEqual(out.saved.stories.length, 1, `${why}: one story archived`);
      assert.strictEqual(out.saved.stories[0].turns[0].text, 'window', `${why}: the story comes from the window`);
      assert(Date.now() - started < 5000, `${why}: the fallback does not wait out the export timeout`);
      if (why === 'another save' || why === 'a worker tab') assert.strictEqual(out.toPlayed.length, 0, `${why}: the tab is not asked`);
    }

    // Game State on lock: the played tab answers through the full-state request (passive, never the State Editor UI).
    const stateInTab = await runState(VSD, live, true);
    assert.strictEqual(stateInTab.log.windowsCreated, 0, 'no Game State window while the played tab can read its state');
    assert.strictEqual(stateInTab.saved.states.length, 1);
    assert.deepStrictEqual(stateInTab.saved.states[0].pristineState, { from: 'tab' });
    assert.strictEqual(stateInTab.toPlayed[0].message.delivery, 'origin');
    assert.strictEqual(stateInTab.toPlayed[0].message.options.mode, VSD.MODE_PASSIVE, 'the played tab never opens its State Editor');

    const stateFails = await runState(VSD, { url: live.url, behavior: 'error' }, true);
    assert.strictEqual(stateFails.log.windowsCreated, 1, 'a failed tab read falls back to the Game State window');
    assert.deepStrictEqual(stateFails.saved.states[0].pristineState, { from: 'window' });

    // The lane's own fallback (its tab read already failed) goes straight to the window, as before.
    const laneFallback = await runState(VSD, live, false);
    assert.strictEqual(laneFallback.toPlayed.length, 0, 'a state job without preferOriginTab does not re-ask the tab');
    assert.strictEqual(laneFallback.log.windowsCreated, 1);

    // Lock and re-baseline ask for the tab first; background.js is a service worker, so its calls are read as source.
    const bg = fs.readFileSync(path.join(extRoot, 'src/backend/background.js'), 'utf8');
    const stateCalls = [...bg.matchAll(/runStateWindowSync\(\{[\s\S]*?\}, \{/g)].map((m) => m[0]);
    const lockCalls = stateCalls.filter((c) => /originTabId(: item\.tabId)?,/.test(c) && /silentHud/.test(c));
    assert.strictEqual(lockCalls.length, 2, 'lock and re-baseline each queue one Game State job');
    for (const call of lockCalls) assert(/preferOriginTab: true/.test(call), `lock/re-baseline state job prefers the tab: ${call}`);
    assert(/'\.\/origin-tab-runner\.js'/.test(bg), 'the service worker loads origin-tab-runner.js');
  } finally {
    VSD.catalogueStore = realCatalogue;
    VSD.logger = realLogger;
    delete globalThis.chrome;
  }
};
