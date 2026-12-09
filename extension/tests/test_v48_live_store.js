// v4.8 tests: alpha.voyage.io keeps the game state in a legend-state store (`state$.gameplay.gameState`) that React
// components reach through a context. The probe reads it from the live tab, so no second session of the room is
// opened (Voyage bounces that one to its Home page while the player's tab holds the room). The store is found once and
// remembered; a status read takes it without copying the whole state.
'use strict';

const assert = require('assert');

module.exports = function runV48LiveStoreTests(VSD) {
  const alphaState = {
    heroesVersion: 3,
    gameConfig: { saveId: '1679534', users: [] },
    roomSettings: {},
    partyId: '8WblGqoM',
    entities: { '8WblGqoM': { components: { PartyComponent: { partyState: {} } } }, Larion: { components: {} } }
  };
  assert(VSD.compaction.looksLikeGameState(alphaState), "alpha's state shape (heroesVersion, gameConfig, entities) is a game state");

  const staleCopy = { ...alphaState, gameConfig: { saveId: 'old' } };
  let peeks = 0;
  const state$ = function observableRoot() {};
  state$.peek = () => {
    peeks += 1;
    return { room: { roomId: 'TEST' }, gameplay: { cachedGameState: staleCopy, gameState: alphaState } };
  };
  const providerFiber = { type: { _context: { _currentValue: { state$, actions: {} } } }, child: null, sibling: null, return: null };
  const rootFiber = { child: providerFiber, sibling: null, return: null };
  let rootLookups = 0;
  const container = {};
  Object.defineProperty(container, '__reactContainer$t48', {
    enumerable: true,
    get() { rootLookups += 1; return rootFiber; }
  });

  const prevDoc = globalThis.document;
  globalThis.document = {
    documentElement: container,
    body: { children: [] },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => []
  };
  try {
    const found = VSD.reactStateProbe.findStateInReactTree();
    assert(found, 'the legend-state store behind a React context is found');
    assert.strictEqual(found.gameConfig.saveId, '1679534', 'the live gameState is taken, not gameplay.cachedGameState');
    assert.notStrictEqual(found, alphaState, 'a read for saving gets its own copy');

    const lookupsAfterFirst = rootLookups;
    const live = VSD.worldState.discoverLiveState({ clone: false });
    assert(live && live.state === alphaState, 'a status read gets the live object, no 24 MB copy');
    assert.strictEqual(live.via, 'react-fiber');
    assert.strictEqual(rootLookups, lookupsAfterFirst, 'the found store is remembered: no second walk of the React tree');
    assert(peeks >= 2, 'each read peeks the store for the current state');
  } finally {
    globalThis.document = prevDoc;
  }
};
