/**
 * SourceHub proxy for Cloudflare Workers.
 *
 * Deploy: Cloudflare Dashboard -> Workers & Pages -> Create Worker -> paste this file -> Deploy.
 * Optional: add an environment variable PROXY_TOKEN and set the same token in the Lampa plugin settings.
 *
 * Endpoints:
 *   GET  /health
 *   POST /proxy   { url, method, headers, body } -> { ok, status, headers, setCookie, body }
 *   GET  /hls?u=<encoded url>  (proxies HLS playlists/segments and rewrites playlist URLs)
 *
 * The plugin uses /proxy for source APIs and /hls for HLS streams that do not send CORS headers.
 */

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';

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
  const init = { method, headers, redirect: 'follow' };
  if (payload.body !== undefined && payload.body !== null && method !== 'GET' && method !== 'HEAD') {
    init.body = String(payload.body);
  }

  let res;
  try {
    res = await fetch(payload.url, init);
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e || 'fetch_failed') }, 502);
  }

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

  let body = '';
  try {
    body = await res.text();
  } catch (e) {
    body = '';
  }

  return json({
    ok: true,
    status: res.status,
    headers: outHeaders,
    setCookie,
    body
  });
}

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
    if (!trimmed) {
      out.push(line);
      continue;
    }
    if (trimmed.charAt(0) === '#') {
      // URI="..." inside EXT-X-MEDIA / EXT-X-KEY / EXT-X-I-FRAME-STREAM-INF / etc.
      line = line.replace(/URI="([^"]+)"/g, function (m, uri) {
        try {
          const abs = new URL(uri, baseUrl).href;
          return 'URI="' + proxyStreamUrl(origin, abs, token) + '"';
        } catch (e) {
          return m;
        }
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

  const headers = {
    'User-Agent': DEFAULT_UA,
    'Accept': '*/*'
  };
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
  const common = Object.assign({
    'Cache-Control': 'no-store'
  }, corsHeaders());

  if (isPlaylist) {
    const text = await res.text();
    const origin = new URL(request.url).origin;
    const token = url.searchParams.get('token') || '';
    const rewritten = rewritePlaylist(text, finalUrl, origin, token);
    return new Response(rewritten, {
      status: res.status,
      headers: Object.assign({
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8'
      }, common)
    });
  }

  const body = await res.arrayBuffer();
  const headersOut = Object.assign({
    'Content-Type': contentType || 'application/octet-stream'
  }, common);
  const cr = res.headers.get('content-range');
  const ar = res.headers.get('accept-ranges');
  if (cr) headersOut['Content-Range'] = cr;
  if (ar) headersOut['Accept-Ranges'] = ar;
  return new Response(body, { status: res.status, headers: headersOut });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (url.pathname === '/health') {
      return json({ ok: true, service: 'sourcehub-proxy', version: 1 });
    }
    if (url.pathname === '/proxy' && request.method === 'POST') {
      if (!checkToken(request, url, env)) return json({ ok: false, error: 'proxy_token' }, 403);
      return handleProxy(request, url, env);
    }
    if (url.pathname === '/hls') {
      if (!checkToken(request, url, env)) return json({ ok: false, error: 'proxy_token' }, 403);
      return handleHls(request, url, env);
    }
    return json({ ok: false, error: 'not_found' }, 404);
  }
};
