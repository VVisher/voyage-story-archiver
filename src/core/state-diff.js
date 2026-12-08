// Reversible 1-to-1 JSON diffing for Voyage game states, plus turn-number merging.
(() => {
  'use strict';

  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  function diffNodes(before, after, path, changes) {
    if (Object.is(before, after)) return;

    if (Array.isArray(before) && Array.isArray(after)) {
      const itemOps = [];
      const minLen = Math.min(before.length, after.length);
      for (let i = 0; i < minLen; i++) {
        const sub = [];
        diffNodes(before[i], after[i], [i], sub);
        if (sub.length === 1 && sub[0].path.length === 1 && sub[0].op === 'replace') {
          itemOps.push({ index: i, op: 'replace', before: clone(before[i]), after: clone(after[i]) });
        } else if (sub.length > 0) {
          for (const entry of sub) changes.push({ ...entry, path: [...path, ...entry.path] });
        }
      }
      for (let i = minLen; i < after.length; i++) {
        itemOps.push({ index: i, op: 'add', after: clone(after[i]) });
      }
      for (let i = before.length - 1; i >= minLen; i--) {
        itemOps.push({ index: i, op: 'remove', before: clone(before[i]) });
      }
      if (itemOps.length > 0 || before.length !== after.length) {
        changes.push({ path, op: 'array', oldLength: before.length, newLength: after.length, items: itemOps });
      }
      return;
    }

    if (isPlainObject(before) && isPlainObject(after)) {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const key of keys) {
        const inBefore = Object.prototype.hasOwnProperty.call(before, key);
        const inAfter = Object.prototype.hasOwnProperty.call(after, key);
        if (!inBefore && inAfter) {
          changes.push({ path: [...path, key], op: 'add', after: clone(after[key]) });
        } else if (inBefore && !inAfter) {
          changes.push({ path: [...path, key], op: 'remove', before: clone(before[key]) });
        } else {
          diffNodes(before[key], after[key], [...path, key], changes);
        }
      }
      return;
    }

    changes.push({ path, op: 'replace', before: clone(before), after: clone(after) });
  }

  function diffStates(beforeState, afterState, meta = {}) {
    const V = globalThis.VSD;
    const changes = [];
    diffNodes(beforeState, afterState, [], changes);
    return {
      schemaVersion: V ? V.SCHEMA_VERSION : 2,
      diffUuid: meta.diffUuid || makeUuid(),
      saveId: meta.saveId || null,
      fromTurn: meta.fromTurn ?? null,
      toTurn: meta.toTurn ?? null,
      fromStateUuid: meta.fromStateUuid || null,
      toStateUuid: meta.toStateUuid || null,
      createdAt: meta.createdAt || new Date().toISOString(),
      changeCount: changes.length,
      changes
    };
  }

  function resolveParent(root, path) {
    let cur = root;
    for (let i = 0; i < path.length - 1; i++) cur = cur[path[i]];
    return { parent: cur, key: path[path.length - 1] };
  }

  function applySingleForward(root, change) {
    if (change.path.length === 0 && change.op === 'replace') return clone(change.after);
    if (change.op === 'array') {
      const target = change.path.length === 0 ? root : resolveParent(root, change.path).parent[change.path[change.path.length - 1]];
      for (const item of change.items) {
        if (item.op === 'replace' || item.op === 'add') target[item.index] = clone(item.after);
      }
      target.length = change.newLength;
      return root;
    }
    const { parent, key } = resolveParent(root, change.path);
    if (change.op === 'add' || change.op === 'replace') parent[key] = clone(change.after);
    else if (change.op === 'remove') delete parent[key];
    return root;
  }

  function applySingleBackward(root, change) {
    if (change.path.length === 0 && change.op === 'replace') return clone(change.before);
    if (change.op === 'array') {
      const target = change.path.length === 0 ? root : resolveParent(root, change.path).parent[change.path[change.path.length - 1]];
      target.length = change.oldLength;
      for (let i = change.items.length - 1; i >= 0; i--) {
        const item = change.items[i];
        if (item.op === 'replace' || item.op === 'remove') target[item.index] = clone(item.before);
      }
      return root;
    }
    const { parent, key } = resolveParent(root, change.path);
    if (change.op === 'remove' || change.op === 'replace') parent[key] = clone(change.before);
    else if (change.op === 'add') delete parent[key];
    return root;
  }

  function applyStateDiff(state, diff, direction = 'forward') {
    let out = clone(state);
    const list = diff && Array.isArray(diff.changes) ? diff.changes : [];
    if (direction === 'backward') {
      for (let i = list.length - 1; i >= 0; i--) out = applySingleBackward(out, list[i]);
    } else {
      for (let i = 0; i < list.length; i++) out = applySingleForward(out, list[i]);
    }
    return out;
  }

  function turnRichness(turn) {
    if (!turn) return 0;
    let score = 0;
    if (turn.source !== 'page-dom') score += 4;
    if (turn.location) score += 2;
    if (turn.playerInput && turn.playerInput.text) score += 1;
    if (turn.narrative && turn.narrative.length > 0) score += 1;
    return score;
  }

  function mergeTurns(existingTurns, incomingTurns) {
    const byNum = new Map();
    for (const t of existingTurns || []) {
      if (t && Number.isFinite(t.number)) byNum.set(t.number, t);
    }
    let added = 0;
    let updated = 0;
    for (const inc of incomingTurns || []) {
      if (!inc || !Number.isFinite(inc.number)) continue;
      const prev = byNum.get(inc.number);
      if (!prev) {
        byNum.set(inc.number, inc);
        added += 1;
      } else if (turnRichness(inc) >= turnRichness(prev) && JSON.stringify(inc) !== JSON.stringify(prev)) {
        byNum.set(inc.number, inc);
        updated += 1;
      }
    }
    const turns = [...byNum.values()].sort((a, b) => a.number - b.number);
    return { turns, added, updated };
  }

  function makeUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.stateDiff = { diffStates, applyStateDiff, mergeTurns, makeUuid };
})();
