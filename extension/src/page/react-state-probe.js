// MAIN-world live React Fiber / Zustand / Context state probe + icon-clean button matcher.
// Finds the in-memory Voyage game state silently (0 clicks, 0 windows) if mounted in the React tree.
(() => {
  'use strict';

  function isSkippableObject(val) {
    if (!val || typeof val !== 'object') return true;
    if (typeof window !== 'undefined' && val === window) return true;
    if (typeof document !== 'undefined' && val === document) return true;
    if (typeof Node !== 'undefined' && val instanceof Node) return true;
    if (typeof Event !== 'undefined' && val instanceof Event) return true;
    if (ArrayBuffer.isView(val) || val instanceof ArrayBuffer) return true;
    if (val instanceof RegExp || val instanceof Date || val instanceof Promise) return true;
    if (val instanceof Set || val instanceof WeakMap || val instanceof WeakSet) return true;
    return false;
  }

  // alpha.voyage.io: a legend-state store (`state$`, a callable observable with `.peek()`); the game is gameplay.gameState
  let liveStoreRead = null;

  function hasPeek(val) {
    if (!val || (typeof val !== 'object' && typeof val !== 'function')) return false;
    try {
      return typeof val.peek === 'function';
    } catch (_) {
      return false;
    }
  }

  function readLegendStore(store) {
    const V = globalThis.VSD;
    try {
      const raw = store.peek();
      const gameState = raw && raw.gameplay && raw.gameplay.gameState;
      return gameState && V.compaction.looksLikeGameState(gameState) ? gameState : null;
    } catch (_) {
      return null;
    }
  }

  const SKIP_OBJECT_KEYS = new Set([
    '_owner', '_self', '_source', '_debugOwner', '_debugSource', '__v_raw',
    'children', 'ownerDocument', 'parentNode', 'prev', 'return', 'sibling', 'child', 'alternate'
  ]);

  function scanPlainObject(obj, visited, budget, depth) {
    const V = globalThis.VSD;
    if (depth > V.MAX_PLAIN_OBJ_SCAN_DEPTH || budget.count >= V.MAX_FIBER_VISITED_COUNT) return null;
    if (isSkippableObject(obj) || visited.has(obj)) return null;
    visited.add(obj);
    budget.count += 1;

    if (obj instanceof Map) {
      for (const entryVal of obj.values()) {
        if (entryVal && typeof entryVal === 'object') {
          const mapHit = scanPlainObject(entryVal, visited, budget, depth + 1);
          if (mapHit) return mapHit;
        }
      }
      return null;
    }

    if (!Array.isArray(obj) && V.compaction.looksLikeGameState(obj)) {
      return obj;
    }

    // Zustand / external stores expose `.getState()` directly on context/hook values
    if (!Array.isArray(obj) && typeof obj.getState === 'function' && obj.getState.length === 0) {
      try {
        const snapshot = obj.getState();
        if (snapshot && typeof snapshot === 'object') {
          const storeHit = scanPlainObject(snapshot, visited, budget, depth + 1);
          if (storeHit) return storeHit;
        }
      } catch (_) { /* ignore store getter failures */ }
    }
    if (Array.isArray(obj)) return null;

    let keys;
    try {
      keys = Object.keys(obj);
    } catch (_) {
      return null;
    }
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      // Do NOT skip all `_`-prefixed keys: React 18 useSyncExternalStore stores state in `_value` / `_snapshot` / `_currentValue`
      if (SKIP_OBJECT_KEYS.has(k) || k.startsWith('__react') || k.startsWith('$')) continue;
      let child;
      try {
        child = obj[k];
      } catch (_) {
        continue;
      }
      if (hasPeek(child)) {
        // an observable: read its value once, never walk its proxy tree
        const storeHit = readLegendStore(child);
        if (storeHit) {
          liveStoreRead = () => readLegendStore(child);
          return storeHit;
        }
        continue;
      }
      if (child && typeof child === 'object') {
        const hit = scanPlainObject(child, visited, budget, depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  }

  function findFiberRoots() {
    const V = globalThis.VSD;
    const roots = new Set();
    const candidates = [
      document.documentElement,
      document.body,
      document.getElementById('__next'),
      document.getElementById('root'),
      document.querySelector(V.SCROLL_VIEW_SELECTOR),
      document.querySelector(V.UI_SELECTORS.SETTINGS_BUTTON),
      document.querySelector(V.UI_SELECTORS.VOYAGE_TEXT_SPAN),
      document.querySelector('main'),
      ...(document.body ? [...document.body.children] : [])
    ].filter(Boolean);

    for (const el of candidates) {
      for (const key of Object.keys(el)) {
        if (key.startsWith('__reactContainer$') || key.startsWith('__reactFiber$')) {
          let fiber = el[key];
          if (fiber && typeof fiber === 'object') {
            let root = fiber.current || fiber;
            while (root && root.return) root = root.return;
            if (root) roots.add(root);
          }
        }
      }
    }
    return [...roots];
  }

  /** Walk mounted React Fiber nodes & hooks to locate the live in-memory Voyage game state. */
  function findStateInReactTree({ clone = true } = {}) {
    const V = globalThis.VSD;
    const take = (hit) => (clone ? cloneValidState(hit) : hit);
    if (liveStoreRead) {
      const live = liveStoreRead();
      if (live) return take(live);
      liveStoreRead = null;
    }
    const roots = findFiberRoots();
    if (roots.length === 0) return null;

    const visited = new WeakSet();
    const budget = { count: 0 };
    const stack = [...roots];

    while (stack.length > 0 && budget.count < V.MAX_FIBER_VISITED_COUNT) {
      const fiber = stack.pop();
      if (!fiber || typeof fiber !== 'object' || visited.has(fiber)) continue;
      visited.add(fiber);
      budget.count += 1;

      if (fiber.sibling) stack.push(fiber.sibling);
      if (fiber.child) stack.push(fiber.child);

      if (fiber.stateNode && typeof fiber.stateNode === 'object' && !(typeof Node !== 'undefined' && fiber.stateNode instanceof Node)) {
        const hitNode = scanPlainObject(fiber.stateNode, visited, budget, 0);
        if (hitNode) return take(hitNode);
      }

      if (fiber.memoizedProps && typeof fiber.memoizedProps === 'object') {
        const hitProps = scanPlainObject(fiber.memoizedProps, visited, budget, 0);
        if (hitProps) return take(hitProps);
      }

      if (fiber.type && fiber.type._context && fiber.type._context._currentValue) {
        const hitProvider = scanPlainObject(fiber.type._context._currentValue, visited, budget, 0);
        if (hitProvider) return take(hitProvider);
      }

      let ctxItem = fiber.dependencies && fiber.dependencies.firstContext;
      let ctxSteps = 0;
      while (ctxItem && ctxSteps < V.MAX_HOOK_CHAIN_STEPS_COUNT) {
        ctxSteps += 1;
        if (ctxItem.memoizedValue && typeof ctxItem.memoizedValue === 'object') {
          const hitCtx = scanPlainObject(ctxItem.memoizedValue, visited, budget, 0);
          if (hitCtx) return take(hitCtx);
        }
        ctxItem = ctxItem.next;
      }

      let hook = fiber.memoizedState;
      let hookSteps = 0;
      while (hook && typeof hook === 'object' && hookSteps < V.MAX_HOOK_CHAIN_STEPS_COUNT) {
        hookSteps += 1;
        const hitState = scanPlainObject(hook.memoizedState ?? hook, visited, budget, 0);
        if (hitState) return take(hitState);
        if (hook.queue && hook.queue.lastRenderedState) {
          const hitQueue = scanPlainObject(hook.queue.lastRenderedState, visited, budget, 0);
          if (hitQueue) return take(hitQueue);
        }
        hook = hook.next;
      }
    }
    return null;
  }

  function cloneValidState(rawState) {
    const V = globalThis.VSD;
    try {
      const cloned = JSON.parse(JSON.stringify(rawState));
      return V.compaction.looksLikeGameState(cloned) ? cloned : null;
    } catch (_) {
      return null;
    }
  }

  /** Read visible label text of a button while stripping icon-font ligature spans (`w_download`, etc.). */
  function cleanElementLabel(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    clone.querySelectorAll('[aria-hidden="true"], .font-icons, [data-slot="voyage-icon"]').forEach((n) => n.remove());
    return (clone.textContent || el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  /** Find the innermost clickable element matching `re` (unaffected by leading icon ligatures). */
  function findInnermostButton(re) {
    const selector = 'button, [role="button"], [role="tab"], [role="menuitem"]';
    const all = [...document.querySelectorAll(selector)];
    const matches = all.filter((el) => re.test(cleanElementLabel(el)) || re.test((el.textContent || '').trim()));
    if (matches.length === 0) return null;
    return matches.find((el) => !matches.some((other) => other !== el && el.contains(other))) || matches[matches.length - 1];
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.reactStateProbe = {
    findStateInReactTree,
    cleanElementLabel,
    findInnermostButton
  };
})();
