// v4.10 tests: a pill dropped over the story column keeps its place in that column. Voyage moves and narrows the
// column when a sidebar (options, the assistant's chat) opens or closes; a pill held at window coordinates stayed
// behind and covered the column's buttons.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

module.exports = function runV410HudColumnTests(VSD, extRoot) {
  const ctx = vm.createContext({ VSD: { ...VSD }, Math, Number });
  vm.runInContext(fs.readFileSync(path.join(extRoot, 'src/page/hud-position.js'), 'utf8'), ctx, { filename: 'hud-position.js' });
  const H = ctx.VSD.hudPosition;
  assert.strictEqual(typeof H.columnShareOf, 'function', 'hud-position exposes columnShareOf');
  assert.strictEqual(typeof H.leftFromShare, 'function', 'hud-position exposes leftFromShare');

  const PILL_W = 140;
  const column = { left: 300, width: 600 };

  // Dropped with its centre at the column's middle: half way across it.
  const share = H.columnShareOf(530, PILL_W, column);
  assert.strictEqual(share, 0.5);

  // A sidebar closes and the column slides left: the pill slides with it.
  assert.strictEqual(H.leftFromShare(share, PILL_W, { left: 0, width: 600 }), 230);
  // A sidebar opens and the column narrows: the pill keeps its share of the width.
  assert.strictEqual(H.leftFromShare(share, PILL_W, { left: 200, width: 400 }), 330);
  // Near the column's right edge it stays near the right edge.
  const nearRight = H.columnShareOf(800, PILL_W, column); // centre 870: 95 % across
  assert.strictEqual(Math.round(H.leftFromShare(nearRight, PILL_W, { left: 200, width: 400 })), 510);

  // Dropped outside the column (over a sidebar, at the window's edge): no share, window coordinates as before.
  assert.strictEqual(H.columnShareOf(100, PILL_W, column), null);
  assert.strictEqual(H.columnShareOf(1000, PILL_W, column), null);
  assert.strictEqual(H.columnShareOf(530, PILL_W, null), null, 'no column on the page: no share');
  assert.strictEqual(H.columnShareOf(530, PILL_W, { left: 300, width: 0 }), null, 'a collapsed column gives no share');
};
