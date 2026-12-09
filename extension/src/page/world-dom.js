// MAIN-world DOM queries and resilient full-depth "Show Previous Turns" wind-back for Voyage World Saves.
(() => {
  'use strict';

  function cleanLabelOf(el) {
    const V = globalThis.VSD;
    if (V.reactStateProbe && V.reactStateProbe.cleanElementLabel) {
      return V.reactStateProbe.cleanElementLabel(el);
    }
    return (el ? (el.textContent || '') : '').replace(/\s+/g, ' ').trim();
  }

  function findShowPreviousButton() {
    const V = globalThis.VSD;
    const candidates = [...document.querySelectorAll('button, [role="button"], [tabindex="0"], a, div, span')].filter((el) => {
      if (el.closest('[role="dialog"]')) return false;
      const raw = (el.textContent || '').trim();
      if (!raw || raw.length > V.MAX_PREV_BTN_LABEL_CHARS * 2) return false;
      const clean = cleanLabelOf(el);
      return clean.length > 0 && clean.length <= V.MAX_PREV_BTN_LABEL_CHARS
        && (V.PREV_TURNS_RE.test(clean) || /show previous turns/i.test(clean));
    });
    if (candidates.length === 0) return null;
    return candidates.find((el) => !candidates.some((other) => other !== el && el.contains(other)))
      || candidates[candidates.length - 1];
  }

  function countTurnLabels(el) {
    const V = globalThis.VSD;
    let count = 0;
    el.querySelectorAll('*').forEach((child) => {
      if (child.children.length === 0 && V.TURN_LABEL_RE.test((child.textContent || '').trim())) count += 1;
    });
    return count;
  }

  /** Each label's turn block (its highest ancestor holding no other "Turn N" label): N walks up, never N feed rescans. */
  function turnBlocksOf(labels) {
    const under = new Map();
    for (const label of labels) {
      for (let node = label.parentElement; node; node = node.parentElement) under.set(node, (under.get(node) || 0) + 1);
    }
    return labels.map((label) => {
      let node = label;
      while (node.parentElement && under.get(node.parentElement) <= 1) node = node.parentElement;
      return node;
    });
  }

  function leafTurnLabels() {
    const V = globalThis.VSD;
    return [...document.querySelectorAll('body *')].filter(
      (el) => el.children.length === 0 && V.TURN_LABEL_RE.test((el.textContent || '').trim())
    );
  }

  function isFeedBoundary(node) {
    if (!node || node === document.body || node === document.documentElement) return true;
    const tag = String(node.tagName || '').toLowerCase();
    if (tag === 'main' || tag === 'aside' || tag === 'header' || tag === 'nav') return true;
    if (typeof node.getAttribute === 'function' && node.getAttribute('role') === 'dialog') return true;
    return false;
  }

  /** Scope summary lookups strictly inside the story feed container, never header/sidebar chrome. */
  function turnFeedContainer() {
    const V = globalThis.VSD;
    const explicit = document.querySelector(V.SCROLL_VIEW_SELECTOR);
    if (explicit) return explicit;
    const labels = leafTurnLabels();
    if (labels.length === 0) return null;
    const blocks = turnBlocksOf(labels);
    const firstBlk = blocks[0];
    const lastBlk = blocks[blocks.length - 1];
    let cur = firstBlk.parentElement;
    if (labels.length > 1) {
      while (cur && !isFeedBoundary(cur)) {
        if (cur.contains(lastBlk)) return cur;
        cur = cur.parentElement;
      }
    }
    let fallback = firstBlk;
    for (let i = 0; i < V.MAX_FEED_ANCESTOR_HOPS && fallback.parentElement && !isFeedBoundary(fallback.parentElement); i++) {
      fallback = fallback.parentElement;
    }
    return fallback;
  }

  function firstTurnBlockNode() {
    const labels = leafTurnLabels();
    return labels.length > 0 ? turnBlocksOf(labels)[0] : null;
  }

  /** Scroll `#gameplay-story-scrollview` and any scrollable ancestor of the first turn to `scrollTop = 0`. */
  function scrollFeedToTop() {
    const V = globalThis.VSD;
    const sv = document.querySelector(V.SCROLL_VIEW_SELECTOR);
    if (sv) sv.scrollTop = 0;
    let cur = firstTurnBlockNode();
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (cur.scrollHeight > cur.clientHeight && cur.scrollTop > 0) cur.scrollTop = 0;
      cur = cur.parentElement;
    }
    if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  }

  /** After a reload alpha draws the current turn's footer before its narrative; until then its feedback row has no Replay. */
  function isNarrativePending(block) {
    const V = globalThis.VSD;
    return Boolean(block.querySelector(V.TURN_FEEDBACK_SELECTOR)) && !block.querySelector(V.TURN_REPLAY_SELECTOR);
  }

  function readTurns() {
    const V = globalThis.VSD;
    const labels = [...document.querySelectorAll('body *')].filter(
      (el) => el.children.length === 0 && V.TURN_LABEL_RE.test((el.textContent || '').trim())
    );
    const byNumber = new Map();
    const blocks = turnBlocksOf(labels);
    for (const [i, label] of labels.entries()) {
      const block = blocks[i];
      const number = Number((label.textContent || '').trim().match(V.TURN_LABEL_RE)[1]);
      const item = { turn: number, text: (block.innerText || '').trim() };
      if (isNarrativePending(block)) item.pending = true;
      byNumber.set(number, item);
    }
    return [...byNumber.values()].sort((a, b) => a.turn - b.turn);
  }

  function domStoryTurnNumbers() {
    const V = globalThis.VSD;
    const nums = [];
    document.querySelectorAll(V.STORY_TURN_SELECTOR).forEach((el) => {
      const n = Number(el.getAttribute(V.STORY_TURN_ATTR));
      if (Number.isInteger(n) && n >= 0) nums.push(n);
    });
    return nums;
  }

  function readDomPlayerName() {
    const V = globalThis.VSD;
    const el = document.querySelector(V.PLAYER_NAME_SELECTOR);
    const attr = el && el.getAttribute('data-player-name');
    return attr ? attr.trim() : null;
  }

  function oldestVisibleTurn() {
    const V = globalThis.VSD;
    let oldest = null;
    for (const el of document.querySelectorAll('body *')) {
      if (el.children.length !== 0) continue;
      const m = (el.textContent || '').trim().match(V.TURN_LABEL_RE);
      if (m && (oldest === null || Number(m[1]) < oldest)) oldest = Number(m[1]);
    }
    for (const n of domStoryTurnNumbers()) {
      if (oldest === null || n < oldest) oldest = n;
    }
    return oldest;
  }

  function latestVisibleTurn() {
    const turns = readTurns();
    let latest = turns.length ? turns[turns.length - 1].turn : null;
    for (const n of domStoryTurnNumbers()) {
      if (latest === null || n > latest) latest = n;
    }
    return latest;
  }

  /** The newest turn that is done: it has its "Turn N" footer and its narrative (unlike the input card of a reply). */
  function latestSettledTurn() {
    const settled = readTurns().filter((t) => !t.pending);
    return settled.length ? settled[settled.length - 1].turn : null;
  }

  /** Extract compacted summary/chapter cards strictly inside the story feed container (`Turns 1-256`, `Chapter I`, etc.). */
  function readCompactedSummaries() {
    const V = globalThis.VSD;
    const feedRoot = turnFeedContainer();
    if (!feedRoot) return [];
    const firstTurnNode = firstTurnBlockNode();
    const headings = [...feedRoot.querySelectorAll(`${V.UI_SELECTORS.COMPACTION_HEADING}, h2, h3, h4`)];
    const cards = [];
    const visitedCards = new Set();

    for (const h of headings) {
      if (h.closest('[role="dialog"], header, nav, aside, footer, button, [role="button"]')) continue;
      const headingText = cleanLabelOf(h);
      if (!headingText || V.TURN_LABEL_RE.test(headingText) || V.SCENE_DAY_RE.test(headingText)) continue;

      const spanMatch = headingText.match(V.COMPACTION_SPAN_RE);
      const isVoyageHeading = h.getAttribute('data-slot') === 'voyage-heading';
      const isBeforeFirstTurn = firstTurnNode && feedRoot.contains(firstTurnNode)
        ? Boolean(h.compareDocumentPosition(firstTurnNode) & Node.DOCUMENT_POSITION_FOLLOWING)
        : false;
      const isValidTitleCard = isVoyageHeading && V.COMPACTION_TITLE_RE.test(headingText) && isBeforeFirstTurn;
      if (!spanMatch && !isValidTitleCard) continue;

      let card = h.parentElement;
      while (card && card !== feedRoot && card.parentElement && card.parentElement !== feedRoot) {
        const innerHeadings = [...card.parentElement.querySelectorAll(`${V.UI_SELECTORS.COMPACTION_HEADING}, h2, h3, h4`)]
          .filter((el) => cleanLabelOf(el).length > 0);
        if (innerHeadings.length > 1 || countTurnLabels(card.parentElement) > 0) break;
        card = card.parentElement;
      }
      if (!card || card === feedRoot || visitedCards.has(card) || countTurnLabels(card) > 0) continue;
      visitedCards.add(card);

      const spans = [...card.querySelectorAll(V.UI_SELECTORS.VOYAGE_TEXT_SPAN)]
        .map((s) => cleanLabelOf(s))
        .filter((txt) => Boolean(txt) && txt !== headingText && !V.PREV_TURNS_RE.test(txt) && !/^[a-z0-9_]+$/i.test(txt));
      const fallbackLines = (card.innerText || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => Boolean(l) && l !== headingText && !V.PREV_TURNS_RE.test(l) && !/^[a-z0-9_]+$/i.test(l));
      const summaryText = (spans.length > 0 ? spans.join('\n\n') : fallbackLines.join('\n\n')).trim();
      if (!summaryText || (!spanMatch && summaryText.length < V.MIN_COMPACTION_SUMMARY_CHARS)) continue;

      const cardSpanMatch = spanMatch || summaryText.match(V.COMPACTION_SPAN_RE);
      const fromTurn = cardSpanMatch ? Number(cardSpanMatch[1]) : null;
      const toTurn = cardSpanMatch ? Number(cardSpanMatch[2]) : null;
      const kind = V.COMPACTION_HEADING_RE.test(headingText) ? 'turnRange' : 'chapter';
      cards.push({ kind, fromTurn, toTurn, title: headingText, text: summaryText });
    }
    return V.compaction.mergeCompactedSummaries([], cards);
  }

  function readSceneHeader() {
    const V = globalThis.VSD;
    for (const el of document.querySelectorAll('body *')) {
      if (el.children.length > V.MAX_SCENE_HEADER_CHILDREN) continue;
      const text = (el.textContent || '').trim();
      if (text.length > V.MAX_SCENE_HEADER_CHARS) continue;
      const m = text.match(V.SCENE_DAY_RE);
      if (m) return `D${m[1]} - ${m[2].trim()}`;
    }
    return null;
  }

  async function waitAfterPrevClick(prevOldest, prevSummaryCount, toTop) {
    const V = globalThis.VSD;
    const deadline = Date.now() + V.EXPAND_LOAD_WAIT_MS;
    await V.worldState.sleep(V.EXPAND_PAUSE_MS);
    while (Date.now() < deadline) {
      toTop();
      const curOldest = oldestVisibleTurn();
      if (curOldest !== null && (prevOldest === null || curOldest < prevOldest)) return true;
      if (readCompactedSummaries().length > prevSummaryCount) return true;
      const btn = findShowPreviousButton();
      if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true' && Date.now() + V.EXPAND_LOAD_WAIT_MS - deadline > V.EXPAND_RETRY_MS * 2) {
        return false;
      }
      await V.worldState.sleep(V.UI_POLL_MS);
    }
    return false;
  }

  /** opts.inPlace (the player's own tab): Show Previous Turns is clicked where it is and the feed is never scrolled. */
  async function expandAllTurns(diagnostics, untilTurn = null, emitProgress = null, opts = {}) {
    const V = globalThis.VSD;
    const toTop = opts.inPlace ? () => {} : scrollFeedToTop;
    let clicks = 0;
    let missingRetries = 0;
    const target = untilTurn === null ? 0 : untilTurn;
    const latest = latestVisibleTurn() ?? target;
    let reachedEnd = false;
    const harvestedMap = new Map();
    const harvestBeat = () => {
      for (const item of readTurns()) harvestedMap.set(item.turn, item);
    };

    toTop();
    await V.worldState.sleep(V.EXPAND_PAUSE_MS);

    for (let i = 0; i < V.MAX_EXPAND_CLICKS_COUNT; i++) {
      toTop();
      harvestBeat();
      const oldest = oldestVisibleTurn();
      if (emitProgress) emitProgress({ phase: 'windback', current: oldest ?? latest, target, latest });
      if (oldest !== null && oldest <= V.FIRST_TURN_MAX_NUMBER) {
        reachedEnd = true;
        break;
      }
      if (untilTurn !== null && untilTurn > 0 && oldest !== null && oldest <= untilTurn) {
        reachedEnd = false;
        break;
      }

      const button = findShowPreviousButton();
      if (!button) {
        const atCompactionCards = readCompactedSummaries().length > 0;
        if (!atCompactionCards && oldest !== null && oldest > target && missingRetries < V.EXPAND_MISSING_RETRIES_COUNT) {
          missingRetries += 1;
          await V.worldState.sleep(V.EXPAND_RETRY_MS);
          continue;
        }
        // Final settle check at top of scrollview before declaring windback exhausted
        await V.worldState.sleep(V.EXPAND_PAUSE_MS);
        toTop();
        if (findShowPreviousButton()) continue;
        reachedEnd = true;
        break;
      }

      missingRetries = 0;
      if (button.disabled || button.getAttribute('aria-disabled') === 'true') {
        await V.worldState.sleep(V.EXPAND_RETRY_MS);
        continue;
      }

      const prevOldest = oldest;
      const prevSummaries = readCompactedSummaries().length;
      button.click();
      clicks += 1;
      await waitAfterPrevClick(prevOldest, prevSummaries, toTop);
    }

    harvestBeat();
    diagnostics.expandClicks = clicks;
    diagnostics.harvestedTurns = [...harvestedMap.values()].sort((a, b) => a.turn - b.turn);
    diagnostics.windbackExhausted = reachedEnd && !findShowPreviousButton();
    return diagnostics.windbackExhausted;
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.worldDom = {
    findShowPreviousButton,
    scrollFeedToTop,
    turnFeedContainer,
    readTurns,
    oldestVisibleTurn,
    latestVisibleTurn,
    latestSettledTurn,
    readDomPlayerName,
    readCompactedSummaries,
    readSceneHeader,
    expandAllTurns
  };
})();
