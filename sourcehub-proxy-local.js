#!/usr/bin/env node
/**
 * SourceHub local proxy server (PC / mini-server in the same Wi-Fi as the TV).
 *
 * Run:   node sourcehub-proxy-local.js
 * Optional env: PORT=8787 PROXY_TOKEN=secret node sourcehub-proxy-local.js
 *
 * Then set the proxy URL in the plugin settings to http://<PC-LAN-IP>:8787
 * (the script prints LAN URLs on start).
 *
 * Endpoints match sourcehub-proxy-worker.js:
 *   GET  /health
 *   POST /proxy   { url, method, headers, body } -> { ok, status, headers, setCookie, body }
 *   GET  /hls?u=<encoded url>
 */

'use strict';

const http = require('http');
const os = require('os');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
const PORT = parseInt(process.env.PORT || '8787', 10);
const TOKEN = String(process.env.PROXY_TOKEN || '');

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Proxy-Token, Range',
    'Access-Control-Max-Age': '86400'
  };
}

function sendJson(res, data, status) {
  const body = JSON.stringify(data);
  res.writeHead(status || 200, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  }, corsHeaders()));
  res.end(body);
}

function checkToken(req, url) {
  if (!TOKEN) return true;
  const got = req.headers['x-proxy-token'] || url.searchParams.get('token') || '';
  return String(got) === TOKEN;
}

function cleanHeaders(input) {
  const out = {};
  if (input && typeof input === 'object') {
    for (const key of Object.keys(input)) {
      if (input[key] === undefined || input[key] === null) continue;
      out[key] = String(input[key]);
    }
  }
  if (!out['User-Agent'] && !out['user-agent']) out['User-Agent'] = DEFAULT_UA;
  if (!out['Accept'] && !out['accept']) out['Accept'] = '*/*';
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 2 * 1024 * 1024) { reject(new Error('body_too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleProxy(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (e) {
    return sendJson(res, { ok: false, error: 'bad_json' }, 400);
  }
  if (!payload || typeof payload.url !== 'string' || !/^https?:\/\//i.test(payload.url)) {
    return sendJson(res, { ok: false, error: 'bad_url' }, 400);
  }
  const method = String(payload.method || 'GET').toUpperCase();
  const headers = cleanHeaders(payload.headers);
  const init = { method, headers, redirect: 'follow' };
  if (payload.body !== undefined && payload.body !== null && method !== 'GET' && method !== 'HEAD') {
    init.body = String(payload.body);
  }
  let r;
  try {
    r = await fetch(payload.url, init);
  } catch (e) {
    return sendJson(res, { ok: false, error: String(e && e.message || e || 'fetch_failed') }, 502);
  }
  const outHeaders = {};
  r.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
    outHeaders[key.toLowerCase()] = value;
  });
  let setCookie = [];
  try {
    if (typeof r.headers.getSetCookie === 'function') setCookie = r.headers.getSetCookie();
    else {
      const sc = r.headers.get('set-cookie');
      if (sc) setCookie = [sc];
    }
  } catch (e) { setCookie = []; }
  const body = await r.text();
  sendJson(res, { ok: true, status: r.status, headers: outHeaders, setCookie, body });
}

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
      line = line.replace(/URI="([^"]+)"/g, (m, uri) => {
        try { return 'URI="' + proxyStreamUrl(origin, new URL(uri, baseUrl).href, token) + '"'; }
        catch (e) { return m; }
      });
      out.push(line);
      continue;
    }
    try { out.push(proxyStreamUrl(origin, new URL(trimmed, baseUrl).href, token)); }
    catch (e) { out.push(line); }
  }
  return out.join('\n');
}

async function handleHls(req, res, url) {
  const target = url.searchParams.get('u');
  if (!target || !/^https?:\/\//i.test(target)) return sendJson(res, { ok: false, error: 'bad_url' }, 400);
  const headers = { 'User-Agent': DEFAULT_UA, 'Accept': '*/*' };
  if (req.headers['range']) headers['Range'] = req.headers['range'];
  let r;
  try {
    r = await fetch(target, { method: 'GET', headers, redirect: 'follow' });
  } catch (e) {
    return sendJson(res, { ok: false, error: String(e && e.message || e || 'fetch_failed') }, 502);
  }
  const finalUrl = r.url || target;
  const contentType = r.headers.get('content-type') || '';
  const isPlaylist = /mpegurl|m3u8/i.test(contentType) || /\.m3u8(\?|$)/i.test(target);
  const common = Object.assign({ 'Cache-Control': 'no-store' }, corsHeaders());
  const origin = 'http://' + (req.headers.host || ('localhost:' + PORT));
  const token = url.searchParams.get('token') || '';
  if (isPlaylist) {
    const text = await r.text();
    const rewritten = rewritePlaylist(text, finalUrl, origin, token);
    const body = Buffer.from(rewritten, 'utf8');
    res.writeHead(r.status, Object.assign({
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Content-Length': body.length
    }, common));
    res.end(body);
    return;
  }
  const buf = Buffer.from(await r.arrayBuffer());
  const headersOut = Object.assign({ 'Content-Type': contentType || 'application/octet-stream' }, common);
  if (r.headers.get('content-range')) headersOut['Content-Range'] = r.headers.get('content-range');
  if (r.headers.get('accept-ranges')) headersOut['Accept-Ranges'] = r.headers.get('accept-ranges');
  res.writeHead(r.status, Object.assign({ 'Content-Length': buf.length }, headersOut));
  res.end(buf);
}

function lanUrls() {
  const urls = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const item of ifaces[name] || []) {
      if (item.family === 'IPv4' && !item.internal) urls.push('http://' + item.address + ':' + PORT);
    }
  }
  return urls;
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost:' + PORT); }
  catch (e) { return sendJson(res, { ok: false, error: 'bad_url' }, 400); }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }
  if (url.pathname === '/health') return sendJson(res, { ok: true, service: 'sourcehub-proxy', version: 1 });
  if (url.pathname === '/proxy' && req.method === 'POST') {
    if (!checkToken(req, url)) return sendJson(res, { ok: false, error: 'proxy_token' }, 403);
    handleProxy(req, res);
    return;
  }
  if (/^\/hls(?:\.[a-z0-9]+)?$/i.test(url.pathname)) {
    if (!checkToken(req, url)) return sendJson(res, { ok: false, error: 'proxy_token' }, 403);
    handleHls(req, res, url);
    return;
  }
  sendJson(res, { ok: false, error: 'not_found' }, 404);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('SourceHub прокси запущен на порту ' + PORT + '.');
  console.log('Скопируйте один из адресов ниже в Lampa: Настройки -> SourceHub 1080+ -> Прокси.');
  console.log('Окно не закрывайте, пока смотрите HDrezka/CDNVideoHub.');
  const urls = lanUrls();
  if (urls.length) {
    console.log('Адреса для вставки в поле Прокси:');
    urls.forEach((u) => console.log('  ' + u));
  } else {
    console.log('Не удалось определить LAN-адрес. Используйте http://<IP-этого-ПК>:' + PORT);
  }
  if (TOKEN) console.log('Включён PROXY_TOKEN: впишите тот же токен в поле Токен прокси в настройках плагина.');
});
