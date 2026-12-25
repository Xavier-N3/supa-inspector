export function agentMain(createCore, cfg) {
  var w = window;
  var VERSION = '0.2.0';
  if (w.__SUPA_INSPECTOR__) {
    w.__SUPA_INSPECTOR__.reconfigure(cfg);
    return;
  }

  var core = createCore();
  var origFetch = w.fetch ? w.fetch.bind(w) : null;
  var XHR = w.XMLHttpRequest;
  var xOpen = XHR && XHR.prototype.open;
  var xSend = XHR && XHR.prototype.send;
  var xSetHeader = XHR && XHR.prototype.setRequestHeader;
  var OrigWS = w.WebSocket;
  var now = function () { return (w.performance && performance.now) ? performance.now() : Date.now(); };

  var state = {
    mode: cfg.mode || 'cloud',
    endpoint: cfg.endpoint || null,
    token: cfg.token || null,
    scope: cfg.scope === 'all' ? 'all' : 'supabase',
    maxBody: cfg.maxBodyBytes || 65536,
    enabled: cfg.mode !== 'extension',
    pending: [],
    queue: [],
    timer: null,
    captured: 0,
    dropped: 0,
    status: 'ok',
    lastError: null,
    vault: {},     // origin -> { authorization, apikey } (never leaves page)
  };

  var MAX_RESPONSE_READ = 5 * 1024 * 1024;
  var BATCH = 25;

  function uid() {
    try { if (w.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) { }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }

  function absUrl(u) { try { return new URL(u, location.href).href; } catch (e) { return String(u); } }
  function originOf(u) { try { return new URL(u, location.href).origin; } catch (e) { return null; } }

  function isOwnEndpoint(url) {
    return !!state.endpoint && originOf(url) === originOf(state.endpoint) && url.indexOf(state.endpoint) === 0;
  }

  function shouldCapture(url) {
    if (isOwnEndpoint(url)) return false;
    if (state.scope === 'all') return /^(https?|wss?):/i.test(url);
    return core.classify(url) !== null;
  }

  function headersToObject(h) {
    var out = {};
    if (!h) return out;
    try {
      if (typeof h.forEach === 'function' && !Array.isArray(h)) { h.forEach(function (v, k) { out[String(k).toLowerCase()] = String(v); }); return out; }
      if (Array.isArray(h)) { h.forEach(function (p) { if (p && p.length >= 2) out[String(p[0]).toLowerCase()] = String(p[1]); }); return out; }
      for (var k in h) if (Object.prototype.hasOwnProperty.call(h, k)) out[k.toLowerCase()] = String(h[k]);
    } catch (e) { }
    return out;
  }

  function parseRawHeaders(raw) {
    var out = {};
    (raw || '').trim().split(/[\r\n]+/).forEach(function (line) {
      var i = line.indexOf(':');
      if (i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    });
    return out;
  }

  function remember(url, headers) {
    var o = originOf(url);
    if (!o) return;
    var v = state.vault[o] || (state.vault[o] = {});
    if (headers.authorization) v.authorization = headers.authorization;
    if (headers.apikey) v.apikey = headers.apikey;
  }

  // Returns a Promise<{ text, note }>. Never throws.
  function describeRequestBody(body, input) {
    try {
      if (body == null) {
        if (input && typeof Request !== 'undefined' && input instanceof Request && !input.bodyUsed && input.method !== 'GET' && input.method !== 'HEAD') {
          return input.clone().text().then(function (t) { return { text: t, note: null }; }, function () { return { text: null, note: 'Request body could not be read' }; });
        }
        return Promise.resolve({ text: null, note: null });
      }
      if (typeof body === 'string') return Promise.resolve({ text: body, note: null });
      if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return Promise.resolve({ text: body.toString(), note: null });
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        var parts = [];
        body.forEach(function (v, k) { parts.push(k + '=' + (typeof v === 'string' ? v : '[file ' + (v.name || 'blob') + ', ' + v.size + ' bytes]')); });
        return Promise.resolve({ text: parts.join('&'), note: 'multipart/form-data (files summarized)' });
      }
      if (typeof Blob !== 'undefined' && body instanceof Blob) return Promise.resolve({ text: null, note: 'Blob body, ' + body.size + ' bytes (' + (body.type || 'unknown type') + ')' });
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return Promise.resolve({ text: null, note: 'Binary body, ' + body.byteLength + ' bytes' });
      if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return Promise.resolve({ text: null, note: 'Streaming request body (not captured)' });
      return Promise.resolve({ text: String(body), note: null });
    } catch (e) {
      return Promise.resolve({ text: null, note: 'Request body could not be read' });
    }
  }

  function isTextual(ct) {
    ct = (ct || '').toLowerCase();
    if (!ct) return true;
    if (ct.indexOf('event-stream') !== -1) return false;
    return /json|text|xml|javascript|x-www-form-urlencoded|graphql/.test(ct);
  }

  function readResponse(res) {
    var ct = res.headers.get('content-type') || '';
    var len = Number(res.headers.get('content-length') || 0);
    if (!isTextual(ct)) return Promise.resolve({ text: null, note: 'Body not captured: ' + (ct || 'unknown') + ' content' });
    if (len > MAX_RESPONSE_READ) return Promise.resolve({ text: null, note: 'Body not captured: ' + len + ' bytes exceeds read limit' });
    var timeout = new Promise(function (resolve) { setTimeout(function () { resolve({ text: null, note: 'Body not captured: read timed out after 15s' }); }, 15000); });
    var read = res.text().then(function (t) { return { text: t, note: null }; }, function (e) { return { text: null, note: 'Body not captured: ' + (e && e.message || 'read failed') }; });
    return Promise.race([read, timeout]);
  }

  function emit(raw) {
    var entry;
    try {
      raw.pageOrigin = location.origin;
      entry = core.sanitizeEntry(raw, { maxBody: state.maxBody });
    } catch (e) { return; }
    if (!state.enabled) {
      if (state.mode === 'extension') { state.pending.push(entry); if (state.pending.length > 200) state.pending.shift(); }
      return;
    }
    state.captured++;
    state.queue.push(entry);
    if (state.queue.length > 1000) { state.queue.splice(0, state.queue.length - 1000); state.dropped++; }
    renderBadge();
    schedule();
  }

  function schedule() {
    if (state.timer) return;
    state.timer = setTimeout(flush, state.mode === 'extension' ? 50 : 750);
  }

  function flush() {
    state.timer = null;
    if (!state.queue.length || !state.enabled) return;
    var batch = state.queue.splice(0, BATCH);
    if (state.queue.length) schedule();

    if (state.mode === 'extension') {
      w.postMessage({ __supaInspector: 'capture', entries: batch }, '*');
      return;
    }
    if (!origFetch || !state.endpoint) return;
    var payload = JSON.stringify({ entries: batch, agent: VERSION });
    origFetch(state.endpoint, {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      keepalive: payload.length < 60000,
      headers: { 'content-type': 'application/json', 'x-supa-inspector-token': state.token || '' },
      body: payload,
    }).then(function (r) {
      if (r.ok) { setStatus('ok', null); return; }
      return r.json().catch(function () { return {}; }).then(function (j) {
        var msg = (j && j.error) || ('HTTP ' + r.status);
        if (r.status === 401 || r.status === 403) {
          state.enabled = false;
          setStatus('error', msg + ' — create a new connection in the Supa Inspector dashboard.');
        } else if (r.status === 429) {
          setStatus('warn', 'Rate limited by Supa Inspector; some requests were dropped.');
        } else {
          setStatus('warn', 'Capture upload failed: ' + msg);
        }
      });
    }, function () {
      setStatus('error', state.mode === 'local'
        ? 'Local bridge unreachable at ' + state.endpoint + '. Is `npm run bridge` running?'
        : 'Could not reach Supa Inspector. The page\u2019s Content-Security-Policy (connect-src) may block it — use the Chrome extension instead.');
    });
  }

  if (origFetch) {
    var wrappedFetch = function (input, init) {
      var url, method, headers, body;
      try {
        var isReq = typeof Request !== 'undefined' && input instanceof Request;
        url = absUrl(isReq ? input.url : (input && input.href) || input);
        method = String((init && init.method) || (isReq && input.method) || 'GET').toUpperCase();
        headers = headersToObject((init && init.headers) || (isReq ? input.headers : null));
        body = init && init.body !== undefined ? init.body : null;
      } catch (e) { return origFetch(input, init); }

      if (!shouldCapture(url)) return origFetch(input, init);
      remember(url, headers);

      var id = uid(), ts = Date.now(), t0 = now();
      var reqBodyP = describeRequestBody(body, body == null ? input : null);
      var p = origFetch(input, init);
      p.then(function (res) {
        var ttfb = now();
        var clone; try { clone = res.clone(); } catch (e) { clone = null; }
        var resBodyP = clone ? readResponse(clone) : Promise.resolve({ text: null, note: 'Body not captured: response not clonable' });
        Promise.all([reqBodyP, resBodyP]).then(function (b) {
          var end = now();
          emit({
            id: id, ts: ts, transport: 'fetch', method: method, url: url,
            status: res.status, statusText: res.statusText, durationMs: end - t0,
            requestHeaders: headers, responseHeaders: headersToObject(res.headers),
            requestBody: b[0].text, responseBody: b[1].text,
            bodyNote: b[0].note || b[1].note,
            timing: { start: 0, ttfb: ttfb - t0, end: end - t0 },
          });
        });
      }, function (err) {
        reqBodyP.then(function (rb) {
          var aborted = err && err.name === 'AbortError';
          emit({
            id: id, ts: ts, transport: 'fetch', method: method, url: url, status: 0,
            durationMs: now() - t0, requestHeaders: headers, requestBody: rb.text,
            error: aborted ? 'Request aborted by the page (AbortController).'
              : 'Network error: ' + (err && err.message || 'failed') + '. The browser hides the cause for CORS rejections, DNS failures and blocked requests — check the target page\u2019s console.',
            timing: { start: 0, ttfb: null, end: now() - t0 },
          });
        });
      });
      return p;
    };
    try { Object.defineProperty(wrappedFetch, 'name', { value: 'fetch' }); } catch (e) { }
    w.fetch = wrappedFetch;
  }

  if (XHR) {
    XHR.prototype.open = function (method, url) {
      try { this.__si = { method: String(method || 'GET').toUpperCase(), url: absUrl(url), headers: {} }; } catch (e) { this.__si = null; }
      return xOpen.apply(this, arguments);
    };
    XHR.prototype.setRequestHeader = function (k, v) {
      try { if (this.__si) this.__si.headers[String(k).toLowerCase()] = String(v); } catch (e) { }
      return xSetHeader.apply(this, arguments);
    };
    XHR.prototype.send = function (body) {
      var info = this.__si, xhr = this;
      if (info && shouldCapture(info.url)) {
        remember(info.url, info.headers);
        var id = uid(), ts = Date.now(), t0 = now(), ttfb = null;
        var reqBodyP = describeRequestBody(body == null ? null : body, null);
        xhr.addEventListener('readystatechange', function () { if (xhr.readyState === 2 && ttfb === null) ttfb = now() - t0; });
        var failure = null;
        xhr.addEventListener('error', function () { failure = 'Network error (CORS rejection, DNS failure, or blocked request).'; });
        xhr.addEventListener('abort', function () { failure = 'Request aborted by the page.'; });
        xhr.addEventListener('timeout', function () { failure = 'Request timed out (xhr.timeout = ' + xhr.timeout + 'ms).'; });
        xhr.addEventListener('loadend', function () {
          var text = null, note = null;
          try {
            var rt = xhr.responseType;
            var resHeaders = parseRawHeaders(xhr.getAllResponseHeaders());
            if ((rt === '' || rt === 'text') && isTextual(resHeaders['content-type'])) text = xhr.responseText;
            else if (rt === 'json') text = JSON.stringify(xhr.response);
            else if (rt) note = 'Body not captured: responseType "' + rt + '"';
          } catch (e) { note = 'Body not captured'; }
          reqBodyP.then(function (rb) {
            var end = now() - t0;
            emit({
              id: id, ts: ts, transport: 'xhr', method: info.method, url: info.url,
              status: xhr.status, statusText: xhr.statusText, durationMs: end,
              requestHeaders: info.headers, responseHeaders: parseRawHeaders(xhr.getAllResponseHeaders()),
              requestBody: rb.text, responseBody: text, bodyNote: rb.note || note,
              error: xhr.status === 0 ? failure || 'Request failed with status 0.' : null,
              timing: { start: 0, ttfb: ttfb, end: end },
            });
          });
        });
      }
      return xSend.apply(this, arguments);
    };
  }

  if (OrigWS) {
    var MAX_FRAMES = 300;
    var trackSocket = function (ws, url) {
      var t0 = now(), frames = 0;
      function frame(dir, data) {
        if (frames >= MAX_FRAMES) return;
        var text = typeof data === 'string' ? data : null;
        var label = dir;
        if (text) {
          try {
            var msg = JSON.parse(text);
            var ev = Array.isArray(msg) ? msg[3] : msg.event;
            var topic = Array.isArray(msg) ? msg[2] : msg.topic;
            if (topic === 'phoenix' && (ev === 'heartbeat' || ev === 'phx_reply')) return;
            label = dir + ' ' + (ev || 'message');
            if (topic) label += ' ' + topic;
          } catch (e) { }
        }
        frames++;
        emit({
          id: uid(), ts: Date.now(), transport: 'websocket', method: dir, url: url,
          status: 101, statusText: label.slice(0, 120), durationMs: now() - t0,
          requestBody: dir === 'SEND' ? text : null, responseBody: dir === 'RECV' ? text : null,
          bodyNote: text ? null : 'Binary frame not captured',
          flags: frames === MAX_FRAMES ? ['frame_limit_reached'] : [],
          timing: { start: 0, ttfb: null, end: null },
        });
      }
      ws.addEventListener('open', function () {
        emit({ id: uid(), ts: Date.now(), transport: 'websocket', method: 'OPEN', url: url, status: 101, statusText: 'Switching Protocols', durationMs: now() - t0, timing: { start: 0, ttfb: null, end: now() - t0 } });
      });
      ws.addEventListener('message', function (e) { frame('RECV', e.data); });
      ws.addEventListener('close', function (e) {
        emit({ id: uid(), ts: Date.now(), transport: 'websocket', method: 'CLOSE', url: url, status: e.code, statusText: (e.reason || 'closed').slice(0, 120), durationMs: now() - t0, timing: { start: 0, ttfb: null, end: now() - t0 } });
      });
      ws.addEventListener('error', function () {
        emit({ id: uid(), ts: Date.now(), transport: 'websocket', method: 'ERROR', url: url, status: 0, error: 'WebSocket error. Check the apikey, the project URL, and whether Realtime is enabled for the project.', durationMs: now() - t0, timing: { start: 0, ttfb: null, end: null } });
      });
      var origSend = ws.send;
      ws.send = function (data) { try { frame('SEND', data); } catch (e) { } return origSend.apply(ws, arguments); };
    };
    var SIWebSocket = function (url, protocols) {
      var ws = protocols === undefined ? new OrigWS(url) : new OrigWS(url, protocols);
      try { var abs = absUrl(url); if (shouldCapture(abs)) trackSocket(ws, abs); } catch (e) { /* never break the page */ }
      return ws;
    };
    SIWebSocket.prototype = OrigWS.prototype;
    ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (k) { try { SIWebSocket[k] = OrigWS[k]; } catch (e) { } });
    w.WebSocket = SIWebSocket;
  }

  var DENY_HEADERS = /^(host|cookie|content-length|connection|origin|referer|sec-|proxy-)/i;
  function replay(req) {
    var url = absUrl(req.url), origin = originOf(url);
    if (!/^https?:/i.test(url)) return Promise.resolve({ error: 'Only http(s) URLs can be replayed.' });
    var creds = state.vault[origin] || {};
    var headers = {}, used = [];
    var src = req.headers || {};
    for (var k in src) {
      if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
      var key = k.toLowerCase(), val = String(src[k]);
      if (DENY_HEADERS.test(key)) continue;
      if (val.indexOf('[REDACTED') !== -1) {
        if (creds[key]) { headers[key] = creds[key]; used.push(key); }
        continue;
      }
      headers[key] = val;
    }
    var t0 = now(), ts = Date.now();
    var method = String(req.method || 'GET').toUpperCase();
    var body = method === 'GET' || method === 'HEAD' ? undefined : (req.body || undefined);
    return origFetch(url, { method: method, headers: headers, body: body, credentials: 'same-origin' }).then(function (res) {
      var ttfb = now() - t0;
      return readResponse(res).then(function (rb) {
        return {
          entry: core.sanitizeEntry({
            id: uid(), ts: ts, transport: 'replay', method: method, url: url, status: res.status, statusText: res.statusText,
            durationMs: now() - t0, pageOrigin: location.origin, requestHeaders: headers, responseHeaders: headersToObject(res.headers),
            requestBody: body || null, responseBody: rb.text, bodyNote: rb.note, flags: ['replay'],
            timing: { start: 0, ttfb: ttfb, end: now() - t0 },
          }, { maxBody: state.maxBody }),
          credentialsUsed: used,
        };
      });
    }, function (err) {
      return { error: 'Replay failed in the target tab: ' + (err && err.message || 'network error') + '. CORS applies to replays exactly as it does to the app.' };
    });
  }

  w.addEventListener('message', function (e) {
    if (e.source !== w || !e.data || typeof e.data !== 'object') return;
    var d = e.data;
    if (d.__supaInspectorExt === 'config') {
      state.scope = d.scope === 'all' ? 'all' : 'supabase';
      if (d.maxBodyBytes) state.maxBody = d.maxBodyBytes;
      var was = state.enabled;
      state.enabled = !!d.enabled;
      if (state.enabled && !was && state.pending.length) {
        state.queue = state.queue.concat(state.pending); state.captured += state.pending.length; state.pending = []; schedule();
      }
      if (!state.enabled) state.pending = [];
      renderBadge();
    } else if (d.__supaInspectorExt === 'replay' && state.mode === 'extension' && d.reqId) {
      replay(d.request || {}).then(function (result) {
        w.postMessage({ __supaInspector: 'replay-result', reqId: d.reqId, result: result }, '*');
      });
    }
  });

  var badge = null;
  function setStatus(s, err) { state.status = s; state.lastError = err; renderBadge(); }
  function renderBadge() {
    if (cfg.badge === false) return;
    if (state.mode === 'extension' && !state.enabled && !badge) return;
    try {
      if (!badge) {
        if (!document.body) { setTimeout(renderBadge, 200); return; }
        var host = document.createElement('div');
        host.setAttribute('data-supa-inspector', '');
        host.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647;';
        var root = host.attachShadow ? host.attachShadow({ mode: 'closed' }) : host;
        root.innerHTML = '<style>.b{font:12px/1.2 ui-sans-serif,system-ui,sans-serif;background:#1e222b;color:#d5dae3;border:1px solid #2d3340;border-radius:6px;padding:6px 8px;display:flex;gap:8px;align-items:center;box-shadow:0 4px 16px rgba(0,0,0,.35);max-width:360px}.d{width:8px;height:8px;border-radius:50%;flex:none}.m{font:11px ui-monospace,Menlo,monospace;color:#8b93a3;margin-top:2px;white-space:normal}button{all:unset;cursor:pointer;color:#8b93a3;padding:0 2px}button:hover{color:#fff}button:focus-visible{outline:1px solid #7aa2f7}</style><div class="b"><span class="d"></span><div><div class="t"></div><div class="m"></div></div><button class="p" title="Pause capture"></button><button class="x" title="Hide">\u00d7</button></div>';
        badge = { host: host, dot: root.querySelector('.d'), t: root.querySelector('.t'), m: root.querySelector('.m'), p: root.querySelector('.p') };
        badge.p.addEventListener('click', function () { state.enabled = !state.enabled; if (state.enabled) schedule(); renderBadge(); });
        root.querySelector('.x').addEventListener('click', function () { host.style.display = 'none'; });
        badge.p.style.display = state.mode === 'extension' ? 'none' : '';
        document.body.appendChild(host);
      }
      var color = !state.enabled ? '#8b93a3' : state.status === 'error' ? '#f7768e' : state.status === 'warn' ? '#e0af68' : '#3ecf8e';
      badge.dot.style.background = color;
      badge.t.textContent = 'Supa Inspector \u2022 ' + state.captured + ' captured' + (state.enabled ? '' : ' (paused)');
      badge.m.textContent = state.lastError || (state.mode === 'local' ? 'Local bridge' : state.mode === 'extension' ? 'Via extension' : 'Cloud') + (state.scope === 'all' ? ' \u2022 all requests' : ' \u2022 Supabase only');
      badge.p.textContent = state.enabled ? 'Pause' : 'Resume';
    } catch (e) { }
  }

  w.__SUPA_INSPECTOR__ = {
    version: VERSION,
    reconfigure: function (c) {
      if (c.token) state.token = c.token;
      if (c.endpoint) state.endpoint = c.endpoint;
      if (c.mode && c.mode !== 'extension') { state.mode = c.mode; state.enabled = true; }
      if (c.scope) state.scope = c.scope === 'all' ? 'all' : 'supabase';
      setStatus('ok', null);
      if (badge) badge.host.style.display = '';
    },
    stats: function () { return { captured: state.captured, queued: state.queue.length, enabled: state.enabled, status: state.status, lastError: state.lastError }; },
  };

  if (state.mode === 'extension') w.postMessage({ __supaInspector: 'agent-ready', version: VERSION }, '*');
  else renderBadge();
}
