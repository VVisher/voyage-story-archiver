// v4.8 tests: on alpha / voyage.io the page's store keeps only the server's "simple" game state
// (state$.gameplay.gameState: thousands of entities left out; saving it cut state_latest.json from 24 MB to 4.7 MB).
// The full state comes on request, the way the State Editor gets it: the runtime behind VoyageRuntimeProvider asks
// with actions.requestFullGameState('state_editor') and the reply lands in state$.gameplay.stateEditorGameState.
// The Game State collector asks from the player's own tab: no second session of the room (Voyage bounces that one
// to its Home page while the player's tab holds the room), no UI.
'use strict';

const assert = require('assert');

const observable = (read, children = {}) => Object.assign(function observable() {}, { peek: read }, children);

function makePage({ answer = true, editorState } = {}) {
  const fullState = {
    heroesVersion: 39,
    gameConfig: { saveId: '1679534', users: [] },
    partyId: '8WblGqoM',
    entities: {
      '8WblGqoM': { components: { Party: {}, Transform: {} } },
      Larion: { components: { Location: { name: 'Larion' } } },
      dqa5bEqA: { components: { PlayerCharacter: { characterName: 'Lisandre' } } }
    }
  };
  const simpleState = { heroesVersion: 39, gameConfig: fullState.gameConfig, partyId: '8WblGqoM', entities: { '8WblGqoM': {} } };
  const requests = [];
  let slot = editorState;
  const state$ = observable(() => ({ gameplay: { gameState: simpleState, stateEditorGameState: slot } }), {
    gameplay: observable(() => ({ gameState: simpleState, stateEditorGameState: slot }), {
      gameState: observable(() => simpleState),
      stateEditorGameState: observable(() => slot)
    })
  });
  const runtime = {
    room: {},
    dev: {},
    newGame: {},
    state$,
    actions: {
      requestFullGameState(reason) {
        requests.push(reason);
        if (answer) setTimeout(() => { slot = JSON.parse(JSON.stringify(fullState)); }, 20);
      }
    }
  };
  // A component that calls useVoyageRuntime(): React keeps the context value on the fiber's dependencies.
  const consumerFiber = { dependencies: { firstContext: { memoizedValue: runtime, next: null } }, child: null, sibling: null };
  const rootFiber = { child: { child: consumerFiber, sibling: null }, sibling: null, return: null };
  const container = { __reactContainer$t48: rootFiber };
  const document = {
    title: 'Voyage',
    documentElement: container,
    body: { children: [] },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const location = { pathname: '/play', search: '?saveId=1679534&room=TEST', href: 'https://alpha.voyage.io/play?saveId=1679534&room=TEST' };
  return { document, location, fullState, simpleState, requests };
}

async function withPage(page, fn) {
  const prev = { document: globalThis.document, location: globalThis.location };
  globalThis.document = page.document;
  globalThis.location = page.location;
  try {
    return await fn();
  } finally {
    globalThis.document = prev.document;
    globalThis.location = prev.location;
  }
}

module.exports = async function runV48FullStateRequestTests(VSD) {
  const passive = { mode: VSD.MODE_PASSIVE };
  const saved = { poll: VSD.FULL_STATE_POLL_MS, timeout: VSD.FULL_STATE_REQUEST_TIMEOUT_MS };
  VSD.FULL_STATE_POLL_MS = 5; // the page polls faster than a 24 MB reply arrives (here 20 ms)
  VSD.FULL_STATE_REQUEST_TIMEOUT_MS = 80;
  try {
    await runCases(VSD, passive);
  } finally {
    VSD.FULL_STATE_POLL_MS = saved.poll;
    VSD.FULL_STATE_REQUEST_TIMEOUT_MS = saved.timeout;
  }
};

async function runCases(VSD, passive) {
  const page = makePage();
  const payload = await withPage(page, () => VSD.worldState.collectStateOnly(passive));
  assert.deepStrictEqual(page.requests, ['state_editor'], 'the full state is asked for once, as the State Editor asks');
  assert(payload.pristineState, 'the Game State comes from the player\'s own tab');
  assert.deepStrictEqual(payload.pristineState, page.fullState, 'the full state is saved, not the store\'s simple copy');
  assert.strictEqual(payload.via, 'state-editor:full-state-request');

  // The player opened the State Editor turns ago: its snapshot still sits in the slot. Only the reply is taken.
  const opened = makePage({ editorState: { heroesVersion: 39, gameConfig: { saveId: '1679534' }, partyId: '8WblGqoM', entities: { old: {} } } });
  const fresh = await withPage(opened, () => VSD.worldState.collectStateOnly(passive));
  assert.deepStrictEqual(fresh.pristineState, opened.fullState, 'an editor snapshot left from before the request is not saved as the new state');

  // No reply (a player who is not the room's host gets none): no state by the deadline; the lane falls back to its worker.
  const silent = makePage({ answer: false });
  const startedAt = Date.now();
  const none = await withPage(silent, () => VSD.worldState.collectStateOnly(passive));
  assert.strictEqual(none.pristineState, null, 'no reply, no state');
  assert(Date.now() - startedAt < 1000, 'the wait ends at its deadline');
  assert(none.diagnostics.stateTrace.some((line) => line.includes('no reply')), 'the trace says the request went unanswered');

  // A page without the Voyage runtime (another frontend): nothing is asked.
  const other = makePage();
  other.document.documentElement = {};
  const nothing = await withPage(other, () => VSD.worldState.collectStateOnly(passive));
  assert.deepStrictEqual(other.requests, [], 'no runtime, no request');
  assert.strictEqual(nothing.pristineState, null);
}
