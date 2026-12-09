// MAIN-world discovery of Voyage game state:
//  1. Live React Fiber / Hook memory probe (0 clicks, 0 windows, always up to date)
//  2. Passive fetch / XHR `/voyage/` network capture
//  3. State Editor -> All Sections -> Download JSON (Blob / data: / filePicker) + Monaco fallback, with guaranteed cleanup
(() => {
  'use strict';

  function findStateIn(node, depth = 0) {
    const V = globalThis.VSD;
    if (!node || depth > V.STATE_SEARCH_MAX_DEPTH) return null;
    if (typeof node === 'string') {
      const trimmed = node.trim();
      if (trimmed.startsWith('{') && trimmed.includes('"parties"')) {
        try {
          return findStateIn(JSON.parse(trimmed), depth + 1);
        } catch (_) {
          return null;
        }
      }
      return null;
    }
    if (typeof node !== 'object') return null;
    if (V.compaction.looksLikeGameState(node)) return node;
    for (const value of Object.values(node)) {
      const hit = findStateIn(value, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  function fromCaptures() {
    const V = globalThis.VSD;
    const here = V.worldSave.pageKey();
    const list = V.voyageCaptures || [];
    for (let i = list.length - 1; i >= 0; i--) {
      const cap = list[i];
      if (cap.pageKey && cap.pageKey !== here) continue;
      const state = findStateIn(cap.body);
      if (state) return { state, via: 'captured-response', url: cap.url };
    }
    return null;
  }

  /** Try live React Fiber memory first, then passive network captures (zero UI disruption). */
  function discoverLiveState() {
    const V = globalThis.VSD;
    if (V.reactStateProbe && typeof V.reactStateProbe.findStateInReactTree === 'function') {
      const reactState = V.reactStateProbe.findStateInReactTree();
      if (reactState) return { state: reactState, via: 'react-fiber', url: null };
    }
    return fromCaptures();
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function waitFor(probe, label, customTimeoutMs = null) {
    const V = globalThis.VSD;
    const deadline = Date.now() + (customTimeoutMs ?? V.UI_WAIT_TIMEOUT_MS);
    while (Date.now() < deadline) {
      const value = probe();
      if (value) return value;
      await sleep(V.UI_POLL_MS);
    }
    throw new Error(V.i18n.t('bgTimeout', label));
  }

  async function clickStep(probe, label) {
    const V = globalThis.VSD;
    const el = await waitFor(probe, label);
    el.click();
    await sleep(V.UI_STEP_PAUSE_MS);
  }

  function largestMonacoValue() {
    const models = window.monaco && window.monaco.editor ? window.monaco.editor.getModels() : [];
    let best = null;
    for (const model of models) {
      if (!best || model.getValueLength() > best.getValueLength()) best = model;
    }
    return best ? best.getValue() : null;
  }

  async function readAllSectionsStateText(trace) {
    const V = globalThis.VSD;
    const U = V.UI_SELECTORS;
    const findBtn = V.reactStateProbe.findInnermostButton;

    // Immediate check if Monaco already holds the full state
    const immediateMonaco = largestMonacoValue();
    if (immediateMonaco && immediateMonaco.includes('"parties"')) {
      trace.push('state-editor: read window.monaco immediately');
      return { text: immediateMonaco, via: 'state-editor:monaco' };
    }

    // Prefer clicking "Download JSON" right away (doesn't wait on external Monaco CDN)
    if (typeof V.captureStateViaDownloadBlob === 'function') {
      const dlBtn = await waitFor(
        () => findBtn(U.DOWNLOAD_JSON_BTN_RE) || (largestMonacoValue() && largestMonacoValue().includes('"parties"') ? 'MONACO_READY' : null),
        'Download JSON button'
      );
      if (dlBtn === 'MONACO_READY') {
        trace.push('state-editor: read window.monaco after wait');
        return { text: largestMonacoValue(), via: 'state-editor:monaco' };
      }
      trace.push(`state-editor: clicking "${V.reactStateProbe.cleanElementLabel(dlBtn)}"`);
      const text = await V.captureStateViaDownloadBlob(() => dlBtn.click(), V.STATE_BLOB_TIMEOUT_MS);
      return { text, via: 'state-editor:download-blob' };
    }

    const monacoText = await waitFor(() => {
      const val = largestMonacoValue();
      return val && val.includes('"parties"') ? val : null;
    }, 'State Editor Monaco model');
    return { text: monacoText, via: 'state-editor:monaco' };
  }

  async function closeOpenedPanels(openedByUs) {
    const V = globalThis.VSD;
    const U = V.UI_SELECTORS;
    const findBtn = V.reactStateProbe.findInnermostButton;
    if (openedByUs.tools) {
      const closeTools = document.querySelector(U.CLOSE_TOOLS_BUTTON) || findBtn(/^Close creator tools$/i);
      closeTools?.click();
      await sleep(V.UI_STEP_PAUSE_MS);
    }
    if (openedByUs.settings) {
      const closeModal = document.querySelector(U.CLOSE_MODAL_BUTTON) || findBtn(/^Close modal$/i);
      closeModal?.click();
      await sleep(V.UI_STEP_PAUSE_MS);
    }
  }

  function isSettingsDialogOpen() {
    const U = globalThis.VSD.UI_SELECTORS;
    for (const dlg of document.querySelectorAll(U.SETTINGS_DIALOG)) {
      if (dlg.querySelector(U.CREATOR_TOOLS_TAB) || U.CREATOR_TOOLS_RE.test(dlg.textContent || '')) return true;
    }
    return false;
  }

  async function dismissBlockingDialogs(trace) {
    const V = globalThis.VSD;
    const U = V.UI_SELECTORS;
    const findBtn = V.reactStateProbe.findInnermostButton;
    if (isSettingsDialogOpen() || !document.querySelector(U.SETTINGS_DIALOG)) return;
    const closeModal = document.querySelector(U.CLOSE_MODAL_BUTTON) || findBtn(/^Close modal$/i);
    if (closeModal) {
      trace.push('state-editor: dismissing startup recap dialog');
      closeModal.click();
      await sleep(V.UI_STEP_PAUSE_MS);
    }
  }

  /** alpha.voyage.io loads the State Editor lazily and opens it on a sub-section, or, in a narrow window, on the
   *  sections list; "Download JSON" exists only at the state root. Step through whichever shows up: All Sections,
   *  then the "Game state" breadcrumb of nav[aria-label="State location"], until Download JSON is there. */
  async function reachStateRoot(trace) {
    const V = globalThis.VSD;
    const U = V.UI_SELECTORS;
    const findBtn = V.reactStateProbe.findInnermostButton;
    const findRootCrumb = () => {
      const nav = document.querySelector(U.STATE_LOCATION_NAV);
      const crumbs = nav ? [...nav.querySelectorAll('button, a, [role="button"]')] : [];
      return crumbs.find((el) => U.STATE_ROOT_CRUMB_RE.test((el.textContent || '').trim())) || null;
    };
    for (let step = 0; step < V.STATE_ROOT_MAX_STEPS; step += 1) {
      const seen = await waitFor(() => (findBtn(U.DOWNLOAD_JSON_BTN_RE) && 'download')
        || (findBtn(U.ALL_SECTIONS_RE) && 'all') || (findRootCrumb() && 'root'), 'State Editor view').catch(() => null);
      if (!seen || seen === 'download') return;
      const el = seen === 'all' ? findBtn(U.ALL_SECTIONS_RE) : findRootCrumb();
      trace.push(seen === 'all' ? 'state-editor: selecting All Sections' : 'state-editor: opening the state root ("Game state")');
      el.click();
      await sleep(V.UI_STEP_PAUSE_MS);
    }
  }

  /** What the State Editor window shows, for the log when Download JSON never came. */
  function describeEditorView() {
    const U = globalThis.VSD.UI_SELECTORS;
    const labels = [...document.querySelectorAll('button, [role="button"], [role="tab"], [role="option"]')]
      .map((el) => (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40))
      .filter(Boolean);
    const nav = document.querySelector(U.STATE_LOCATION_NAV) ? 'yes' : 'no';
    return `state-editor view: nav=${nav}; buttons: ${[...new Set(labels)].slice(-30).join(' | ')}`;
  }

  async function fromStateEditor(trace = []) {
    const V = globalThis.VSD;
    const U = V.UI_SELECTORS;
    const findBtn = V.reactStateProbe.findInnermostButton;
    V.worldSave.emit({ phase: 'state' });
    const toolsOpen = () => document.querySelector(U.CREATOR_TOOLS_TABLIST)
      || findBtn(U.ALL_SECTIONS_RE)
      || findBtn(U.DOWNLOAD_JSON_BTN_RE);
    const openedByUs = { tools: false, settings: false };

    try {
      if (!toolsOpen()) {
        await dismissBlockingDialogs(trace);
        if (!isSettingsDialogOpen()) {
          trace.push('state-editor: opening Settings');
          await clickStep(() => document.querySelector(U.SETTINGS_BUTTON) || findBtn(U.SETTINGS_BTN_RE), 'Settings button');
          openedByUs.settings = true;
        }
        trace.push('state-editor: opening Creator Tools');
        await clickStep(() => document.querySelector(U.CREATOR_TOOLS_TAB) || findBtn(U.CREATOR_TOOLS_RE), 'Creator Tools tab');
        if (!findBtn(U.DOWNLOAD_JSON_BTN_RE) && !findBtn(U.ALL_SECTIONS_RE)) {
          trace.push('state-editor: opening State Editor');
          await clickStep(() => findBtn(U.STATE_EDITOR_ENTRY_RE), 'State Editor');
        }
        openedByUs.tools = true;
        await waitFor(toolsOpen, 'Creator Tools workspace');
      }
      await reachStateRoot(trace);
      const { text, via } = await readAllSectionsStateText(trace).catch((error) => {
        trace.push(describeEditorView());
        throw error;
      });
      return { state: JSON.parse(text), via, url: null };
    } finally {
      await closeOpenedPanels(openedByUs);
    }
  }

  /** alpha / voyage.io: the store's gameplay.gameState is the server's "simple" copy, thousands of entities left out.
   *  The full state comes on request, the State Editor's own way: the runtime asks with reason "state_editor" and the
   *  reply lands in gameplay.stateEditorGameState. Same tab, no UI, no second session of the room. */
  async function fromFullStateRequest(trace = []) {
    const V = globalThis.VSD;
    const runtime = V.reactStateProbe.findVoyageRuntime();
    if (!runtime) return null;
    const slot = runtime.state$.gameplay.stateEditorGameState;
    const before = slot.peek(); // an editor snapshot from earlier; every reply is a new object
    runtime.actions.requestFullGameState(V.FULL_STATE_REQUEST_REASON);
    trace.push('full state asked from this tab');
    const deadline = Date.now() + V.FULL_STATE_REQUEST_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await sleep(V.FULL_STATE_POLL_MS);
      const reply = slot.peek();
      if (reply && reply !== before) return { state: reply, via: 'state-editor:full-state-request', url: null };
    }
    trace.push(`full state: no reply in ${V.FULL_STATE_REQUEST_TIMEOUT_MS} ms`);
    return null;
  }

  /** Dedicated fast Game State collector for the parallel GameState lane (skips prose DOM scraping/windback). */
  async function collectStateOnly(options = {}) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const diagnostics = { warnings: [], stateTrace: [], complete: false };
    const passive = options.mode !== V.MODE_INTERACTIVE;
    if (!passive) await V.worldSave.waitUntilReady(diagnostics);

    const latestVisible = V.worldDom.latestVisibleTurn();
    let found = await V.worldSave.obtainState(latestVisible, diagnostics, passive, !passive);
    if (!found && passive) {
      const asked = await fromFullStateRequest(diagnostics.stateTrace);
      found = asked && V.worldSave.acceptFresh(asked, latestVisible, diagnostics, asked.via);
    }
    const params = new URLSearchParams(location.search);
    const saveId = params.get('saveId');
    const title = (document.title && document.title !== 'Voyage' ? document.title : V.worldDom.readSceneHeader()) || t('mdDefaultTitle');
    const chars = found ? V.compaction.extractCharacterNames(found.state, found) : [];
    const stateTurn = found
      ? Math.max(V.compaction.highestTick(found.turnData), Number.isFinite(found.ticks) ? found.ticks : -1)
      : -1;
    return {
      schemaVersion: V.SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      kind: 'world-save-state',
      saveId,
      source: { url: location.href.replace(/#vsd-worker=1$/, ''), saveId, room: params.get('room') },
      adventure: { title: chars[0] && title === t('mdDefaultTitle') ? chars[0] : title, character: chars[0] || null },
      pristineState: found ? found.state : null,
      stateTurn: stateTurn >= 0 ? stateTurn : (latestVisible ?? 0),
      via: found ? found.via : null,
      diagnostics
    };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.worldState = {
    findStateIn,
    fromCaptures,
    discoverLiveState,
    sleep,
    fromStateEditor,
    fromFullStateRequest,
    collectStateOnly
  };
})();
