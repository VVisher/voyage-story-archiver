// MAIN-world entry: wraps fetch/XHR + download sinks, assigns PAGE_UUID, and dispatches status/collect requests.
(() => {
  'use strict';

  const V = globalThis.VSD;
  if (window.__vsdHookInstalled) return;
  window.__vsdHookInstalled = V.VERSION;

  // In temporary minimized worker windows (`#vsd-worker=1`), Chromium pauses `requestAnimationFrame` while
  // `document.hidden` is true, stalling React/Tamagui scrollviews & modals. Bridge RAF to a 16ms timer in workers only.
  if (String(location.hash || '').includes('vsd-worker=1') && typeof window.requestAnimationFrame === 'function') {
    const nativeRaf = window.requestAnimationFrame.bind(window);
    const nativeCancel = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => (document.hidden
      ? window.setTimeout(() => cb(performance.now()), V.WORKER_RAF_FALLBACK_MS)
      : nativeRaf(cb));
    window.cancelAnimationFrame = (id) => {
      nativeCancel(id);
      window.clearTimeout(id);
    };
  }

  const PAGE_UUID = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const originalFetch = window.fetch.bind(window);
  const originalCreateObjectURL = URL.createObjectURL.bind(URL);
  const originalAnchorClick = HTMLAnchorElement.prototype.click;
  const originalSaveFilePicker = typeof window.showSaveFilePicker === 'function'
    ? window.showSaveFilePicker.bind(window)
    : null;

  function decodeDataUri(href) {
    const comma = href.indexOf(',');
    if (comma < 0) return null;
    const meta = href.slice(0, comma);
    const payload = href.slice(comma + 1);
    return /;base64/i.test(meta) ? atob(payload) : decodeURIComponent(payload);
  }

  let activeDownloadCapture = null;
  URL.createObjectURL = function vsdCreateObjectURL(obj) {
    if (activeDownloadCapture && typeof Blob !== 'undefined' && obj instanceof Blob) {
      obj.text().then((txt) => activeDownloadCapture && activeDownloadCapture.resolveText(txt)).catch(() => {});
    }
    return originalCreateObjectURL(obj);
  };
  HTMLAnchorElement.prototype.click = function vsdAnchorClick(...args) {
    if (activeDownloadCapture && (this.hasAttribute('download') || String(this.href || '').startsWith('blob:') || String(this.href || '').startsWith('data:'))) {
      const href = String(this.href || '');
      if (href.startsWith('data:')) {
        try {
          const decoded = decodeDataUri(href);
          if (decoded) activeDownloadCapture.resolveText(decoded);
        } catch (_) { /* ignore malformed data URI */ }
      }
      return;
    }
    if (type === V.ACTION_COLLECT_CONV || type === V.ACTION_COLLECT_CONV_SUMMARY) {
      try {
        const opts = options || {};
        if (opts.lockKey && opts.lockKey !== currentLockKey()) throw new Error(V.i18n.t('pageChanged'));
        if (opts.pageUuid && opts.pageUuid !== PAGE_UUID) throw new Error(V.i18n.t('pageChanged'));
        const WC = V.worldConversation;
        if (type === V.ACTION_COLLECT_CONV) {
          window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, conversation: WC ? WC.readActiveConversation() : null, memoryKeys: WC ? WC.snapshotMemoryKeys() : [] }, '*');
        } else {
          window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, summary: WC ? WC.collectConversationSummary(opts) : null }, '*');
        }
      } catch (error) {
        window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, error: String(error.message || error) }, '*');
      }
      return;
    }
    return originalAnchorClick.apply(this, args);
  };
  if (originalSaveFilePicker) {
    window.showSaveFilePicker = async function vsdShowSaveFilePicker(...args) {
      if (!activeDownloadCapture) return originalSaveFilePicker(...args);
      const cap = activeDownloadCapture;
      return {
        async createWritable() {
          let buf = '';
          return {
            async write(chunk) {
              if (typeof chunk === 'string') buf += chunk;
              else if (chunk && typeof chunk.text === 'function') buf += await chunk.text();
              else if (chunk && chunk.data) buf += String(chunk.data);
            },
            async close() {
              cap.resolveText(buf);
            }
          };
        }
      };
    };
  }

  /** Clicks State Editor's "Download JSON" and intercepts Blob / data: / showSaveFilePicker in memory. */
  V.captureStateViaDownloadBlob = async function captureStateViaDownloadBlob(triggerClickFn, timeoutMs) {
    const text = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        activeDownloadCapture = null;
        reject(new Error(V.i18n.t('bgTimeout', 'Download JSON capture')));
      }, timeoutMs);
      activeDownloadCapture = {
        resolveText(txt) {
          if (!txt) return;
          clearTimeout(timer);
          resolve(txt);
        }
      };
      try {
        triggerClickFn();
      } catch (err) {
        clearTimeout(timer);
        activeDownloadCapture = null;
        reject(err);
      }
    });
    await Promise.resolve();
    activeDownloadCapture = null;
    return text;
  };

  const isGraphql = (url) => typeof url === 'string' && url.includes(V.GRAPHQL_PATH);

  function toHeaderObject(headersLike) {
    try {
      return Object.fromEntries(new Headers(headersLike || {}).entries());
    } catch (_) {
      return {};
    }
  }

  function captureVoyageText(url, statusCode, text) {
    if (!text) return;
    let body = text;
    try { body = JSON.parse(text); } catch (_) { /* keep raw text */ }
    if (V.worldConversation && typeof V.worldConversation.recordNetworkSummaryCandidate === 'function') {
      V.worldConversation.recordNetworkSummaryCandidate(url, body);
    }
    if (!url.includes(V.VOYAGE_API_PATH) && !text.includes('"parties"') && !text.includes('"entities"')) return;
    V.worldSave.capture(url, statusCode, body);
  }

  function looksLikeStateResponseUrl(url, contentType = '') {
    if (!url || isGraphql(url)) return false;
    if (/\.(js|css|png|jpg|jpeg|webp|svg|woff2?)(\?|$)/i.test(url)) return false;
    return url.includes(V.VOYAGE_API_PATH) || contentType.includes('json');
  }

  async function observeFetchRequest(input, init) {
    try {
      const url = typeof input === 'string' ? input : input.url || String(input);
      if (!isGraphql(url)) return;
      const isRequest = typeof Request !== 'undefined' && input instanceof Request;
      const headers = toHeaderObject(init && init.headers ? init.headers : isRequest ? input.headers : null);
      const bodyText = init && typeof init.body === 'string' ? init.body : isRequest ? await input.clone().text() : '';
      V.adventureClassic.rememberTemplate(url, headers, bodyText);
    } catch (_) {
      /* never disrupt page network calls */
    }
  }

  window.fetch = function vsdPatchedFetch(input, init) {
    observeFetchRequest(input, init);
    const promise = originalFetch(input, init);
    promise
      .then((response) => {
        const url = response.url || (typeof input === 'string' ? input : '');
        const ct = (response.headers && response.headers.get && response.headers.get('content-type')) || '';
        if (isGraphql(url)) response.clone().json().then(V.adventureClassic.absorbGraphqlNode).catch(() => {});
        else if (looksLikeStateResponseUrl(url, ct)) {
          response.clone().text().then((txt) => captureVoyageText(url, response.status, txt)).catch(() => {});
        }
      })
      .catch(() => {});
    return promise;
  };

  // Also observe XMLHttpRequest and WebSocket frames carrying Voyage state snapshots
  if (typeof XMLHttpRequest !== 'undefined') {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function vsdXhrOpen(method, url, ...rest) {
      this.__vsdUrl = String(url || '');
      return origOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function vsdXhrSend(...args) {
      if (this.__vsdUrl && !isGraphql(this.__vsdUrl)) {
        this.addEventListener('load', () => {
          try {
            if (typeof this.responseText === 'string') captureVoyageText(this.__vsdUrl, this.status, this.responseText);
          } catch (_) { /* ignore non-text responseType */ }
        });
      }
      return origSend.apply(this, args);
    };
  }
  if (typeof window.WebSocket === 'function') {
    const OrigWs = window.WebSocket;
    window.WebSocket = new Proxy(OrigWs, {
      construct(Target, args) {
        const ws = new Target(...args);
        ws.addEventListener('message', (ev) => {
          if (typeof ev.data === 'string' && (ev.data.includes('"parties"') || ev.data.includes('"entities"'))) {
            captureVoyageText('ws://voyage-frame', 200, ev.data);
          }
        });
        return ws;
      }
    });
  }

  function currentLockKey() {
    if (V.worldSave.isWorldSavePage()) return `save|${V.worldSave.pageKey()}`;
    const shortId = V.adventureClassic.currentShortId();
    return shortId ? `adventure|${shortId}` : null;
  }

  function status() {
    const lockKey = currentLockKey();
    if (V.worldSave.isWorldSavePage()) {
      const found = V.worldState.discoverLiveState();
      const partyInfo = found && V.compaction.inspectStateParty(found.state);
      const fromState = partyInfo ? Math.max(V.compaction.highestTick(partyInfo.turnData), partyInfo.ticks ?? -1) : null;
      const visible = V.worldDom.latestVisibleTurn();
      const latestTurn = Math.max(fromState ?? -1, visible ?? -1);
      const chars = found ? V.compaction.extractCharacterNames(found.state, partyInfo) : [];
      const activeConv = V.worldConversation ? V.worldConversation.readActiveConversation() : null;
      return {
        version: V.VERSION,
        pageUuid: PAGE_UUID,
        kind: 'world-save',
        saveId: new URLSearchParams(location.search).get('saveId'),
        title: document.title,
        scene: V.worldDom.readSceneHeader(),
        character: chars.length > 0 ? chars.join(', ') : null,
        latestTurn: latestTurn >= 0 ? latestTurn : null,
        activeConversation: V.worldConversation ? V.worldConversation.summarizeActiveConversation(activeConv) : null,
        lockKey
      };
    }
    const shortId = V.adventureClassic.currentShortId();
    if (!shortId) return { version: V.VERSION, pageUuid: PAGE_UUID, kind: 'other', title: document.title, lockKey: null };
    const bucket = V.adventureClassic.findBucket(shortId);
    return {
      version: V.VERSION,
      pageUuid: PAGE_UUID,
      kind: 'adventure',
      saveId: shortId,
      title: (bucket && bucket.meta.title) || document.title,
      latestTurn: bucket ? bucket.meta.actionCount ?? null : null,
      lockKey
    };
  }

  async function collectAll(options) {
    if (V.worldSave.isWorldSavePage()) {
      const diagnostics = { warnings: [], stateTrace: [], complete: false };
      const story = await V.worldSave.collect(diagnostics, options);
      return { schemaVersion: V.SCHEMA_VERSION, exportedAt: new Date().toISOString(), ...story, diagnostics };
    }
    const story = await V.adventureClassic.collect(originalFetch, options);
    return { schemaVersion: V.SCHEMA_VERSION, exportedAt: new Date().toISOString(), ...story };
  }

  async function collect(range, options) {
    const t = V.i18n.t;
    if (options.lockKey && options.lockKey !== currentLockKey()) throw new Error(t('pageChanged'));
    if (options.pageUuid && options.pageUuid !== PAGE_UUID) throw new Error(t('pageChanged'));
    const story = await collectAll({ ...options, range });
    if (options.lockKey && options.lockKey !== currentLockKey()) throw new Error(t('pageChanged'));
    if (options.pageUuid && options.pageUuid !== PAGE_UUID) throw new Error(t('pageChanged'));

    const { turns, info } = V.applyRange(story.turns, range, story.diagnostics.turnsSource, story.compaction);
    if (!info) return story;
    story.turns = turns;
    story.turnCount = turns.length;
    story.diagnostics.range = info;
    story.diagnostics.complete = info.rangeComplete;
    return story;
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window || !event.data || event.data.source !== V.MSG_SOURCE_REQUEST) return;
    const { requestId, range, options, type } = event.data;
    if (type === 'status') {
      window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, status: status() }, '*');
      return;
    }
    if (type === 'collectState') {
      const t = V.i18n.t;
      const opts = options || {};
      V.progress = (progressPayload) => window.postMessage({ source: V.MSG_SOURCE_PROGRESS, requestId, progress: progressPayload }, '*');
      try {
        if (opts.lockKey && opts.lockKey !== currentLockKey()) throw new Error(t('pageChanged'));
        if (opts.pageUuid && opts.pageUuid !== PAGE_UUID) throw new Error(t('pageChanged'));
        const statePayload = await V.worldState.collectStateOnly(opts);
        window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, statePayload }, '*');
      } catch (error) {
        window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, error: String(error.message || error) }, '*');
      } finally {
        V.progress = null;
      }
      return;
    }
    if (type === V.ACTION_COLLECT_CONV || type === V.ACTION_COLLECT_CONV_SUMMARY) {
      try {
        const opts = options || {};
        if (opts.lockKey && opts.lockKey !== currentLockKey()) throw new Error(V.i18n.t('pageChanged'));
        if (opts.pageUuid && opts.pageUuid !== PAGE_UUID) throw new Error(V.i18n.t('pageChanged'));
        const WC = V.worldConversation;
        if (type === V.ACTION_COLLECT_CONV) {
          window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, conversation: WC ? WC.readActiveConversation() : null, memoryKeys: WC ? WC.snapshotMemoryKeys() : [] }, '*');
        } else {
          window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, summary: WC ? WC.collectConversationSummary(opts) : null }, '*');
        }
      } catch (error) {
        window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, error: String(error.message || error) }, '*');
      }
      return;
    }
    V.progress = (progressPayload) => window.postMessage({ source: V.MSG_SOURCE_PROGRESS, requestId, progress: progressPayload }, '*');
    try {
      const story = await collect(range, options || {});
      window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, story }, '*');
    } catch (error) {
      window.postMessage({ source: V.MSG_SOURCE_RESPONSE, requestId, error: String(error.message || error) }, '*');
    } finally {
      V.progress = null;
    }
  });
})();
