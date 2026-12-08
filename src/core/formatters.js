// Pure turn normalization and flat-prose export formatters (Clean JSON, Markdown, Plain Text, Compacted Summaries).
(() => {
  'use strict';

  const TRAILING_CHROME_RE = /\nTurn\s+\d+\b[\s\S]*$/i;
  const ICON_LIGATURE_LINE_RE = /^w_[a-z0-9_]+$/i;
  const INLINE_SPACER_GLYPH_RE = /(?:\uD83D\uDE42\uFE0E?|\u00F0\u0178\u2122\u201A(?:\u00EF\u00B8\u017D)?)/gu;
  const SPACER_GLYPH_LINE_RE = /^(?:[\uE000-\uF8FF]|\uFE0E|\s)+$/u;
  const NOISE_BUTTON_LINE_RE = /^More actions$/i;
  const TOOLTIP_NOISE_LINE_RE = /^(?:Open|in your inventory)$/i;
  const PLAYER_PREFIX_RE = /^([A-Z][\w' .-]{0,30})\s*:\s+([\s\S]+)$/;
  const SPEAKER_LINE_RE = /^([A-Z][A-Z0-9' .-]{1,35})(?:\s+-\s+([^\n]+))?$/;
  const UPDATE_HEADING_RE = /^(Inventory|Resource|Skill|Item|Quest|Relationship|Status|Level|XP|Ability|Spell|Condition|Faction|Reputation|Currency|Health|Trait)\s+Update$/i;

  function extractUpdates(chromeText) {
    if (!chromeText) return [];
    const lines = chromeText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const updates = [];
    for (let i = 0; i < lines.length; i++) {
      if (!UPDATE_HEADING_RE.test(lines[i])) continue;
      const kind = lines[i];
      const parts = [];
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (UPDATE_HEADING_RE.test(next) || /^Turn\s+\d+$/i.test(next)) break;
        i += 1;
        if (ICON_LIGATURE_LINE_RE.test(next) || SPACER_GLYPH_LINE_RE.test(next) || TOOLTIP_NOISE_LINE_RE.test(next)) continue;
        parts.push(next);
      }
      const detail = parts.join(' ').replace(/\s+([,.;:!?])/g, '$1').trim();
      updates.push(detail ? `${kind}: ${detail}` : kind);
    }
    return updates;
  }

  /** Parse a DOM-scraped or storyMessage string into clean `{ playerInput, segments, narrative, updates }`. */
  function parseDomTurn(rawText) {
    const raw = String(rawText || '').replace(INLINE_SPACER_GLYPH_RE, '').trim();
    const chromeMatch = raw.match(TRAILING_CHROME_RE);
    const updates = extractUpdates(chromeMatch ? chromeMatch[0] : '');
    const body = (chromeMatch ? raw.slice(0, chromeMatch.index) : raw).trim();
    const lines = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => Boolean(l) && !NOISE_BUTTON_LINE_RE.test(l) && !ICON_LIGATURE_LINE_RE.test(l) && !SPACER_GLYPH_LINE_RE.test(l));

    let playerInput = null;
    if (lines.length > 0) {
      const m = lines[0].match(PLAYER_PREFIX_RE);
      // Player action lines start with "Name: ..." (mixed case); avoid matching all-caps speaker headers.
      if (m && !/^[A-Z0-9' .-]+$/.test(m[1].trim())) {
        playerInput = { actor: m[1].trim(), text: m[2].trim() };
        lines.shift();
      }
    }

    const segments = [];
    for (let i = 0; i < lines.length; i++) {
      const sp = lines[i].match(SPEAKER_LINE_RE);
      if (sp && i + 1 < lines.length && /^["“]/.test(lines[i + 1])) {
        segments.push({ type: 'dialogue', speaker: sp[1].trim(), mood: sp[2] ? sp[2].trim() : null, text: lines[++i] });
      } else {
        segments.push({ type: 'narration', text: lines[i] });
      }
    }

    const narrative = segments
      .map((s) => (s.type === 'dialogue' ? `${s.speaker}${s.mood ? ` (${s.mood})` : ''}: ${s.text}` : s.text))
      .join('\n\n');

    return { playerInput, segments, narrative, updates };
  }

  /** Normalize any turn (from `state.turnData`, `page-dom`, or already cleaned) into a canonical turn object. */
  function cleanTurn(turn) {
    if (turn && Array.isArray(turn.segments) && typeof turn.narrative === 'string') return turn;
    if (turn && turn.storyMessage !== undefined) {
      const parsed = parseDomTurn(turn.storyMessage);
      const inputs = turn.playerInputs && typeof turn.playerInputs === 'object' ? turn.playerInputs : null;
      const firstActor = inputs ? Object.keys(inputs)[0] : null;
      const playerInput = firstActor ? { actor: firstActor, text: inputs[firstActor] } : parsed.playerInput;
      const out = {
        number: turn.number,
        type: turn.type || 'turn',
        playerInput,
        narrative: parsed.narrative,
        segments: parsed.segments
      };
      if (turn.locationContext) out.location = turn.locationContext;
      if (parsed.updates.length) out.updates = parsed.updates;
      return out;
    }
    const parsed = parseDomTurn(turn ? turn.text : '');
    const out = {
      number: turn.number,
      source: (turn && turn.source) || 'page-dom',
      playerInput: parsed.playerInput,
      narrative: parsed.narrative,
      segments: parsed.segments
    };
    if (parsed.updates.length) out.updates = parsed.updates;
    return out;
  }

  function toCleanJson(story) {
    const out = {
      schemaVersion: story.schemaVersion,
      exportedAt: story.exportedAt,
      kind: story.kind,
      source: story.source,
      adventure: story.adventure,
      compaction: story.compaction || null,
      compactedSummaries: story.compactedSummaries || [],
      expectedActionCount: story.expectedActionCount,
      turnCount: story.turnCount,
      turns: (story.turns || []).map(cleanTurn),
      diagnostics: story.diagnostics
    };
    if (story.ragMemories && story.ragMemories.length > 0) out.ragMemories = story.ragMemories;
    return out;
  }

  function renderSummaryEntryMarkdown(s, headingPrefix) {
    const t = globalThis.VSD.i18n.t;
    const tag = s.rolledUpInto ? t('mdCompactedRolledUpTag', s.rolledUpInto) : '';
    const out = [`${headingPrefix} ${s.title}${tag}\n\n${s.text}`];
    if (Array.isArray(s.revisions) && s.revisions.length > 0) {
      s.revisions.forEach((rev, idx) => {
        out.push(`${t('mdCompactedRevisionHeading', rev.title || s.title, idx + 1, rev.contentHash || 'prev', rev.capturedAtTurn)}\n\n${rev.text}`);
      });
    }
    return out.join('\n\n');
  }

  function formatCompactedMarkdown(summaries) {
    const t = globalThis.VSD.i18n.t;
    if (!summaries || summaries.length === 0) return null;
    const blocks = summaries.map((s) => renderSummaryEntryMarkdown(s, '###'));
    return [t('mdCompactedSectionTitle'), ...blocks].join('\n\n');
  }

  function formatTurnMarkdown(turn) {
    const t = globalThis.VSD.i18n.t;
    const item = turn.segments ? turn : cleanTurn(turn);
    const parts = [t('mdTurnHeading', item.number)];
    if (item.playerInput && item.playerInput.text) {
      const actorAttr = String(item.playerInput.actor || 'Player').replace(/["\r\n]/g, ' ').trim();
      parts.push(`<!-- vsd:player actor="${actorAttr}" -->\n> **${item.playerInput.actor}:** ${item.playerInput.text}`);
    }
    const body = [];
    for (const seg of item.segments || []) {
      if (seg.type === 'dialogue') {
        const mood = seg.mood ? ` *(${seg.mood})*` : '';
        body.push(`**${seg.speaker}**${mood}: ${seg.text}`);
      } else {
        body.push(seg.text);
      }
    }
    if (body.length > 0) parts.push(`<!-- vsd:response -->\n${body.join('\n\n')}`);
    if (item.updates && item.updates.length) {
      parts.push(`<!-- vsd:updates -->\n${item.updates.map((u) => `- *${u}*`).join('\n')}`);
    }
    return parts.join('\n\n');
  }

  function toMarkdown(story) {
    const t = globalThis.VSD.i18n.t;
    const title = (story.adventure && story.adventure.title) || t('mdDefaultTitle');
    const turns = story.turns || [];
    const first = turns.length ? turns[0].number : '?';
    const last = turns.length ? turns[turns.length - 1].number : '?';
    const summaries = story.compactedSummaries || [];
    const compThrough = story.compaction && story.compaction.compactedThroughTurn;
    const header = [
      `# ${title}`,
      t('mdHeaderTurns', first, last, story.turnCount),
      compThrough ? t('mdHeaderCompacted', compThrough, summaries.length) : null,
      t('mdHeaderExported', story.exportedAt),
      story.source && story.source.url ? t('mdHeaderSource', story.source.url) : null
    ].filter(Boolean).join('\n');

    const sections = [header];
    const compSection = formatCompactedMarkdown(summaries);
    if (compSection) sections.push(compSection);
    sections.push(...turns.map(formatTurnMarkdown));
    return sections.join('\n\n---\n\n') + '\n';
  }

  /** Dedicated flat-prose Markdown of compacted summary chapters (including archived revisions) for easy editing. */
  function toCompactedSummariesProse(story) {
    const summaries = story.compactedSummaries || [];
    if (summaries.length === 0) return '';
    return summaries.map((s) => renderSummaryEntryMarkdown(s, '##')).join('\n\n') + '\n';
  }

  function formatTurnText(turn) {
    const t = globalThis.VSD.i18n.t;
    const item = turn.segments ? turn : cleanTurn(turn);
    const parts = [t('txtTurnHeading', item.number)];
    if (item.playerInput && item.playerInput.text) {
      parts.push(`[Player: ${item.playerInput.actor}]\n> ${item.playerInput.actor}: ${item.playerInput.text}`);
    }
    if (item.narrative) parts.push(`[Response]\n${item.narrative}`);
    if (item.updates && item.updates.length) parts.push(`[Updates]\n${item.updates.map((u) => `[${u}]`).join('\n')}`);
    return parts.join('\n\n');
  }

  function toPlainText(story) {
    const V = globalThis.VSD;
    const t = V.i18n.t;
    const divider = '\n\n' + '-'.repeat(V.PLAIN_TEXT_DIVIDER_CHARS) + '\n\n';
    const title = (story.adventure && story.adventure.title) || t('mdDefaultTitle');
    const turns = story.turns || [];
    const first = turns.length ? turns[0].number : '?';
    const last = turns.length ? turns[turns.length - 1].number : '?';
    const header = `${title}\nTurns ${first}-${last} (${story.turnCount} exported)\nExported: ${story.exportedAt}`;
    const sections = [header];
    const summaries = story.compactedSummaries || [];
    if (summaries.length > 0) {
      const compText = summaries.map((s) => `[${s.title}]\n${s.text}`).join('\n\n');
      sections.push(`${t('txtCompactedHeader')}\n\n${compText}`);
    }
    sections.push(...turns.map(formatTurnText));
    return sections.join(divider) + '\n';
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.formatters = {
    parseDomTurn,
    cleanTurn,
    formatTurnMarkdown,
    formatTurnText,
    toCleanJson,
    toMarkdown,
    toCompactedSummariesProse,
    toPlainText
  };
})();
