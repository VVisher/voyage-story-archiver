// Browser test, real Chromium with the extension loaded: a pill kept in the story column moves with the column frame
// by frame while a sidebar slides it, instead of jumping behind it. Two ways the page can slide the column: a CSS
// transition, and a script that steps the column each animation frame after a click. Every frame the test compares the
// pill's centre with where its share of the column puts it now.
//   node extension/tests/browser/pill-glides-with-column.cjs          (resolves 'playwright' or 'patchright')
//   PLAYWRIGHT_ROOT=<folder with node_modules> node extension/tests/browser/pill-glides-with-column.cjs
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
const SLIDE_MS = 600;
// a frame or two behind is smooth: at 300 px in 600 ms a 60 fps frame moves the column 8 px; a 250 ms poll lags ~125 px
const MAX_LAG_PX = 30;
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

/** Records the column and the pill every animation frame for ms; the page's own clock, so no frame is skipped. */
async function startSampling(page, ms) {
  await page.evaluate((dur) => {
    window.__vsaSamples = [];
    window.__vsaSampling = new Promise((done) => {
      const t0 = performance.now();
      const step = () => {
        const c = document.getElementById('gameplay-story-scrollview').getBoundingClientRect();
        const p = document.getElementById('vsd-hud-root').getBoundingClientRect();
        window.__vsaSamples.push({ colLeft: c.left, colWidth: c.width, pill: p.left + p.width / 2 });
        if (performance.now() - t0 < dur) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
  }, ms);
}

async function lagOf(page, share, fromLeft, toLeft) {
  await page.evaluate(() => window.__vsaSampling);
  const samples = await page.evaluate(() => window.__vsaSamples);
  const lo = Math.min(fromLeft, toLeft);
  const hi = Math.max(fromLeft, toLeft);
  const moving = samples.filter((s) => s.colLeft > lo + 1 && s.colLeft < hi - 1).length;
  const lag = Math.max(...samples.map((s) => Math.abs(s.pill - (s.colLeft + share * s.colWidth))));
  return { frames: samples.length, moving, lag: Math.round(lag) };
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vsa-glide-'));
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
    await dragPillTo(page, 600, 200);
    const dropped = await pillCentre(page);
    const share = (dropped.x - 300) / 600;

    // A CSS transition slides the column 300 px left (a sidebar closing): no click, no resize of the window.
    await page.evaluate((ms) => {
      const col = document.getElementById('gameplay-story-scrollview');
      col.style.transition = `margin-left ${ms}ms linear`;
      void col.offsetWidth; // the transition is in the computed style before the margin changes
    }, SLIDE_MS);
    await startSampling(page, SLIDE_MS + 300);
    await placeColumn(page, 0, 600);
    const css = await lagOf(page, share, 300, 0);
    console.log(`CSS transition 300 -> 0: ${css.frames} frames, ${css.moving} mid-slide, worst lag ${css.lag} px`);
    assert(css.moving >= 10, `the test saw the slide frame by frame (${css.moving} mid-slide frames)`);
    assert(css.lag <= MAX_LAG_PX, `the pill keeps up with a CSS slide: worst lag ${css.lag} px > ${MAX_LAG_PX}`);

    // A button whose script steps the column back 300 px right each frame (a sidebar opening the JS way).
    await page.evaluate((ms) => {
      const col = document.getElementById('gameplay-story-scrollview');
      col.style.transition = 'none';
      const btn = document.createElement('button');
      btn.id = 'sidebar-toggle';
      btn.textContent = 'sidebar';
      btn.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:1';
      btn.addEventListener('click', () => {
        const t0 = performance.now();
        const step = () => {
          const k = Math.min(1, (performance.now() - t0) / ms);
          col.style.marginLeft = `${Math.round(300 * k)}px`;
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      document.body.appendChild(btn);
    }, SLIDE_MS);
    await sleep(300);
    await startSampling(page, SLIDE_MS + 300);
    await page.click('#sidebar-toggle');
    const js = await lagOf(page, share, 0, 300);
    console.log(`script slide 0 -> 300 after a click: ${js.frames} frames, ${js.moving} mid-slide, worst lag ${js.lag} px`);
    assert(js.moving >= 10, `the test saw the slide frame by frame (${js.moving} mid-slide frames)`);
    assert(js.lag <= MAX_LAG_PX, `the pill keeps up with a script slide: worst lag ${js.lag} px > ${MAX_LAG_PX}`);

    const rest = await pillCentre(page);
    assert(Math.abs(rest.x - dropped.x) <= 4, `the pill is back where it was dropped (${rest.x} vs ${dropped.x})`);
  } finally {
    await context.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('PILL GLIDES WITH COLUMN TEST PASSED');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
