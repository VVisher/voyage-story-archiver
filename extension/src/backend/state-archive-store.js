// Dedicated parallel GameState Archive Store:
// Writes 1:1 `gamestate/state_latest.json`, `gamestate/state_meta.json`, and reversible `gamestate/gst-diff/` patches independently of story prose writes.
(() => {
  'use strict';

  function inferStateTurn(pristineState, fallbackTurn) {
    const info = globalThis.VSD.compaction.inspectStateParty(pristineState);
    if (info && Number.isFinite(info.ticks) && info.ticks >= 0) return info.ticks;
    const high = info && Array.isArray(info.turnData) ? globalThis.VSD.compaction.highestTick(info.turnData) : -1;
    if (high >= 0) return high;
    return fallbackTurn ?? 0;
  }

  /** Move pre-v4.5 root-level `state_latest.json`, `state_meta.json` and `gst-diff/` into `gamestate/` (idempotent, never overwrites newer files). */
  async function migrateLegacyStateFiles(storyDir, stateDir) {
    const V = globalThis.VSD;
    const A = V.archiveStore;
    const canRemove = typeof storyDir.removeEntry === 'function';
    for (const name of [V.STATE_LATEST_FILENAME, V.STATE_META_FILENAME]) {
      const legacy = await A.readTextFile(storyDir, name);
      if (legacy === null || legacy === undefined) continue;
      if ((await A.readTextFile(stateDir, name)) === null) {
        const rewritten = name === V.STATE_META_FILENAME
          ? legacy.split(`"${V.GST_DIFF_DIRNAME}/`).join(`"${V.GAMESTATE_DIRNAME}/${V.GST_DIFF_DIRNAME}/`)
          : legacy;
        await A.writeTextFile(stateDir, name, rewritten);
      }
      if (canRemove) await storyDir.removeEntry(name).catch(() => {});
    }
    let legacyDiffDir = null;
    try { legacyDiffDir = await storyDir.getDirectoryHandle(V.GST_DIFF_DIRNAME, { create: false }); } catch (_) { return; }
    if (typeof legacyDiffDir.entries !== 'function') return;
    const newDiffDir = await stateDir.getDirectoryHandle(V.GST_DIFF_DIRNAME, { create: true });
    for await (const [fileName, entry] of legacyDiffDir.entries()) {
      if (entry.kind !== 'file') continue;
      const text = await A.readTextFile(legacyDiffDir, fileName);
      if (text !== null && (await A.readTextFile(newDiffDir, fileName)) === null) await A.writeTextFile(newDiffDir, fileName, text);
    }
    if (canRemove) await storyDir.removeEntry(V.GST_DIFF_DIRNAME, { recursive: true }).catch(() => {});
  }

  async function writeStateAndDiff(storyDir, saveId, pristineState, fallbackTurn, nowIso) {
    const V = globalThis.VSD;
    const A = V.archiveStore;
    const D = V.stateDiff;
    const stateDir = await storyDir.getDirectoryHandle(V.GAMESTATE_DIRNAME, { create: true });
    await migrateLegacyStateFiles(storyDir, stateDir);
    const diffRel = (name) => `${V.GAMESTATE_DIRNAME}/${V.GST_DIFF_DIRNAME}/${name}`;
    const prevState = await A.readJsonFile(stateDir, V.STATE_LATEST_FILENAME);
    const prevMeta = (await A.readJsonFile(stateDir, V.STATE_META_FILENAME)) || {};
    const toTurn = inferStateTurn(pristineState, fallbackTurn);

    if (!prevState) {
      const stateUuid = D.makeUuid();
      await A.writeTextFile(stateDir, V.STATE_LATEST_FILENAME, JSON.stringify(pristineState, null, 2) + '\n');
      const meta = {
        schemaVersion: V.SCHEMA_VERSION,
        saveId,
        stateUuid,
        turn: toTurn,
        updatedAt: nowIso,
        diffCount: 0,
        history: [{ stateUuid, turn: toTurn, savedAt: nowIso, kind: 'initial' }]
      };
      await A.writeTextFile(stateDir, V.STATE_META_FILENAME, JSON.stringify(meta, null, 2) + '\n');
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

    const diffDir = await stateDir.getDirectoryHandle(V.GST_DIFF_DIRNAME, { create: true });
    const diffFilename = `diff_t${A.padTurn(fromTurn)}_to_t${A.padTurn(toTurn)}_${diffUuid.slice(0, V.SHORT_UUID_CHARS)}.json`;
    await A.writeTextFile(diffDir, diffFilename, JSON.stringify(diff, null, 2) + '\n');
    await A.writeTextFile(stateDir, V.STATE_LATEST_FILENAME, JSON.stringify(pristineState, null, 2) + '\n');

    const history = Array.isArray(prevMeta.history) ? prevMeta.history.slice(-(V.MAX_STATE_HISTORY_COUNT - 1)) : [];
    history.push({
      stateUuid: newStateUuid,
      fromStateUuid,
      fromTurn,
      turn: toTurn,
      diffFile: diffRel(diffFilename),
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
      lastDiffFile: diffRel(diffFilename),
      diffCount: nextDiffCount,
      history
    };
    await A.writeTextFile(stateDir, V.STATE_META_FILENAME, JSON.stringify(meta, null, 2) + '\n');
    return {
      outcome: 'diffed',
      stateUuid: newStateUuid,
      turn: toTurn,
      diffFile: diffRel(diffFilename),
      changeCount: diff.changeCount,
      diffCount: nextDiffCount
    };
  }

  /** Write ONLY `gamestate/` (`state_latest.json`, `state_meta.json`, `gst-diff/`) without touching `turns.jsonl` or prose files. */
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
  globalThis.VSD.stateArchiveStore = { inferStateTurn, writeStateAndDiff, writeStateOnlyArchive, migrateLegacyStateFiles };
})();
