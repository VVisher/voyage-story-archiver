// Browser test: the real world-state.js + page-hook.js read the game state from a stand-in of alpha.voyage.io's
// State Editor (opens on a sub-section; "Download JSON" only at the root). Needs a Playwright-compatible package:
//   node extension/tests/browser/state-editor-alpha.cjs            (resolves 'playwright' or 'patchright')
//   PLAYWRIGHT_ROOT=<folder with node_modules> node extension/tests/browser/state-editor-alpha.cjs
'use strict';

const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');
const { createRequire } = require('module');

function loadChromium() {
  const roots = [process.env.PLAYWRIGHT_ROOT, __dirname].filter(Boolean);
  for (const root of roots) {
    for (const name of ['playwright', 'patchright']) {
      try {
        const mod = createRequire(path.join(root, 'x.js'))(name);
        if (mod && mod.chromium) return mod.chromium;
      } catch (_) { /* try the next */ }
    }
  }
  throw new Error('No playwright/patchright found; set PLAYWRIGHT_ROOT');
}

const EXT = path.resolve(__dirname, '..', '..');
const SCRIPTS = ['src/shared/config.js', 'src/shared/i18n.js', 'src/page/react-state-probe.js', 'src/page/world-state.js', 'src/page/page-hook.js'];

async function runVariant(browser, hash) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(pathToFileURL(path.join(__dirname, 'alpha-state-editor.html')).href + hash);
  // Everything runs through <script> tags in the page's own world (patchright's evaluate is isolated); the result
  // comes back through a DOM attribute, which every world shares.
  await page.addScriptTag({ content: 'window.VSD = { worldSave: { emit() {} } };' });
  for (const rel of SCRIPTS) {
    await page.addScriptTag({ path: path.join(EXT, rel) });
    if (rel.endsWith('config.js')) await page.addScriptTag({ content: 'window.VSD.UI_WAIT_TIMEOUT_MS = 2500;' });
  }
  await page.addScriptTag({ content: `(async () => {
    const trace = [];
    let out;
    try {
      const hit = await window.VSD.worldState.fromStateEditor(trace);
      out = { ok: true, via: hit.via, name: hit.state && hit.state.parties && hit.state.parties.p1.name, trace };
    } catch (e) {
      out = { ok: false, error: e.message, trace };
    }
    document.documentElement.dataset.vsdResult = JSON.stringify(out);
  })();` });
  await page.waitForSelector('html[data-vsd-result]', { timeout: 30000 });
  const result = JSON.parse(await page.getAttribute('html', 'data-vsd-result'));
  await page.close();
  console.log(`[${hash || 'editor first'}] ${result.trace.join(' -> ')}`);
  assert.strictEqual(errors.length, 0, `page errors: ${errors.join('; ')}`);
  assert(result.ok, `fromStateEditor failed on the alpha stand-in: ${result.error}`);
  assert.strictEqual(result.via, 'state-editor:download-blob', 'state read through the Download JSON blob');
  assert.strictEqual(result.name, 'Lisandre', 'the whole state came back, not a section');
}

(async () => {
  const browser = await loadChromium().launch({ headless: true });
  try {
    await runVariant(browser, '');
    await runVariant(browser, '#list');
  } finally {
    await browser.close();
  }
  console.log('ALPHA STATE EDITOR TEST PASSED');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
