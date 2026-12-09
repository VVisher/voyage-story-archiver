// Browser test: the real world-dom.js + world-save.js read alpha.voyage.io's story feed from a stand-in served at an
// alpha URL. The current turn's narrative may arrive after its footer (after a reload); a turn read in that moment
// must not reach the archive, because story.md is append-only and would keep it without its prose.
//   node extension/tests/browser/turn-feed-alpha.cjs            (resolves 'playwright' or 'patchright')
//   PLAYWRIGHT_ROOT=<folder with node_modules> node extension/tests/browser/turn-feed-alpha.cjs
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
const PAGE_URL = 'https://alpha.voyage.io/play?saveId=1679534&room=TEST';
const SCRIPTS = [
  'src/shared/config.js', 'src/shared/i18n.js', 'src/core/state-inspector.js', 'src/core/compaction.js',
  'src/page/react-state-probe.js', 'src/page/world-state.js', 'src/page/world-dom.js', 'src/page/world-save.js'
];
const STAND_IN = fs.readFileSync(path.join(__dirname, 'alpha-turn-feed.html'), 'utf8');

async function readFeed(browser, variant) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://alpha.voyage.io/**', (route) => route.fulfill({ contentType: 'text/html', body: STAND_IN }));
  await page.goto(`${PAGE_URL}#${variant}`);
  // Everything runs through <script> tags in the page's own world (patchright's evaluate is isolated); the result
  // comes back through a DOM attribute, which every world shares.
  for (const rel of SCRIPTS) await page.addScriptTag({ path: path.join(EXT, rel) });
  await page.addScriptTag({ content: `(async () => {
    const V = window.VSD;
    let out;
    try {
      const story = await V.worldSave.collect({ warnings: [], stateTrace: [] }, { mode: V.MODE_PASSIVE });
      const t80 = story.turns.find((t) => t.number === 80);
      out = {
        ok: true, collected: story.turns.map((t) => t.number), text80: t80 ? t80.text : null,
        visible: V.worldDom.latestVisibleTurn(), settled: V.worldDom.latestSettledTurn()
      };
    } catch (e) {
      out = { ok: false, error: e.message };
    }
    document.documentElement.dataset.vsdResult = JSON.stringify(out);
  })();` });
  await page.waitForSelector('html[data-vsd-result]', { timeout: 30000 });
  const result = JSON.parse(await page.getAttribute('html', 'data-vsd-result'));
  await page.close();
  assert.strictEqual(errors.length, 0, `page errors: ${errors.join('; ')}`);
  assert(result.ok, `collect failed on the alpha feed stand-in (#${variant}): ${result.error}`);
  console.log(`[#${variant}] collected ${result.collected.join(',')}`);
  return result;
}

(async () => {
  const browser = await loadChromium().launch({ headless: true });
  try {
    const pending = await readFeed(browser, 'pending');
    assert.deepStrictEqual(pending.collected, [79], 'a turn whose narrative has not arrived stays out of the archive');

    const settled = await readFeed(browser, 'settled');
    assert.deepStrictEqual(settled.collected, [79, 80], 'the turn is archived once its narrative is on the page');
    assert(/Two nights ago/.test(settled.text80), 'the archived turn carries its narrative');

    assert.strictEqual(pending.settled, 79, 'a turn without its narrative is not settled');
    const writing = await readFeed(browser, 'inprogress');
    assert.strictEqual(writing.visible, 81, 'the input card of the reply being written counts as visible');
    assert.strictEqual(writing.settled, 80, 'the settled turn is the last footer with its narrative, not the input card');
  } finally {
    await browser.close();
  }
  console.log('ALPHA TURN FEED TEST PASSED');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
