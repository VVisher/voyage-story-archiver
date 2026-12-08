// MAIN-world collector for classic /adventure/<shortId>/... pages (GraphQL actionWindow + scroll fallback).
(() => {
  'use strict';

  const adventures = new Map();
  const session = { headers: null, url: null, windowTemplate: null };

  function bucketFor(adventureId) {
    if (!adventures.has(adventureId)) adventures.set(adventureId, { meta: {}, actions: new Map() });
    return adventures.get(adventureId);
  }

  function absorbGraphqlNode(node) {
    if (Array.isArray(node)) return node.forEach(absorbGraphqlNode);
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.actionWindow) && node.id !== undefined) {
      const { actionWindow, ...meta } = node;
      const bucket = bucketFor(String(node.id));
      bucket.meta = { ...bucket.meta, ...meta };
      for (const action of actionWindow) {
        if (action && action.id !== undefined) bucket.actions.set(String(action.id), action);
      }
    }
    Object.values(node).forEach(absorbGraphqlNode);
  }

  function rememberTemplate(url, headers, bodyText) {
    session.url = url;
    if (headers && Object.keys(headers).length) session.headers = headers;
    try {
      const parsed = JSON.parse(bodyText);
      const ops = Array.isArray(parsed) ? parsed : [parsed];
      const hit = ops.find((op) => op && typeof op.query === 'string' && op.query.includes('actionWindow'));
      if (hit) session.windowTemplate = { query: hit.query, variables: hit.variables || {}, operationName: hit.operationName };
    } catch (_) {
      /* ignore non-JSON bodies */
    }
  }

  function currentShortId() {
    const m = location.pathname.match(/\/adventure\/([^/]+)/);
    return m ? m[1] : null;
  }

  function findBucket(shortId) {
    for (const bucket of adventures.values()) {
      if (bucket.meta.shortId === shortId || bucket.meta.publicId === shortId || bucket.meta.id === shortId) return bucket;
    }
    return null;
  }

  const kindOfArg = (name) => (/limit|count|first|size|take|last/i.test(name) ? 'limit' : /offset|skip|start|after|cursor|from/i.test(name) ? 'offset' : null);

  async function gql(originalFetch, query, variables, operationName) {
    const response = await originalFetch(session.url, {
      method: 'POST',
      credentials: 'include',
      headers: { ...session.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables, operationName })
    });
    if (!response.ok) throw new Error(`GraphQL HTTP ${response.status}`);
    const json = await response.json();
    if (json.errors && !json.data) throw new Error(json.errors.map((e) => e.message).join('; '));
    return json;
  }

  async function introspectWindowArgs(originalFetch) {
    try {
      const json = await gql(originalFetch, 'query VsdArgs { __type(name: "Adventure") { fields { name args { name } } } }', {});
      const field = json.data.__type.fields.find((f) => f.name === 'actionWindow');
      return field ? field.args.map((a) => a.name) : null;
    } catch (_) {
      return null;
    }
  }

  function windowRequest(declaredArgs, limit, offset) {
    const tpl = session.windowTemplate;
    const variables = { ...tpl.variables };
    const match = tpl.query.match(/actionWindow(\s*\(([^)]*)\))?/);
    const existing = match && match[2] ? match[2].split(',').map((s) => s.trim()).filter(Boolean) : [];
    const values = { limit, offset };
    const kept = [];
    const handled = new Set();
    for (const arg of existing) {
      const [name, rawValue] = arg.split(':').map((s) => s.trim());
      const kind = kindOfArg(name);
      if (!kind) { kept.push(arg); continue; }
      handled.add(kind);
      if (rawValue && rawValue.startsWith('$')) { variables[rawValue.slice(1)] = values[kind]; kept.push(arg); }
      else kept.push(`${name}: ${values[kind]}`);
    }
    for (const kind of ['limit', 'offset']) {
      if (handled.has(kind)) continue;
      const name = (declaredArgs || []).find((n) => kindOfArg(n) === kind) || kind;
      kept.push(`${name}: ${values[kind]}`);
    }
    const query = tpl.query.replace(/actionWindow(\s*\([^)]*\))?/, `actionWindow(${kept.join(', ')})`);
    return { query, variables, operationName: tpl.operationName };
  }

  function findWindowLength(node) {
    if (!node || typeof node !== 'object') return 0;
    if (Array.isArray(node.actionWindow)) return node.actionWindow.length;
    for (const value of Object.values(node)) {
      const n = findWindowLength(value);
      if (n) return n;
    }
    return 0;
  }

  async function pageThroughApi(originalFetch, shortId, diagnostics) {
    const V = globalThis.VSD;
    if (!session.url || !session.headers || !session.windowTemplate) {
      diagnostics.warnings.push('No GraphQL adventure request captured yet; reload the page once.');
      return;
    }
    const declaredArgs = await introspectWindowArgs(originalFetch);
    diagnostics.introspection = declaredArgs !== null;
    let offset = 0;
    for (let page = 0; page < V.API_MAX_PAGES_COUNT; page++) {
      const bucketBefore = findBucket(shortId);
      const before = bucketBefore ? bucketBefore.actions.size : 0;
      let json;
      try {
        const req = windowRequest(declaredArgs, V.API_PAGE_SIZE_TURNS, offset);
        json = await gql(originalFetch, req.query, req.variables, req.operationName);
      } catch (error) {
        diagnostics.warnings.push(`API paging stopped at offset ${offset}: ${error.message}`);
        return;
      }
      absorbGraphqlNode(json.data);
      const bucket = findBucket(shortId);
      const fetched = findWindowLength(json.data);
      diagnostics.pages += 1;
      if (!bucket || fetched === 0 || bucket.actions.size === before) return;
      offset += fetched;
    }
  }

  const activeCount = (bucket) => [...bucket.actions.values()].filter((a) => !a.undoneAt && !a.deletedAt).length;
  const isComplete = (bucket) => Boolean(bucket) && typeof bucket.meta.actionCount === 'number' && activeCount(bucket) >= bucket.meta.actionCount;

  async function scrollToLoadAll(shortId, diagnostics) {
    const V = globalThis.VSD;
    const el = document.querySelector(V.SCROLL_VIEW_SELECTOR);
    if (!el) {
      diagnostics.warnings.push('Story scroll container not found for scroll fallback.');
      return;
    }
    const wasAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 4;
    let stalls = 0;
    for (let step = 0; step < V.SCROLL_MAX_STEPS_COUNT && stalls < V.SCROLL_MAX_STALLS_COUNT; step++) {
      const before = (findBucket(shortId) || { actions: new Map() }).actions.size;
      el.scrollTop = 0;
      await V.worldState.sleep(V.SCROLL_PAUSE_MS);
      const bucket = findBucket(shortId);
      if (isComplete(bucket)) break;
      stalls = bucket && bucket.actions.size > before ? 0 : stalls + 1;
    }
    diagnostics.usedScrollFallback = true;
    if (wasAtBottom) el.scrollTop = el.scrollHeight;
  }

  function orderedTurns(bucket) {
    const list = [...bucket.actions.values()];
    const numeric = list.every((a) => /^\d+$/.test(String(a.id)));
    list.sort(numeric ? (a, b) => Number(a.id) - Number(b.id) : (a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return list.map((action, index) => ({
      number: index + 1,
      index,
      turnOrigin: 'graphql.actionWindow',
      rawTurn: JSON.parse(JSON.stringify(action)),
      ...action
    }));
  }

  async function collect(originalFetch, options = {}) {
    const V = globalThis.VSD;
    const shortId = currentShortId();
    if (!shortId) throw new Error(V.i18n.t('notAdventure'));
    const diagnostics = { pages: 0, warnings: [], usedScrollFallback: false, introspection: null };
    if (options.mode === V.MODE_INTERACTIVE) {
      await pageThroughApi(originalFetch, shortId, diagnostics);
      if (!isComplete(findBucket(shortId))) await scrollToLoadAll(shortId, diagnostics);
    }
    const bucket = findBucket(shortId);
    if (!bucket || bucket.actions.size === 0) throw new Error('No adventure turns captured yet. Reload and try again.');
    const turns = orderedTurns(bucket);
    diagnostics.complete = isComplete(bucket);
    diagnostics.turnsSource = 'graphql.actionWindow';
    return {
      kind: 'adventure',
      source: { url: location.href, shortId },
      adventure: bucket.meta,
      expectedActionCount: bucket.meta.actionCount ?? null,
      turnCount: turns.length,
      turns,
      diagnostics
    };
  }

  globalThis.VSD = globalThis.VSD || {};
  globalThis.VSD.adventureClassic = {
    absorbGraphqlNode,
    rememberTemplate,
    currentShortId,
    findBucket,
    collect
  };
})();
