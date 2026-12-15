// Browser test, real Chromium with the extension loaded: a Voyage tab keeps one archiver when its scripts are attached a
// second time. The popup, the post-update re-attach and the worker window all ask the tab first and attach when nothing
// answers; a tab whose page has arrived but not started answers nothing, and its own copy starts a moment later. The test
// makes the same three attach calls on a tab with a live copy, then sends one save: one copy must take it, not two.
//   node extension/tests/browser/one-copy-per-tab.cjs             (resolves 'playwright' or 'patchright')
//   PLAYWRIGHT_ROOT=<folder with node_modules> node extension/tests/browser/one-copy-per-tab.cjs
'use strict';

const fs = require('fs');
const os = require('os');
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
const PROFILE = path.join(os.tmpdir(), 'vsa-one-copy-profile'); // one folder, used again by the next run
const PAGE_URL = 'https://voyage.io/play?saveId=1748875&room=TEST';
// Each copy that takes a save posts one 'collectState' request to the page code; the page counts them where both the
// page's world and the test's can read: on the document element.
const COUNTER = `<script>
  let seen = 0;
  document.documentElement.dataset.saves = '0';
  addEventListener('message', (e) => {
    if (e.data && e.data.type === 'collectState') document.documentElement.dataset.saves = String(++seen);
  });
</script>`;
const STAND_IN = `<!doctype html>${COUNTER}${fs.readFileSync(path.join(__dirname, 'prod-older-turns.html'), 'utf8')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function workerOf(context, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const sw = context.serviceWorkers().find((w) => w.url().endsWith('/src/backend/background.js'));
    if (sw) return sw;
    await sleep(200);
  }
  throw new Error('the extension service worker did not start');
}

/** One passive Game State save sent to the tab; returns how many copies took it. */
async function copiesTakingOneSave(page, sw) {
  const before = Number(await page.evaluate(() => document.documentElement.dataset.saves));
  await sw.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    const V = globalThis.VSD;
    const message = { action: V.ACTION_SAVE_STATE, delivery: 'origin', options: { mode: 'passive' } };
    await new Promise((resolve) => chrome.tabs.sendMessage(tab.id, message, () => { void chrome.runtime.lastError; resolve(); }));
  }, 'https://voyage.io/*');
  await sleep(1000);
  return Number(await page.evaluate(() => document.documentElement.dataset.saves)) - before;
}

(async () => {
  const context = await loadChromium().launchPersistentContext(PROFILE, {
    headless: true,
    channel: 'chromium', // the full Chromium's headless mode; the headless shell loads no extensions
    ignoreDefaultArgs: ['--disable-extensions', '--disable-component-extensions-with-background-pages'],
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]
  });
  try {
    const sw = await workerOf(context); // before any route: with a route set first the extension's worker is never seen
    await context.route('https://voyage.io/**', (route) => route.fulfill({ contentType: 'text/html', body: STAND_IN }));
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await page.waitForSelector('#vsd-hud-root', { timeout: 20000 });
    assert.strictEqual(await copiesTakingOneSave(page, sw), 1, 'the tab starts with one archiver');

    await sw.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      const V = globalThis.VSD;
      const target = { tabId: tab.id };
      await chrome.scripting.insertCSS({ target, files: V.INJECT_CSS_FILES });
      await chrome.scripting.executeScript({ target, files: V.INJECT_MAIN_FILES, world: 'MAIN' });
      await chrome.scripting.executeScript({ target, files: V.INJECT_ISOLATED_FILES });
    }, 'https://voyage.io/*');
    await sleep(1500);

    const copies = await copiesTakingOneSave(page, sw);
    console.log(`[attached twice] copies taking one save: ${copies}`);
    assert.strictEqual(copies, 1, 'a second attach leaves the tab with one archiver');
    assert.strictEqual((await page.$$('#vsd-hud-root')).length, 1, 'and with one pill');
  } finally {
    await context.close();
  }
  console.log('ONE COPY PER TAB TEST PASSED');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
