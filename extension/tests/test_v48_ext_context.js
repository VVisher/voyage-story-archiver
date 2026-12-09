// v4.8 tests: page-side scripts survive an extension reload/update ("Extension context invalidated").
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function makeChrome() {
  const chrome = {
    runtime: {
      id: 'vsd-test',
      lastError: null,
      sendMessage: (_msg, cb) => { if (cb) cb({ ok: true }); }
    },
    storage: { local: { get: async () => ({ k: 1 }), set: async () => {} } }
  };
  chrome.invalidate = () => {
    const dead = () => { throw new Error('Extension context invalidated.'); };
    delete chrome.runtime.id;
    chrome.runtime.sendMessage = dead;
    chrome.storage.local.get = dead;
    chrome.storage.local.set = dead;
  };
  return chrome;
}

function loadExtContext(extRoot, chrome) {
  const ctx = vm.createContext({ chrome, setInterval: () => 0, clearInterval: () => {} });
  const rel = 'src/shared/ext-context.js';
  vm.runInContext(fs.readFileSync(path.join(extRoot, rel), 'utf8'), ctx, { filename: rel });
  return ctx.VSD.ext;
}

module.exports = async function runV48ExtContextTests(VSD, extRoot) {
  // Alive: calls pass through to chrome.*.
  const chrome = makeChrome();
  const ext = loadExtContext(extRoot, chrome);
  assert.strictEqual(ext.alive(), true, 'a live extension context reads as alive');
  assert.deepStrictEqual(await ext.send({ action: 'x' }), { ok: true }, 'send passes the reply through while alive');
  assert.deepStrictEqual(await ext.storageGet(['k']), { k: 1 }, 'storageGet passes through while alive');

  // After a reload/update: every call is a quiet no-op, and the lost handlers run exactly once.
  let lostCalls = 0;
  ext.onLost(() => { lostCalls += 1; });
  chrome.invalidate();
  assert.strictEqual(ext.alive(), false, 'an invalidated context reads as dead');
  assert.strictEqual(await ext.send({ action: 'x' }), null, 'send resolves null instead of throwing');
  assert.strictEqual(JSON.stringify(await ext.storageGet(['k'])), '{}', 'storageGet resolves {} instead of throwing');
  await ext.storageSet({ k: 2 });
  assert.strictEqual(ext.check(), false, 'check reports the lost context');
  assert.strictEqual(lostCalls, 1, 'onLost handlers run once, however many calls hit the dead context');

  // The class: no isolated page script reaches chrome.runtime / chrome.storage around the guard.
  const pageDir = path.join(extRoot, 'src/page');
  const DIRECT = /chrome\.runtime\.sendMessage\s*\(|chrome\.storage\.local\.(get|set)\s*\(/;
  for (const name of fs.readdirSync(pageDir).filter((f) => f.endsWith('.js'))) {
    const lines = fs.readFileSync(path.join(pageDir, name), 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      assert(!DIRECT.test(line), `src/page/${name}:${i + 1} calls chrome.* directly; use VSD.ext (send / storageGet / storageSet)`);
    });
  }

  // content.js loads the guard before any page module that needs it, and the manifest exposes it.
  const contentJs = fs.readFileSync(path.join(pageDir, 'content.js'), 'utf8');
  const guardAt = contentJs.indexOf("'src/shared/ext-context.js'");
  assert(guardAt > 0 && guardAt < contentJs.indexOf("'src/page/hud-position.js'"), 'content.js loads ext-context.js before the page modules');
  const manifest = JSON.parse(fs.readFileSync(path.join(extRoot, 'manifest.json'), 'utf8'));
  assert(manifest.web_accessible_resources[0].resources.includes('src/shared/ext-context.js'), 'ext-context.js is web-accessible');
};

module.exports.makeChrome = makeChrome;
