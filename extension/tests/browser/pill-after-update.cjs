// Browser test, real Chromium with the extension loaded: after the extension is updated, a Voyage tab that was already
// open gets a live archiver back -- a new pill on the page and the updated page code -- without F5. Chromium does not
// re-run content scripts in open tabs after an update, and the old copy takes its pill down once its extension context
// is gone. The extension runs from a temporary copy whose VERSION is bumped before the same folder is loaded again.
//   node extension/tests/browser/pill-after-update.cjs            (resolves 'playwright' or 'patchright')
//   PLAYWRIGHT_ROOT=<folder with node_modules> node extension/tests/browser/pill-after-update.cjs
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
const PAGE_URL = 'https://voyage.io/play?saveId=1748875&room=TEST';
const STAND_IN = fs.readFileSync(path.join(__dirname, 'prod-older-turns.html'), 'utf8');
const UPDATED_VERSION = '9.9-update-test';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function copyExtension(to) {
  fs.cpSync(EXT, to, { recursive: true, filter: (src) => !src.includes(`${path.sep}tests`) });
}

async function workerOf(context, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const sw = context.serviceWorkers().find((w) => w.url().endsWith('/src/backend/background.js'));
    if (sw) return sw;
    await sleep(200);
  }
  throw new Error(`the extension service worker did not start (workers: ${JSON.stringify(context.serviceWorkers().map((w) => w.url()))})`);
}

/** The open tab's archiver as the background sees it: does a content script answer, and does the page show a pill. */
async function archiverInTab(page, sw) {
  const answer = await sw.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    if (!tab) return { tab: false };
    const reply = await new Promise((resolve) => chrome.tabs.sendMessage(tab.id, { action: 'ping' },
      (r) => resolve(chrome.runtime.lastError ? null : r)));
    return { tab: true, answers: Boolean(reply && reply.ok) };
  }, 'https://voyage.io/*');
  const pill = await page.$('#vsd-hud-root');
  return { ...answer, pill: Boolean(pill) };
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-update-'));
  const extDir = path.join(tmp, 'extension');
  copyExtension(extDir);
  const context = await loadChromium().launchPersistentContext(path.join(tmp, 'profile'), {
    headless: true,
    channel: 'chromium', // the full Chromium's headless mode; the headless shell loads no extensions
    ignoreDefaultArgs: ['--disable-extensions', '--disable-component-extensions-with-background-pages'],
    // loadUnpacked over DevTools needs the unsafe-debugging switch: chrome.runtime.reload() unloads a command-line
    // extension in this mode and never brings it back.
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, '--enable-unsafe-extension-debugging']
  });
  try {
    let sw = await workerOf(context); // before any route: with a route set first the extension's worker is never seen
    await context.route('https://voyage.io/**', (route) => route.fulfill({ contentType: 'text/html', body: STAND_IN }));
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await page.waitForSelector('#vsd-hud-root', { timeout: 20000 });
    const before = await archiverInTab(page, sw);
    assert.deepStrictEqual(before, { tab: true, answers: true, pill: true }, 'the archiver is live in the tab before the update');

    // The old copy's pill is marked, so a pill seen after the update can only be a new one.
    await page.evaluate(() => document.getElementById('vsd-hud-root').setAttribute('data-test-generation', 'old'));

    // The update: new files on disk, then the same folder loaded again -- the same extension id, so Chromium treats
    // it as an update, as when the store updates an installed extension.
    const cfg = path.join(extDir, 'src', 'shared', 'config.js');
    fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/VERSION: '[^']+'/, `VERSION: '${UPDATED_VERSION}'`));
    const cdp = await context.browser().newBrowserCDPSession();
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: extDir });
    assert.strictEqual(id, new URL(sw.url()).host, 'the reload kept the extension id (an update, not a second install)');

    // The reloaded extension's worker is not reported to the test, so the page is the witness: a pill the old copy did
    // not make, and page code (MAIN world, read through a script tag) reporting the new version.
    let after = null;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      await page.addScriptTag({ content: `document.documentElement.dataset.vsdVersion = (window.VSD && window.VSD.VERSION) || '';` });
      after = await page.evaluate(() => {
        const pills = [...document.querySelectorAll('#vsd-hud-root')];
        return {
          oldPill: pills.some((el) => el.getAttribute('data-test-generation') === 'old'),
          newPill: pills.some((el) => el.getAttribute('data-test-generation') !== 'old'),
          pageVersion: document.documentElement.dataset.vsdVersion
        };
      });
      if (!after.oldPill && after.newPill && after.pageVersion === UPDATED_VERSION) break;
    }
    console.log(`[after update] ${JSON.stringify(after)}`);
    assert.strictEqual(after.oldPill, false, 'the old copy took its pill down');
    assert.strictEqual(after.newPill, true, 'after the update the pill is on the page again, without F5');
    assert.strictEqual(after.pageVersion, UPDATED_VERSION, 'the open tab runs the updated page code');
  } finally {
    await context.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('PILL AFTER UPDATE TEST PASSED');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
