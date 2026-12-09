// Pure multi-schema Voyage game-state & RAG memory inspector (classic `parties` + ECS `entities.parties`).
(() => {
  'use strict';

  const FNV_OFFSET_32 = 0x811c9dc5;
  const FNV_PRIME_32 = 0x01000193;

  function isObj(v) {
    return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  }

  /** Deterministic 8-char FNV-1a hex hash for content-addressed compaction & RAG deduplication. */
  function hashText(input) {
    const V = globalThis.VSD;
    const str = String(input || '');
    let h = FNV_OFFSET_32;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, FNV_PRIME_32) >>> 0;
    }
    return h.toString(V.HEX_RADIX).padStart(V.HASH_HEX_WIDTH_CHARS, '0');
  }

  /** Recognizes both classic `heroesVersion + parties` and ECS `entities.parties` states (with or without turnData). */
  function looksLikeGameState(obj) {
    if (!isObj(obj)) return false;
    if (obj.heroesVersion !== undefined && isObj(obj.parties)) return true;
    if (obj.heroesVersion !== undefined && isObj(obj.gameConfig) && isObj(obj.entities)) return true; // alpha
    if (isObj(obj.entities)) {
      if (isObj(obj.entities.parties)) return true;
      if ((isObj(obj.entities.characters) || isObj(obj.entities.players)) && (isObj(obj.world) || Number.isFinite(obj.ticks))) return true;
    }
    if (isObj(obj.parties)) {
      return Object.values(obj.parties).some(
        (p) => isObj(p) && (Array.isArray(p.turnData) || isObj(p.engineState) || (isObj(p.components) && isObj(p.components.Party)))
      );
    }
    return false;
  }

  function highestTick(turnData) {
    if (!Array.isArray(turnData) || turnData.length === 0) return -1;
    return turnData.reduce((max, entry, idx) => Math.max(max, Number.isFinite(entry && entry.tick) ? entry.tick : idx), -1);
  }

  function lowestTick(turnData) {
    if (!Array.isArray(turnData) || turnData.length === 0) return null;
    return turnData.reduce((min, entry, idx) => {
      const t = Number.isFinite(entry && entry.tick) ? entry.tick : idx;
      return min === null || t < min ? t : min;
    }, null);
  }

  /** Extract normalized party container `{ partyId, partyNode, turnData, hasTurnData, ticks, earliestTick, memory }` across schemas. */
  function inspectStateParty(state) {
    if (!isObj(state)) return null;
    const maps = [];
    if (isObj(state.parties)) maps.push(state.parties);
    if (isObj(state.entities) && isObj(state.entities.parties)) maps.push(state.entities.parties);

    for (const partiesMap of maps) {
      const candidateIds = [...new Set([state.partyId, ...Object.keys(partiesMap)].filter(Boolean))];
      for (const id of candidateIds) {
        const raw = partiesMap[id];
        if (!isObj(raw)) continue;
        const partyNode = isObj(raw.components) && isObj(raw.components.Party) ? raw.components.Party : raw;
        const turnData = Array.isArray(partyNode.turnData)
          ? partyNode.turnData
          : (isObj(raw.components) && isObj(raw.components.TurnHistory) && Array.isArray(raw.components.TurnHistory.turnData)
            ? raw.components.TurnHistory.turnData
            : null);
        const rawTicks = isObj(partyNode.engineState) && Number.isFinite(partyNode.engineState.ticks)
          ? partyNode.engineState.ticks
          : (isObj(raw.components) && isObj(raw.components.EngineState) && Number.isFinite(raw.components.EngineState.ticks)
            ? raw.components.EngineState.ticks
            : (Number.isFinite(partyNode.ticks) ? partyNode.ticks : (Number.isFinite(state.ticks) ? state.ticks : null)));
        const ticks = rawTicks !== null ? rawTicks : (turnData ? highestTick(turnData) : null);
        const memory = isObj(partyNode.systemResults) && isObj(partyNode.systemResults.memory)
          ? partyNode.systemResults.memory
          : null;
        return {
          partyId: id,
          partyNode,
          turnData: turnData || [],
          hasTurnData: Array.isArray(turnData) && turnData.length > 0,
          ticks,
          earliestTick: turnData ? lowestTick(turnData) : null,
          memory
        };
      }
    }
    return null;
  }

  function looksLikeEntityId(val) {
    return typeof val === 'string' && /^[a-zA-Z0-9]{6,14}$/.test(val.trim()) && /[0-9]/.test(val) && /[a-z]/.test(val);
  }

  function readEntityCharName(v) {
    if (!isObj(v)) return null;
    for (const direct of [v.name, v.displayName, v.characterName]) {
      if (typeof direct === 'string' && direct.trim()) return direct.trim();
    }
    if (isObj(v.components)) {
      for (const compKey of ['Character', 'Player', 'Name', 'Identity']) {
        const c = v.components[compKey];
        if (isObj(c) && typeof c.name === 'string' && c.name.trim()) return c.name.trim();
      }
    }
    return null;
  }

  function resolveCharacterNameById(state, rawIdOrName) {
    const raw = typeof rawIdOrName === 'string' ? rawIdOrName.trim() : '';
    if (isObj(state)) {
      for (const map of [state.characters, isObj(state.entities) && state.entities.characters]) {
        if (!isObj(map)) continue;
        if (raw && isObj(map[raw])) {
          const hit = readEntityCharName(map[raw]);
          if (hit) return hit;
        }
      }
    }
    if (raw && !looksLikeEntityId(raw)) return raw;
    const names = extractCharacterNames(state);
    return names.find((n) => !looksLikeEntityId(n)) || null;
  }

  /** Extract primary character name(s) across classic `characters` and ECS `entities.characters` / `playerMemories` / `turnData`. */
  function extractCharacterNames(state, partyInfo = null) {
    if (!isObj(state)) return [];
    const pickNames = (charMap) => Object.entries(charMap)
      .map(([k, v]) => readEntityCharName(v) || (!looksLikeEntityId(k) ? k : null))
      .filter(Boolean);
    if (isObj(state.characters) && Object.keys(state.characters).length > 0) {
      const names = pickNames(state.characters);
      if (names.length > 0) return names;
    }
    if (isObj(state.entities) && isObj(state.entities.characters) && Object.keys(state.entities.characters).length > 0) {
      const names = pickNames(state.entities.characters);
      if (names.length > 0) return names;
    }
    const info = partyInfo || inspectStateParty(state);
    if (info && info.memory && isObj(info.memory.playerMemories)) {
      const memNames = Object.keys(info.memory.playerMemories).filter((k) => Boolean(k) && !looksLikeEntityId(k));
      if (memNames.length > 0) return memNames;
    }
    if (info && Array.isArray(info.turnData)) {
      const actors = new Set();
      for (const entry of info.turnData) {
        if (entry && isObj(entry.playerInputs)) {
          Object.keys(entry.playerInputs).forEach((k) => { if (k && !looksLikeEntityId(k)) actors.add(k); });
        }
      }
      if (actors.size > 0) return [...actors];
    }
    return [];
  }

  /** Extract all RAG / tiered memory items from `systemResults.memory` across any current or future sub-containers. */
  function extractStateMemories(memoryNode) {
    if (!isObj(memoryNode)) return [];
    const seen = new Set();
    const out = [];

    const pushItem = (item, owner = null) => {
      if (!isObj(item) || typeof item.text !== 'string' || !item.text.trim()) return;
      const text = item.text.trim();
      const type = item.type || item.tier || 'memory';
      const contentHash = hashText(`${type}|${owner || ''}|${text}`);
      const key = `${item.sourceSummaryId || item.id || ''}|${contentHash}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        id: item.sourceSummaryId || item.id || null,
        type,
        actor: owner,
        gameTick: Number.isFinite(item.gameTick) ? item.gameTick : (Number.isFinite(item.tick) ? item.tick : null),
        storySequence: Number.isFinite(item.storySequence) ? item.storySequence : null,
        contentHash,
        text
      });
    };

    const visitContainer = (node, actorHint = null, depth = 0) => {
      if (!node || depth > 3) return;
      if (Array.isArray(node)) return node.forEach((entry) => pushItem(entry, actorHint));
      if (!isObj(node)) return;
      if (typeof node.text === 'string') return pushItem(node, actorHint);
      for (const [k, val] of Object.entries(node)) {
        const nextActor = actorHint || (k !== 'memories' && k !== 'items' && k !== 'summaries' && Array.isArray(val) ? k : null);
        visitContainer(val, nextActor, depth + 1);
      }
    };

    visitContainer(memoryNode, null, 0);
    return out.sort((a, b) => (a.gameTick ?? Infinity) - (b.gameTick ?? Infinity) || (a.storySequence ?? Infinity) - (b.storySequence ?? Infinity));
  }

  /** Union-merge RAG / tiered memories across saves so rotated-out or re-typed memories are never lost. */
  function mergeRagMemories(existingList, incomingList) {
    const out = [];
    const byExactKey = new Map();
    const byIdLatest = new Map();
    const events = [];

    const ingest = (raw, isIncoming) => {
      if (!isObj(raw) || typeof raw.text !== 'string' || !raw.text.trim()) return;
      const text = raw.text.trim();
      const type = raw.type || 'memory';
      const contentHash = raw.contentHash || hashText(`${type}|${raw.actor || ''}|${text}`);
      const exactKey = `${raw.id || ''}|${raw.actor || ''}|${raw.gameTick ?? ''}|${contentHash}`;
      if (byExactKey.has(exactKey)) return;

      if (isIncoming && raw.id && byIdLatest.has(raw.id)) {
        const prev = byIdLatest.get(raw.id);
        if (prev.contentHash !== contentHash || prev.type !== type) {
          events.push({
            eventType: 'ragMemoryShifted',
            id: raw.id,
            before: { type: prev.type, contentHash: prev.contentHash, text: prev.text },
            after: { type, contentHash, text }
          });
        }
      }

      const normalized = {
        id: raw.id || null,
        type,
        actor: raw.actor || null,
        gameTick: Number.isFinite(raw.gameTick) ? raw.gameTick : null,
        storySequence: Number.isFinite(raw.storySequence) ? raw.storySequence : null,
        contentHash,
        text
      };
      byExactKey.set(exactKey, normalized);
      if (normalized.id) byIdLatest.set(normalized.id, normalized);
      out.push(normalized);
    };

    (existingList || []).forEach((m) => ingest(m, false));
    (incomingList || []).forEach((m) => ingest(m, true));
    out.sort((a, b) => (a.gameTick ?? Infinity) - (b.gameTick ?? Infinity) || (a.storySequence ?? Infinity) - (b.storySequence ?? Infinity));
    return { memories: out, events };
  }

  /** Extract any chapter/compaction summary blocks embedded directly in Voyage state if present. */
  function extractStateCompactedSummaries(state, partyInfo = null) {
    const info = partyInfo || inspectStateParty(state);
    if (!info || !isObj(info.partyNode)) return [];
    const p = info.partyNode;
    const candidates = [
      p.compactedSummaries,
      p.storySummaries,
      p.chapterSummaries,
      isObj(p.systemResults) && p.systemResults.compaction && p.systemResults.compaction.summaries,
      isObj(p.systemResults) && p.systemResults.storySummary && p.systemResults.storySummary.summaries
    ].filter(Array.isArray);

    const found = [];
    for (const arr of candidates) {
      for (const item of arr) {
        if (!isObj(item) || typeof item.text !== 'string' || !item.text.trim()) continue;
        const fromTurn = Number.isFinite(item.fromTurn) ? item.fromTurn : (Number.isFinite(item.startTurn) ? item.startTurn : null);
        const toTurn = Number.isFinite(item.toTurn) ? item.toTurn : (Number.isFinite(item.endTurn) ? item.endTurn : null);
        const title = item.title || (fromTurn !== null && toTurn !== null ? `Turns ${fromTurn}-${toTurn}` : (item.type || 'Compacted Summary'));
        found.push({
          kind: item.kind || item.type || (fromTurn !== null ? 'turnRange' : 'summary'),
          fromTurn,
          toTurn,
          title,
          text: item.text.trim()
        });
      }
    }
    return found;
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.stateInspector = {
    isObj,
    hashText,
    looksLikeGameState,
    inspectStateParty,
    highestTick,
    lowestTick,
    extractCharacterNames,
    resolveCharacterNameById,
    looksLikeEntityId,
    extractStateMemories,
    mergeRagMemories,
    extractStateCompactedSummaries
  };
})();
