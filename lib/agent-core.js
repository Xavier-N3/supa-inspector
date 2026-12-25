export function createAgentCore() {
  var REDACTED = '[REDACTED]';

  // Keys that are never sensitive even though they look like it.
  var SAFE_KEYS = {
    token_type: 1, expires_in: 1, expires_at: 1, 'x-client-info': 1,
    'content-type': 1, 'content-length': 1, 'accept': 1, prefer: 1,
    'content-profile': 1, 'accept-profile': 1, range: 1, 'content-range': 1,
  };

  var SENSITIVE_KEY =
    /(authorization|cookie|apikey|api[-_]?key|service[-_]?role|access[-_]?token|refresh[-_]?token|id[-_]?token|provider[-_]?(refresh[-_]?)?token|password|passwd|^pwd$|secret|private[-_]?key|x-supabase-auth|session|^otp$|token[-_]?hash|code[-_]?verifier|auth[-_]?code|^nonce$|credential|^signature$|x-amz-security-token)/i;
  var TOKEN_SUFFIX = /(^|[-_])token$/i;

  var JWT_RE = /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
  var SB_KEY_RE = /\bsb_(secret|publishable)_[A-Za-z0-9_-]{8,}/g;
  var PEM_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
  var AUTH_SCHEME_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{8,}/gi;
  var VENDOR_RE = /\b(sk_(live|test)_[A-Za-z0-9]{8,}|rk_(live|test)_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})/g;

  var MAX_DEPTH = 24;

  function newCtx() { return { flags: {}, count: 0 }; }

  function isSensitiveKey(key) {
    if (typeof key !== 'string') return false;
    var k = key.toLowerCase();
    if (SAFE_KEYS[k]) return false;
    return SENSITIVE_KEY.test(k) || TOKEN_SUFFIX.test(k) || k === 'token' || k === 'set-cookie';
  }

  function b64urlDecode(s) {
    try {
      var b = s.replace(/-/g, '+').replace(/_/g, '/');
      while (b.length % 4) b += '=';
      var bin = typeof atob === 'function' ? atob(b) : Buffer.from(b, 'base64').toString('binary');
      try { return decodeURIComponent(escape(bin)); } catch (e) { return bin; }
    } catch (e) { return null; }
  }

  function describeJwt(jwt, ctx) {
    var parts = jwt.split('.');
    var role = null;
    if (parts.length >= 2) {
      var json = b64urlDecode(parts[1]);
      if (json) {
        try {
          var claims = JSON.parse(json);
          if (claims && typeof claims.role === 'string') role = claims.role.replace(/[^a-z0-9_-]/gi, '').slice(0, 32);
        } catch (e) { }
      }
    }
    if (role === 'service_role' && ctx) ctx.flags.service_role_key = true;
    return role ? '[REDACTED:jwt role=' + role + ']' : '[REDACTED:jwt]';
  }

  function scrubString(s, ctx) {
    if (typeof s !== 'string' || s.length === 0) return s;
    var before = s;
    s = s.replace(PEM_RE, function () { return '[REDACTED:private_key]'; });
    s = s.replace(JWT_RE, function (m) { return describeJwt(m, ctx); });
    s = s.replace(SB_KEY_RE, function (m, kind) {
      if (kind === 'secret' && ctx) ctx.flags.secret_key = true;
      return '[REDACTED:sb_' + kind + ']';
    });
    s = s.replace(AUTH_SCHEME_RE, function (m, scheme) {
      return m.indexOf('[REDACTED') !== -1 ? m : scheme + ' ' + REDACTED;
    });
    s = s.replace(VENDOR_RE, function () { return REDACTED; });
    if (s !== before && ctx) { ctx.count++; ctx.flags.redacted = true; }
    return s;
  }

  function redactSensitiveValue(v, ctx) {
    if (ctx) { ctx.count++; ctx.flags.redacted = true; }
    if (typeof v === 'string') {
      if (/^(Bearer |Basic )?\[REDACTED[^\]]*\]$/.test(v)) return v;
      var m = v.match(JWT_RE);
      if (m) {
        var d = describeJwt(m[0], ctx);
        return /^Bearer\s/i.test(v) ? 'Bearer ' + d : d;
      }
      if (/sb_secret_/.test(v) && ctx) ctx.flags.secret_key = true;
      if (/^Bearer\s/i.test(v)) return 'Bearer ' + REDACTED;
    }
    return REDACTED;
  }

  function redactJson(value, ctx, depth) {
    depth = depth || 0;
    if (depth > MAX_DEPTH) return '[TRUNCATED:depth]';
    if (typeof value === 'string') return scrubString(value, ctx);
    if (Array.isArray(value)) {
      var out = new Array(value.length);
      for (var i = 0; i < value.length; i++) out[i] = redactJson(value[i], ctx, depth + 1);
      return out;
    }
    if (value && typeof value === 'object') {
      var o = {};
      for (var k in value) {
        if (!Object.prototype.hasOwnProperty.call(value, k)) continue;
        o[k] = isSensitiveKey(k) && value[k] !== null && value[k] !== ''
          ? redactSensitiveValue(value[k], ctx)
          : redactJson(value[k], ctx, depth + 1);
      }
      return o;
    }
    return value;
  }

  function redactHeaders(headers, ctx) {
    var out = {};
    if (!headers || typeof headers !== 'object') return out;
    for (var k in headers) {
      if (!Object.prototype.hasOwnProperty.call(headers, k)) continue;
      var key = String(k).toLowerCase();
      var v = headers[k] == null ? '' : String(headers[k]);
      out[key] = isSensitiveKey(key) ? redactSensitiveValue(v, ctx) : scrubString(v, ctx);
    }
    return out;
  }

  function redactParamString(qs, ctx) {
    if (!qs) return qs;
    return qs.split('&').map(function (pair) {
      var eq = pair.indexOf('=');
      if (eq === -1) return pair;
      var k = pair.slice(0, eq), v = pair.slice(eq + 1), dk;
      try { dk = decodeURIComponent(k.replace(/\+/g, ' ')); } catch (e) { dk = k; }
      if (isSensitiveKey(dk)) {
        var dv; try { dv = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { dv = v; }
        return k + '=' + redactSensitiveValue(dv, ctx);
      }
      return k + '=' + scrubString(v, ctx);
    }).join('&');
  }

  function redactUrl(url, ctx) {
    if (typeof url !== 'string') return url;
    var hashIdx = url.indexOf('#');
    var hash = hashIdx === -1 ? '' : url.slice(hashIdx + 1);
    var rest = hashIdx === -1 ? url : url.slice(0, hashIdx);
    var qIdx = rest.indexOf('?');
    var base = qIdx === -1 ? rest : rest.slice(0, qIdx);
    var query = qIdx === -1 ? '' : rest.slice(qIdx + 1);
    base = base.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^\/@]+)@/i, function (m, scheme) {
      if (ctx) { ctx.count++; ctx.flags.redacted = true; }
      return scheme + REDACTED + '@';
    });
    var out = scrubString(base, ctx);
    if (qIdx !== -1) out += '?' + redactParamString(query, ctx);
    if (hashIdx !== -1) out += '#' + (hash.indexOf('=') !== -1 ? redactParamString(hash, ctx) : scrubString(hash, ctx));
    return out;
  }

  function redactBody(body, contentType, ctx) {
    if (body == null) return null;
    if (typeof body !== 'string') body = String(body);
    var trimmed = body.replace(/^\s+/, '');
    var ct = (contentType || '').toLowerCase();
    if (ct.indexOf('json') !== -1 || trimmed[0] === '{' || trimmed[0] === '[') {
      try { return JSON.stringify(redactJson(JSON.parse(body), ctx)); } catch (e) { }
    }
    if (ct.indexOf('x-www-form-urlencoded') !== -1 || /^[\w.%-]+=[^\s]*(&[\w.%-]+=[^\s]*)*$/.test(trimmed)) {
      return redactParamString(body, ctx);
    }
    return scrubString(body, ctx);
  }

  function truncate(text, max) {
    if (text == null) return { text: null, truncated: false, size: 0 };
    var s = String(text);
    var size = s.length;
    if (max && size > max) return { text: s.slice(0, max), truncated: true, size: size };
    return { text: s, truncated: false, size: size };
  }

  var API_PATTERNS = [
    ['rpc', /^\/rest\/v1\/rpc\/([^\/?#]+)/],
    ['rest', /^\/rest\/v1\/?([^\/?#]*)/],
    ['auth', /^\/auth\/v1\/?([^?#]*)/],
    ['storage', /^\/storage\/v1\/(?:object|upload\/resumable|render\/image)\/(?:(?:public|sign|authenticated|info|list)\/)?([^\/?#]+)/],
    ['storage', /^\/storage\/v1\/?([^?#]*)/],
    ['realtime', /^\/realtime\/v1\/?([^?#]*)/],
    ['functions', /^\/functions\/v1\/?([^\/?#]*)/],
    ['graphql', /^\/graphql\/v1\/?()/],
  ];

  function classify(url) {
    var u;
    try { u = new URL(url, typeof location !== 'undefined' ? location.href : 'http://localhost/'); } catch (e) { return null; }
    var host = u.hostname.toLowerCase();
    var hosted = host.match(/^([a-z0-9]{20})\.supabase\.(co|in|net|red)$/);
    var path = u.pathname;
    for (var i = 0; i < API_PATTERNS.length; i++) {
      var m = path.match(API_PATTERNS[i][1]);
      if (m) {
        var resource = m[1] || null;
        try { if (resource) resource = decodeURIComponent(resource); } catch (e) { }
        return {
          isSupabase: true,
          hosted: !!hosted,
          projectRef: hosted ? hosted[1] : null,
          projectUrl: u.protocol.replace('ws', 'http') + '//' + u.host,
          apiType: API_PATTERNS[i][0],
          resource: resource,
          endpoint: path,
        };
      }
    }
    if (hosted) {
      return { isSupabase: true, hosted: true, projectRef: hosted[1], projectUrl: 'https://' + u.host, apiType: 'other', resource: null, endpoint: path };
    }
    return null;
  }

  var METHOD_RE = /^[A-Z]{1,12}$/;
  var TRANSPORTS = { fetch: 1, xhr: 1, websocket: 1, replay: 1 };

  function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
  function str(v, max) { return v == null ? null : String(v).slice(0, max || 2048); }

  function sanitizeEntry(e, opts) {
    opts = opts || {};
    var maxBody = opts.maxBody || 65536;
    var ctx = newCtx();
    e = e && typeof e === 'object' ? e : {};
    var url = redactUrl(str(e.url, 8192) || '', ctx);
    var reqHeaders = redactHeaders(e.requestHeaders, ctx);
    var resHeaders = redactHeaders(e.responseHeaders, ctx);
    var reqT = truncate(redactBody(e.requestBody, reqHeaders['content-type'], ctx), maxBody);
    var resT = truncate(redactBody(e.responseBody, resHeaders['content-type'], ctx), maxBody);
    var incomingFlags = Array.isArray(e.flags) ? e.flags : [];
    for (var i = 0; i < incomingFlags.length; i++) {
      var f = String(incomingFlags[i]).replace(/[^a-z0-9_:-]/gi, '').slice(0, 40);
      if (f) ctx.flags[f] = true;
    }
    var method = String(e.method || 'GET').toUpperCase();
    var timing = e.timing && typeof e.timing === 'object' ? e.timing : {};
    var flags = Object.keys(ctx.flags).slice(0, 16);
    return {
      id: str(e.id, 64) || null,
      ts: num(e.ts, Date.now()),
      transport: TRANSPORTS[e.transport] ? e.transport : 'fetch',
      method: METHOD_RE.test(method) ? method : 'GET',
      url: url,
      status: num(e.status, 0),
      statusText: str(e.statusText, 120),
      durationMs: Math.max(0, num(e.durationMs, 0)),
      pageOrigin: str(e.pageOrigin, 512),
      requestHeaders: reqHeaders,
      responseHeaders: resHeaders,
      requestBody: reqT.text,
      requestBodyTruncated: !!e.requestBodyTruncated || reqT.truncated,
      requestSize: Math.max(num(e.requestSize, 0), reqT.size),
      responseBody: resT.text,
      responseBodyTruncated: !!e.responseBodyTruncated || resT.truncated,
      responseSize: Math.max(num(e.responseSize, 0), resT.size),
      bodyNote: str(e.bodyNote, 300),
      error: e.error ? scrubString(str(e.error, 1000), ctx) : null,
      supabase: classify(url),
      flags: flags,
      timing: {
        start: num(timing.start, 0),
        ttfb: timing.ttfb == null ? null : num(timing.ttfb, null),
        end: timing.end == null ? null : num(timing.end, null),
      },
    };
  }

  return {
    REDACTED: REDACTED,
    newCtx: newCtx,
    isSensitiveKey: isSensitiveKey,
    scrubString: scrubString,
    redactJson: redactJson,
    redactHeaders: redactHeaders,
    redactUrl: redactUrl,
    redactBody: redactBody,
    truncate: truncate,
    classify: classify,
    sanitizeEntry: sanitizeEntry,
    describeJwt: describeJwt,
  };
}
