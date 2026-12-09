// MAIN-world World Save orchestrator: combines worldState + worldDom + compaction evaluation.
// Winds back and snapshots the play-feed DOM *before* ever opening State Editor, and keys captures by `saveId`.
(() => {
  'use strict';

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.voyageCaptures = globalThis.VSD.voyageCaptures || [];

  function isWorldSavePage() {
    return location.pathname.startsWith('/play');
  }

  /** Keyed by `saveId` (not `room`) because `/voyage/load-room` fires before Next.js appends `&room=...` to the URL. */
  function pageKey() {
    const params = new URLSearchParams(location.search);
    return params.get('saveId') || location.pathname;
  }

  function capture(url, status, body) {
    const V = globalThis.VSD;
    V.voyageCaptures.push({ url, status, pageKey: pageKey(), capturedAt: new Date().toISOString(), body });
    if (V.voyageCaptures.length > V.MAX_VOYAGE_CAPTURES_COUNT) V.voyageCaptures.shift();
  }

  function emit(progress) {
    const V = globalThis.VSD;
    if (typeof V.progress === 'function') V.progress(progress);
  }

  function acceptFresh(found, latestVisible, diagnostics, label, options = {}) {
    const V = globalThis.VSD;
    if (!found || !V.compaction.isObj(found.state)) {
      diagnostics.warnings.push(`${label}: no game state found.`);
      return null;
    }
    const isEditor = Boolean(found.via && String(found.via).startsWith('state-editor:'));
    if (!options.trustEditorPayload && !isEditor && !V.compaction.looksLikeGameState(found.state)) {
      diagnostics.warnings.push(`${label}: candidate object is not a Voyage game state.`);
      return null;
    }
    const partyInfo = V.compaction.inspectStateParty(found.state) || {
      partyId: found.state.partyId || null,
      partyNode: found.state,
      turnData: [],
      hasTurnData: false,
      ticks: Number.isFinite(found.state.ticks) ? found.state.ticks : null,
      earliestTick: null,
      memory: null
    };
    const last = Math.max(
      V.compaction.highestTick(partyInfo.turnData),
      Number.isFinite(partyInfo.ticks) ? partyInfo.ticks : -1
    );
    const minFresh = latestVisible !== null ? latestVisible - V.STATE_TICK_TOLERANCE_TURNS : null;
    if (!isEditor && minFresh !== null && last >= 0 && last < minFresh) {
      diagnostics.warnings.push(`${label}: state is stale (turn ${last} < page turn ${latestVisible}).`);
      return null;
    }
    if (!isEditor && found.via === 'captured-response' && minFresh !== null && last < 0) {
      diagnostics.warnings.push(`${label}: captured payload lacked turn index.`);
      return null;
    }
    return { ...found, ...partyInfo };
  }

  async function obtainState(latestVisible, diagnostics, passive, needStateEditorFallback = true) {
    const V = globalThis.VSD;
    const trace = diagnostics.stateTrace || (diagnostics.stateTrace = []);
    const liveCandidate = V.worldState.discoverLiveState
      ? V.worldState.discoverLiveState()
      : V.worldState.fromCaptures();
    const fromLive = acceptFresh(liveCandidate, latestVisible, diagnostics, liveCandidate ? liveCandidate.via : 'passive-probe');
    if (fromLive) {
      trace.push(`state acquired passively via ${fromLive.via}`);
      return fromLive;
    }
    if (passive || !needStateEditorFallback) return null;
    try {
      const editorHit = await V.worldState.fromStateEditor(trace);
      return acceptFresh(editorHit, latestVisible, diagnostics, editorHit.via);
    } catch (error) {
      trace.push(`state-editor failed: ${error.message}`);
      diagnostics.warnings.push(`state-editor: ${error.message}`);
      return null;
    }
  }

  function missingNumbers(numbers) {
    if (!numbers.length) return [];
    const have = new Set(numbers);
    const missing = [];
    for (let n = Math.min(...numbers); n <= Math.max(...numbers); n++) {
      if (!have.has(n)) missing.push(n);
    }
    return missing;
  }

  function neededFloor(range) {
    return range && !range.firstAvailable ? range.from : 0;
  }

  function finalizeCompaction(story, diagnostics, preSummaries = null, preHasPrev = null) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const liveSummaries = V.worldDom.readCompactedSummaries();
    const summaries = V.compaction.mergeCompactedSummaries(preSummaries || [], liveSummaries);
    const hasPrev = preHasPrev !== null ? preHasPrev : Boolean(V.worldDom.findShowPreviousButton());
    const comp = V.compaction.evaluateCompaction(story.turns, summaries, {
      hasShowPreviousButton: hasPrev,
      windbackExhausted: Boolean(diagnostics.windbackExhausted)
    });
    story.compaction = {
      isCompacted: comp.isCompacted,
      reachedCompactionFloor: comp.reachedCompactionFloor,
      earliestFullTurn: comp.earliestFullTurn,
      compactedThroughTurn: comp.compactedThroughTurn,
      summaryBlockCount: comp.summaryBlockCount
    };
    story.compactedSummaries = comp.summaries;
    diagnostics.compaction = story.compaction;
    diagnostics.complete = (diagnostics.missingTurns || []).length === 0 && comp.reachedCompactionFloor;
    if (comp.isCompacted && comp.reachedCompactionFloor) {
      const span = comp.compactedThroughTurn ? `1–${comp.compactedThroughTurn}` : `< ${comp.earliestFullTurn}`;
      diagnostics.warnings.push(t('compactionDetectedNote', comp.earliestFullTurn, span));
    }
    return story;
  }

  function fromState(found, latestVisible, diagnostics, options, base, preSummaries = null, preHasPrev = null) {
    const V = globalThis.VSD;
    const turns = found.turnData.map((entry, index) => ({
      number: Number.isFinite(entry.tick) ? entry.tick : index,
      index,
      turnOrigin: 'state.turnData',
      rawTurn: JSON.parse(JSON.stringify(entry)),
      ...entry
    }));
    const missing = missingNumbers(turns.map((x) => x.number));
    const chars = V.compaction.extractCharacterNames(found.state, found);
    const character = chars[0] || null;
    const ragMemories = V.compaction.extractStateMemories(found.memory);
    const stateSummaries = V.compaction.extractStateCompactedSummaries(found.state, found);
    const combinedPre = V.compaction.mergeCompactedSummaries(stateSummaries, preSummaries || []);

    diagnostics.turnsSource = 'state.turnData';
    diagnostics.stateVia = found.via;
    diagnostics.partyId = found.partyId;
    diagnostics.missingTurns = missing;
    diagnostics.latestVisibleTurn = latestVisible;

    const adventure = { ...(base && base.adventure), character: character || (base && base.adventure && base.adventure.character) || null };
    if (character && (!adventure.title || adventure.title === V.i18n.t('mdDefaultTitle'))) {
      adventure.title = character;
    }

    const story = {
      ...base,
      adventure,
      earliestStateTick: found.earliestTick ?? null,
      expectedActionCount: Math.max(...turns.map((x) => x.number), found.ticks || 0),
      turnCount: turns.length,
      turns,
      ragMemories
    };
    if (options && options.includeState) {
      story.pristineState = found.state;
    }
    return finalizeCompaction(story, diagnostics, combinedPre, preHasPrev);
  }

  /** A turn still waiting for its narrative (world-dom marks it pending) never reaches the append-only archive. */
  function mergeDomTurns(harvestedTurns, liveDomTurns) {
    const byTurn = new Map();
    for (const item of [...(harvestedTurns || []), ...(liveDomTurns || [])]) if (!item.pending) byTurn.set(item.turn, item);
    return [...byTurn.values()].sort((a, b) => a.turn - b.turn);
  }

  async function supplementFromPage(story, diagnostics, options = {}, preDomTurns = null, preSummaries = null, preHasPrev = null) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const wanted = neededFloor(options.range);
    const have = new Set(story.turns.map((x) => x.number));
    const oldestHeld = Math.min(...have);
    if (oldestHeld <= wanted && !preSummaries) return story;

    if (options.mode !== V.MODE_INTERACTIVE) {
      if (oldestHeld > wanted && (!story.compaction || !story.compaction.reachedCompactionFloor)) {
        diagnostics.warnings.push(t('passiveGap', wanted, oldestHeld - 1));
      }
      return story;
    }

    let domTurns = preDomTurns;
    let summaries = preSummaries;
    let hasPrev = preHasPrev;
    if (!domTurns) {
      await V.worldDom.expandAllTurns(diagnostics, wanted, emit);
      domTurns = mergeDomTurns(diagnostics.harvestedTurns, V.worldDom.readTurns());
      summaries = V.worldDom.readCompactedSummaries();
      hasPrev = Boolean(V.worldDom.findShowPreviousButton());
    }

    const extra = domTurns
      .filter((item) => item.turn >= wanted && !have.has(item.turn))
      .map((item) => ({
        number: item.turn,
        index: -1,
        source: 'page-dom',
        turnOrigin: 'page-dom',
        rawTurn: { turn: item.turn, text: item.text },
        text: item.text
      }));

    let updatedStory = story;
    if (extra.length > 0) {
      const turns = [...extra, ...story.turns].sort((a, b) => a.number - b.number).map((item, index) => ({ ...item, index }));
      diagnostics.supplementedFromPage = extra.map((x) => x.number);
      diagnostics.missingTurns = missingNumbers(turns.map((x) => x.number));
      diagnostics.warnings.push(t('supplementNote', `${extra[0].number}-${extra[extra.length - 1].number}`));
      updatedStory = {
        ...story,
        turns,
        turnCount: turns.length,
        expectedActionCount: Math.max(story.expectedActionCount, turns[turns.length - 1].number)
      };
    }
    return finalizeCompaction(updatedStory, diagnostics, summaries, hasPrev);
  }

  async function fromPage(diagnostics, base, passive, preDomTurns = null, preSummaries = null, preHasPrev = null) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    if (passive) diagnostics.warnings.push(t('passiveNoState'));
    else if (!preDomTurns) await V.worldDom.expandAllTurns(diagnostics, null, emit);

    const rawTurns = (preDomTurns && preDomTurns.length > 0) ? preDomTurns : mergeDomTurns(diagnostics.harvestedTurns, V.worldDom.readTurns());
    if (rawTurns.length === 0) throw new Error('No "Turn N" blocks found on this page.');
    const numbers = rawTurns.map((x) => x.turn);
    diagnostics.turnsSource = 'page-dom';
    diagnostics.missingTurns = missingNumbers(numbers);

    const story = {
      ...base,
      expectedActionCount: numbers[numbers.length - 1],
      turnCount: rawTurns.length,
      turns: rawTurns.map((item, index) => ({
        number: item.turn,
        index,
        source: 'page-dom',
        turnOrigin: 'page-dom',
        rawTurn: { turn: item.turn, text: item.text },
        ...item
      }))
    };
    return finalizeCompaction(story, diagnostics, preSummaries, preHasPrev);
  }

  async function waitUntilReady(diagnostics) {
    const V = globalThis.VSD;
    const deadline = Date.now() + V.READY_TIMEOUT_MS;
    emit({ phase: 'waiting' });
    const ready = () => {
      if (V.worldDom.readTurns().length === 0) return false;
      const live = V.worldState.discoverLiveState ? V.worldState.discoverLiveState() : V.worldState.fromCaptures();
      return Boolean(live) || performance.now() > V.READY_GRACE_MS;
    };
    while (!ready()) {
      if (Date.now() > deadline) {
        diagnostics.warnings.push('Page was still loading; continuing with available DOM.');
        return;
      }
      await V.worldState.sleep(V.UI_POLL_MS);
    }
  }

  async function collect(diagnostics, options = {}) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const passive = options.mode !== V.MODE_INTERACTIVE;
    if (!passive) await V.worldSave.waitUntilReady(diagnostics);

    const params = new URLSearchParams(location.search);
    const defaultTitle = t('mdDefaultTitle');
    const title = (document.title && document.title !== 'Voyage' ? document.title : V.worldDom.readSceneHeader()) || defaultTitle;
    const cleanHref = location.href.replace(/#vsd-worker=1$/, '');
    const base = {
      kind: 'world-save',
      source: { url: cleanHref, saveId: params.get('saveId'), room: params.get('room') },
      adventure: { title }
    };

    // In interactive/worker mode, wind back & snapshot the DOM *before* opening State Editor so modal overlays can never hide turns.
    let preDomTurns = null;
    let preSummaries = null;
    let preHasPrev = null;
    if (!passive) {
      const wanted = neededFloor(options.range);
      await V.worldDom.expandAllTurns(diagnostics, wanted, emit, { inPlace: Boolean(options.inPlace) });
      preDomTurns = mergeDomTurns(diagnostics.harvestedTurns, V.worldDom.readTurns());
      preSummaries = V.worldDom.readCompactedSummaries();
      preHasPrev = Boolean(V.worldDom.findShowPreviousButton());
    }

    const latestVisible = preDomTurns && preDomTurns.length > 0
      ? preDomTurns[preDomTurns.length - 1].turn
      : V.worldDom.latestVisibleTurn();
    const needEditor = !options.inPlace && (Boolean(options.includeState) || !preDomTurns || preDomTurns.length === 0);
    const found = await V.worldSave.obtainState(latestVisible, diagnostics, passive, needEditor);
    if (!found || !Array.isArray(found.turnData) || found.turnData.length === 0) {
      const pageStory = await V.worldSave.fromPage(diagnostics, base, passive, preDomTurns, preSummaries, preHasPrev);
      if (found && options.includeState) {
        pageStory.pristineState = found.state;
        const chars = V.compaction.extractCharacterNames(found.state, found);
        if (chars[0]) pageStory.adventure.character = chars[0];
      }
      return pageStory;
    }
    const story = V.worldSave.fromState(found, latestVisible, diagnostics, options, base, preSummaries, preHasPrev);
    return V.worldSave.supplementFromPage(story, diagnostics, options, preDomTurns, preSummaries, preHasPrev);
  }

  globalThis.VSD.worldSave = {
    isWorldSavePage,
    pageKey,
    capture,
    emit,
    acceptFresh,
    obtainState,
    mergeDomTurns,
    missingNumbers,
    neededFloor,
    fromState,
    supplementFromPage,
    fromPage,
    waitUntilReady,
    collect
  };
})();
