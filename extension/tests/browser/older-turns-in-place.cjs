// Browser test: the real world-dom.js + world-save.js wind a voyage.io story feed back to turn 0 from a stand-in served
// at a prod URL. In the player's own tab (inPlace) the feed is never scrolled: "Show Previous Turns" is clicked where it
// is and the older turns are read as they are prepended. A worker window still scrolls to the top as before.
//   node extension/tests/browser/older-turns-in-place.cjs      (resolves 'playwright' or 'patchright')
//   PLAYWRIGHT_ROOT=<folder with node_modules> node extension/tests/browser/older-turns-in-place.cjs
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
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
const PAGE_URL = 'https://voyage.io/play?saveId=1748875&room=TEST';
const SCRIPTS = [
  'src/shared/config.js', 'src/shared/i18n.js', 'src/core/state-inspector.js', 'src/core/compaction.js',
  'src/page/react-state-probe.js', 'src/page/world-state.js', 'src/page/world-dom.js', 'src/page/world-save.js'
];
const STAND_IN = fs.readFileSync(path.join(__dirname, 'prod-older-turns.html'), 'utf8');

async function windBack(browser, inPlace) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://voyage.io/**', (route) => route.fulfill({ contentType: 'text/html', body: STAND_IN }));
  await page.goto(PAGE_URL);
  // Everything runs through <script> tags in the page's own world; the result comes back through a DOM attribute.
  for (const rel of SCRIPTS) await page.addScriptTag({ path: path.join(EXT, rel) });
  await page.addScriptTag({ content: `(async () => {
    const V = window.VSD;
    let out;
    try {
      const longTasks = [];
      new PerformanceObserver((list) => { for (const e of list.getEntries()) longTasks.push(Math.round(e.duration)); })
        .observe({ type: 'longtask' });
      const diagnostics = { warnings: [], stateTrace: [] };
      const story = await V.worldSave.collect(diagnostics, { mode: V.MODE_INTERACTIVE, inPlace: ${inPlace} });
      const root = document.documentElement.dataset;
      const timed = (fn) => { const t = performance.now(); fn(); return Math.round(performance.now() - t); };
      out = {
        ok: true, collected: story.turns.map((t) => t.number), exhausted: diagnostics.windbackExhausted,
        startScrollTop: Number(root.startScrollTop), minScrollTop: Number(root.minScrollTop), pageScrollY: window.scrollY,
        readTurnsMs: timed(() => V.worldDom.readTurns()), latestVisibleMs: timed(() => V.worldDom.latestVisibleTurn()),
        longestTaskMs: Math.max(0, ...longTasks), elements: document.querySelectorAll('body *').length
      };
    } catch (e) {
      out = { ok: false, error: e.message };
    }
    document.documentElement.dataset.vsdResult = JSON.stringify(out);
  })();` });
  await page.waitForSelector('html[data-vsd-result]', { timeout: 120000 });
  const result = JSON.parse(await page.getAttribute('html', 'data-vsd-result'));
  await page.close();
  assert.strictEqual(errors.length, 0, `page errors: ${errors.join('; ')}`);
  assert(result.ok, `collect failed on the feed stand-in (inPlace=${inPlace}): ${result.error}`);
  console.log(`[inPlace=${inPlace}] ${result.collected.length} turns, scrollTop start ${result.startScrollTop}, min ${result.minScrollTop}; `
    + `${result.elements} elements: readTurns ${result.readTurnsMs} ms, latestVisibleTurn ${result.latestVisibleMs} ms, longest task ${result.longestTaskMs} ms`);
  return result;
}

(async () => {
  const browser = await loadChromium().launch({ headless: true });
  const all = Array.from({ length: 86 }, (_, n) => n);
  try {
    const inTab = await windBack(browser, true);
    assert.deepStrictEqual(inTab.collected, all, 'the played tab winds back to turn 0');
    assert.strictEqual(inTab.exhausted, true, 'the wind-back knows it reached the start');
    assert(inTab.minScrollTop >= inTab.startScrollTop - 1, `the played tab's feed is never scrolled up (min ${inTab.minScrollTop}, start ${inTab.startScrollTop})`);
    assert.strictEqual(inTab.pageScrollY, 0, 'the page itself is not scrolled');
    // The player's tab keeps Voyage's socket alive only while its main thread answers: seconds-long reads back to back
    // made the socket miss its ping and drop. A whole feed of turns is read in a fraction of a second.
    assert(inTab.elements > 17000, `the stand-in is as heavy as a real feed (${inTab.elements} elements)`);
    assert(inTab.readTurnsMs < 300, `readTurns over 86 turns takes ${inTab.readTurnsMs} ms`);
    assert(inTab.latestVisibleMs < 300, `latestVisibleTurn over 86 turns takes ${inTab.latestVisibleMs} ms`);
    assert(inTab.longestTaskMs < 1000, `no task of the in-place wind-back blocks the page for a second (${inTab.longestTaskMs} ms)`);

    const inWorker = await windBack(browser, false);
    assert.deepStrictEqual(inWorker.collected, all, 'the worker window winds back to turn 0 as before');
    assert.strictEqual(inWorker.minScrollTop, 0, 'the worker window scrolls its feed to the top as before');
  } finally {
    await browser.close();
  }
  console.log('OLDER TURNS IN PLACE TEST PASSED');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
