// Browser test, real Chromium with the extension loaded: the popup (the toolbar popup, and the same page inside the
// pill's drawer) hides «Grant access» once the archive folder is granted, without a reload. A grant can leave the
// settings exactly as they were (the same folder, the same destination), and the popup used to re-check the folder only
// when the settings changed, so the drawer kept the button until F5. The folder handle itself cannot be granted from a
// script, so the test stands in for the one call that reads its permission, archiveStore.getHandleStatus.
//   node extension/tests/browser/grant-button-after-grant.cjs          (resolves 'playwright' or 'patchright')
//   PLAYWRIGHT_ROOT=<folder with node_modules> node extension/tests/browser/grant-button-after-grant.cjs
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
        if (mod && mod.chromium) return { chromium: mod.chromium, name };
      } catch (_) { /* try the next */ }
    }
  }
  throw new Error('No playwright/patchright found; set PLAYWRIGHT_ROOT');
}

const EXT = path.resolve(__dirname, '..', '..');
const LIB = loadChromium();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs fn in the page's own world, where the popup's globals live; patchright evaluates in an isolated one by default. */
function inPage(page, fn, arg) {
  return LIB.name === 'patchright' ? page.evaluate(fn, arg, undefined, false) : page.evaluate(fn, arg);
}

async function grantShown(page) {
  return inPage(page, () => ({
    button: !document.getElementById('grant-archive').classList.contains('hidden'),
    status: document.getElementById('archive-status').textContent
  }));
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-grant-'));
  const context = await LIB.chromium.launchPersistentContext(path.join(tmp, 'profile'), {
    headless: true,
    channel: 'chromium', // the full Chromium's headless mode; the headless shell loads no extensions
    ignoreDefaultArgs: ['--disable-extensions', '--disable-component-extensions-with-background-pages'],
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    viewport: { width: 1280, height: 720 }
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 20000 });
    const extId = new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extId}/src/ui/popup/popup.html`);
    for (let i = 0; i < 40 && !(await inPage(page, () => Boolean(globalThis.VSD && globalThis.VSD.archiveStore))); i++) {
      await sleep(250);
    }

    // A folder is set up and the browser has forgotten its permission (as after a browser restart).
    await inPage(page, async () => {
      const V = globalThis.VSD;
      window.__vsaPermission = 'prompt';
      V.archiveStore.getHandleStatus = async () => ({
        configured: true, folderName: 'Voyage Stories', permission: window.__vsaPermission
      });
      const cur = (await chrome.storage.local.get(V.SETTINGS_KEY))[V.SETTINGS_KEY] || {};
      await chrome.storage.local.set({ [V.SETTINGS_KEY]: { ...cur, destination: V.DEST_ARCHIVE, archiveFolderName: 'Voyage Stories' } });
    });
    await sleep(500);
    const before = await grantShown(page);
    console.log(`folder needs a grant: ${JSON.stringify(before)}`);
    assert(before.button, '«Grant access» shows while the folder needs a grant');

    // The grant happens in the picker window; the settings it writes back are the ones already stored.
    const events = await inPage(page, async () => {
      const V = globalThis.VSD;
      let n = 0;
      chrome.storage.onChanged.addListener((changes) => { if (changes[V.SETTINGS_KEY]) n += 1; });
      window.__vsaPermission = 'granted';
      const cur = (await chrome.storage.local.get(V.SETTINGS_KEY))[V.SETTINGS_KEY];
      await chrome.storage.local.set({ [V.SETTINGS_KEY]: { ...cur } });
      await new Promise((r) => setTimeout(r, 300));
      return n;
    });
    console.log(`settings change events from the grant's identical write: ${events}`);
    await sleep(2000);
    const after = await grantShown(page);
    console.log(`2 s after the grant: ${JSON.stringify(after)}`);
    assert(!after.button, '«Grant access» is gone after the grant, without a reload');
    assert(/ready/.test(after.status), `the folder line says it is ready («${after.status}»)`);
  } finally {
    await context.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('GRANT BUTTON AFTER GRANT TEST PASSED');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
