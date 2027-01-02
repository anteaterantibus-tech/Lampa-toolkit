import { connect } from 'cloudflare:sockets';

/**
 * SourceHub proxy for Cloudflare Workers.
 *
 * Endpoints:
 *   GET  /health
 *   POST /proxy   { url, method, headers, body } -> { ok, status, headers, setCookie, body }
 *   GET  /hls?u=<encoded url>  (HLS playlists/segments proxy with playlist rewriting)
 *   GET  /probe?u=<encoded url> (real video resolution from the first HLS segment)
 *
 * /proxy uses raw TLS sockets (cloudflare:sockets) first: fetch() from Workers adds the
 * CF-Worker header and some sites (HDrezka) return decoy/blocked responses for it.
 * If raw sockets are unavailable, it falls back to regular fetch().
 */

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
const MAX_BODY = 12 * 1024 * 1024;
const RAW_TIMEOUT = 8000;

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Proxy-Token, Range',
    'Access-Control-Max-Age': '86400'
  };
}

function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }, corsHeaders(), extra || {})
  });
}

function checkToken(request, url, env) {
  const need = env && env.PROXY_TOKEN ? String(env.PROXY_TOKEN) : '';
  if (!need) return true;
  const got = request.headers.get('X-Proxy-Token') || url.searchParams.get('token') || '';
  return got === need;
}

function cleanHeaders(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const key of Object.keys(input)) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    out[key] = String(value);
  }
  if (!out['User-Agent'] && !out['user-agent']) out['User-Agent'] = DEFAULT_UA;
  if (!out['Accept'] && !out['accept']) out['Accept'] = '*/*';
  return out;
}

// ---------------------------------------------------------------------------
// Raw HTTP/1.1 client over cloudflare:sockets (no CF-Worker header)
// ---------------------------------------------------------------------------

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

function bytesToStr(bytes) {
  return dec.decode(bytes);
}

function findCrlf(bytes, from) {
  for (let i = from; i + 1 < bytes.length; i++) {
    if (bytes[i] === 13 && bytes[i + 1] === 10) return i;
  }
  return -1;
}

function findHeaderEnd(bytes) {
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) return i;
  }
  return -1;
}

function decodeChunked(bytes) {
  const parts = [];
  let pos = 0;
  while (pos < bytes.length) {
    const lineEnd = findCrlf(bytes, pos);
    if (lineEnd < 0) break;
    const line = bytesToStr(bytes.subarray(pos, lineEnd)).trim();
    const semi = line.indexOf(';');
    const size = parseInt(semi >= 0 ? line.slice(0, semi) : line, 16);
    if (!size || isNaN(size)) break;
    pos = lineEnd + 2;
    if (pos + size > bytes.length) { parts.push(bytes.subarray(pos)); break; }
    parts.push(bytes.subarray(pos, pos + size));
    pos += size;
    if (bytes[pos] === 13 && bytes[pos + 1] === 10) pos += 2;
  }
  return concatBytes(parts);
}

async function decodeResponseBody(bytes, encoding) {
  const enc = String(encoding || '').toLowerCase().replace(/\s+/g, '');
  if (!bytes.length || !enc || enc === 'identity') return bytes;
  const format = enc === 'x-gzip' ? 'gzip' : enc;
  if (format !== 'gzip' && format !== 'deflate') return bytes;
  try {
    const ds = new DecompressionStream(format);
    const stream = new Response(bytes).body.pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (e) {
    return bytes;
  }
}

function parseRawHeaders(headerText) {
  const lines = headerText.split('\r\n');
  const statusLine = lines.shift() || '';
  const sm = statusLine.match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})/);
  const status = sm ? parseInt(sm[1], 10) : 0;
  const headers = {};
  const setCookie = [];
  for (const line of lines) {
    const p = line.indexOf(':');
    if (p <= 0) continue;
    const key = line.slice(0, p).trim().toLowerCase();
    const val = line.slice(p + 1).trim();
    if (key === 'set-cookie') setCookie.push(val);
    else if (headers[key] === undefined) headers[key] = val;
    else headers[key] += ', ' + val;
  }
  return { status, headers, setCookie };
}

async function readSocketAll(socket, timeoutMs) {
  const reader = socket.readable.getReader();
  const chunks = [];
  let total = 0;
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('raw_timeout')), timeoutMs || RAW_TIMEOUT);
  });
  try {
    while (true) {
      const step = await Promise.race([reader.read(), timeout]);
      if (step.done) break;
      if (step.value) {
        chunks.push(step.value);
        total += step.value.length;
        if (total > MAX_BODY) break;
      }
    }
  } finally {
    if (timer) clearTimeout(timer);
    try { await reader.cancel(); } catch (e) {}
  }
  return concatBytes(chunks);
}

async function rawHttpOnce(urlObj, method, headers, body) {
  const isHttps = urlObj.protocol === 'https:';
  const hostname = urlObj.hostname;
  const port = urlObj.port ? parseInt(urlObj.port, 10) : (isHttps ? 443 : 80);
  const path = (urlObj.pathname || '/') + (urlObj.search || '');

  const lower = {};
  for (const k of Object.keys(headers || {})) lower[k.toLowerCase()] = headers[k];
  const h = Object.assign({}, headers || {});
  for (const k of Object.keys(h)) {
    const lk = k.toLowerCase();
    if (lk === 'host' || lk === 'connection' || lk === 'content-length' || lk === 'accept-encoding' || lk === 'transfer-encoding') delete h[k];
  }
  if (!h['User-Agent'] && !h['user-agent']) h['User-Agent'] = DEFAULT_UA;
  if (!h['Accept'] && !h['accept']) h['Accept'] = '*/*';
  h['Host'] = hostname + ((isHttps && port !== 443) || (!isHttps && port !== 80) ? ':' + port : '');
  h['Connection'] = 'close';
  h['Accept-Encoding'] = 'identity';

  let bodyBytes = null;
  if (body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD') {
    const s = String(body);
    bodyBytes = enc.encode(s);
    h['Content-Length'] = String(bodyBytes.length);
  }

  let head = method + ' ' + path + ' HTTP/1.1\r\n';
  for (const k of Object.keys(h)) head += k + ': ' + h[k] + '\r\n';
  head += '\r\n';
  const headBytes = enc.encode(head);

  const socket = connect({ hostname, port }, { secureTransport: isHttps ? 'on' : 'off', allowHalfOpen: true });
  const writer = socket.writable.getWriter();
  await writer.write(bodyBytes ? concatBytes([headBytes, bodyBytes]) : headBytes);

  const all = await readSocketAll(socket, RAW_TIMEOUT);
  try { await writer.close(); } catch (e) {}
  try { await socket.close(); } catch (e) {}
  const headerEnd = findHeaderEnd(all);
  if (headerEnd < 0) throw new Error('raw_bad_response');
  const headerText = bytesToStr(all.subarray(0, headerEnd));
  const parsed = parseRawHeaders(headerText);
  let bodyBytesOut = all.subarray(headerEnd + 4);
  if (/chunked/i.test(parsed.headers['transfer-encoding'] || '')) {
    bodyBytesOut = decodeChunked(bodyBytesOut);
  }
  if (parsed.headers['content-encoding']) {
    bodyBytesOut = await decodeResponseBody(bodyBytesOut, parsed.headers['content-encoding']);
  }
  const text = bytesToStr(bodyBytesOut);
  return { status: parsed.status, headers: parsed.headers, setCookie: parsed.setCookie, body: text };
}

async function rawRequest(url, method, headers, body, redirectsLeft) {
  if (redirectsLeft === undefined) redirectsLeft = 4;
  const urlObj = new URL(url);
  const res = await rawHttpOnce(urlObj, method, headers, body);
  if (redirectsLeft > 0 && res.status >= 301 && res.status <= 308 && res.headers.location) {
    let nextUrl = res.headers.location;
    try { nextUrl = new URL(nextUrl, urlObj).href; } catch (e) { return res; }
    let nextMethod = method;
    let nextBody = body;
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
      nextMethod = 'GET';
      nextBody = null;
    }
    return rawRequest(nextUrl, nextMethod, headers, nextBody, redirectsLeft - 1);
  }
  return res;
}

// ---------------------------------------------------------------------------
// Fetch fallback (used if raw sockets fail / unsupported)
// ---------------------------------------------------------------------------

async function fetchFallback(url, method, headers, body) {
  const init = { method, headers, redirect: 'follow' };
  if (body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD') init.body = String(body);
  const res = await fetch(url, init);
  const outHeaders = {};
  res.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
    outHeaders[key.toLowerCase()] = value;
  });
  let setCookie = [];
  try {
    if (typeof res.headers.getSetCookie === 'function') setCookie = res.headers.getSetCookie();
    else {
      const single = res.headers.get('set-cookie');
      if (single) setCookie = [single];
    }
  } catch (e) { setCookie = []; }
  let bodyText = '';
  try { bodyText = await res.text(); } catch (e) { bodyText = ''; }
  return { status: res.status, headers: outHeaders, setCookie, body: bodyText };
}

async function handleProxy(request, url, env) {
  let payload;
  try {
    payload = await request.json();
  } catch (e) {
    return json({ ok: false, error: 'bad_json' }, 400);
  }
  if (!payload || typeof payload.url !== 'string' || !/^https?:\/\//i.test(payload.url)) {
    return json({ ok: false, error: 'bad_url' }, 400);
  }
  const method = String(payload.method || 'GET').toUpperCase();
  const headers = cleanHeaders(payload.headers);
  const body = payload.body === undefined ? null : payload.body;

  let res = null;
  let via = 'raw';
  let rawError = '';
  let preferFetch = false;
  try {
    var h = new URL(payload.url).hostname.toLowerCase();
    preferFetch = /(^|\.)(cdnvideohub\.com|vkuser\.net)$/.test(h);
  } catch (e) {}
  if (preferFetch) {
    try {
      res = await fetchFallback(payload.url, method, headers, body);
      via = 'fetch';
    } catch (e3) {
      return json({ ok: false, error: String(e3 && e3.message || e3 || 'fetch_failed') }, 502);
    }
  } else {
    try {
      res = await rawRequest(payload.url, method, headers, body);
      if (!res || !res.status) throw new Error('raw_empty');
    } catch (e) {
      rawError = String(e && e.message || e || 'raw_failed');
      // Some networks/ports are not available for raw sockets: fall back to fetch().
      try {
        res = await fetchFallback(payload.url, method, headers, body);
        via = 'fetch';
      } catch (e2) {
        return json({ ok: false, error: String(e2 && e2.message || e2 || 'fetch_failed'), rawError }, 502);
      }
    }
  }

  return json({
    ok: true,
    via,
    rawError: rawError || undefined,
    status: res.status,
    headers: res.headers,
    setCookie: res.setCookie,
    body: res.body
  });
}

// ---------------------------------------------------------------------------
// HLS proxy
// ---------------------------------------------------------------------------

function proxyStreamExt(target) {
  try {
    const pathname = new URL(target).pathname;
    const m = pathname.match(/\.([a-z0-9]{1,5})$/i);
    if (m) return '.' + m[1].toLowerCase();
  } catch (e) {}
  return '';
}

function proxyStreamUrl(origin, target, token) {
  let u = origin + '/hls' + proxyStreamExt(target) + '?u=' + encodeURIComponent(target);
  if (token) u += '&token=' + encodeURIComponent(token);
  return u;
}

function rewritePlaylist(text, baseUrl, origin, token) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  for (let line of lines) {
    const trimmed = line.trim();
    if (!trimmed) { out.push(line); continue; }
    if (trimmed.charAt(0) === '#') {
      line = line.replace(/URI="([^"]+)"/g, function (m, uri) {
        try {
          const abs = new URL(uri, baseUrl).href;
          return 'URI="' + proxyStreamUrl(origin, abs, token) + '"';
        } catch (e) { return m; }
      });
      out.push(line);
      continue;
    }
    try {
      const abs = new URL(trimmed, baseUrl).href;
      out.push(proxyStreamUrl(origin, abs, token));
    } catch (e) {
      out.push(line);
    }
  }
  return out.join('\n');
}

const SEGMENT_MAX_BYTES = 24 * 1024 * 1024;

async function readBodyWithStall(res, idleMs, totalMs, maxBytes) {
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('segment_too_big');
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  const started = Date.now();
  try {
    while (true) {
      if (Date.now() - started > totalMs) throw new Error('segment_total_timeout');
      let idleTimer = null;
      const idle = new Promise(function (_, reject) {
        idleTimer = setTimeout(function () { reject(new Error('segment_idle_timeout')); }, idleMs);
      });
      let step;
      try {
        step = await Promise.race([reader.read(), idle]);
      } finally {
        if (idleTimer) clearTimeout(idleTimer);
      }
      if (step.done) break;
      const value = step.value;
      if (value && value.length) {
        chunks.push(value);
        total += value.length;
        if (total > maxBytes) throw new Error('segment_too_big');
      }
    }
  } catch (e) {
    try { await reader.cancel(); } catch (e2) {}
    throw e;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

// Cloudflare Workers fetch() to some video CDNs (e.g. *.stream.voidboost.one) sometimes
// stalls before headers or mid-body. Hedge with staggered parallel attempts, verify the
// full body length and buffer it, so players never receive a dead/partial segment.
function fetchSegmentHedged(target, headers) {
  const MAX_ATTEMPTS = 5;
  const STAGGER_MS = 800;
  const HEADER_TIMEOUT_MS = 3500;
  const IDLE_TIMEOUT_MS = 3500;
  const TOTAL_TIMEOUT_MS = 20000;
  return new Promise(function (resolve, reject) {
    let done = false;
    let launched = 0;
    let failed = 0;
    let lastErr = 'segment_failed';
    let staggerTimer = null;
    const controllers = [];
    function cleanup() {
      if (staggerTimer) { clearTimeout(staggerTimer); staggerTimer = null; }
      for (const c of controllers) { try { c.abort(); } catch (e) {} }
    }
    function succeed(value) {
      if (done) return;
      done = true;
      cleanup();
      resolve(value);
    }
    function failAll() {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error(lastErr));
    }
    function scheduleNext(delay) {
      if (done || launched >= MAX_ATTEMPTS || staggerTimer) return;
      staggerTimer = setTimeout(function () { staggerTimer = null; launch(); }, delay);
    }
    function launch() {
      if (done || launched >= MAX_ATTEMPTS) return;
      launched++;
      const ctrl = new AbortController();
      controllers.push(ctrl);
      const headerTimer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, HEADER_TIMEOUT_MS);
      fetch(target, { method: 'GET', headers, redirect: 'follow', signal: ctrl.signal })
        .then(async function (res) {
          clearTimeout(headerTimer);
          if (done) return;
          const body = await readBodyWithStall(res, IDLE_TIMEOUT_MS, TOTAL_TIMEOUT_MS, SEGMENT_MAX_BYTES);
          const cl = parseInt(res.headers.get('content-length') || '', 10);
          if (!isNaN(cl) && cl >= 0 && body.length !== cl) throw new Error('segment_short_body');
          if (done) return;
          succeed({ status: res.status, headers: res.headers, body: body, url: res.url || target });
        })
        .catch(function (e) {
          clearTimeout(headerTimer);
          failed++;
          lastErr = String((e && e.message) || e || 'fetch_failed');
          if (done) return;
          if (failed >= MAX_ATTEMPTS) failAll();
          else scheduleNext(120);
        });
      scheduleNext(STAGGER_MS);
    }
    launch();
  });
}

// Raw TLS/HTTP/1.1 GET for media segments. Cloudflare's fetch() intermittently stalls
// (headers arrive, body never streams) on some video CDNs; a fresh socket per attempt
// over cloudflare:sockets bypasses fetch's connection pool.
async function rawHttpGetOnce(urlObj, requestHeaders) {
  const isHttps = urlObj.protocol === 'https:';
  const hostname = urlObj.hostname;
  const port = urlObj.port ? parseInt(urlObj.port, 10) : (isHttps ? 443 : 80);
  const path = (urlObj.pathname || '/') + (urlObj.search || '');
  const lower = {};
  for (const k of Object.keys(requestHeaders || {})) lower[k.toLowerCase()] = requestHeaders[k];
  const h = {
    'Host': hostname + (((isHttps && port !== 443) || (!isHttps && port !== 80)) ? ':' + port : ''),
    'User-Agent': lower['user-agent'] || DEFAULT_UA,
    'Accept': lower['accept'] || '*/*',
    'Accept-Encoding': 'identity',
    'Connection': 'close'
  };
  if (lower['range']) h['Range'] = lower['range'];
  let head = 'GET ' + path + ' HTTP/1.1\r\n';
  for (const k of Object.keys(h)) head += k + ': ' + h[k] + '\r\n';
  head += '\r\n';

  const HEADER_TIMEOUT = 5000;
  const IDLE_TIMEOUT = 4000;
  const TOTAL_TIMEOUT = 25000;
  const MAX_BYTES = 24 * 1024 * 1024;

  const socket = connect({ hostname, port }, { secureTransport: isHttps ? 'on' : 'off', allowHalfOpen: true });
  let reader = null;
  let writer = null;
  try {
    writer = socket.writable.getWriter();
    await writer.write(enc.encode(head));
    reader = socket.readable.getReader();
    const started = Date.now();
    let headBuf = new Uint8Array(0);
    let headerEnd = -1;
    let parsed = null;
    const bodyChunks = [];
    let bodyLen = 0;
    let complete = false;
    const headerDeadline = started + HEADER_TIMEOUT;

    const readStep = async (ms) => {
      let timer = null;
      const timeout = new Promise(function (_, reject) {
        timer = setTimeout(function () { reject(new Error('raw_timeout')); }, Math.max(1, ms));
      });
      try {
        return await Promise.race([reader.read(), timeout]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    while (!complete) {
      const nowMs = Date.now();
      if (nowMs - started > TOTAL_TIMEOUT) throw new Error('raw_total_timeout');
      const waitMs = parsed
        ? Math.min(IDLE_TIMEOUT, TOTAL_TIMEOUT - (nowMs - started))
        : Math.min(headerDeadline - nowMs, TOTAL_TIMEOUT);
      if (waitMs <= 0) throw new Error(parsed ? 'raw_idle_timeout' : 'raw_header_timeout');
      let step;
      try {
        step = await readStep(waitMs);
      } catch (e) {
        throw new Error(parsed ? 'raw_idle_timeout' : 'raw_header_timeout');
      }
      if (step.done) break;
      const value = step.value;
      if (!value || !value.length) continue;
      if (headerEnd < 0) {
        const merged = new Uint8Array(headBuf.length + value.length);
        merged.set(headBuf, 0);
        merged.set(value, headBuf.length);
        headBuf = merged;
        headerEnd = findHeaderEnd(headBuf);
        if (headerEnd < 0) {
          if (headBuf.length > 65536) throw new Error('raw_bad_headers');
          continue;
        }
        parsed = parseRawHeaders(bytesToStr(headBuf.subarray(0, headerEnd)));
        if (!parsed.status) throw new Error('raw_bad_response');
        if (parsed.status >= 301 && parsed.status <= 308) break;
        const rest = headBuf.subarray(headerEnd + 4);
        if (rest.length) { bodyChunks.push(rest.slice()); bodyLen += rest.length; }
      } else {
        bodyChunks.push(value);
        bodyLen += value.length;
      }
      if (bodyLen > MAX_BYTES) throw new Error('segment_too_big');
      if (parsed) {
        const clHeader = parsed.headers['content-length'];
        const te = parsed.headers['transfer-encoding'] || '';
        if (clHeader && !/chunked/i.test(te)) {
          const cl = parseInt(clHeader, 10);
          if (!isNaN(cl) && bodyLen >= cl) complete = true;
        }
      }
    }
    if (!parsed) throw new Error('raw_no_headers');
    if (parsed.status >= 301 && parsed.status <= 308) {
      return { status: parsed.status, headers: parsed.headers, body: new Uint8Array(0) };
    }
    let body = concatBytes(bodyChunks);
    const te = parsed.headers['transfer-encoding'] || '';
    if (/chunked/i.test(te)) body = decodeChunked(body);
    const clHeader = parsed.headers['content-length'];
    if (clHeader && !/chunked/i.test(te)) {
      const cl = parseInt(clHeader, 10);
      if (!isNaN(cl) && body.length !== cl) throw new Error('raw_short_body');
    }
    return { status: parsed.status, headers: parsed.headers, body: body };
  } finally {
    try { if (reader) await reader.cancel(); } catch (e) {}
    try { if (writer) await writer.close(); } catch (e) {}
    try { await socket.close(); } catch (e) {}
  }
}

async function fetchSegmentRaw(target, requestHeaders) {
  let current = target;
  for (let redirects = 0; redirects <= 4; redirects++) {
    let res = null;
    let lastErr = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const urlObj = new URL(current);
        if (urlObj.protocol !== 'https:' && urlObj.protocol !== 'http:') throw new Error('bad_protocol');
        res = await rawHttpGetOnce(urlObj, requestHeaders);
        break;
      } catch (e) {
        lastErr = String((e && e.message) || e || 'raw_failed');
        res = null;
      }
    }
    if (!res) throw new Error(lastErr || 'raw_failed');
    if (res.status >= 301 && res.status <= 308 && res.headers.location) {
      current = new URL(res.headers.location, current).href;
      continue;
    }
    const hdrs = new Headers();
    for (const k of Object.keys(res.headers || {})) {
      if (k === 'set-cookie' || k === 'transfer-encoding' || k === 'connection' || k === 'content-encoding' || k === 'content-length') continue;
      try { hdrs.set(k, res.headers[k]); } catch (e) {}
    }
    hdrs.set('content-length', String(res.body.length));
    return { status: res.status, headers: hdrs, body: res.body, url: current };
  }
  throw new Error('raw_too_many_redirects');
}

const rawHostState = new Map();

function shouldTryRawFirst(host) {
  const st = rawHostState.get(host);
  if (!st) return true;
  if (st.fails >= 2 && Date.now() - st.lastFail < 10 * 60 * 1000) return false;
  return true;
}

function noteRawResult(host, ok) {
  const st = rawHostState.get(host) || { fails: 0, lastFail: 0 };
  if (ok) st.fails = 0;
  else { st.fails++; st.lastFail = Date.now(); }
  if (rawHostState.size > 50) rawHostState.clear();
  rawHostState.set(host, st);
}

async function fetchTextWithTimeout(target, options, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms || 8000);
  try {
    const res = await fetch(target, Object.assign({}, options || {}, { signal: ctrl.signal }));
    const text = await res.text();
    return { res, text };
  } finally {
    clearTimeout(timer);
  }
}

async function handleHls(request, url, env) {
  const target = url.searchParams.get('u');
  if (!target || !/^https?:\/\//i.test(target)) return json({ ok: false, error: 'bad_url' }, 400);

  const headers = { 'User-Agent': DEFAULT_UA, 'Accept': '*/*' };
  const range = request.headers.get('Range');
  if (range) headers['Range'] = range;

  const targetIsPlaylist = /\.m3u8(\?|$)/i.test(target);
  // no-transform prevents Cloudflare from Brotli-compressing the playlist:
  // native TV HLS players (LG/webOS, etc.) cannot decode content-encoding: br.
  const common = Object.assign({ 'Cache-Control': 'no-store, no-transform' }, corsHeaders());

  if (targetIsPlaylist) {
    let res, text;
    try {
      const out = await fetchTextWithTimeout(target, { method: 'GET', headers, redirect: 'follow' }, 7000);
      res = out.res;
      text = out.text;
    } catch (e) {
      return json({ ok: false, error: String(e && e.message || e || 'fetch_failed') }, 502);
    }
    const finalUrl = res.url || target;
    const origin = new URL(request.url).origin;
    const token = url.searchParams.get('token') || '';
    const rewritten = rewritePlaylist(text, finalUrl, origin, token);
    return new Response(rewritten, {
      status: res.status,
      headers: Object.assign({ 'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8' }, common)
    });
  }

  let out = null;
  let rawErr = null;
  let host = '';
  try { host = new URL(target).hostname.toLowerCase(); } catch (e) {}
  // Raw sockets only for HDrezka's voidboost CDN, where fetch() stalls most often.
  // Other CDNs (CDNVideoHub) work fine with regular fetch and should not wait on sockets.
  const preferRaw = /(^|\.)stream\.voidboost\.one$/.test(host) && shouldTryRawFirst(host);
  if (preferRaw) {
    try {
      out = await fetchSegmentRaw(target, headers);
      noteRawResult(host, true);
    } catch (eRaw) {
      rawErr = eRaw;
      noteRawResult(host, false);
    }
  }
  if (!out) {
    try {
      out = await fetchSegmentHedged(target, headers);
    } catch (e) {
      if (!preferRaw) {
        try {
          out = await fetchSegmentRaw(target, headers);
        } catch (eRaw2) {
          rawErr = eRaw2;
        }
      }
      if (!out) {
        return json({ ok: false, error: (rawErr ? 'raw:' + String(rawErr.message || rawErr) + ' ' : '') + 'fetch:' + String(e && e.message || e || 'fetch_failed') }, 502);
      }
    }
  }
  const resHeaders = out.headers;
  const contentType = resHeaders.get('content-type') || '';
  const isPlaylist = /mpegurl|m3u8/i.test(contentType);
  if (isPlaylist) {
    const text = new TextDecoder('utf-8').decode(out.body);
    const finalUrl = out.url || target;
    const origin = new URL(request.url).origin;
    const token = url.searchParams.get('token') || '';
    const rewritten = rewritePlaylist(text, finalUrl, origin, token);
    return new Response(rewritten, {
      status: out.status,
      headers: Object.assign({ 'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8' }, common)
    });
  }

  const headersOut = Object.assign({ 'Content-Type': contentType || 'application/octet-stream' }, common);
  headersOut['Content-Length'] = String(out.body.length);
  const cr = resHeaders.get('content-range');
  const ar = resHeaders.get('accept-ranges');
  if (cr) headersOut['Content-Range'] = cr;
  if (ar) headersOut['Accept-Ranges'] = ar;
  else if (out.status === 206 || range) headersOut['Accept-Ranges'] = 'bytes';
  return new Response(out.body, { status: out.status, headers: headersOut });
}

// ---------------------------------------------------------------------------
// Real video resolution probe: read H.264 SPS from the first HLS segment
// ---------------------------------------------------------------------------

function resolutionQuality(width, height) {
  let q = parseInt(height, 10) || 0;
  const w = parseInt(width, 10) || 0;
  if (w) {
    let wq = 0;
    if (w >= 3800) wq = 2160;
    else if (w >= 2500) wq = 1440;
    else if (w >= 1900) wq = 1080;
    else if (w >= 1200) wq = 720;
    else if (w >= 850) wq = 480;
    else if (w >= 640) wq = 360;
    if (wq > q) q = wq;
  }
  return q;
}

function unescapeRbsp(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i++) {
    if (i + 2 < bytes.length && bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 3) {
      out.push(0, 0);
      i += 2;
    } else out.push(bytes[i]);
  }
  return new Uint8Array(out);
}

function parseH264Sps(nal) {
  const rbsp = unescapeRbsp(nal.subarray(1));
  const b = rbsp;
  let pos = 0;
  const readBit = () => {
    const v = (b[pos >> 3] >> (7 - (pos & 7))) & 1;
    pos++;
    return v;
  };
  const readBits = (n) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | readBit(); return v; };
  const readUE = () => {
    let zeros = 0;
    while (pos < b.length * 8 && readBit() === 0) { zeros++; if (zeros > 31) return 0; }
    let val = 0;
    for (let i = 0; i < zeros; i++) val = (val << 1) | readBit();
    return ((1 << zeros) - 1) + val;
  };
  const readSE = () => { const u = readUE(); return (u & 1) ? ((u + 1) >> 1) : -(u >> 1); };
  const skipScalingList = (size) => {
    let last = 8, next = 8;
    for (let j = 0; j < size; j++) {
      if (next !== 0) { const delta = readSE(); next = (last + delta + 256) % 256; }
      last = next === 0 ? last : next;
    }
  };
  const profileIdc = readBits(8);
  readBits(8);
  readBits(8);
  readUE();
  let chromaFormatIdc = 1;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profileIdc)) {
    chromaFormatIdc = readUE();
    if (chromaFormatIdc === 3) readBit();
    readUE();
    readUE();
    readBit();
    if (readBit()) {
      const count = chromaFormatIdc !== 3 ? 8 : 12;
      for (let i = 0; i < count; i++) if (readBit()) skipScalingList(i < 6 ? 16 : 64);
    }
  }
  readUE();
  const pocType = readUE();
  if (pocType === 0) readUE();
  else if (pocType === 1) {
    readBit(); readSE(); readSE();
    const n = readUE();
    for (let j = 0; j < n; j++) readSE();
  }
  readUE();
  readBit();
  const widthMbs = readUE() + 1;
  const heightMapUnits = readUE() + 1;
  const frameMbsOnly = readBit();
  if (!frameMbsOnly) readBit();
  readBit();
  let cropLeft = 0, cropRight = 0, cropTop = 0, cropBottom = 0;
  if (readBit()) { cropLeft = readUE(); cropRight = readUE(); cropTop = readUE(); cropBottom = readUE(); }
  let subWidthC = 1, subHeightC = 1;
  if (chromaFormatIdc === 1) { subWidthC = 2; subHeightC = 2; }
  else if (chromaFormatIdc === 2) { subWidthC = 2; subHeightC = 1; }
  const cropUnitX = chromaFormatIdc === 0 ? 1 : subWidthC;
  const cropUnitY = (chromaFormatIdc === 0 ? 1 : subHeightC) * (2 - frameMbsOnly);
  return {
    width: widthMbs * 16 - cropUnitX * (cropLeft + cropRight),
    height: (2 - frameMbsOnly) * heightMapUnits * 16 - cropUnitY * (cropTop + cropBottom)
  };
}

function parseTsVideoResolution(bytes) {
  for (let i = 0; i + 4 < bytes.length; i++) {
    let sc = 0;
    if (bytes[i] === 0 && bytes[i + 1] === 0) {
      if (bytes[i + 2] === 1) sc = 3;
      else if (bytes[i + 2] === 0 && bytes[i + 3] === 1) sc = 4;
    }
    if (!sc) continue;
    const start = i + sc;
    if ((bytes[start] & 0x1f) !== 7) { i = start; continue; }
    let end = start + 1;
    while (end + 3 < bytes.length) {
      if (bytes[end] === 0 && bytes[end + 1] === 0 &&
          (bytes[end + 2] === 1 || (bytes[end + 2] === 0 && bytes[end + 3] === 1))) break;
      end++;
    }
    try {
      const res = parseH264Sps(bytes.subarray(start, end));
      if (res.width > 0 && res.height > 0 && res.width < 10000 && res.height < 10000) return res;
    } catch (e) {}
    i = start;
  }
  return null;
}

async function readFirstBytes(res, limit) {
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.subarray(0, limit);
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (total < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  try { await reader.cancel(); } catch (e) {}
  const out = new Uint8Array(Math.min(total, limit));
  let off = 0;
  for (const c of chunks) {
    if (off >= out.length) break;
    const piece = c.length > out.length - off ? c.subarray(0, out.length - off) : c;
    out.set(piece, off);
    off += piece.length;
  }
  return out;
}

async function handleProbe(url) {
  return Promise.race([
    handleProbeInner(url),
    new Promise(function (resolve) {
      setTimeout(function () { resolve(json({ ok: false, error: 'probe_timeout' }, 502)); }, 5000);
    })
  ]);
}

async function handleProbeInner(url) {
  const target = url.searchParams.get('u');
  if (!target || !/^https?:\/\//i.test(target)) return json({ ok: false, error: 'bad_url' }, 400);
  try {
    let plUrl = target;
    let text = '';
    for (let depth = 0; depth < 3; depth++) {
      const r = await fetch(plUrl, { headers: { 'User-Agent': DEFAULT_UA, 'Accept': '*/*' }, redirect: 'follow' });
      if (!r.ok) return json({ ok: false, error: 'http_' + r.status }, 502);
      const finalUrl = r.url || plUrl;
      text = await r.text();
      if (/#EXT-X-STREAM-INF/i.test(text)) {
        const lines = text.split(/\r?\n/);
        let next = '';
        for (let i = 0; i < lines.length && !next; i++) {
          if (!/^#EXT-X-STREAM-INF/i.test(lines[i].trim())) continue;
          for (let j = i + 1; j < lines.length; j++) {
            const t = lines[j].trim();
            if (!t || t.charAt(0) === '#') continue;
            next = new URL(t, finalUrl).href;
            break;
          }
        }
        if (!next) break;
        plUrl = next;
        continue;
      }
      plUrl = finalUrl;
      break;
    }
    const lines = text.split(/\r?\n/);
    let segLine = '';
    for (const l of lines) {
      const t = l.trim();
      if (t && t.charAt(0) !== '#') { segLine = t; break; }
    }
    if (!segLine) return json({ ok: false, error: 'no_segment' }, 502);
    const segUrl = new URL(segLine, plUrl).href;
    const sr = await fetch(segUrl, {
      headers: { 'User-Agent': DEFAULT_UA, 'Accept': '*/*', 'Range': 'bytes=0-32767' },
      redirect: 'follow'
    });
    if (!sr.ok && sr.status !== 206) return json({ ok: false, error: 'seg_http_' + sr.status }, 502);
    const buf = await readFirstBytes(sr, 32768);
    const dim = parseTsVideoResolution(buf);
    if (!dim) return json({ ok: false, error: 'no_sps' }, 502);
    const quality = resolutionQuality(dim.width, dim.height);
    if (!quality) return json({ ok: false, error: 'bad_resolution' }, 502);
    return json({ ok: true, width: dim.width, height: dim.height, quality: quality });
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e || 'probe_failed') }, 502);
  }
}

// ---------------------------------------------------------------------------
// Cross-device sync for the SourceHub plugin (voice memory + progress backups).
// Stored in a KV namespace (binding SOURCEHUB_SYNC), keyed by a hashed sync id.
// ---------------------------------------------------------------------------

function sanitizeSyncId(id) {
  return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function mergeByField(current, incoming, field, cap) {
  const out = Object.assign({}, current && typeof current === 'object' ? current : {});
  if (incoming && typeof incoming === 'object') {
    for (const k of Object.keys(incoming)) {
      const nv = incoming[k];
      if (!nv || typeof nv !== 'object') continue;
      const ov = out[k];
      if (!ov || (Number(nv[field]) || 0) >= (Number(ov[field]) || 0)) out[k] = nv;
    }
  }
  const keys = Object.keys(out);
  if (keys.length > cap) {
    keys.sort(function (a, b) { return (Number(out[a][field]) || 0) - (Number(out[b][field]) || 0); });
    for (const k of keys.slice(0, keys.length - cap)) delete out[k];
  }
  return out;
}

function emptySyncState() {
  return { voices: {}, progress: {}, lastProvider: '', lastProviderTs: 0 };
}

async function handleSyncGet(url, env) {
  const id = sanitizeSyncId(url.searchParams.get('id'));
  if (id.length < 6) return json({ ok: false, error: 'bad_sync_id' }, 400);
  if (!env || !env.SOURCEHUB_SYNC) return json({ ok: false, error: 'sync_unavailable' }, 501);
  let state = null;
  try { state = await env.SOURCEHUB_SYNC.get('sync:' + id, 'json'); } catch (e) { state = null; }
  return json({ ok: true, state: state || emptySyncState() });
}

async function handleSyncPost(request, url, env) {
  const id = sanitizeSyncId(url.searchParams.get('id'));
  if (id.length < 6) return json({ ok: false, error: 'bad_sync_id' }, 400);
  if (!env || !env.SOURCEHUB_SYNC) return json({ ok: false, error: 'sync_unavailable' }, 501);
  let incoming = null;
  try { incoming = await request.json(); } catch (e) { return json({ ok: false, error: 'bad_json' }, 400); }
  if (!incoming || typeof incoming !== 'object') return json({ ok: false, error: 'bad_body' }, 400);
  let cur = null;
  try { cur = await env.SOURCEHUB_SYNC.get('sync:' + id, 'json'); } catch (e) { cur = null; }
  cur = cur && typeof cur === 'object' ? cur : emptySyncState();
  const voices = mergeByField(cur.voices, incoming.voices, 'ts', 500);
  const progress = mergeByField(cur.progress, incoming.progress, 'updated', 800);
  let lastProvider = cur.lastProvider || '';
  let lastProviderTs = Number(cur.lastProviderTs) || 0;
  if (incoming.lastProvider && Number(incoming.lastProviderTs || 0) >= lastProviderTs) {
    lastProvider = String(incoming.lastProvider);
    lastProviderTs = Number(incoming.lastProviderTs || 0);
  }
  const state = { voices: voices, progress: progress, lastProvider: lastProvider, lastProviderTs: lastProviderTs, updated: Date.now() };
  try {
    await env.SOURCEHUB_SYNC.put('sync:' + id, JSON.stringify(state), { expirationTtl: 60 * 60 * 24 * 180 });
  } catch (e) {
    return json({ ok: false, error: 'sync_store_failed' }, 502);
  }
  return json({ ok: true, state: state });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (url.pathname === '/health') {
      return json({ ok: true, service: 'sourcehub-proxy', version: 11, sync: !!(env && env.SOURCEHUB_SYNC) });
    }
    if (url.pathname === '/proxy' && request.method === 'POST') {
      if (!checkToken(request, url, env)) return json({ ok: false, error: 'proxy_token' }, 403);
      return handleProxy(request, url, env);
    }
    if (/^\/hls(?:\.[a-z0-9]+)?$/i.test(url.pathname)) {
      if (!checkToken(request, url, env)) return json({ ok: false, error: 'proxy_token' }, 403);
      return handleHls(request, url, env);
    }
    if (url.pathname === '/probe') {
      if (!checkToken(request, url, env)) return json({ ok: false, error: 'proxy_token' }, 403);
      return handleProbe(url);
    }
    if (url.pathname === '/sync') {
      if (!checkToken(request, url, env)) return json({ ok: false, error: 'proxy_token' }, 403);
      if (request.method === 'GET') return handleSyncGet(url, env);
      if (request.method === 'POST') return handleSyncPost(request, url, env);
      return json({ ok: false, error: 'method_not_allowed' }, 405);
    }
    return json({ ok: false, error: 'not_found' }, 404);
  }
};
