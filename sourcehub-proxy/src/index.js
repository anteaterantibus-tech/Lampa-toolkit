import { connect } from 'cloudflare:sockets';

/**
 * SourceHub proxy for Cloudflare Workers.
 *
 * Endpoints:
 *   GET  /health
 *   POST /proxy   { url, method, headers, body } -> { ok, status, headers, setCookie, body }
 *   GET  /hls?u=<encoded url>  (HLS playlists/segments proxy with playlist rewriting)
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

function proxyStreamUrl(origin, target, token) {
  let u = origin + '/hls?u=' + encodeURIComponent(target);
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

async function handleHls(request, url, env) {
  const target = url.searchParams.get('u');
  if (!target || !/^https?:\/\//i.test(target)) return json({ ok: false, error: 'bad_url' }, 400);

  const headers = { 'User-Agent': DEFAULT_UA, 'Accept': '*/*' };
  const range = request.headers.get('Range');
  if (range) headers['Range'] = range;

  let res;
  try {
    res = await fetch(target, { method: 'GET', headers, redirect: 'follow' });
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e || 'fetch_failed') }, 502);
  }

  const finalUrl = res.url || target;
  const contentType = res.headers.get('content-type') || '';
  const isPlaylist = /mpegurl|m3u8/i.test(contentType) || /\.m3u8(\?|$)/i.test(target);
  const common = Object.assign({ 'Cache-Control': 'no-store' }, corsHeaders());

  if (isPlaylist) {
    const text = await res.text();
    const origin = new URL(request.url).origin;
    const token = url.searchParams.get('token') || '';
    const rewritten = rewritePlaylist(text, finalUrl, origin, token);
    return new Response(rewritten, {
      status: res.status,
      headers: Object.assign({ 'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8' }, common)
    });
  }

  const headersOut = Object.assign({ 'Content-Type': contentType || 'application/octet-stream' }, common);
  const cr = res.headers.get('content-range');
  const ar = res.headers.get('accept-ranges');
  if (cr) headersOut['Content-Range'] = cr;
  if (ar) headersOut['Accept-Ranges'] = ar;
  // Stream the segment body straight through instead of buffering it in the Worker.
  return new Response(res.body, { status: res.status, headers: headersOut });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (url.pathname === '/health') {
      return json({ ok: true, service: 'sourcehub-proxy', version: 2 });
    }
    if (url.pathname === '/proxy' && request.method === 'POST') {
      if (!checkToken(request, url, env)) return json({ ok: false, error: 'proxy_token' }, 403);
      return handleProxy(request, url, env);
    }
    if (url.pathname === '/hls' || url.pathname === '/hls.m3u8') {
      if (!checkToken(request, url, env)) return json({ ok: false, error: 'proxy_token' }, 403);
      return handleHls(request, url, env);
    }
    return json({ ok: false, error: 'not_found' }, 404);
  }
};
