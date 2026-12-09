// Browser test, real Chromium with the extension loaded: every load of the archiver into a Voyage tab puts a small
// badge in the page's bottom-left corner with the loaded version and the time it loaded, so a reload shows that it
// took; the badge lets clicks through, stays readable for most of 25 s, then fades out and leaves the page.
//   node extension/tests/browser/version-badge.cjs          (resolves 'playwright' or 'patchright')
//   PLAYWRIGHT_ROOT=<folder with node_modules> node extension/tests/browser/version-badge.cjs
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
const VERSION = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8')).version;
const PAGE_URL = 'https://voyage.io/play?saveId=1748875&room=TEST';
const STAND_IN = fs.readFileSync(path.join(__dirname, 'prod-older-turns.html'), 'utf8');
const BADGE = '#vsd-version-badge';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function badgeState(page) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      text: el.textContent,
      left: r.left,
      bottomGap: innerHeight - r.bottom,
      width: r.width,
      opacity: Number(cs.opacity),
      pointerEvents: cs.pointerEvents
    };
  }, BADGE);
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-badge-'));
  const context = await loadChromium().launchPersistentContext(path.join(tmp, 'profile'), {
    headless: true,
    channel: 'chromium', // the full Chromium's headless mode; the headless shell loads no extensions
    ignoreDefaultArgs: ['--disable-extensions', '--disable-component-extensions-with-background-pages'],
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    viewport: { width: 1280, height: 720 }
  });
  try {
    await context.route('https://voyage.io/**', (route) => route.fulfill({ contentType: 'text/html', body: STAND_IN }));
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await page.waitForSelector('#vsd-hud-root', { timeout: 20000 });
    const loadedAt = Date.now();
    await sleep(1500);

    const fresh = await badgeState(page);
    console.log(`after load: ${JSON.stringify(fresh)}`);
    assert(fresh, 'a version badge is on the page after the archiver loads');
    assert(fresh.text.includes(`v${VERSION}`), `the badge names the loaded version v${VERSION} («${fresh.text}»)`);
    assert(/\b\d{2}:\d{2}:\d{2}\b/.test(fresh.text), `the badge shows the time it loaded («${fresh.text}»)`);
    assert(fresh.left <= 24 && fresh.bottomGap >= 0 && fresh.bottomGap <= 24, 'the badge sits in the bottom-left corner');
    assert(fresh.width <= 320, `the badge is small (${fresh.width} px wide)`);
    assert.strictEqual(fresh.pointerEvents, 'none', 'clicks go through the badge to the page');
    assert(fresh.opacity >= 0.4, `the badge is readable (opacity ${fresh.opacity})`);

    await sleep(20000 - (Date.now() - loadedAt));
    const late = await badgeState(page);
    console.log(`at 20 s: ${JSON.stringify(late)}`);
    assert(late && late.opacity >= 0.4, 'the badge is still readable at 20 s');

    await sleep(26000 - (Date.now() - loadedAt));
    const gone = await badgeState(page);
    console.log(`at 26 s: ${JSON.stringify(gone)}`);
    assert.strictEqual(gone, null, 'the badge has faded out and left the page by 26 s');
  } finally {
    await context.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('VERSION BADGE TEST PASSED');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
