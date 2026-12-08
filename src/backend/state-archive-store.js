// Dedicated parallel GameState Archive Store:
// Writes 1:1 `state_latest.json`, `state_meta.json`, and reversible `gst-diff/` patches independently of story prose writes.
(() => {
  'use strict';

  function inferStateTurn(pristineState, fallbackTurn) {
    const info = globalThis.VSD.compaction.inspectStateParty(pristineState);
    if (info && Number.isFinite(info.ticks) && info.ticks >= 0) return info.ticks;
    const high = info && Array.isArray(info.turnData) ? globalThis.VSD.compaction.highestTick(info.turnData) : -1;
    if (high >= 0) return high;
    return fallbackTurn ?? 0;
  }

  async function writeStateAndDiff(storyDir, saveId, pristineState, fallbackTurn, nowIso) {
    const V = globalThis.VSD;
    const A = V.archiveStore;
    const D = V.stateDiff;
    const prevState = await A.readJsonFile(storyDir, 'state_latest.json');
    const prevMeta = (await A.readJsonFile(storyDir, 'state_meta.json')) || {};
    const toTurn = inferStateTurn(pristineState, fallbackTurn);

    if (!prevState) {
      const stateUuid = D.makeUuid();
      await A.writeTextFile(storyDir, 'state_latest.json', JSON.stringify(pristineState, null, 2) + '\n');
      const meta = {
        schemaVersion: V.SCHEMA_VERSION,
        saveId,
        stateUuid,
        turn: toTurn,
        updatedAt: nowIso,
        diffCount: 0,
        history: [{ stateUuid, turn: toTurn, savedAt: nowIso, kind: 'initial' }]
      };
      await A.writeTextFile(storyDir, 'state_meta.json', JSON.stringify(meta, null, 2) + '\n');
      return { outcome: 'initial', stateUuid, turn: toTurn, diffFile: null, changeCount: 0, diffCount: 0 };
    }

    const fromTurn = prevMeta.turn ?? inferStateTurn(prevState, null);
    const fromStateUuid = prevMeta.stateUuid || 'unknown-baseline';
    const newStateUuid = D.makeUuid();
    const diffUuid = D.makeUuid();
    const diff = D.diffStates(prevState, pristineState, {
      diffUuid,
      saveId,
      fromTurn,
      toTurn,
      fromStateUuid,
      toStateUuid: newStateUuid,
      createdAt: nowIso
    });
    if (diff.changeCount === 0) {
      return {
        outcome: 'unchanged',
        stateUuid: fromStateUuid,
        turn: toTurn,
        diffFile: null,
        changeCount: 0,
        diffCount: prevMeta.diffCount || 0
      };
    }

    const diffDir = await storyDir.getDirectoryHandle('gst-diff', { create: true });
    const diffFilename = `diff_t${A.padTurn(fromTurn)}_to_t${A.padTurn(toTurn)}_${diffUuid.slice(0, V.SHORT_UUID_CHARS)}.json`;
    await A.writeTextFile(diffDir, diffFilename, JSON.stringify(diff, null, 2) + '\n');
    await A.writeTextFile(storyDir, 'state_latest.json', JSON.stringify(pristineState, null, 2) + '\n');

    const history = Array.isArray(prevMeta.history) ? prevMeta.history.slice(-(V.MAX_STATE_HISTORY_COUNT - 1)) : [];
    history.push({
      stateUuid: newStateUuid,
      fromStateUuid,
      fromTurn,
      turn: toTurn,
      diffFile: `gst-diff/${diffFilename}`,
      changeCount: diff.changeCount,
      savedAt: nowIso
    });
    const nextDiffCount = (prevMeta.diffCount || 0) + 1;
    const meta = {
      schemaVersion: V.SCHEMA_VERSION,
      saveId,
      stateUuid: newStateUuid,
      previousStateUuid: fromStateUuid,
      turn: toTurn,
      updatedAt: nowIso,
      lastDiffFile: `gst-diff/${diffFilename}`,
      diffCount: nextDiffCount,
      history
    };
    await A.writeTextFile(storyDir, 'state_meta.json', JSON.stringify(meta, null, 2) + '\n');
    return {
      outcome: 'diffed',
      stateUuid: newStateUuid,
      turn: toTurn,
      diffFile: `gst-diff/${diffFilename}`,
      changeCount: diff.changeCount,
      diffCount: nextDiffCount
    };
  }

  /** Write ONLY `state_latest.json`, `state_meta.json`, and `gst-diff/` without touching `turns.jsonl` or prose files. */
  async function writeStateOnlyArchive(rootHandle, statePayload, options = {}) {
    if (!statePayload || !statePayload.pristineState) {
      throw new Error('No pristine game state captured to save.');
    }
    const A = globalThis.VSD.archiveStore;
    const nowIso = statePayload.exportedAt || new Date().toISOString();
    const saveId = statePayload.saveId || (statePayload.source && statePayload.source.saveId) || 'unsaved';
    const label = options.preferredLabel || (statePayload.adventure && (statePayload.adventure.character || statePayload.adventure.title)) || 'story';
    const { dir: storyDir, folderName } = await A.resolveStoryDir(rootHandle, saveId, label);
    const stateResult = await writeStateAndDiff(storyDir, saveId, statePayload.pristineState, statePayload.stateTurn ?? null, nowIso);
    return {
      stateOnly: true,
      folderName,
      saveId,
      lastTurn: stateResult.turn,
      stateResult
    };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.stateArchiveStore = { inferStateTurn, writeStateAndDiff, writeStateOnlyArchive };
})();
