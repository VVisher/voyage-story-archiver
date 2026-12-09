// Browser test, real Chromium with the extension loaded: a pill dragged onto the story column follows the column when
// it moves or narrows (Voyage does that as a sidebar opens or closes), and a pill dropped outside the column stays
// where it was dropped.
//   node extension/tests/browser/pill-follows-column.cjs          (resolves 'playwright' or 'patchright')
//   PLAYWRIGHT_ROOT=<folder with node_modules> node extension/tests/browser/pill-follows-column.cjs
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pillCentre(page) {
  const box = await (await page.$('#vsd-hud-root')).boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function placeColumn(page, left, width) {
  await page.evaluate(([l, w]) => {
    const col = document.getElementById('gameplay-story-scrollview');
    col.style.marginLeft = `${l}px`;
    col.style.width = `${w}px`;
  }, [left, width]);
}

async function dragPillTo(page, x, y) {
  const from = await pillCentre(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + ((x - from.x) * i) / 10, from.y + ((y - from.y) * i) / 10);
  await page.mouse.up();
  await sleep(300);
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-column-'));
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
    await placeColumn(page, 300, 600);

    // Dropped at the column's middle, then the column slides left as a sidebar closes: the pill slides with it.
    await dragPillTo(page, 600, 200);
    const dropped = await pillCentre(page);
    assert(Math.abs(dropped.x - 600) <= 2, `the pill dropped at x 600 (${dropped.x})`);
    await placeColumn(page, 0, 600);
    await sleep(700);
    const slid = await pillCentre(page);
    console.log(`column 300+600 -> 0+600: pill centre ${dropped.x} -> ${slid.x}`);
    assert(Math.abs(slid.x - 300) <= 2, `the pill follows the column to x 300 (${slid.x})`);
    assert(Math.abs(slid.y - dropped.y) <= 2, 'the pill keeps its height on the page');

    // The column narrows as a sidebar opens: the pill keeps its share of the width.
    await placeColumn(page, 200, 400);
    await sleep(700);
    const narrowed = await pillCentre(page);
    console.log(`column 0+600 -> 200+400: pill centre ${slid.x} -> ${narrowed.x}`);
    // a few px of slack: the pill's width while dragged and at rest differ slightly, and its centre is placed by the latter
    assert(Math.abs(narrowed.x - 400) <= 4, `the pill stays half way across the column (${narrowed.x})`);

    // Dropped outside the column: it stays put when the column moves.
    await dragPillTo(page, 1150, 200);
    const outside = await pillCentre(page);
    await placeColumn(page, 0, 600);
    await sleep(700);
    const after = await pillCentre(page);
    console.log(`outside the column: pill centre ${outside.x} -> ${after.x}`);
    assert(Math.abs(after.x - outside.x) <= 2, 'a pill outside the column keeps its place');
  } finally {
    await context.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('PILL FOLLOWS COLUMN TEST PASSED');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
