// v4.8 tests: the on-page pill folds after a toast while its drawer is pinned open, without throwing.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { makeChrome } = require('./test_v48_ext_context');

function makeFakeElement() {
  const classes = new Set();
  return {
    isConnected: false,
    className: '',
    id: '',
    title: '',
    textContent: '',
    children: [],
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n)
    },
    setAttribute() {},
    removeAttribute() {},
    append(...nodes) { this.children.push(...nodes); },
    appendChild(node) { this.children.push(node); node.isConnected = true; return node; },
    remove() { this.isConnected = false; }
  };
}

function loadToastProgress(VSD, extRoot, chrome = null) {
  const timers = new Map();
  let nextTimer = 1;
  const drawer = { opened: false };
  const pill = { callbacks: null };
  const root = makeFakeElement();
  root.isConnected = true;
  const ctx = vm.createContext({
    document: {
      createElement: makeFakeElement,
      createElementNS: makeFakeElement,
      documentElement: root,
      body: root,
      querySelectorAll: () => []
    },
    setTimeout: (fn) => { const id = nextTimer++; timers.set(id, fn); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    setInterval: () => 0,
    clearInterval: () => {},
    Date
  });
  ctx.VSD = {
    ...VSD,
    ext: undefined,
    hudPosition: {
      bindDraggable: (_el, callbacks) => { pill.callbacks = callbacks; },
      hasSavedPosition: () => false
    },
    hudDrawer: {
      open: () => { drawer.opened = true; },
      close: () => { drawer.opened = false; },
      isOpen: () => drawer.opened
    }
  };
  if (chrome) {
    ctx.chrome = chrome;
    const extRel = 'src/shared/ext-context.js';
    vm.runInContext(fs.readFileSync(path.join(extRoot, extRel), 'utf8'), ctx, { filename: extRel });
  }
  const rel = 'src/page/toast-progress.js';
  vm.runInContext(fs.readFileSync(path.join(extRoot, rel), 'utf8'), ctx, { filename: rel });
  const fireTimers = () => {
    const pending = [...timers.values()];
    timers.clear();
    pending.forEach((fn) => fn());
  };
  return { hud: ctx.VSD.toastProgress, ext: ctx.VSD.ext, root, pill, drawer, fireTimers };
}

module.exports = function runV48HudFoldTests(VSD, extRoot) {
  // The pill is pinned open with its drawer showing when a save toast's fold timer fires.
  const pinned = loadToastProgress(VSD, extRoot);
  pinned.hud.syncTrackedState({ tracked: true, onStoryPage: true, saveId: '1623613', lastTurn: 672 });
  assert(pinned.pill.callbacks, 'the pill binds its drag/click callbacks on first render');
  pinned.pill.callbacks.onClickToggle();
  assert.strictEqual(pinned.drawer.opened, true, 'clicking the idle pill opens the drawer');
  pinned.hud.showToast('Saved');
  assert.doesNotThrow(pinned.fireTimers, 'fold timer after a toast must not throw while the drawer is pinned open');
  assert.strictEqual(pinned.drawer.opened, true, 'a pinned-open drawer stays open through the fold timer');

  // Pinned flag still set, but the drawer was closed some other way: the pill folds back to idle.
  const closed = loadToastProgress(VSD, extRoot);
  closed.hud.syncTrackedState({ tracked: true, onStoryPage: true, saveId: '1623613', lastTurn: 672 });
  closed.pill.callbacks.onClickToggle();
  closed.drawer.opened = false;
  closed.hud.showToast('Saved');
  assert.doesNotThrow(closed.fireTimers, 'fold timer must not throw when the pinned drawer was closed elsewhere');

  // After an extension reload/update the orphaned pill takes itself off the page and stays off.
  const chrome = makeChrome();
  const orphan = loadToastProgress(VSD, extRoot, chrome);
  orphan.hud.syncTrackedState({ tracked: true, onStoryPage: true, saveId: '1623613', lastTurn: 672 });
  const pillEl = orphan.root.children.find((n) => n.id === VSD.HUD_ROOT_ID);
  assert(pillEl && pillEl.isConnected, 'the pill is on the page while the extension is alive');
  chrome.invalidate();
  orphan.ext.check();
  assert.strictEqual(pillEl.isConnected, false, 'the orphaned pill is removed once the extension context is lost');
  orphan.hud.syncTrackedState({ tracked: true, onStoryPage: true, saveId: '1623613', lastTurn: 673 });
  orphan.hud.showToast('late toast');
  assert(!orphan.root.children.some((n) => n.isConnected), 'nothing re-creates the pill on a dead context');
};
