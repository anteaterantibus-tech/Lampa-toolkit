/*!
 * Фильмоскоп for Lampa
 * Free sources with 1080p+ quality, own proxy layer, health check and diagnostics.
 * Version 1.0.0
 */
(function (global) {
  'use strict';

  var VERSION = '1.0.0';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
  var REZKA_DEFAULT_MIRROR = 'https://rezka.fi';
  var REZKA_VOID_HOST = 'https://b1.loftfilm3.link/';

  // =========================================================================
  // Small helpers
  // =========================================================================

  function extend(target) {
    target = target || {};
    for (var i = 1; i < arguments.length; i++) {
      var src = arguments[i];
      if (!src) continue;
      for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = src[k];
    }
    return target;
  }

  function trim(s) { return String(s === null || s === undefined ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function stripTags(s) { return String(s || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, ''); }
  function decodeEntities(s) {
    return String(s || '')
      .replace(/&#x([0-9a-f]+);/gi, function (m, h) { try { return String.fromCharCode(parseInt(h, 16)); } catch (e) { return m; } })
      .replace(/&#(\d+);/g, function (m, d) { try { return String.fromCharCode(parseInt(d, 10)); } catch (e) { return m; } })
      .replace(/&nbsp;/gi, ' ').replace(/&quot;/gi, '"').replace(/&#039;/gi, "'").replace(/&apos;/gi, "'")
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');
  }
  function decodePlain(s) { return decodeEntities(stripTags(String(s || ''))); }
  function normTitle(s) {
    return decodePlain(s).toLowerCase().replace(/ё/g, 'е').replace(/э/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
  }
  function cleanTitle(s) {
    s = String(s || '');
    s = s.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/[«»"]/g, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    return s || String(s);
  }
  function containsTitle(a, b) {
    var x = normTitle(a), y = normTitle(b);
    if (!x || !y) return false;
    return x === y || x.indexOf(y) !== -1 || y.indexOf(x) !== -1;
  }
  function equalTitle(a, b) {
    var x = normTitle(a), y = normTitle(b);
    return !!x && x === y;
  }
  function parseIntSafe(v, def) { var n = parseInt(v, 10); return isNaN(n) ? def : n; }
  function plural(n, forms) {
    var n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return forms[0];
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
    return forms[2];
  }
  function boolVal(v, def) {
    if (v === undefined || v === null || v === '') return def;
    if (v === true || v === 1 || v === '1' || v === 'true') return true;
    if (v === false || v === 0 || v === '0' || v === 'false') return false;
    return !!v;
  }
  function stripSlashes(s) { return String(s || '').replace(/&amp;/g, '&'); }
  function now() { return Date.now(); }

  function parseJson(text, def) {
    if (text && typeof text === 'object') return text;
    try { return JSON.parse(text); } catch (e) { return def; }
  }

  function parseQuality(label) {
    var m = String(label || '').match(/(\d{3,4})\s*p/i);
    if (m) return parseInt(m[1], 10);
    m = String(label || '').match(/(\d+)\s*[kK]/);
    if (m) {
      var k = parseInt(m[1], 10);
      if (k === 2) return 1440;
      if (k >= 4) return 2160;
      return k * 1000;
    }
    return 0;
  }
  function qualityName(q) {
    if (!q) return '';
    if (q >= 2160) return '4K';
    if (q >= 1440) return '1440p';
    if (q >= 1080) return '1080p';
    if (q >= 720) return '720p';
    if (q >= 480) return '480p';
    if (q >= 360) return '360p';
    return q + 'p';
  }
  function normalizeQualityLabel(q) {
    if (q >= 2160) return '4K';
    if (q >= 1440) return '1440p';
    if (q >= 1080) return '1080p';
    if (q >= 720) return '720p';
    if (q >= 480) return '480p';
    if (q >= 360) return '360p';
    return q + 'p';
  }
  function resolutionQuality(width, height) {
    var w = parseInt(width, 10) || 0;
    var h = parseInt(height, 10) || 0;
    var q = h;
    if (w) {
      var wq = 0;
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
  function buildQualityMap(items, minQuality) {
    // items: [{quality:Number, file:String, label:String?}]
    var seen = {};
    var list = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || !it.file) continue;
      var q = parseInt(it.quality, 10) || parseQuality(it.label);
      if (!q || q < minQuality) continue;
      if (!/^https?:\/\//i.test(it.file) && !/^\/\//.test(it.file)) continue;
      var label = normalizeQualityLabel(q);
      if (!seen[label]) { seen[label] = true; list.push({ label: label, quality: q, file: it.file }); }
    }
    list.sort(function (a, b) { return b.quality - a.quality; });
    if (!list.length) return null;
    var map = {};
    for (var j = 0; j < list.length; j++) map[list[j].label] = list[j].file;
    // Prefer the lowest quality >= minQuality (or 1080p when no limit is set);
    // if everything is lower, take the best available.
    var target = minQuality > 0 ? minQuality : 1080;
    var defaultItem = null;
    for (var dj = list.length - 1; dj >= 0; dj--) {
      if (list[dj].quality >= target) { defaultItem = list[dj]; break; }
    }
    if (!defaultItem) defaultItem = list[0];
    return { map: map, url: defaultItem.file, max: list[0].quality, defaultLabel: defaultItem.label };
  }

  function Err(code, message) {
    return { code: code || 'error', message: message || String(code || 'Ошибка'), isError: true };
  }
  function isErr(e) { return !!(e && e.isError); }
  function errorText(e) {
    if (!e) return 'Неизвестная ошибка';
    if (typeof e === 'string') return e;
    return e.message || e.code || String(e);
  }

  function friendlyHttpError(err, status) {
    if (status === 0 || status === undefined || status === null) {
      if (err && /timeout/i.test(String(err))) return Err('timeout', 'Источник не ответил вовремя');
      return Err('network', 'Нет соединения с источником или прокси');
    }
    if (status === 401) return Err('http_401', 'Требуется авторизация (401)');
    if (status === 402 || status === 451) return Err('http_' + status, 'Доступ ограничен (код ' + status + ')');
    if (status === 403) return Err('http_403', 'Доступ запрещён (403)');
    if (status === 404) return Err('http_404', 'Не найдено (404)');
    if (status === 429) return Err('http_429', 'Слишком много запросов (429)');
    if (status >= 500) return Err('http_' + status, 'Сервер источника временно недоступен (код ' + status + ')');
    return Err('http_' + status, 'Ошибка HTTP ' + status);
  }

  // =========================================================================
  // HTTP layer (XHR in Lampa / fetch in Node tests)
  // =========================================================================

  function headersFromFetch(h) {
    var out = {};
    try { h.forEach(function (value, key) { out[String(key).toLowerCase()] = value; }); } catch (e) {}
    return out;
  }

  function setCookieFromFetch(h) {
    try {
      if (typeof h.getSetCookie === 'function') return h.getSetCookie();
      var sc = h.get('set-cookie');
      return sc ? [sc] : [];
    } catch (e) { return []; }
  }

  function rawTransport(method, url, headers, body, timeout, withCredentials, cb) {
    var done = false;
    function finish(err, res) {
      if (done) return;
      done = true;
      try { cb(err, res); } catch (e) {
        try { console.error('SourceHub request callback error:', e); } catch (ignored) {}
      }
    }
    if (typeof XMLHttpRequest !== 'undefined') {
      var xhr = new XMLHttpRequest();
      try { xhr.open(method, url, true); } catch (e) { return finish(e); }
      xhr.timeout = timeout || 20000;
      if (withCredentials) xhr.withCredentials = true;
      for (var k in headers) {
        if (!Object.prototype.hasOwnProperty.call(headers, k)) continue;
        if (headers[k] === undefined || headers[k] === null) continue;
        try { xhr.setRequestHeader(k, String(headers[k])); } catch (e) {}
      }
      xhr.onload = function () {
        var setCookie = [];
        var raw = '';
        try { raw = xhr.getAllResponseHeaders() || ''; } catch (e) {}
        raw.split(/\r?\n/).forEach(function (line) {
          var p = line.indexOf(':');
          if (p > 0 && trim(line.slice(0, p)).toLowerCase() === 'set-cookie') setCookie.push(trim(line.slice(p + 1)));
        });
        finish(null, { status: xhr.status, text: xhr.responseText || '', headers: parseHeaderBlock(raw), setCookie: setCookie });
      };
      xhr.onerror = function () { finish(new Error('network_error')); };
      xhr.ontimeout = function () { finish(new Error('timeout')); };
      xhr.onabort = function () { finish(new Error('aborted')); };
      try { xhr.send(body === undefined ? null : body); } catch (e) { finish(e); }
      return;
    }
    // Node 18+ fallback (used by tests / local tools)
    if (typeof fetch === 'undefined') return finish(new Error('fetch_unavailable'));
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { try { if (ctrl) ctrl.abort(); } catch (e) {} }, timeout || 20000);
    var headersCopy = {};
    for (var hk in headers) if (Object.prototype.hasOwnProperty.call(headers, hk)) headersCopy[hk] = headers[hk];
    var init = { method: method, headers: headersCopy, redirect: 'follow' };
    if (ctrl) init.signal = ctrl.signal;
    if (body !== undefined && body !== null && method !== 'GET' && method !== 'HEAD') init.body = body;
    fetch(url, init).then(function (r) {
      return r.text().then(function (t) {
        clearTimeout(timer);
        finish(null, { status: r.status, text: t, headers: headersFromFetch(r.headers), setCookie: setCookieFromFetch(r.headers) });
      });
    }).catch(function (e) {
      clearTimeout(timer);
      finish(e);
    });
  }

  function rawBinaryTransport(url, headers, timeout, cb) {
    var done = false;
    function finish(err, res) {
      if (done) return;
      done = true;
      try { cb(err, res); } catch (e) {
        try { console.error('SourceHub binary callback error:', e); } catch (ignored) {}
      }
    }
    if (typeof XMLHttpRequest !== 'undefined') {
      var xhr = new XMLHttpRequest();
      try {
        xhr.open('GET', url, true);
        xhr.responseType = 'arraybuffer';
      } catch (e) { return finish(e); }
      xhr.timeout = timeout || 15000;
      for (var k in headers) {
        if (!Object.prototype.hasOwnProperty.call(headers, k)) continue;
        if (headers[k] === undefined || headers[k] === null) continue;
        try { xhr.setRequestHeader(k, String(headers[k])); } catch (e) {}
      }
      xhr.onload = function () {
        var data;
        try { data = new Uint8Array(xhr.response || new ArrayBuffer(0)); } catch (e) { return finish(e); }
        finish(null, { status: xhr.status, data: data, headers: parseHeaderBlock(xhr.getAllResponseHeaders() || '') });
      };
      xhr.onerror = function () { finish(new Error('network_error')); };
      xhr.ontimeout = function () { finish(new Error('timeout')); };
      xhr.onabort = function () { finish(new Error('aborted')); };
      try { xhr.send(); } catch (e) { finish(e); }
      return;
    }
    if (typeof fetch === 'undefined') return finish(new Error('fetch_unavailable'));
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { try { if (ctrl) ctrl.abort(); } catch (e) {} }, timeout || 15000);
    var headersCopy = {};
    for (var hk in headers) if (Object.prototype.hasOwnProperty.call(headers, hk)) headersCopy[hk] = headers[hk];
    var init = { method: 'GET', headers: headersCopy, redirect: 'follow' };
    if (ctrl) init.signal = ctrl.signal;
    fetch(url, init).then(function (r) {
      return r.arrayBuffer().then(function (buf) {
        clearTimeout(timer);
        finish(null, { status: r.status, data: new Uint8Array(buf), headers: headersFromFetch(r.headers) });
      });
    }).catch(function (e) {
      clearTimeout(timer);
      finish(e);
    });
  }

  // --- H.264 SPS parsing: real video resolution from the first HLS segment ---

  function unescapeRbsp(bytes) {
    var out = [];
    for (var i = 0; i < bytes.length; i++) {
      if (i + 2 < bytes.length && bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 3) {
        out.push(0, 0);
        i += 2;
      } else {
        out.push(bytes[i]);
      }
    }
    return new Uint8Array(out);
  }
  function SpsBitReader(bytes) { this.b = bytes; this.pos = 0; }
  SpsBitReader.prototype.readBit = function () {
    var v = (this.b[this.pos >> 3] >> (7 - (this.pos & 7))) & 1;
    this.pos++;
    return v;
  };
  SpsBitReader.prototype.readBits = function (n) {
    var v = 0;
    for (var i = 0; i < n; i++) v = (v << 1) | this.readBit();
    return v;
  };
  SpsBitReader.prototype.readUE = function () {
    var zeros = 0;
    while (this.pos < this.b.length * 8 && this.readBit() === 0) {
      zeros++;
      if (zeros > 31) return 0;
    }
    var val = 0;
    for (var i = 0; i < zeros; i++) val = (val << 1) | this.readBit();
    return ((1 << zeros) - 1) + val;
  };
  SpsBitReader.prototype.readSE = function () {
    var u = this.readUE();
    return (u & 1) ? ((u + 1) >> 1) : -(u >> 1);
  };
  SpsBitReader.prototype.skipScalingList = function (size) {
    var last = 8, next = 8;
    for (var j = 0; j < size; j++) {
      if (next !== 0) {
        var delta = this.readSE();
        next = (last + delta + 256) % 256;
      }
      last = next === 0 ? last : next;
    }
  };
  function parseH264Sps(nal) {
    var rbsp = unescapeRbsp(nal.subarray(1));
    var br = new SpsBitReader(rbsp);
    var profileIdc = br.readBits(8);
    br.readBits(8);
    br.readBits(8);
    br.readUE();
    var chromaFormatIdc = 1;
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].indexOf(profileIdc) !== -1) {
      chromaFormatIdc = br.readUE();
      if (chromaFormatIdc === 3) br.readBit();
      br.readUE();
      br.readUE();
      br.readBit();
      if (br.readBit()) {
        var count = chromaFormatIdc !== 3 ? 8 : 12;
        for (var i = 0; i < count; i++) {
          if (br.readBit()) br.skipScalingList(i < 6 ? 16 : 64);
        }
      }
    }
    br.readUE();
    var pocType = br.readUE();
    if (pocType === 0) {
      br.readUE();
    } else if (pocType === 1) {
      br.readBit();
      br.readSE();
      br.readSE();
      var n = br.readUE();
      for (var j = 0; j < n; j++) br.readSE();
    }
    br.readUE();
    br.readBit();
    var widthMbs = br.readUE() + 1;
    var heightMapUnits = br.readUE() + 1;
    var frameMbsOnly = br.readBit();
    if (!frameMbsOnly) br.readBit();
    br.readBit();
    var cropLeft = 0, cropRight = 0, cropTop = 0, cropBottom = 0;
    if (br.readBit()) {
      cropLeft = br.readUE();
      cropRight = br.readUE();
      cropTop = br.readUE();
      cropBottom = br.readUE();
    }
    var subWidthC = 1, subHeightC = 1;
    if (chromaFormatIdc === 1) { subWidthC = 2; subHeightC = 2; }
    else if (chromaFormatIdc === 2) { subWidthC = 2; subHeightC = 1; }
    var cropUnitX = chromaFormatIdc === 0 ? 1 : subWidthC;
    var cropUnitY = (chromaFormatIdc === 0 ? 1 : subHeightC) * (2 - frameMbsOnly);
    var width = widthMbs * 16 - cropUnitX * (cropLeft + cropRight);
    var height = (2 - frameMbsOnly) * heightMapUnits * 16 - cropUnitY * (cropTop + cropBottom);
    return { width: width, height: height };
  }
  function parseTsVideoResolution(bytes) {
    // Find the first H.264 SPS NAL unit (type 7) in an MPEG-TS segment.
    for (var i = 0; i + 4 < bytes.length; i++) {
      var sc = 0;
      if (bytes[i] === 0 && bytes[i + 1] === 0) {
        if (bytes[i + 2] === 1) sc = 3;
        else if (bytes[i + 2] === 0 && bytes[i + 3] === 1) sc = 4;
      }
      if (!sc) continue;
      var start = i + sc;
      if ((bytes[start] & 0x1f) !== 7) { i = start; continue; }
      var end = start + 1;
      while (end + 3 < bytes.length) {
        if (bytes[end] === 0 && bytes[end + 1] === 0 &&
            (bytes[end + 2] === 1 || (bytes[end + 2] === 0 && bytes[end + 3] === 1))) break;
        end++;
      }
      try {
        var res = parseH264Sps(bytes.subarray(start, end));
        if (res.width > 0 && res.height > 0 && res.width < 10000 && res.height < 10000) return res;
      } catch (e) {}
      i = start;
    }
    return null;
  }

  // Ask the proxy's /probe endpoint (small JSON, no browser CORS/Range issues).
  // For hosts with CORS * (voidboost CDN) probe directly from the client first:
  // it is faster and avoids Cloudflare<->CDN network stalls.
  function probeHlsResolution(ctx, hlsUrl, cb) {
    var proxy = normalizeProxy(ctx.settings && ctx.settings.proxy);
    function viaProxy(next) {
      if (!proxy) return next(null);
      var probeUrl = proxy + '/probe?u=' + encodeURIComponent(hlsUrl);
      if (ctx.settings.token) probeUrl += '&token=' + encodeURIComponent(ctx.settings.token);
      rawTransport('GET', probeUrl, {}, null, 3000, false, function (err, res) {
        if (!err && res && res.status === 200) {
          var j = parseJson(res.text, null);
          if (j && j.ok && j.quality) {
            var q = parseInt(j.quality, 10) || 0;
            if (q) return next({ width: j.width || 0, height: j.height || 0, quality: q, label: qualityName(q) });
          }
        }
        next(null);
      });
    }
    if (shouldUseDirect(hlsUrl)) {
      probeHlsResolutionDirect(ctx, hlsUrl, function (direct) {
        if (direct) return cb(direct);
        viaProxy(function (r) { cb(r || null); });
      }, 0, true);
      return;
    }
    if (proxy) {
      viaProxy(function (r) {
        if (r) return cb(r);
        probeHlsResolutionDirect(ctx, hlsUrl, cb, 0);
      });
      return;
    }
    probeHlsResolutionDirect(ctx, hlsUrl, cb, 0);
  }

  // Fallback for older proxies: fetch playlist, take first segment, parse SPS.
  function probeHlsResolutionDirect(ctx, hlsUrl, cb, depth, forceDirect) {
    depth = depth || 0;
    function onPlaylist(err, res) {
      if (err || !res || res.status < 200 || res.status >= 300) return cb(null);
      var text = String(res.text || '');
      var lines = text.split(/\r?\n/);
      if (/#EXT-X-STREAM-INF/i.test(text)) {
        if (depth >= 2) return cb(null);
        for (var i = 0; i < lines.length; i++) {
          if (!/^#EXT-X-STREAM-INF/i.test(lines[i])) continue;
          for (var j = i + 1; j < lines.length; j++) {
            var v = trim(lines[j]);
            if (!v || v.charAt(0) === '#') continue;
            var nextUrl;
            try { nextUrl = new URL(v, hlsUrl).href; } catch (e) { return cb(null); }
            return probeHlsResolutionDirect(ctx, nextUrl, cb, depth + 1, forceDirect);
          }
        }
        return cb(null);
      }
      var segLine = '';
      for (var k = 0; k < lines.length; k++) {
        var l = trim(lines[k]);
        if (l && l.charAt(0) !== '#') { segLine = l; break; }
      }
      if (!segLine) return cb(null);
      var segUrl;
      try { segUrl = new URL(segLine, hlsUrl).href; } catch (e) { return cb(null); }
      rawBinaryTransport(segUrl, { Range: 'bytes=0-32767' }, 6000, function (e2, r2) {
        if (e2 || !r2 || (r2.status !== 200 && r2.status !== 206) || !r2.data || !r2.data.length) return cb(null);
        var dim = parseTsVideoResolution(r2.data);
        if (!dim) return cb(null);
        var q = resolutionQuality(dim.width, dim.height);
        if (!q) return cb(null);
        cb({ width: dim.width, height: dim.height, quality: q, label: qualityName(q) });
      });
    }
    if (forceDirect) {
      rawTransport('GET', hlsUrl, {}, null, 6000, false, function (err, res) {
        onPlaylist(err, res);
      });
    } else {
      ctx.request(hlsUrl, { timeout: 6000 }, onPlaylist);
    }
  }

  function parseHeaderBlock(raw) {
    var out = {};
    String(raw || '').split(/\r?\n/).forEach(function (line) {
      var p = line.indexOf(':');
      if (p > 0) out[trim(line.slice(0, p)).toLowerCase()] = trim(line.slice(p + 1));
    });
    return out;
  }

  function normalizeProxy(proxy) {
    var p = trim(proxy || '');
    if (!p) return '';
    if (!/^https?:\/\//i.test(p)) p = 'http://' + p;
    p = p.replace(/\/+$/, '');
    p = p.replace(/\/proxy$/i, '');
    return p;
  }

  function hlsUrlFor(settings, url) {
    var proxy = normalizeProxy(settings.proxy);
    if (!proxy || !url) return url;
    var out = proxy + '/hls.m3u8?u=' + encodeURIComponent(url);
    if (settings.token) out += '&token=' + encodeURIComponent(settings.token);
    return out;
  }

  function shouldUseDirect(url) {
    try {
      var host = new URL(url).hostname.toLowerCase();
      return /(^|\.)(anilibria\.app|libria\.fun|stream\.voidboost\.one)$/.test(host);
    } catch (e) { return false; }
  }

  function httpRequest(ctx, url, options, cb) {
    options = options || {};
    var method = String(options.method || 'GET').toUpperCase();
    var timeout = options.timeout || 20000;
    var proxy = (options.direct || shouldUseDirect(url)) ? '' : normalizeProxy(ctx.settings.proxy);
    if (!proxy) {
      rawTransport(method, url, options.headers || {}, options.body, timeout, !!options.withCredentials, function (err, res) {
        if (err) return cb(friendlyHttpError(err, 0));
        if (res.status === 0) return cb(Err('network', 'Нет соединения с источником'));
        cb(null, res);
      });
      return;
    }
    var payload = JSON.stringify({
      url: url,
      method: method,
      headers: options.headers || {},
      body: options.body === undefined ? null : options.body
    });
    var hdrs = { 'Content-Type': 'text/plain;charset=UTF-8' };
    if (ctx.settings.token) hdrs['X-Proxy-Token'] = ctx.settings.token;
    rawTransport('POST', proxy + '/proxy', hdrs, payload, timeout + 5000, false, function (err, res) {
      if (err) return cb(Err('proxy_down', 'Прокси недоступен (' + errorText(err) + '). Проверьте адрес прокси в настройках.'));
      var env = parseJson(res.text, null);
      if (!env || typeof env !== 'object') {
        if (res.status === 403) return cb(Err('proxy_auth', 'Прокси отклонил запрос: проверьте токен прокси'));
        return cb(Err('proxy_bad', 'Прокси вернул некорректный ответ (HTTP ' + res.status + ')'));
      }
      if (env.ok === false) {
        if (env.error === 'proxy_token') return cb(Err('proxy_auth', 'Прокси отклонил запрос: неверный токен'));
        return cb(Err('proxy_fetch', 'Прокси не смог выполнить запрос: ' + (env.error || 'ошибка')));
      }
      cb(null, {
        status: env.status,
        text: env.body || '',
        headers: env.headers || {},
        setCookie: env.setCookie || [],
        viaProxy: true
      });
    });
  }

  function makeContext(opts) {
    opts = opts || {};
    var mem = {};
    var ctx = {
      settings: opts.settings || {},
      get: opts.get || function (key, def) { return mem[key] !== undefined ? mem[key] : def; },
      set: opts.set || function (key, val) { mem[key] = val; }
    };
    ctx.request = function (url, options, cb) {
      if (typeof options === 'function') { cb = options; options = {}; }
      httpRequest(ctx, url, options || {}, cb);
    };
    ctx.hls = function (url) { return hlsUrlFor(ctx.settings, url); };
    return ctx;
  }

  function cookieJarUpdate(jar, setCookies) {
    if (!setCookies || !setCookies.length) return jar;
    for (var i = 0; i < setCookies.length; i++) {
      var sc = String(setCookies[i] || '');
      var first = sc.split(';')[0];
      var eq = first.indexOf('=');
      if (eq < 1) continue;
      var name = trim(first.slice(0, eq));
      var value = trim(first.slice(eq + 1));
      if (!value || /deleted/i.test(value) || /Max-Age=0\b/i.test(sc)) delete jar[name];
      else jar[name] = value;
    }
    return jar;
  }
  function cookieHeader(jar) {
    var parts = [];
    for (var k in jar) if (Object.prototype.hasOwnProperty.call(jar, k)) parts.push(k + '=' + jar[k]);
    return parts.join('; ');
  }
  function cookieNames(jar) { var a = []; for (var k in jar) if (Object.prototype.hasOwnProperty.call(jar, k)) a.push(k); return a; }

  // =========================================================================
  // Source: HDrezka (free account; 1080p+)
  // =========================================================================

  var Rezka = (function () {
    var ID = 'rezka';
    var NAME = 'HDrezka';
    var COLOR = '#ff5f57';

    function hostOf(ctx) {
      var h = trim(ctx.settings.rezkaMirror || REZKA_DEFAULT_MIRROR);
      if (!/^https?:\/\//i.test(h)) h = 'https://' + h;
      return h.replace(/\/+$/, '');
    }
    function proxyRequired(ctx) {
      if (!normalizeProxy(ctx.settings.proxy)) {
        return Err('proxy_required', 'Для HDrezka нужен прокси: откройте настройки «Фильмоскоп» и укажите URL прокси (Cloudflare Worker или локальный сервер).');
      }
      return null;
    }
    function jarKey(host) { return 'rezka:' + host.replace(/^https?:\/\//i, ''); }
    function getJar(ctx, host) {
      var all = ctx.get('sourcehub_rezka_cookies', {}) || {};
      var jar = extend({}, all[jarKey(host)] || {});
      return jar;
    }
    function saveJar(ctx, host, jar) {
      var all = extend({}, ctx.get('sourcehub_rezka_cookies', {}) || {});
      all[jarKey(host)] = jar;
      ctx.set('sourcehub_rezka_cookies', all);
    }
    function hasLoginCookie(jar) {
      return !!(jar.dle_user_id || jar.dle_password || jar.dle_hash);
    }
    function headersBase(host) {
      return {
        'User-Agent': UA,
        'Origin': host,
        'Referer': host + '/',
        'X-Requested-With': 'XMLHttpRequest',
        'Accept': '*/*'
      };
    }
    function rzRequest(ctx, host, url, opts, cb) {
      var jar = getJar(ctx, host);
      var headers = extend(headersBase(host), opts.headers || {});
      var ch = cookieHeader(jar);
      if (ch) headers.Cookie = ch;
      ctx.request(url, { method: opts.method || 'GET', headers: headers, body: opts.body, timeout: opts.timeout || 18000 }, function (err, res) {
        if (err) return cb(err);
        if (res.setCookie && res.setCookie.length) {
          jar = cookieJarUpdate(jar, res.setCookie);
          saveJar(ctx, host, jar);
        }
        cb(null, res, jar);
      });
    }
    function loginPrompt(jar) {
      return hasLoginCookie(jar);
    }
    function login(ctx, host, cb) {
      var name = ctx.settings.rezkaName || '';
      var pass = ctx.settings.rezkaPassword || '';
      if (!name || !pass) return cb(Err('rezka_creds', 'Укажите логин и пароль HDrezka в настройках «Фильмоскоп» (или авторизуйтесь в Онлайн Мод → HDrezka).'));
      var body = 'login_name=' + encodeURIComponent(name) + '&login_password=' + encodeURIComponent(pass) + '&login_not_save=0';
      rzRequest(ctx, host, host + '/ajax/login/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json, text/javascript, */*; q=0.01' },
        body: body
      }, function (err, res) {
        if (err) return cb(err);
        var j = parseJson(res.text, null);
        if (j && j.success) { filmPageCache = {}; return cb(null); }
        var msg = j && j.message ? (typeof j.message === 'string' ? j.message : (j.message.email || j.message.login || JSON.stringify(j.message))) : ('HTTP ' + res.status);
        cb(Err('rezka_login', 'Вход HDrezka не удался: ' + msg));
      });
    }
    function looksLikeLogin(text) {
      return /id="loginForm"|class="check-form"|name="login_name"|action="\/ajax\/login\/"/i.test(String(text || ''));
    }
    function checkPageError(text) {
      text = String(text || '');
      if (/anubis_challenge|Проверяем, что вы не бот/i.test(text)) return Err('rezka_anubis', 'Зеркало HDrezka показывает анти-бот проверку (Anubis). Смените зеркало в настройках (например, https://rezka.fi или https://kvk.zone).');
      if (/<span>MIRROR<\/span>/i.test(text)) return Err('rezka_mirror_check', 'Зеркало HDrezka требует проверку MIRROR. Смените зеркало в настройках.');
      return null;
    }
    function getAuthorizedPage(ctx, host, url, cb) {
      rzRequest(ctx, host, url, { timeout: 18000 }, function (err, res, jar) {
        if (err) return cb(err);
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        var pe = checkPageError(res.text);
        if (pe) return cb(pe);
        if (looksLikeLogin(res.text)) {
          login(ctx, host, function (err2) {
            if (err2) return cb(err2);
            rzRequest(ctx, host, url, { timeout: 18000 }, function (err3, res2) {
              if (err3) return cb(err3);
              if (res2.status !== 200) return cb(friendlyHttpError(null, res2.status));
              var pe2 = checkPageError(res2.text);
              if (pe2) return cb(pe2);
              if (looksLikeLogin(res2.text)) return cb(Err('rezka_login_required', 'HDrezka не принял вход: откройте страницу снова после проверки логина/пароля.'));
              cb(null, res2.text);
            });
          });
          return;
        }
        cb(null, res.text);
      });
    }
    function attr(tag, name) {
      var m = String(tag || '').match(new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i'));
      return m ? decodeEntities(m[1]) : '';
    }
    function parseVoiceItems(html) {
      var list = [];
      var ulM = html.match(/<ul[^>]*id="translators-list"[^>]*>([\s\S]*?)<\/ul>/i);
      if (!ulM) return list;
      var ul = ulM[1];
      var re = /<(li|div)[^>]*class="[^"]*b-translator__item[^"]*"[^>]*>/gi;
      var m;
      while ((m = re.exec(ul))) {
        var tag = m[0];
        var id = attr(tag, 'data-translator_id');
        if (!id) continue;
        var start = re.lastIndex;
        var closeIdx = ul.indexOf('</' + m[1].toLowerCase() + '>', start);
        var inner = closeIdx >= 0 ? ul.slice(start, closeIdx) : ul.slice(start, start + 500);
        var title = attr(tag, 'title');
        var text = decodePlain(inner);
        var name = trim(title || text || ('Перевод ' + id));
        // collapse long names
        if (name.length > 70) name = name.slice(0, 70) + '…';
        list.push({
          id: id,
          name: name,
          premium: /\bb-prem_translator\b/i.test(tag),
          is_camrip: attr(tag, 'data-camrip') || '0',
          is_ads: attr(tag, 'data-ads') || '0',
          is_director: attr(tag, 'data-director') || '0'
        });
      }
      return list;
    }
    function parsePage(html) {
      html = String(html || '').replace(/\n/g, '');
      var cdnSeries = html.match(/\.initCDNSeriesEvents\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,/);
      var cdnMovie = html.match(/\.initCDNMoviesEvents\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,/);
      if (!cdnSeries && !cdnMovie) return null;
      var isSeries = !!cdnSeries;
      var filmId = isSeries ? cdnSeries[1] : cdnMovie[1];
      var defId = isSeries ? cdnSeries[2] : cdnMovie[2];
      var defName = '';
      var trM = html.match(/<h2>В переводе<\/h2>\s*:?\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/);
      if (trM) defName = decodePlain(trM[1]);
      if (!defName) defName = 'Оригинал';
      var voices = parseVoiceItems(html);
      if (!voices.length) {
        voices.push({
          id: defId,
          name: defName,
          is_camrip: isSeries ? '0' : (cdnMovie[3] || '0'),
          is_ads: isSeries ? '0' : (cdnMovie[4] || '0'),
          is_director: isSeries ? '0' : (cdnMovie[5] || '0')
        });
      }
      var favsM = html.match(/<input[^>]*id="ctrl_favs"[^>]*value="([^"]*)"/i) || html.match(/<input[^>]*value="([^"]*)"[^>]*id="ctrl_favs"/i);
      return {
        isSeries: isSeries,
        filmId: filmId,
        favs: favsM ? decodeEntities(favsM[1]) : '',
        voices: voices
      };
    }
    var filmCache = {};
    var filmPageCache = {};
    function episodesCacheGet(ctx, filmId, voiceId) {
      try {
        var all = ctx.get('sourcehub_rezka_episodes_cache', {}) || {};
        var rec = all[filmId + ':' + voiceId];
        if (rec && rec.ts && now() - rec.ts < 15 * 60 * 1000 && rec.seasons) return rec.seasons;
      } catch (e) {}
      return null;
    }
    function episodesCacheSet(ctx, filmId, voiceId, seasons) {
      try {
        var all = ctx.get('sourcehub_rezka_episodes_cache', {}) || {};
        all[filmId + ':' + voiceId] = { ts: now(), seasons: seasons };
        var keys = Object.keys(all);
        if (keys.length > 60) {
          keys.sort(function (a, b) { return ((all[a] && all[a].ts) || 0) - ((all[b] && all[b].ts) || 0); });
          keys.slice(0, keys.length - 60).forEach(function (k) { delete all[k]; });
        }
        ctx.set('sourcehub_rezka_episodes_cache', all);
      } catch (e) {}
    }

    function findFilm(ctx, host, movie, cb, skipCache) {
      var title = movie.title || movie.name || movie.original_title || movie.original_name || '';
      if (!title) return cb(null, null);
      var query = cleanTitle(title);
      var cacheKey = normTitle(query) + '|' + (parseInt(String(movie.year || movie.release_date || movie.first_air_date || '').slice(0, 4), 10) || 0);
      if (!skipCache) {
        var cachedFilm = filmCache[host + '|' + cacheKey];
        if (cachedFilm && now() - cachedFilm.ts < 30 * 60 * 1000) return cb(null, { link: cachedFilm.link });
      }
      var origTitles = [];
      if (movie.original_title) origTitles.push(movie.original_title);
      if (movie.original_name) origTitles.push(movie.original_name);
      var year = parseInt(String(movie.year || movie.release_date || movie.first_air_date || '').slice(0, 4), 10) || 0;
      rzRequest(ctx, host, host + '/engine/ajax/search.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'text/html, */*' },
        body: 'q=' + encodeURIComponent(query)
      }, function (err, res) {
        if (err) return cb(err);
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        var pe = checkPageError(res.text);
        if (pe) return cb(pe);
        var html = res.text || '';
        var items = [];
        var re = /<a\s+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        var m;
        while ((m = re.exec(html))) {
          var link = decodeEntities(m[1]);
          var inner = m[2];
          var entyM = inner.match(/<span[^>]*class="[^"]*enty[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
          var enty = entyM ? decodePlain(entyM[1]) : '';
          var full = decodePlain(inner);
          var yearM = full.match(/\(([^()]*?)\b(19\d{2}|20\d{2})(?:\s*-\s*[\d.]+)?\)/);
          var itemYear = yearM ? parseInt(yearM[2], 10) : 0;
          var orig = '';
          if (yearM) {
            var pre = yearM[1] || '';
            var comma = pre.indexOf(',');
            if (comma >= 0) orig = trim(pre.slice(0, comma));
          }
          var itemTitle = enty || full;
          items.push({ link: link, title: itemTitle, orig: orig, year: itemYear, score: 0 });
        }
        var best = null;
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var score = 0;
          if (equalTitle(it.title, title) || (origTitles.length && (equalTitle(it.title, origTitles[0]) || equalTitle(it.orig, origTitles[0])))) score += 100;
          else if (containsTitle(it.title, title) || (origTitles.length && containsTitle(it.title, origTitles[0]))) score += 45;
          else if (it.orig && origTitles.length && containsTitle(it.orig, origTitles[0])) score += 40;
          else if (containsTitle(it.title, query) || (it.orig && containsTitle(it.orig, query))) score += 25;
          if (score > 0 && it.year && year) {
            if (it.year === year) score += 25;
            else if (Math.abs(it.year - year) <= 1) score += 12;
            else if (/сериал|serial/i.test(it.link)) score += 0;
            else score -= 15;
          }
          it.score = score;
          if (score > 0 && (!best || score > best.score)) best = it;
        }
        if (!best) return cb(null, null);
        if (!skipCache) filmCache[host + '|' + cacheKey] = { link: best.link, ts: now() };
        cb(null, best);
      });
    }
    function decodeUrl(data) {
      data = String(data || '');
      if (data.charAt(0) !== '#') return data;
      function enc(str) {
        return btoa(encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, function (m, p1) { return String.fromCharCode(parseInt(p1, 16)); }));
      }
      function dec(str) {
        var bin = atob(str);
        var pct = '';
        for (var i = 0; i < bin.length; i++) pct += '%' + ('00' + bin.charCodeAt(i).toString(16)).slice(-2);
        return decodeURIComponent(pct);
      }
      var trashList = ['$$!!@$$@^!@#$$@', '@@@@@!##!^^^', '####^!!##!@@', '^^^!@##!!##', '$$#!!@#!@##'];
      var x = data.substring(2);
      for (var i = 0; i < trashList.length; i++) {
        try { x = x.replace('//_//' + enc(trashList[i]), ''); } catch (e) {}
      }
      try { x = dec(x); } catch (e) { x = ''; }
      return x;
    }
    function parsePlaylist(str) {
      var pl = [];
      str = String(str || '');
      if (str.charAt(0) !== '[') return pl;
      var parts = str.substring(1).split(/, *\[/);
      for (var i = 0; i < parts.length; i++) {
        var item = trim(parts[i]);
        if (item.charAt(item.length - 1) === ',') item = trim(item.slice(0, -1));
        var le = item.indexOf(']');
        if (le < 0) continue;
        var rawLabel = item.slice(0, le);
        var label = decodePlain(rawLabel);
        var rest = item.slice(le + 1);
        if (rest.charAt(0) === '{') {
          // rare multi-voice format; flatten links
          rest = rest.replace(/^\{[^}]*\}/, '');
        }
        var links = rest.split(/ or /).map(function (x) { return trim(stripSlashes(x)); }).filter(function (x) { return /^https?:\/\//i.test(x); });
        if (label && links.length) pl.push({ label: label, raw: rawLabel, paid: /pjs-prem-quality|prem-icon|ultra/i.test(rawLabel) || /ultra/i.test(label), links: links });
      }
      return pl;
    }
    function parseRezkaSubtitles(json) {
      var raw = trim(json && json.subtitle ? String(json.subtitle) : '');
      if (!raw || raw === 'false') return false;
      var lns = parseJson(json && json.subtitle_lns, {}) || {};
      var out = [];
      var seen = {};
      var re = /\[([^\]]+)\]([\s\S]*?)(?=\[[^\]]+\]|$)/g;
      var m;
      while ((m = re.exec(raw))) {
        var name = decodePlain(m[1]);
        var blob = m[2] || '';
        var links = blob.split(/ or |,|\s+/).map(function (x) { return trim(stripSlashes(x)); })
          .filter(function (x) { return /^https?:\/\//i.test(x); });
        if (!name || !links.length) continue;
        var u = links[0];
        if (seen[u]) continue;
        seen[u] = true;
        var item = { label: name, url: u };
        var lang = lns[name] || lns[decodeEntities(name)];
        if (lang) item.language = lang;
        out.push(item);
      }
      if (!out.length) {
        var direct = raw.match(/https?:\/\/[^\s,\]]+/);
        if (direct) out.push({ label: 'Субтитры', url: stripSlashes(direct[0]) });
      }
      return out.length ? out : false;
    }
    function parseStreamResponse(ctx, json, minQuality, cb, onlyBest) {
      if (!json || json.success === false || !json.url) {
        var msg = json && (json.message || json.error) ? String(json.message || json.error) : 'Видео не найдено';
        return cb({ error: Err('rezka_no_stream', 'HDrezka: ' + msg) });
      }
      var decoded = decodeUrl(json.url);
      var pl = parsePlaylist(decoded);
      var items = [];
      var allQualities = [];
      for (var i = 0; i < pl.length; i++) {
        var label = pl[i].label || '';
        var paid = !!pl[i].paid || /ultra|premium|pjs-prem/i.test(label);
        var q = parseQuality(label);
        if (!q) continue;
        var link = '';
        for (var j = 0; j < pl[i].links.length; j++) {
          var l = pl[i].links[j];
          if (/\.m3u8(\?|$)/i.test(l)) { link = l; break; }
          if (!link) link = l;
        }
        if (!link) continue;
        if (q >= minQuality) allQualities.push({ label: trim(label), quality: q, paid: paid });
        if (!paid && q >= minQuality) items.push({ quality: q, label: label, file: link });
      }
      if (!items.length) {
        return cb({ error: Err('rezka_no_video', 'HDrezka: видео не найдено') });
      }
      // HDrezka quality labels are not always true (e.g. "1080p" may serve 720p).
      // Probe the real resolution from the first HLS segment for each candidate.
      // In badge-only mode just probe the highest label (enough for the poster quality).
      var probeItems = items;
      if (onlyBest || (ctx.settings && ctx.settings.badgeOnly)) {
        var topItem = items[0];
        for (var ti = 1; ti < items.length; ti++) {
          if (items[ti].quality > topItem.quality) topItem = items[ti];
        }
        probeItems = [topItem];
      }
      var probed = [];
      var pendingProbe = probeItems.length;
      var probeDone = false;
      // Don't make the viewer wait for slow quality probes: start playback
      // with the quality labels once the deadline passes.
      var probeTimer = setTimeout(function () {
        if (probeDone) return;
        probeDone = true;
        var seenF = {};
        for (var pi = 0; pi < probed.length; pi++) seenF[probed[pi].file] = true;
        for (var qi = 0; qi < probeItems.length; qi++) {
          if (seenF[probeItems[qi].file]) continue;
          probed.push({ file: probeItems[qi].file, quality: probeItems[qi].quality, label: qualityName(probeItems[qi].quality), sourceQuality: probeItems[qi].quality });
        }
        finish();
      }, 2500);
      probeItems.forEach(function (it) {
        probeHlsResolution(ctx, it.file, function (pr) {
          if (probeDone) return;
          var realQ = pr && pr.quality ? pr.quality : it.quality;
          probed.push({ file: it.file, quality: realQ, label: qualityName(realQ), sourceQuality: it.quality });
          pendingProbe--;
          if (pendingProbe <= 0) {
            probeDone = true;
            clearTimeout(probeTimer);
            finish();
          }
        });
      });
      function finish() {
        probed.sort(function (a, b) { return b.quality - a.quality; });
        var list = [];
        var seen = {};
        for (var n = 0; n < probed.length; n++) {
          var lbl = normalizeQualityLabel(probed[n].quality);
          if (seen[lbl]) continue;
          seen[lbl] = true;
          list.push(probed[n]);
        }
        if (!list.length) return cb({ error: Err('rezka_no_video', 'HDrezka: видео не найдено') });
        // HDrezka CDN sends Access-Control-Allow-Origin: * — stream directly by default
        // (avoids Cloudflare<->CDN stalls and the Worker daily request limit).
        var directStream = !(ctx.settings && ctx.settings.rezkaDirect === false);
        function mediaUrl(file) { return directStream ? file : ctx.hls(file); }
        var map = {};
        for (var m = 0; m < list.length; m++) map[normalizeQualityLabel(list[m].quality)] = mediaUrl(list[m].file);
        var targetQ = minQuality > 0 ? minQuality : 1080;
        var defaultItem = null;
        for (var d = list.length - 1; d >= 0; d--) {
          if (list[d].quality >= targetQ) { defaultItem = list[d]; break; }
        }
        if (!defaultItem) defaultItem = list[0];
        var qmax = list[0].quality;
        var qualities = [];
        var seenQ = {};
        for (var f = 0; f < list.length; f++) {
          var ql = normalizeQualityLabel(list[f].quality);
          if (seenQ[ql]) continue;
          seenQ[ql] = true;
          qualities.push({ label: ql, quality: list[f].quality, paid: false });
        }
        allQualities.sort(function (a, b) { return b.quality - a.quality; });
        var free1080 = qmax >= 1080;
        for (var k = 0; k < allQualities.length; k++) {
          var aq = allQualities[k];
          if (!aq.paid) continue;
          if (free1080 && aq.quality === 1080 && /ultra/i.test(aq.label)) continue;
          var key = aq.label + ':paid';
          if (seenQ[key]) continue;
          seenQ[key] = true;
          qualities.push({ label: aq.label, quality: aq.quality, paid: true });
        }
        qualities.sort(function (a, b) { return b.quality - a.quality; });
        var stream = {
          url: mediaUrl(defaultItem.file),
          quality: map,
          qualityMax: qmax,
          qualities: qualities,
          provider: 'HDrezka'
        };
        var subs = parseRezkaSubtitles(json);
        if (subs) stream.subtitles = subs;
        cb({ stream: stream });
      }
    }
    function getMovieStream(ctx, host, ex, voice, minQuality, cb, onlyBest) {
      var body = 'id=' + encodeURIComponent(ex.filmId) +
        '&translator_id=' + encodeURIComponent(voice.id) +
        '&is_camrip=' + encodeURIComponent(voice.is_camrip || '0') +
        '&is_ads=' + encodeURIComponent(voice.is_ads || '0') +
        '&is_director=' + encodeURIComponent(voice.is_director || '0') +
        '&favs=' + encodeURIComponent(ex.favs || '') +
        '&action=get_movie';
      rzRequest(ctx, host, host + '/ajax/get_cdn_series/?t=' + now(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json, text/javascript, */*; q=0.01' },
        body: body
      }, function (err, res) {
        if (err) return cb(err);
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        var json = parseJson(res.text, null);
        if (!json) return cb(Err('rezka_bad_json', 'HDrezka вернул некорректный ответ'));
        parseStreamResponse(ctx, json, minQuality, function (r) {
          if (r.error) return cb(r.error);
          cb(null, r.stream);
        }, onlyBest);
      });
    }
    function getEpisodes(ctx, host, ex, voice, cb) {
      var cachedEpisodes = episodesCacheGet(ctx, ex.filmId, voice.id);
      if (cachedEpisodes) return cb(null, cachedEpisodes);
      var body = 'id=' + encodeURIComponent(ex.filmId) +
        '&translator_id=' + encodeURIComponent(voice.id) +
        '&favs=' + encodeURIComponent(ex.favs || '') +
        '&action=get_episodes';
      rzRequest(ctx, host, host + '/ajax/get_cdn_series/?t=' + now(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json, text/javascript, */*; q=0.01' },
        body: body
      }, function (err, res) {
        if (err) return cb(err);
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        var json = parseJson(res.text, null);
        if (!json) return cb(Err('rezka_bad_json', 'HDrezka вернул некорректный список серий'));
        var seasons = [];
        var seasonMap = {};
        function addSeason(id, title) {
          if (!id) return;
          if (!seasonMap[id]) { seasonMap[id] = { id: id, title: title || ('Сезон ' + id), episodes: [] }; seasons.push(seasonMap[id]); }
          else if (title) seasonMap[id].title = title;
        }
        var sh = String(json.seasons || '');
        var re = /<[^>]*class="[^"]*b-simple_season__item[^"]*"[^>]*>([\s\S]*?)<\/(?:li|div|a)>/gi;
        var m;
        while ((m = re.exec(sh))) {
          var tagM = sh.slice(Math.max(0, m.index - 0), m.index + 400);
          // attributes are in the opening tag; find it by scanning back from match start is tricky — match opening tag separately
        }
        // More reliable: walk opening tags with class and read attributes/text until matching close.
        sh = String(json.seasons || '');
        var tagRe = /<(li|div|a)([^>]*class="[^"]*b-simple_season__item[^"]*"[^>]*)>([\s\S]*?)<\/\1>/gi;
        while ((m = tagRe.exec(sh))) {
          var sid = attr(m[2], 'data-tab_id') || attr(m[0], 'data-tab_id');
          if (sid) addSeason(sid, decodePlain(m[3]) || ('Сезон ' + sid));
        }
        var eps = String(json.episodes || '');
        var epRe = /<(li|div|a)([^>]*class="[^"]*b-simple_episode__item[^"]*"[^>]*)>([\s\S]*?)<\/\1>/gi;
        while ((m = epRe.exec(eps))) {
          var sid2 = attr(m[2], 'data-season_id') || attr(m[0], 'data-season_id');
          var eid = attr(m[2], 'data-episode_id') || attr(m[0], 'data-episode_id');
          if (!eid || !sid2) continue;
          addSeason(sid2, 'Сезон ' + sid2);
          if (!seasonMap[sid2]) continue;
          seasonMap[sid2].episodes.push({ id: eid, title: decodePlain(m[3]) || ('Серия ' + eid) });
        }
        // Sort seasons numerically if possible
        seasons.sort(function (a, b) { return (parseInt(a.id, 10) || 0) - (parseInt(b.id, 10) || 0); });
        episodesCacheSet(ctx, ex.filmId, voice.id, seasons);
        cb(null, seasons);
      });
    }
    function getSeriesStream(ctx, host, ex, voice, seasonId, episodeId, minQuality, cb, onlyBest) {
      var body = 'id=' + encodeURIComponent(ex.filmId) +
        '&translator_id=' + encodeURIComponent(voice.id) +
        '&season=' + encodeURIComponent(seasonId) +
        '&episode=' + encodeURIComponent(episodeId) +
        '&favs=' + encodeURIComponent(ex.favs || '') +
        '&action=get_stream';
      rzRequest(ctx, host, host + '/ajax/get_cdn_series/?t=' + now(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json, text/javascript, */*; q=0.01' },
        body: body
      }, function (err, res) {
        if (err) return cb(err);
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        var json = parseJson(res.text, null);
        if (!json) return cb(Err('rezka_bad_json', 'HDrezka вернул некорректный ответ'));
        parseStreamResponse(ctx, json, minQuality, function (r) {
          if (r.error) return cb(r.error);
          cb(null, r.stream);
        }, onlyBest);
      });
    }

    function search(ctx, movie, cb) {
      var pr = proxyRequired(ctx);
      if (pr) return cb(pr);
      var host = hostOf(ctx);
      var minQuality = parseIntSafe(ctx.settings.minQuality, 0);
      if (isNaN(minQuality) || minQuality < 0) minQuality = 0;
      findFilm(ctx, host, movie, function (err, found) {
        if (err) return cb(err);
        if (!found) return cb(null, null);
        function handlePage(err2, html) {
          if (err2) return cb(err2);
          var ex = parsePage(html);
          if (!ex) return cb(null, null);
          if (ctx.settings.hidePremiumVoices) {
            ex.voices = ex.voices.filter(function (v) { return !v.premium; });
            if (!ex.voices.length) return cb(null, null);
          }
          var probeCache = {};
          function movieNode(voice) {
            return {
              type: 'play',
              provider: 'HDrezka',
              voiceName: voice.name || '',
              voiceId: voice.id || '',
              premium: !!voice.premium,
              badge: voice.premium ? 'Premium' : '',
              title: voice.name || 'Смотреть',
              meta: 'HDrezka · фильм',
              kind: 'play',
              play: function (done) {
                var key = 'm:' + voice.id;
                var c = probeCache[key];
                if (c && now() - c.ts < 20 * 60 * 1000) return done(null, c.stream);
                getMovieStream(ctx, host, ex, voice, minQuality, function (e, stream) {
                  if (e) return done(e);
                  probeCache[key] = { ts: now(), stream: stream };
                  done(null, stream);
                });
              }
            };
          }
          function episodeNode(voice, season, ep) {
            var sn = parseInt(season.id, 10); if (isNaN(sn)) sn = 1;
            var en = parseInt(ep.id, 10); if (isNaN(en)) en = 1;
            return {
              type: 'play',
              provider: 'HDrezka',
              voiceName: voice.name || '',
              voiceId: voice.id || '',
              premium: !!voice.premium,
              badge: voice.premium ? 'Premium' : '',
              isEpisode: true,
              season: sn,
              episode: en,
              title: ep.title || ('Серия ' + ep.id),
              meta: 'HDrezka · ' + (voice.name || '') + (voice.premium ? ' · Premium' : ''),
              play: function (done) {
                var key = 's:' + voice.id + ':' + season.id + ':' + ep.id;
                var c = probeCache[key];
                if (c && now() - c.ts < 20 * 60 * 1000) return done(null, c.stream);
                getSeriesStream(ctx, host, ex, voice, season.id, ep.id, minQuality, function (e, stream) {
                  if (e) return done(e);
                  probeCache[key] = { ts: now(), stream: stream };
                  done(null, stream);
                });
              }
            };
          }
          function seasonsForVoice(voice, episodesCache, doneLoad) {
            function build(seasons) {
              var out = [];
              for (var i = 0; i < seasons.length; i++) {
                (function (season) {
                  if (!season.episodes || !season.episodes.length) return;
                  var sn = parseInt(season.id, 10) || 1;
                  var epRefs = [];
                  for (var ri = 0; ri < season.episodes.length; ri++) {
                    epRefs.push({ season: sn, episode: parseInt(season.episodes[ri].id, 10) || 1 });
                  }
                  out.push({
                    type: 'folder',
                    provider: 'HDrezka',
                    voiceName: voice.name || '',
                    voiceId: voice.id || '',
                    seasonNumber: sn,
                    _episodes: epRefs,
                    title: season.title || ('Сезон ' + season.id),
                    meta: season.episodes.length + ' серий · HDrezka',
                    load: function (done) {
                      var nodes = [];
                      for (var j = 0; j < season.episodes.length; j++) nodes.push(episodeNode(voice, season, season.episodes[j]));
                      done(null, nodes);
                    }
                  });
                })(seasons[i]);
              }
              doneLoad(null, out);
            }
            if (episodesCache && episodesCache.length) return build(episodesCache);
            getEpisodes(ctx, host, ex, voice, function (e, seasons) {
              if (e) return doneLoad(e);
              if (!seasons || !seasons.length) return doneLoad(Err('rezka_no_episodes', 'HDrezka: серии не найдены'));
              episodesCache = seasons;
              build(seasons);
            });
          }
          // Probe first voice / first episode to verify source has 1080p+ video
          function finish(probeStream) {
            var maxQ = probeStream.qualityMax || minQuality || 0;
            var result = {
              source: { id: ID, name: NAME, color: COLOR },
              kind: ex.isSeries ? 'series' : 'movie',
              qualityMax: maxQ,
              qualityMaxLabel: maxQ ? qualityName(maxQ) : '',
              root: [],
              meta: ex.isSeries ? 'Сериал' : 'Фильм'
            };
            if (!ex.isSeries) {
              for (var i = 0; i < ex.voices.length; i++) result.root.push(movieNode(ex.voices[i]));
              result.meta = 'Фильм · ' + ex.voices.length + ' ' + plural(ex.voices.length, ['перевод', 'перевода', 'переводов']);
            } else {
              for (var v = 0; v < ex.voices.length; v++) {
                (function (voice) {
                  var episodesCache = (v === 0 && probeEpisodes) ? probeEpisodes : null;
                  var voiceRefs = [];
                  if (episodesCache && episodesCache.length) {
                    for (var vc = 0; vc < episodesCache.length; vc++) {
                      var vsn = parseInt(episodesCache[vc].id, 10) || 1;
                      var veps = episodesCache[vc].episodes || [];
                      for (var ve = 0; ve < veps.length; ve++) voiceRefs.push({ season: vsn, episode: parseInt(veps[ve].id, 10) || 1 });
                    }
                  }
                  result.root.push({
                    type: 'folder',
                    provider: 'HDrezka',
                    voiceName: voice.name || '',
                    voiceId: voice.id || '',
                    premium: !!voice.premium,
                    badge: voice.premium ? 'Premium' : '',
                    _episodes: voiceRefs,
                    title: voice.name || 'Озвучка',
                    meta: 'HDrezka · озвучка' + (voice.premium ? ' · Premium' : ''),
                    load: function (done) { seasonsForVoice(voice, episodesCache, done); },
                    probe: function (cb) {
                      function runProbe(seasons) {
                        var firstSeason = null, firstEp = null;
                        for (var si = 0; si < seasons.length && !firstEp; si++) {
                          if (seasons[si].episodes && seasons[si].episodes.length) { firstSeason = seasons[si]; firstEp = seasons[si].episodes[0]; }
                        }
                        if (!firstEp) return cb(null, null);
                        getSeriesStream(ctx, host, ex, voice, firstSeason.id, firstEp.id, minQuality, cb, true);
                      }
                      var cachedFirst = probeCache['s:' + voice.id + ':1:1'];
                      if (cachedFirst && now() - cachedFirst.ts < 20 * 60 * 1000) return cb(null, cachedFirst.stream);
                      if (episodesCache && episodesCache.length) return runProbe(episodesCache);
                      getSeriesStream(ctx, host, ex, voice, '1', '1', minQuality, function (e0, st0) {
                        if (!e0 && st0) {
                          probeCache['s:' + voice.id + ':1:1'] = { ts: now(), stream: st0 };
                          return cb(null, st0);
                        }
                        getEpisodes(ctx, host, ex, voice, function (e, seasons) {
                          if (e) return cb(e);
                          if (!seasons || !seasons.length) return cb(null, null);
                          runProbe(seasons);
                        });
                      }, true);
                    }
                  });
                })(ex.voices[v]);
              }
              result.meta = 'Сериал · ' + ex.voices.length + ' ' + plural(ex.voices.length, ['озвучка', 'озвучки', 'озвучек']);
            }
            cb(null, result);
          }
          var probeEpisodes = null;
          function tryProbeMovie(voiceIndex) {
            if (voiceIndex >= ex.voices.length) return cb(null, null);
            var voice = ex.voices[voiceIndex];
            getMovieStream(ctx, host, ex, voice, minQuality, function (e, stream) {
              if (e) {
                if (e.code === 'rezka_low_quality' || e.code === 'rezka_no_video' || e.code === 'rezka_no_stream') {
                  if (voiceIndex + 1 < ex.voices.length) return tryProbeMovie(voiceIndex + 1);
                  return cb(null, null);
                }
                return cb(e);
              }
              probeCache['m:' + voice.id] = { ts: now(), stream: stream };
              finish(stream);
            }, true);
          }
          function tryProbeSeries(voiceIndex) {
            if (voiceIndex >= ex.voices.length) return cb(null, null);
            var voice = ex.voices[voiceIndex];
            getSeriesStream(ctx, host, ex, voice, '1', '1', minQuality, function (eDirect, streamDirect) {
              if (!eDirect && streamDirect) {
                probeCache['s:' + voice.id + ':1:1'] = { ts: now(), stream: streamDirect };
                finish(streamDirect);
                return;
              }
              getEpisodes(ctx, host, ex, voice, function (e, seasons) {
                if (e) return cb(e);
                if (!seasons || !seasons.length) {
                  if (voiceIndex + 1 < ex.voices.length) return tryProbeSeries(voiceIndex + 1);
                  return cb(null, null);
                }
                var firstSeason = null, firstEp = null;
                for (var i = 0; i < seasons.length && !firstEp; i++) {
                  if (seasons[i].episodes && seasons[i].episodes.length) { firstSeason = seasons[i]; firstEp = seasons[i].episodes[0]; }
                }
                if (!firstEp) {
                  if (voiceIndex + 1 < ex.voices.length) return tryProbeSeries(voiceIndex + 1);
                  return cb(null, null);
                }
                getSeriesStream(ctx, host, ex, voice, firstSeason.id, firstEp.id, minQuality, function (e2, stream) {
                  if (e2) {
                    if (e2.code === 'rezka_low_quality' || e2.code === 'rezka_no_video' || e2.code === 'rezka_no_stream') {
                      if (voiceIndex + 1 < ex.voices.length) return tryProbeSeries(voiceIndex + 1);
                      return cb(null, null);
                    }
                    return cb(e2);
                  }
                  probeEpisodes = seasons;
                  probeCache['s:' + voice.id + ':' + firstSeason.id + ':' + firstEp.id] = { ts: now(), stream: stream };
                  finish(stream);
                }, true);
              });
            }, true);
          }
          if (ctx.settings && ctx.settings.badgeOnly) {
            if (!ex.isSeries) tryProbeMovie(0);
            else tryProbeSeries(0);
          } else {
            // Return the source immediately; voices/episodes probe quality on demand.
            finish({});
          }
        }
        var pageKey = host + '|' + found.link;
        var cachedPage = filmPageCache[pageKey];
        if (cachedPage && now() - cachedPage.ts < 15 * 60 * 1000) {
          return handlePage(null, cachedPage.html);
        }
        getAuthorizedPage(ctx, host, found.link, function (err2, html) {
          if (!err2 && html) {
            filmPageCache[pageKey] = { ts: now(), html: html };
            var pkeys = Object.keys(filmPageCache);
            if (pkeys.length > 12) {
              pkeys.sort(function (a, b) { return (filmPageCache[a].ts || 0) - (filmPageCache[b].ts || 0); });
              delete filmPageCache[pkeys[0]];
            }
          }
          handlePage(err2, html);
        });
      });
    }

    function plural(n, forms) {
      var n10 = n % 10, n100 = n % 100;
      if (n10 === 1 && n100 !== 11) return forms[0];
      if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
      return forms[2];
    }

    function health(ctx, cb) {
      var t0 = now();
      var pr = proxyRequired(ctx);
      if (pr) return cb({ ok: false, message: errorText(pr), latency: 0 });
      var host = hostOf(ctx);
      // Lightweight check: just make sure the mirror search answers (no page/stream/probe).
      findFilm(ctx, host, { title: 'Интерстеллар', original_title: 'Interstellar', year: 2014 }, function (err, found) {
        if (err) return cb({ ok: false, message: errorText(err), latency: now() - t0 });
        if (!found) return cb({ ok: false, message: 'Поиск HDrezka не дал результатов', latency: now() - t0 });
        cb({ ok: true, message: 'Поиск HDrezka доступен', latency: now() - t0 });
      }, true);
    }

    return {
      id: ID, name: NAME, color: COLOR, requiresProxy: true,
      search: search, health: health
    };
  })();

  // =========================================================================
  // Source: CDNVideoHub (no account; 1080p/1440p/4K; HLS via proxy)
  // =========================================================================

  var CDNVideoHub = (function () {
    var ID = 'cdnvideohub';
    var NAME = 'CDNVideoHub';
    var COLOR = '#7c5cff';
    var BASE = 'https://plapi.cdnvideohub.com/api/v1/player/sv/';
    var FILM_REF = 'https://b1.loftfilm3.link/';

    function proxyRequired(ctx) {
      if (!normalizeProxy(ctx.settings.proxy)) {
        return Err('proxy_required', 'Для CDNVideoHub нужен прокси: его HLS-потоки не отдают CORS-заголовки. Укажите прокси в настройках «Фильмоскоп».');
      }
      return null;
    }
    function playbackHeaders() {
      return { 'Origin': FILM_REF.slice(0, -1), 'Referer': FILM_REF, 'User-Agent': UA };
    }
    function searchId(movie) {
      if (movie.kinopoisk_id) return { aggr: 'kp', id: String(movie.kinopoisk_id) };
      if (movie.imdb_id) return { aggr: 'imdb', id: String(movie.imdb_id) };
      return null;
    }
    function voiceName(it) {
      var studio = trim(it.voiceStudio || '');
      var type = trim(it.voiceType || '');
      if (studio && type && studio !== type) return studio + ' · ' + type;
      return studio || type || 'Озвучка';
    }
    function parseMaster(text, baseUrl) {
      // Returns [{quality, file}] from HLS master playlist
      var out = [];
      var lines = String(text || '').split(/\r?\n/);
      var absBase = baseUrl;
      var re = /#EXT-X-STREAM-INF:([^\n]+)/i;
      for (var i = 0; i < lines.length; i++) {
        var m = lines[i].match(/^#EXT-X-STREAM-INF:(.*)$/i);
        if (!m) continue;
        var attrs = m[1];
        var res = attrs.match(/RESOLUTION=(\d+)x(\d+)/i);
        var width = res ? parseInt(res[1], 10) : 0;
        var height = res ? parseInt(res[2], 10) : 0;
        var quality = resolutionQuality(width, height);
        var band = attrs.match(/BANDWIDTH=(\d+)/i);
        // next non-comment line is URI
        var uri = '';
        for (var j = i + 1; j < lines.length; j++) {
          var t = trim(lines[j]);
          if (!t) continue;
          if (t.charAt(0) === '#') continue;
          uri = t;
          break;
        }
        if (!uri) continue;
        var abs;
        try { abs = new URL(uri, absBase).href; } catch (e) { continue; }
        if (!quality) {
          // try quality name like QUALITY=full/hd etc.
          if (/QUALITY=full/i.test(attrs)) quality = 1080;
          else if (/QUALITY=quad/i.test(attrs)) quality = 1440;
          else if (/QUALITY=ultra/i.test(attrs)) quality = 2160;
          else if (/QUALITY=hd/i.test(attrs)) quality = 720;
        }
        if (quality) out.push({ quality: quality, file: abs });
      }
      return out;
    }
    function resolveMovieStream(ctx, item, vt, minQuality, cb) {
      var min = minQuality || 0;
      var url = BASE + 'video/' + encodeURIComponent(item.vkId) + '?vt=' + encodeURIComponent(vt || '');
      ctx.request(url, { headers: playbackHeaders(), timeout: 18000 }, function (err, res) {
        if (err) return cb(err);
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        var json = parseJson(res.text, null);
        if (!json || !json.sources || !json.sources.hlsUrl) return cb(Err('cdn_no_video', 'CDNVideoHub: видео не найдено'));
        var hlsUrl = json.sources.hlsUrl;
        // Fetch master playlist through proxy to parse variants; fall back to single proxied master if parsing fails.
        ctx.request(hlsUrl, { timeout: 18000 }, function (err2, res2) {
          if (err2) {
            return cb(Err('cdn_hls', 'CDNVideoHub: не удалось получить HLS-плейлист: ' + errorText(err2)));
          }
          if (res2.status !== 200) return cb(friendlyHttpError(null, res2.status));
          var variants = parseMaster(res2.text, hlsUrl);
          if (!variants.length) return cb(Err('cdn_no_variants', 'CDNVideoHub: не удалось определить качество HLS-плейлиста'));
          var items = [];
          for (var i = 0; i < variants.length; i++) {
            if (variants[i].quality >= min) {
              items.push({ quality: variants[i].quality, label: normalizeQualityLabel(variants[i].quality), file: ctx.hls(variants[i].file) });
            }
          }
          var qm = buildQualityMap(items, min);
          if (!qm) return cb(Err('cdn_low_quality', 'CDNVideoHub: не найдено подходящее качество'));
          var qualities = Object.keys(qm.map).map(function (k) { return { label: k, quality: parseQuality(k), paid: false }; });
          qualities.sort(function (a, b) { return b.quality - a.quality; });
          cb(null, { url: qm.url, quality: qm.map, qualityMax: qm.max, qualities: qualities, provider: 'CDNVideoHub' });
        });
      });
    }
    function search(ctx, movie, cb) {
      var pr = proxyRequired(ctx);
      if (pr) return cb(pr);
      var sid = searchId(movie);
      if (!sid) return cb(null, null);
      var minQuality = parseIntSafe(ctx.settings.minQuality, 0);
      if (isNaN(minQuality) || minQuality < 0) minQuality = 0;
      var url = BASE + 'playlist?pub=2058&aggr=' + sid.aggr + '&id=' + encodeURIComponent(sid.id) + '&inct=true';
      ctx.request(url, { timeout: 18000 }, function (err, res) {
        if (err) return cb(err);
        if (res.status === 204) return cb(null, null);
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        var json = parseJson(res.text, null);
        if (!json || !json.items || !json.items.length) return cb(null, null);
        var vt = json.vt || '';
        var items = json.items.slice();
        function makeLeaf(it, extraMeta) {
          return {
            type: 'play',
            provider: 'CDNVideoHub',
            voiceName: voiceName(it),
            voiceId: it.voiceId || it.voiceStudio || '',
            title: voiceName(it),
            meta: extraMeta ? extraMeta + ' · CDNVideoHub' : 'CDNVideoHub',
            play: function (done) { resolveMovieStream(ctx, it, vt, minQuality, done); }
          };
        }
        if (!json.isSerial) {
          // Probe first voice for availability/quality
          resolveMovieStream(ctx, items[0], vt, minQuality, function (pe, stream) {
            if (pe) {
              if (['cdn_no_video', 'cdn_low_quality'].indexOf(pe.code) !== -1) return cb(null, null);
              return cb(pe);
            }
            var root = [];
            for (var i = 0; i < items.length; i++) root.push(makeLeaf(items[i]));
            cb(null, {
              source: { id: ID, name: NAME, color: COLOR },
              kind: 'movie',
              qualityMax: stream.qualityMax || minQuality,
              qualityMaxLabel: qualityName(stream.qualityMax || minQuality),
              meta: 'Фильм · ' + items.length + ' ' + plural(items.length, ['перевод', 'перевода', 'переводов']),
              root: root
            });
          });
          return;
        }
        // Series: group by voice -> seasons -> episodes
        var voiceMap = {}, voices = [];
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var vn = voiceName(it);
          if (!voiceMap[vn]) { voiceMap[vn] = []; voices.push(vn); }
          voiceMap[vn].push(it);
        }
        // Probe first episode for availability/quality
        resolveMovieStream(ctx, items[0], vt, minQuality, function (pe, stream) {
          if (pe) {
            if (['cdn_no_video', 'cdn_low_quality'].indexOf(pe.code) !== -1) return cb(null, null);
            return cb(pe);
          }
          var root = [];
          voices.forEach(function (vn) {
            (function (vName) {
              var vItems = voiceMap[vName];
              var seasonMap = {}, seasonIds = [];
              vItems.forEach(function (ep) {
                var s = String(ep.season || 1);
                if (!seasonMap[s]) { seasonMap[s] = []; seasonIds.push(s); }
                seasonMap[s].push(ep);
              });
              seasonIds.sort(function (a, b) { return (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0); });
              root.push({
                type: 'folder',
                provider: 'CDNVideoHub',
                voiceName: vName,
                _episodes: vItems.map(function (ep) {
                  return { season: parseInt(ep.season, 10) || 1, episode: parseInt(ep.episode, 10) || 1 };
                }),
                title: vName,
                meta: 'CDNVideoHub · ' + seasonIds.length + ' ' + plural(seasonIds.length, ['сезон', 'сезона', 'сезонов']),
                probe: function (cb) {
                  var firstEp = vItems[0];
                  for (var z = 0; z < vItems.length; z++) {
                    if (vItems[z] && vItems[z].vkId) { firstEp = vItems[z]; break; }
                  }
                  if (!firstEp) return cb(null, null);
                  resolveMovieStream(ctx, firstEp, vt, minQuality, cb);
                },
                load: function (done) {
                  var seasonNodes = [];
                  seasonIds.forEach(function (s) {
                    (function (sidSeason) {
                      var eps = seasonMap[sidSeason].slice().sort(function (a, b) { return (parseInt(a.episode, 10) || 0) - (parseInt(b.episode, 10) || 0); });
                      seasonNodes.push({
                        type: 'folder',
                        provider: 'CDNVideoHub',
                        voiceName: vName,
                        seasonNumber: parseInt(sidSeason, 10) || 1,
                        _episodes: eps.map(function (ep) {
                          return { season: parseInt(ep.season, 10) || 1, episode: parseInt(ep.episode, 10) || 1 };
                        }),
                        title: 'Сезон ' + sidSeason,
                        meta: eps.length + ' ' + plural(eps.length, ['серия', 'серии', 'серий']),
                        load: function (done2) {
                          var nodes = [];
                          eps.forEach(function (ep) {
                            nodes.push({
                              type: 'play',
                              provider: 'CDNVideoHub',
                              voiceName: vName,
                              isEpisode: true,
                              season: parseInt(ep.season, 10) || 1,
                              episode: parseInt(ep.episode, 10) || 1,
                              title: 'Серия ' + (ep.episode || '?'),
                              meta: 'CDNVideoHub · ' + vName,
                              play: function (done3) { resolveMovieStream(ctx, ep, vt, minQuality, done3); }
                            });
                          });
                          done2(null, nodes);
                        }
                      });
                    })(s);
                  });
                  done(null, seasonNodes);
                }
              });
            })(vn);
          });
          cb(null, {
            source: { id: ID, name: NAME, color: COLOR },
            kind: 'series',
            qualityMax: stream.qualityMax || minQuality,
            qualityMaxLabel: qualityName(stream.qualityMax || minQuality),
            meta: 'Сериал · ' + voices.length + ' ' + plural(voices.length, ['озвучка', 'озвучки', 'озвучек']),
            root: root
          });
        });
      });
    }
    function health(ctx, cb) {
      var t0 = now();
      search(ctx, { title: 'Интерстеллар', imdb_id: 'tt0816692', year: 2014 }, function (err, res) {
        if (err) return cb({ ok: false, message: errorText(err), latency: now() - t0 });
        if (!res) return cb({ ok: false, message: 'Тестовый фильм не найден', latency: now() - t0 });
        cb({ ok: true, message: 'Доступно ' + qualityName(res.qualityMax) + ', поток через прокси', latency: now() - t0 });
      });
    }
    return { id: ID, name: NAME, color: COLOR, requiresProxy: true, search: search, health: health };
  })();

  // =========================================================================
  // Source: Collaps (no account; 1080p DASH)
  // =========================================================================

  var Collaps = (function () {
    var ID = 'collaps';
    var NAME = 'Collaps';
    var COLOR = '#2f9bff';
    var EMBED = 'https://api.nextembed.ws/embed/';
    var EMBED_ALT = 'https://api.kinogram.best/embed/';

    function extractPlayerJson(html) {
      var idx = String(html || '').indexOf('makePlayer({');
      if (idx < 0) return null;
      var start = html.indexOf('{', idx);
      var depth = 0, inStr = false, esc = false, quote = '';
      for (var i = start; i < html.length; i++) {
        var c = html.charAt(i);
        if (inStr) {
          if (esc) esc = false;
          else if (c === '\\') esc = true;
          else if (c === quote) inStr = false;
        } else {
          if (c === '"' || c === "'") { inStr = true; quote = c; }
          else if (c === '{') depth++;
          else if (c === '}') {
            depth--;
            if (depth === 0) {
              var js = html.slice(start, i + 1);
              try { return { ok: true, data: (new Function('return (' + js + ')'))() }; }
              catch (e) { return null; }
            }
          }
        }
      }
      return null;
    }
    function fetchEmbed(ctx, idPath, cb) {
      ctx.request(EMBED + idPath, { timeout: 18000 }, function (err, res) {
        if (err) return cb(err);
        if (res.status === 404 || res.status === 204) {
          if (EMBED_ALT) {
            return ctx.request(EMBED_ALT + idPath, { timeout: 18000 }, function (e2, r2) {
              if (e2) return cb(null, null);
              if (r2.status === 404 || r2.status === 204) return cb(null, null);
              if (r2.status !== 200) return cb(friendlyHttpError(null, r2.status));
              var j2 = extractPlayerJson(r2.text);
              cb(null, j2 ? j2.data : null);
            });
          }
          return cb(null, null);
        }
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        if (/видео недоступно/i.test(res.text)) return cb(null, null);
        var j = extractPlayerJson(res.text);
        cb(null, j ? j.data : null);
      });
    }
    function fetchMpdMax(ctx, mpdUrl, cb) {
      ctx.request(mpdUrl, { timeout: 18000 }, function (err, res) {
        if (err) return cb(err);
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        var t = res.text || '';
        var maxH = 0;
        var re = /<Representation\b[^>]*>/gi;
        var m;
        while ((m = re.exec(t))) {
          var tag = m[0];
          var w = tag.match(/\bwidth="(\d+)"/i);
          var h = tag.match(/\bheight="(\d+)"/i);
          var q = resolutionQuality(w ? w[1] : 0, h ? h[1] : 0);
          if (q > maxH) maxH = q;
        }
        if (!maxH) {
          // MPD bandwidth heuristics: find codecs/resolution; default 1080 if manifest exists
          maxH = 1080;
        }
        cb(null, maxH);
      });
    }
    function audioTracks(names, order) {
      if (!names || !names.length) return null;
      var arr = [];
      for (var i = 0; i < names.length; i++) {
        var name = names[i];
        if (!name || name === 'delete') continue;
        arr.push({ index: i, order: order && order[i] != null ? order[i] : 1000, name: name });
      }
      arr.sort(function (a, b) { return a.order - b.order; });
      return arr.map(function (x) { return { language: x.name }; });
    }
    function subtitles(cc) {
      if (!cc || !cc.length) return false;
      var out = [];
      for (var i = 0; i < cc.length; i++) {
        if (cc[i] && cc[i].url) out.push({ label: cc[i].name || ('Субтитры ' + (i + 1)), url: cc[i].url });
      }
      return out.length ? out : false;
    }
    function pickDash(obj) {
      if (!obj) return '';
      return obj.dash || obj.dasha || '';
    }
    function search(ctx, movie, cb) {
      var imdb = movie.imdb_id ? String(movie.imdb_id) : '';
      var kp = movie.kinopoisk_id ? String(movie.kinopoisk_id) : '';
      var idPath = imdb ? ('imdb/' + imdb) : (kp ? ('kp/' + kp) : '');
      if (!idPath) return cb(null, null);
      var minQuality = parseIntSafe(ctx.settings.minQuality, 0);
      if (isNaN(minQuality) || minQuality < 0) minQuality = 0;
      fetchEmbed(ctx, idPath, function (err, data) {
        if (err) return cb(err);
        if (!data) return cb(null, null);
        if (data.blocked) return cb(null, null);
        if (data.playlist && data.playlist.seasons) {
          // Series
          var seasons = data.playlist.seasons.slice().sort(function (a, b) { return (parseInt(a.season, 10) || 0) - (parseInt(b.season, 10) || 0); });
          var firstEp = null, firstSeason = null;
          for (var i = 0; i < seasons.length && !firstEp; i++) {
            var arr = seasons[i].episodes || [];
            for (var j = 0; j < arr.length; j++) {
              if (pickDash(arr[j])) { firstEp = arr[j]; firstSeason = seasons[i]; break; }
            }
          }
          if (!firstEp) return cb(null, null);
          fetchMpdMax(ctx, pickDash(firstEp), function (me, maxH) {
            if (me) return cb(null, null);
            if (maxH < minQuality) return cb(null, null);
            var cq = [{ label: normalizeQualityLabel(maxH), quality: maxH, paid: false }];
            var root = [];
            seasons.forEach(function (season) {
              (function (s) {
                var eps = (s.episodes || []).filter(function (e) { return !!pickDash(e); });
                if (!eps.length) return;
                root.push({
                  type: 'folder',
                  provider: 'Collaps',
                  seasonNumber: parseInt(s.season, 10) || 1,
                  _episodes: eps.map(function (ep) {
                    return { season: parseInt(s.season, 10) || 1, episode: parseInt(ep.episode, 10) || 1 };
                  }),
                  qualities: cq,
                  title: 'Сезон ' + (s.season || '?'),
                  meta: eps.length + ' ' + plural(eps.length, ['серия', 'серии', 'серий']) + ' · Collaps',
                  load: function (done) {
                    var nodes = [];
                    eps.forEach(function (ep) {
                      nodes.push({
                        type: 'play',
                        provider: 'Collaps',
                        isEpisode: true,
                        qualities: cq,
                        season: parseInt(s.season, 10) || 1,
                        episode: parseInt(ep.episode, 10) || 1,
                        title: 'Серия ' + (ep.episode || '?'),
                        meta: 'Collaps · DASH',
                        play: function (done2) {
                          var mpd = pickDash(ep);
                          fetchMpdMax(ctx, mpd, function (e3, q3) {
                            if (e3) return done2(e3);
                            if (q3 < minQuality) return done2(Err('collaps_low_quality', 'Collaps: максимум ' + q3 + 'p, нужно ' + minQuality + 'p+'));
                            var qmap = {};
                            qmap[normalizeQualityLabel(q3)] = mpd;
                            done2(null, {
                              url: mpd,
                              quality: qmap,
                              qualityMax: q3,
                              qualities: cq,
                              provider: 'Collaps',
                              subtitles: subtitles(ep.cc),
                              tracks: audioTracks(ep.audio && ep.audio.names, ep.audio && ep.audio.order)
                            });
                          });
                        }
                      });
                    });
                    done(null, nodes);
                  }
                });
              })(season);
            });
            if (!root.length) return cb(null, null);
            cb(null, {
              source: { id: ID, name: NAME, color: COLOR },
              kind: 'series',
              qualityMax: maxH,
              qualityMaxLabel: qualityName(maxH),
              meta: 'Сериал · ' + root.length + ' ' + plural(root.length, ['сезон', 'сезона', 'сезонов']) + ' · DASH',
              root: root
            });
          });
          return;
        }
        if (data.source) {
          var mpd = pickDash(data.source);
          if (!mpd) return cb(null, null);
          fetchMpdMax(ctx, mpd, function (me, maxH) {
            if (me) return cb(null, null);
            if (maxH < minQuality) return cb(null, null);
            var cqm = [{ label: normalizeQualityLabel(maxH), quality: maxH, paid: false }];
            var title = data.title || movie.title || 'Смотреть';
            cb(null, {
              source: { id: ID, name: NAME, color: COLOR },
              kind: 'movie',
              qualityMax: maxH,
              qualityMaxLabel: qualityName(maxH),
              meta: 'Фильм · DASH',
              root: [{
                type: 'play',
                provider: 'Collaps',
                qualities: cqm,
                title: title,
                meta: 'Collaps · DASH ' + qualityName(maxH),
                play: function (done2) {
                  var qmap = {};
                  qmap[normalizeQualityLabel(maxH)] = mpd;
                  done2(null, {
                    url: mpd,
                    quality: qmap,
                    qualityMax: maxH,
                    qualities: cqm,
                    provider: 'Collaps',
                    subtitles: subtitles(data.source.cc),
                    tracks: audioTracks(data.source.audio && data.source.audio.names, data.source.audio && data.source.audio.order)
                  });
                }
              }]
            });
          });
          return;
        }
        cb(null, null);
      });
    }
    function plural(n, forms) {
      var n10 = n % 10, n100 = n % 100;
      if (n10 === 1 && n100 !== 11) return forms[0];
      if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
      return forms[2];
    }
    function health(ctx, cb) {
      var t0 = now();
      search(ctx, { title: 'Оппенгеймер', imdb_id: 'tt15398776', year: 2023 }, function (err, res) {
        if (err) return cb({ ok: false, message: errorText(err), latency: now() - t0 });
        if (!res) return cb({ ok: false, message: 'Тестовый фильм не найден', latency: now() - t0 });
        cb({ ok: true, message: 'DASH ' + qualityName(res.qualityMax) + ' доступно', latency: now() - t0 });
      });
    }
    return { id: ID, name: NAME, color: COLOR, requiresProxy: false, search: search, health: health };
  })();

  // =========================================================================
  // Source: AniLibria (no account; anime; 1080p HLS)
  // =========================================================================

  var AniLibria = (function () {
    var ID = 'anilibria';
    var NAME = 'AniLibria';
    var COLOR = '#ff9f1a';
    var API = 'https://api.anilibria.app/api/v1/';

    function titlesOf(item) {
      var n = item.name || {};
      return [n.main, n.english, n.alternative].filter(Boolean);
    }
    function scoreItem(item, movie) {
      var title = movie.title || movie.name || '';
      var orig = movie.original_title || movie.original_name || '';
      var year = parseInt(String(movie.year || movie.release_date || movie.first_air_date || '').slice(0, 4), 10) || 0;
      var titles = titlesOf(item);
      var score = 0;
      for (var i = 0; i < titles.length; i++) {
        if (equalTitle(titles[i], title) || (orig && equalTitle(titles[i], orig))) score = Math.max(score, 100);
        else if (containsTitle(titles[i], title) || (orig && containsTitle(titles[i], orig))) score = Math.max(score, 45);
      }
      if (score > 0 && year && item.year) {
        if (item.year === year) score += 20;
        else if (Math.abs(item.year - year) <= 2) score += 8;
        else score -= 15;
      }
      return score;
    }
    function searchTitle(ctx, query, cb) {
      var url = API + 'app/search/releases?query=' + encodeURIComponent(query);
      ctx.request(url, { timeout: 18000 }, function (err, res) {
        if (err) return cb(err);
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        var json = parseJson(res.text, []);
        if (!Array.isArray(json)) json = [];
        cb(null, json);
      });
    }
    function loadRelease(ctx, id, cb) {
      ctx.request(API + 'anime/releases/' + encodeURIComponent(id), { timeout: 18000 }, function (err, res) {
        if (err) return cb(err);
        if (res.status !== 200) return cb(friendlyHttpError(null, res.status));
        var json = parseJson(res.text, null);
        if (!json) return cb(Err('anilibria_bad_json', 'AniLibria вернула некорректный ответ'));
        cb(null, json);
      });
    }
    function search(ctx, movie, cb) {
      var title = movie.title || movie.name || movie.original_title || '';
      if (!title) return cb(null, null);
      var minQuality = parseIntSafe(ctx.settings.minQuality, 0);
      if (isNaN(minQuality) || minQuality < 0) minQuality = 0;
      searchTitle(ctx, title, function (err, list) {
        if (err) return cb(err);
        function pick(items) {
          var best = null, bestScore = 0;
          for (var i = 0; i < items.length; i++) {
            var sc = scoreItem(items[i], movie);
            if (sc > bestScore) { best = items[i]; bestScore = sc; }
          }
          return best;
        }
        var found = pick(list);
        if (!found && movie.original_title && movie.original_title !== title) {
          return searchTitle(ctx, movie.original_title, function (e2, list2) {
            if (e2) return cb(e2);
            finish(pick(list2));
          });
        }
        finish(found);
        function finish(item) {
          if (!item) return cb(null, null);
          loadRelease(ctx, item.id, function (e3, rel) {
            if (e3) return cb(e3);
            if (!rel) return cb(null, null);
            if (rel.is_blocked_by_copyrights || rel.is_blocked_by_geo) return cb(null, null);
            // AniLibria offers 1080p maximum; hide it when a higher minimum is requested.
            var eps = minQuality > 1080 ? [] : (rel.episodes || []).filter(function (ep) { return ep && ep.hls_1080; });
            if (!eps.length) return cb(null, null);
            function epNode(ep, idx) {
              var num = ep.ordinal != null ? ep.ordinal : (ep.sort_order != null ? ep.sort_order : idx + 1);
              var name = ep.name ? (' · ' + ep.name) : '';
              return {
                type: 'play',
                provider: 'AniLibria',
                isEpisode: true,
                qualities: [{ label: '1080p', quality: 1080, paid: false }],
                season: 1,
                episode: parseInt(num, 10) || (idx + 1),
                title: 'Серия ' + num,
                meta: 'AniLibria 1080p' + (ep.name ? ' · ' + ep.name : ''),
                play: function (done2) {
                  done2(null, {
                    url: ep.hls_1080,
                    quality: { '1080p': ep.hls_1080 },
                    qualityMax: 1080,
                    qualities: [{ label: '1080p', quality: 1080, paid: false }],
                    provider: 'AniLibria',
                    title: (rel.name && rel.name.main ? rel.name.main : title) + ' — Серия ' + num
                  });
                }
              };
            }
            var root = [];
            var isMovie = rel.type && rel.type.value === 'MOVIE';
            if (isMovie && eps.length === 1) {
              root.push({
                type: 'play',
                provider: 'AniLibria',
                qualities: [{ label: '1080p', quality: 1080, paid: false }],
                title: rel.name && rel.name.main ? rel.name.main : title,
                meta: 'AniLibria · 1080p',
                play: function (done2) {
                  done2(null, {
                    url: eps[0].hls_1080,
                    quality: { '1080p': eps[0].hls_1080 },
                    qualityMax: 1080,
                    qualities: [{ label: '1080p', quality: 1080, paid: false }],
                    provider: 'AniLibria',
                    title: rel.name && rel.name.main ? rel.name.main : title
                  });
                }
              });
            } else {
              eps.forEach(function (ep, idx) { root.push(epNode(ep, idx)); });
            }
            cb(null, {
              source: { id: ID, name: NAME, color: COLOR },
              kind: isMovie ? 'movie' : 'series',
              qualityMax: 1080,
              qualityMaxLabel: '1080p',
              meta: (isMovie ? 'Аниме-фильм' : 'Аниме-сериал') + ' · ' + eps.length + ' ' + (isMovie ? 'озвучка' : plural(eps.length, ['серия', 'серии', 'серий'])) + ' · 1080p',
              root: root
            });
          });
        }
      });
    }
    function health(ctx, cb) {
      var t0 = now();
      loadRelease(ctx, 9329, function (err, rel) {
        if (err) return cb({ ok: false, message: errorText(err), latency: now() - t0 });
        var ok = rel && rel.episodes && rel.episodes.some(function (e) { return !!e.hls_1080; });
        cb(ok ? { ok: true, message: '1080p HLS доступно', latency: now() - t0 } : { ok: false, message: 'Нет 1080p HLS в тестовом релизе', latency: now() - t0 });
      });
    }
    return { id: ID, name: NAME, color: COLOR, requiresProxy: false, search: search, health: health };
  })();

  // =========================================================================
  // Core registry
  // =========================================================================

  function getMovieSmoke() {
    return { title: 'Интерстеллар', original_title: 'Interstellar', year: 2014, imdb_id: 'tt0816692', kinopoisk_id: 258687 };
  }

  function enabledAdapters(settings) {
    var all = [Rezka, CDNVideoHub, Collaps, AniLibria];
    var en = (settings && settings.enabled) || {};
    return all.filter(function (a) { return en[a.id] !== false; });
  }

  function healthCheck(ctx, options, cb) {
    if (typeof options === 'function') { cb = options; options = {}; }
    options = options || {};
    var list = options.all ? [Rezka, CDNVideoHub, Collaps, AniLibria] : enabledAdapters(ctx.settings);
    var out = {};
    var pending = list.length;
    if (!pending) return cb({});
    list.forEach(function (adapter) {
      setTimeout(function () {
        var t0 = now();
        var guard = setTimeout(function () {
          if (!(adapter.id in out)) { out[adapter.id] = { ok: false, message: 'Таймаут проверки', latency: now() - t0, source: adapter.name }; checkDone(); }
        }, 30000);
        function checkDone() {
          clearTimeout(guard);
          pending--;
          if (pending <= 0) {
            var ordered = {};
            [Rezka, CDNVideoHub, Collaps, AniLibria].forEach(function (a) { if (out[a.id]) ordered[a.id] = out[a.id]; });
            cb(ordered);
          }
        }
        try {
          adapter.health(ctx, function (res) {
            if (adapter.id in out) return;
            out[adapter.id] = extend({ source: adapter.name }, res || { ok: false, message: 'Нет ответа' });
            checkDone();
          });
        } catch (e) {
          if (!(adapter.id in out)) {
            out[adapter.id] = { ok: false, message: errorText(e), latency: now() - t0, source: adapter.name };
            checkDone();
          }
        }
      }, 0);
    });
  }

  // =========================================================================
  // Best available quality lookup for Lampa cards (poster badges)
  // =========================================================================

  function qualityBadgeLabel(q) {
    q = parseInt(q, 10) || 0;
    if (q >= 2160) return '4K';
    if (q >= 1440) return '2K';
    if (q >= 1080) return 'FHD';
    if (q >= 720) return 'HD';
    if (q > 0) return 'SD';
    return '';
  }

  function makeLookupContext(settings, storage, minQuality, extra) {
    var st = extend({}, settings);
    st.minQuality = minQuality;
    if (extra) extend(st, extra);
    return makeContext({
      settings: st,
      get: function (key, def) {
        try {
          var v = storage.get(key, def);
          return v === undefined || v === null ? def : v;
        } catch (e) { return def; }
      },
      set: function (key, val) { try { storage.set(key, val); } catch (e) {} }
    });
  }

  function lookupCardQuality(card, settings, storage, tmdb, cb) {
    var finished = false;
    function done(q) {
      if (finished) return;
      finished = true;
      cb(parseInt(q, 10) || 0);
    }
    try {
      var info = movieInfo(card || {});
      var movie = extend({}, card || {});
      movie.title = info.title;
      movie.original_title = info.original_title;
      movie.year = info.year;
      movie.imdb_id = info.imdb_id;
      movie.kinopoisk_id = info.kinopoisk_id;
      movie.id = info.id;
      var guard = setTimeout(function () { done(0); }, 14500);
      function finish(q) { clearTimeout(guard); done(q); }

      function afterIds() {
        var en = settings.enabled || {};
        var tasks = [];
        var hasIds = !!(info.imdb_id || info.kinopoisk_id);
        if (en.cdnvideohub && hasIds) {
          tasks.push({ run: function (ctx, cb2) { CDNVideoHub.search(ctx, movie, cb2); } });
        }
        if (en.collaps && hasIds) {
          tasks.push({ run: function (ctx, cb2) { Collaps.search(ctx, movie, cb2); } });
        }
        if (en.anilibria && isAnimeContent(card)) {
          tasks.push({ run: function (ctx, cb2) { AniLibria.search(ctx, movie, cb2); } });
        }
        var best = 0;
        var pending = tasks.length;
        var ctxFast = makeLookupContext(settings, storage, 0);
        var fastDone = false;
        function afterFast() {
          if (fastDone) return;
          fastDone = true;
          if (best >= 1080 || !en.rezka) return finish(best);
          if (!info.title && !info.original_title) return finish(best);
          var ctxRez = makeLookupContext(settings, storage, 0, { badgeOnly: true });
          var rezDone = false;
          var rezTimer = setTimeout(function () {
            if (!rezDone) { rezDone = true; finish(best); }
          }, 10500);
          try {
            Rezka.search(ctxRez, movie, function (err, res) {
              if (rezDone) return;
              rezDone = true;
              clearTimeout(rezTimer);
              if (!err && res && res.qualityMax > best) best = res.qualityMax;
              finish(best);
            });
          } catch (e) {
            if (!rezDone) { rezDone = true; clearTimeout(rezTimer); finish(best); }
          }
        }
        if (!pending) return afterFast();
        tasks.forEach(function (task) {
          var taskDone = false;
          var timer = setTimeout(function () {
            if (taskDone) return;
            taskDone = true;
            pending--;
            if (pending <= 0) afterFast();
          }, 6000);
          function cb2(err, res) {
            if (taskDone) return;
            taskDone = true;
            clearTimeout(timer);
            if (!err && res && res.qualityMax > best) best = res.qualityMax;
            pending--;
            if (pending <= 0) afterFast();
          }
          try { task.run(ctxFast, cb2); } catch (e) { cb2(e); }
        });
      }

      if (info.imdb_id || info.kinopoisk_id || !info.id || !tmdb ||
          typeof tmdb.api !== 'function' || typeof tmdb.key !== 'function') {
        return afterIds();
      }
      var src = String(card && card.source || 'tmdb');
      if (src && src !== 'tmdb' && src !== 'cub') return afterIds();
      var isTv = card && (card.media_type === 'tv' || card.first_air_date || card.original_name ||
        card.number_of_seasons || card.seasons || card.name);
      var type = isTv ? 'tv' : 'movie';
      var url;
      try {
        url = tmdb.api(type + '/' + info.id + '/external_ids?api_key=' + tmdb.key() + '&language=ru');
      } catch (e) { return afterIds(); }
      var idDone = false;
      var idTimer = setTimeout(function () {
        if (!idDone) { idDone = true; afterIds(); }
      }, 2200);
      var ctxDirect = makeLookupContext(settings, storage, 0);
      ctxDirect.request(url, { timeout: 2000, direct: true }, function (err, res) {
        if (idDone) return;
        idDone = true;
        clearTimeout(idTimer);
        if (!err && res && res.status === 200) {
          var j = parseJson(res.text, null);
          if (j && j.imdb_id) { info.imdb_id = j.imdb_id; movie.imdb_id = j.imdb_id; }
          if (j && j.kinopoisk_id) { info.kinopoisk_id = j.kinopoisk_id; movie.kinopoisk_id = j.kinopoisk_id; }
        }
        afterIds();
      });
    } catch (e) { done(0); }
  }

  // =========================================================================
  // Node test exports (not reached in Lampa browser/NW.js where window exists)
  // =========================================================================

  var Core = {
    version: VERSION,
    makeContext: makeContext,
    adapters: { rezka: Rezka, cdnvideohub: CDNVideoHub, collaps: Collaps, anilibria: AniLibria },
    adapterList: [Rezka, CDNVideoHub, Collaps, AniLibria],
    enabledAdapters: enabledAdapters,
    healthCheck: healthCheck,
    helpers: {
      buildQualityMap: buildQualityMap,
      parseQuality: parseQuality,
      qualityName: qualityName,
      qualityBadgeLabel: qualityBadgeLabel,
      parseJson: parseJson,
      normalizeProxy: normalizeProxy,
      hlsUrlFor: hlsUrlFor,
      decodeUrl: Rezka._decodeUrl || null
    },
    cardBadges: {
      lookup: lookupCardQuality
    }
  };

  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') {
    module.exports = Core;
    return;
  }

  // =========================================================================
  // Lampa integration
  // =========================================================================

  if (!global.Lampa || window.__sourcehubLoaded) return;
  window.__sourcehubLoaded = true;

  var L = global.Lampa;

  function isAndroidDevice() {
    try { return !!(L.Platform && L.Platform.is && L.Platform.is('android')); } catch (e) { return false; }
  }

  function hasDashSupport() {
    try { return typeof dashjs !== 'undefined' && dashjs && dashjs.MediaPlayer; } catch (e) { return false; }
  }

  function isAnimeContent(card) {
    try {
      if (!card) return false;
      var lang = String(card.original_language || '').toLowerCase();
      if (lang === 'ja') return true;
      var genres = card.genres || [];
      var names = [];
      var hasAnimation = false;
      for (var i = 0; i < genres.length; i++) {
        var g = genres[i] || {};
        var nm = String(g.name || '').toLowerCase();
        if (nm) names.push(nm);
        if (g.id === 16 || /анимац|мультфильм|animation/.test(nm)) hasAnimation = true;
      }
      if (names.join(' ').indexOf('аниме') !== -1 || names.join(' ').indexOf('anime') !== -1) return true;
      if (card.genre_ids && card.genre_ids.indexOf && card.genre_ids.indexOf(16) !== -1) hasAnimation = true;
      if (hasAnimation && (lang === 'ja' || lang === 'zh' || lang === 'ko' || lang === 'cn')) return true;
      return false;
    } catch (e) { return false; }
  }

  function getBrowserSettings() {
    var st = L.Storage;
    function str(key, def) { var v = st.get(key, def); return v === undefined || v === null ? def : String(v); }
    var en = {
      rezka: boolVal(st.get('sourcehub_enable_rezka', true), true),
      cdnvideohub: boolVal(st.get('sourcehub_enable_cdnvideohub', true), true),
      // Collaps is DASH/VP9/AV1; many Lampa builds/players hang on it, so it is
      // opt-in (disabled by default).
      collaps: boolVal(st.get('sourcehub_enable_collaps', false), false) && !isAndroidDevice() && hasDashSupport(),
      anilibria: boolVal(st.get('sourcehub_enable_anilibria', true), true)
    };
    var savedProxy = trim(str('sourcehub_proxy', ''));
    var limitQuality = boolVal(st.get('sourcehub_quality_limit', false), false);
    var minSetting = parseIntSafe(str('sourcehub_min_quality', '1080'), 1080) || 1080;
    return {
      proxy: savedProxy,
      token: trim(str('sourcehub_proxy_token', '')),
      qualityLimit: limitQuality,
      minQuality: limitQuality ? minSetting : 0,
      rezkaMirror: trim(str('sourcehub_rezka_mirror', REZKA_DEFAULT_MIRROR)) || REZKA_DEFAULT_MIRROR,
      rezkaName: trim(str('sourcehub_rezka_name', '')) || trim(str('online_mod_rezka2_name', '')),
      rezkaPassword: str('sourcehub_rezka_password', '') || str('online_mod_rezka2_password', ''),
      hidePremiumVoices: boolVal(st.get('sourcehub_hide_premium_voices', true), true),
      rezkaDirect: boolVal(st.get('sourcehub_rezka_direct', true), true),
      enabled: en
    };
  }

  // Cross-device sync id: derived from the Lampa account (same on all devices
  // signed into the same account/profile) or from the manual sync code.
  function shSyncHash(str) {
    var h = 2166136261;
    str = String(str || '');
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }
  // Sync bucket is derived from the signed-in CUB/Lampa account: the same on
  // all of the user's devices, different for other accounts sharing the Worker.
  // No keys/tokens to enter, and nothing is derived from the proxy address.
  // Participation also requires Lampa's own CUB sync to be enabled on the
  // device: a TV with the account logged in only for plugins (sync off) stays
  // local and neither sees nor uploads history.
  function shSyncId(settings) {
    try {
      var permit = L.Account && L.Account.Permit;
      if (!permit || !permit.sync) return '';
      var user = permit.user;
      if (!user || !user.id) return '';
      var pid = 0;
      if (user.profile) pid = (typeof user.profile === 'object') ? (user.profile.id || 0) : (parseInt(user.profile, 10) || 0);
      if (!pid && permit.account && permit.account.profile) pid = parseInt(permit.account.profile.id, 10) || 0;
      var email = user.email || '';
      return 'a' + shSyncHash('sourcehub-account:' + user.id + ':' + pid + ':' + email);
    } catch (e) { return ''; }
  }

  function createBrowserContext() {
    return makeContext({
      settings: getBrowserSettings(),
      get: function (key, def) { var v = L.Storage.get(key, def); return v === undefined || v === null ? def : v; },
      set: function (key, val) { L.Storage.set(key, val); }
    });
  }

  function movieInfo(card) {
    card = card || {};
    var title = card.title || card.name || card.original_title || card.original_name || 'Без названия';
    var orig = card.original_title || card.original_name || '';
    var hashTitle = card.original_name || card.original_title || card.title || card.name || title;
    var year = parseInt(String(card.release_date || card.first_air_date || card.year || '').slice(0, 4), 10) || 0;
    return {
      title: title,
      original_title: orig,
      hash_title: hashTitle,
      year: year,
      imdb_id: card.imdb_id || '',
      kinopoisk_id: card.kinopoisk_id || card.kp_id || '',
      id: card.id || '',
      raw: card
    };
  }

  function injectStyles() {
    if (document.getElementById('sourcehub-styles')) return;
    var css = [
      '.sourcehub-head{padding:0.65em 1.2em 0.45em;display:flex;flex-direction:column;gap:0.25em;}',
      '.sourcehub-head__row{display:flex;align-items:flex-start;justify-content:space-between;gap:0.8em;}',
      '.sourcehub-head__right{display:flex;flex-direction:column;align-items:flex-end;gap:0.35em;flex-shrink:0;}',
      '.sourcehub-head__titleblock{min-width:0;display:flex;flex-direction:column;gap:0.12em;}',
      '.sourcehub-head__series{font-size:0.8em;color:rgba(255,255,255,0.68);line-height:1.25;}',
      '.sourcehub-head__crumbs{font-size:0.78em;color:rgba(255,255,255,0.5);margin-top:0.1em;}',
      '.sourcehub-brand{display:inline-flex;align-items:center;gap:0.45em;font-size:0.67em;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#93c5fd;}',
      '.sourcehub-brand__dot{width:0.7em;height:0.7em;border-radius:50%;background:linear-gradient(135deg,#7c5cff,#2f9bff 55%,#2be3a5);box-shadow:0 0 10px rgba(47,155,255,0.55);}',
      '.sourcehub-head__title{font-size:1.45em;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '.sourcehub-head__sub{font-size:0.82em;color:rgba(255,255,255,0.55);display:flex;align-items:center;gap:0.5em;flex-wrap:wrap;}',
      '.sourcehub-pill{display:inline-flex;align-items:center;gap:0.35em;padding:0.14em 0.6em;border-radius:999px;background:rgba(255,255,255,0.12);color:#fff;font-size:0.92em;line-height:1.5;}',
      '.sourcehub-pill--ok{background:rgba(46,204,113,0.2);color:#7ff0a8;}',
      '.sourcehub-pill--wait{background:rgba(255,255,255,0.12);color:rgba(255,255,255,0.75);}',
      '.sourcehub-pill--warn{background:rgba(255,184,76,0.2);color:#ffd08a;}',
      '.sourcehub-dot{width:0.55em;height:0.55em;border-radius:50%;display:inline-block;background:#ffd08a;}',
      '.sourcehub-dot--ok{background:#4ade80;}.sourcehub-dot--bad{background:#ff6b6b;}',
      '.sourcehub-page{padding:0 0 1em;}',
      '.sourcehub-list{padding:0 0.8em;}',
      '.sourcehub-group-title{font-size:0.78em;letter-spacing:0.08em;text-transform:uppercase;color:rgba(255,255,255,0.45);padding:0.85em 0.6em 0.35em;}',
      '.sourcehub-item{position:relative;overflow:hidden;display:flex;align-items:center;gap:0.85em;padding:0.72em 0.9em;margin:0.28em 0;border-radius:12px;background:rgba(255,255,255,0.055);border:1px solid rgba(255,255,255,0.045);transition:background .15s,transform .15s;outline:none;}',
      '.sourcehub-item__progress{position:absolute;left:0;bottom:0;height:2px;background:linear-gradient(90deg,#2f9bff,#2be3a5);border-radius:0 2px 2px 0;opacity:.95;max-width:100%;}',
      '.sourcehub-scroll .sourcehub-list{padding-bottom:7em;}',
      '.sourcehub-scroll .sourcehub-empty{margin-bottom:7em;}',
      '.sourcehub-item.focus{background:rgba(255,255,255,0.16);border-color:rgba(147,197,253,0.5);transform:scale(1.012);box-shadow:0 0 0 1px rgba(47,155,255,0.25),0 8px 24px rgba(0,0,0,0.25);}',
      '.sourcehub-item__icon{flex:0 0 auto;width:2.7em;height:2.7em;border-radius:10px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:0.9em;letter-spacing:0.02em;box-shadow:inset 0 0 0 1px rgba(255,255,255,0.18);}',
      '.sourcehub-icon--rezka{background:linear-gradient(135deg,#ff5f57,#ff9f43);}',
      '.sourcehub-icon--cdnvideohub{background:linear-gradient(135deg,#7c5cff,#4f46e5);}',
      '.sourcehub-icon--collaps{background:linear-gradient(135deg,#2f9bff,#06b6d4);}',
      '.sourcehub-icon--anilibria{background:linear-gradient(135deg,#ff9f1a,#f43f5e);}',
      '.sourcehub-item__body{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:0.16em;}',
      '.sourcehub-item__title{font-size:1.05em;font-weight:600;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '.sourcehub-item__meta{font-size:0.8em;color:rgba(255,255,255,0.54);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '.sourcehub-item__qualities{display:flex;flex-wrap:wrap;gap:0.3em;margin-top:0.28em;}',
      '.sourcehub-healthbar{display:flex;flex-direction:column;align-items:flex-end;gap:0.28em;}',
      '.sourcehub-healthchip{display:inline-flex;align-items:center;gap:0.35em;font-size:0.74em;padding:0.14em 0.55em;border-radius:999px;background:rgba(255,255,255,0.07);color:rgba(255,255,255,0.8);white-space:nowrap;}',
      '.sourcehub-healthchip--ok{background:rgba(74,222,128,0.10);color:#b9f6ca;}',
      '.sourcehub-healthchip--bad{background:rgba(255,107,107,0.12);color:#ffb0b0;}',
      '.sourcehub-healthchip--off{opacity:0.45;}',
      '.sourcehub-healthchip__name{font-weight:600;}',
      '.sourcehub-healthchip__lat{opacity:0.65;}',
      '.sourcehub-q{display:inline-flex;align-items:center;gap:0.22em;font-size:0.7em;font-weight:600;line-height:1.3;padding:0.1em 0.45em;border-radius:5px;background:rgba(147,197,253,0.14);color:#bfdbfe;letter-spacing:0.01em;}',
      '.sourcehub-q--paid{background:rgba(246,211,101,0.16);color:#f6d365;}',
      '.sourcehub-q--wait{background:rgba(255,255,255,0.07);color:rgba(255,255,255,0.4);font-weight:500;}',
      '.sourcehub-lock{width:0.85em;height:0.85em;display:inline-block;flex:0 0 auto;}',
      '.sourcehub-item__badge{flex:0 0 auto;font-size:0.75em;font-weight:700;padding:0.22em 0.55em;border-radius:7px;background:rgba(255,255,255,0.14);color:#fff;letter-spacing:0.02em;}',
      '.sourcehub-item__badge--gold{background:linear-gradient(135deg,#e0a84c,#f6d365);color:#211a0a;}',
      '.sourcehub-item__badge--premium{background:linear-gradient(135deg,#7c5cff,#a855f7);color:#fff;}',
      '.sourcehub-item--continue{border-color:rgba(43,227,165,0.35);background:rgba(43,227,165,0.08);}',
      '.sourcehub-item__arrow{flex:0 0 auto;font-size:1.35em;color:rgba(255,255,255,0.55);line-height:1;}',
      '.sourcehub-item--play .sourcehub-item__arrow{color:#7ff0a8;}',
      '.sourcehub-item--loading{opacity:0.75;}',
      '.sourcehub-item--loading .sourcehub-item__arrow:after{content:"";display:inline-block;width:0.85em;height:0.85em;border:2px solid rgba(255,255,255,0.25);border-top-color:#fff;border-radius:50%;animation:sourcehub-spin .8s linear infinite;}',
      '.sourcehub-item--loading .sourcehub-item__arrow{font-size:0;}',
      '@keyframes sourcehub-spin{to{transform:rotate(360deg)}}',
      '.sourcehub-progress{padding:0.9em 0.9em 0.2em;color:rgba(255,255,255,0.65);font-size:0.85em;}',
      '.sourcehub-skeleton{display:flex;align-items:center;gap:0.85em;padding:0.72em 0.9em;margin:0.28em 0;border-radius:12px;background:rgba(255,255,255,0.035);}',
      '.sourcehub-skeleton__icon{width:2.7em;height:2.7em;border-radius:10px;background:rgba(255,255,255,0.08);animation:sourcehub-pulse 1.4s ease-in-out infinite;}',
      '.sourcehub-skeleton__lines{flex:1;}',
      '.sourcehub-skeleton__line{height:0.7em;border-radius:5px;background:rgba(255,255,255,0.08);margin:0.3em 0;animation:sourcehub-pulse 1.4s ease-in-out infinite;}',
      '.sourcehub-skeleton__line--short{width:42%;}',
      '@keyframes sourcehub-pulse{0%,100%{opacity:0.45}50%{opacity:0.9}}',
      '.sourcehub-empty{padding:1.6em 1.2em;text-align:center;color:rgba(255,255,255,0.75);}',
      '.sourcehub-empty__title{font-size:1.15em;font-weight:600;color:#fff;margin-bottom:0.35em;}',
      '.sourcehub-empty__text{font-size:0.87em;color:rgba(255,255,255,0.55);line-height:1.45;}',
      '.sourcehub-modal{padding:0.4em 0.2em 0.2em;}',
      '.sourcehub-modal__msg{font-size:1em;line-height:1.5;color:#fff;margin-bottom:1em;}',
      '.sourcehub-modal__hint{font-size:0.85em;color:rgba(255,255,255,0.6);line-height:1.45;margin-bottom:1em;}',
      '.sourcehub-modal__actions{display:flex;gap:0.6em;flex-wrap:wrap;margin-top:1em;}',
      '.sourcehub-modal__btn{display:inline-block;padding:0.6em 1.2em;border-radius:10px;background:rgba(255,255,255,0.15);color:#fff;font-size:0.95em;}',
      '.sourcehub-modal__btn.focus{background:rgba(255,255,255,0.28);}',
      '.sourcehub-health{list-style:none;margin:0;padding:0;}',
      '.sourcehub-health__item{display:flex;gap:0.7em;align-items:flex-start;padding:0.55em 0;border-bottom:1px solid rgba(255,255,255,0.08);}',
      '.sourcehub-health__item:last-child{border-bottom:0;}',
      '.sourcehub-health__name{font-weight:600;color:#fff;font-size:0.95em;}',
      '.sourcehub-health__meta{font-size:0.8em;color:rgba(255,255,255,0.55);line-height:1.35;}',
      '.sourcehub-health__badge{font-size:0.72em;padding:0.1em 0.45em;border-radius:6px;margin-left:0.35em;}',
      '.sourcehub-health__badge--ok{background:rgba(74,222,128,0.18);color:#7ff0a8;}',
      '.sourcehub-health__badge--bad{background:rgba(255,107,107,0.18);color:#ffb0b0;}',
      '.sourcehub-badge-inline{display:inline-flex;align-items:center;justify-content:center;padding:0.15em 0.5em;border-radius:6px;background:linear-gradient(135deg,#e0a84c,#f6d365);color:#211a0a;font-weight:700;font-size:0.8em;margin-right:0.4em;}',
      '.sourcehub-empty{margin:0 0.8em;}',
      '.sourcehub-item__actions{display:flex;align-items:center;gap:0.7em;}',
      '.full-start__button.view--sourcehub .sourcehub-btn-icon,.full-start__button.sourcehub-shortcut .sourcehub-btn-icon{width:1.55em;height:1.55em;min-width:1.55em;flex:0 0 auto;}',
      '.full-start__button.sourcehub-shortcut .sourcehub-btn-icon{filter:drop-shadow(0 .16em .35em rgba(47,155,255,0.35));}',
      '.full-start__button.sourcehub-shortcut{background:rgba(0,0,0,0.3);}',
      '.full-start__button.sourcehub-shortcut.focus{background:#fff;color:#111;}',
      '.full-start__button.sourcehub-shortcut span{margin-left:.55em;}',
      '.full-start__button.view--sourcehub{position:relative;}',
      '.full-start__button.view--sourcehub:before{content:"";position:absolute;inset:-1px;border-radius:inherit;background:linear-gradient(135deg,rgba(124,92,255,0.35),rgba(47,155,255,0.22),rgba(43,227,165,0.28));opacity:0;transition:opacity .18s;pointer-events:none;}',
      '.full-start__button.view--sourcehub.focus:before{opacity:1;}',
      '.sourcehub-card-quality{pointer-events:none;}'
    ].join('\n');
    var style = document.createElement('style');
    style.id = 'sourcehub-styles';
    style.type = 'text/css';
    style.appendChild(document.createTextNode(css));
    document.head.appendChild(style);
  }

  function escapeHtml(s) {
    return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function showErrorModal(title, message, extraHtml) {
    var restore = 'content';
    function close() { L.Modal.close(); L.Controller.toggle(restore); }
    var html = $('<div class="sourcehub-modal">' +
      '<div class="sourcehub-modal__msg">' + escapeHtml(message) + '</div>' +
      (extraHtml ? '<div class="sourcehub-modal__hint">' + extraHtml + '</div>' : '') +
      '<div class="sourcehub-modal__actions"><div class="selector sourcehub-modal__btn sourcehub-modal__ok">Понятно</div></div>' +
      '</div>');
    try {
      L.Modal.open({
        title: title || 'Ошибка',
        html: html,
        onBack: close
      });
      html.find('.sourcehub-modal__ok').on('hover:enter', close);
    } catch (e) {
      L.Noty.show(title + ': ' + message);
    }
  }

  function showDiagnosticsModal(fromSettings) {
    var restore = fromSettings ? 'settings' : 'content';
    function closeModal() { L.Modal.close(); L.Controller.toggle(restore); }
    var loading = $('<div class="sourcehub-modal"><div class="sourcehub-modal__msg">Проверяем источники…</div></div>');
    L.Modal.open({
      title: 'Проверка источников',
      html: loading,
      onBack: closeModal
    });
    function runCheck() {
      var ctx = createBrowserContext();
      healthCheck(ctx, { all: true }, function (res) {
        try { L.Storage.set('sourcehub_health_cache', { ts: Date.now(), results: res }); } catch (e) {}
        var items = '';
        var order = ['rezka', 'cdnvideohub', 'collaps', 'anilibria'];
        order.forEach(function (id) {
          var r = res[id];
          if (!r) return;
          items += '<li class="sourcehub-health__item">' +
            '<span class="sourcehub-dot ' + (r.ok ? 'sourcehub-dot--ok' : 'sourcehub-dot--bad') + '" style="margin-top:0.4em;flex:0 0 auto"></span>' +
            '<div style="flex:1;min-width:0">' +
            '<div class="sourcehub-health__name">' + escapeHtml(r.source || id) +
            '<span class="sourcehub-health__badge ' + (r.ok ? 'sourcehub-health__badge--ok' : 'sourcehub-health__badge--bad') + '">' + (r.ok ? 'OK' : 'ошибка') + '</span>' +
            (r.latency ? '<span class="sourcehub-health__badge" style="color:rgba(255,255,255,0.45)">' + (r.latency / 1000).toFixed(1) + ' с</span>' : '') +
            '</div>' +
            '<div class="sourcehub-health__meta">' + escapeHtml(r.message || '') + '</div>' +
            '</div></li>';
        });
        var proxy = normalizeProxy(ctx.settings.proxy);
        var info = proxy ? 'Прокси: подключён' : 'Прокси не настроен. HDrezka и CDNVideoHub требуют прокси.';
        var html = $('<div class="sourcehub-modal">' +
          '<div class="sourcehub-modal__hint">' + escapeHtml(info) + '</div>' +
          '<ul class="sourcehub-health">' + items + '</ul>' +
          '<div class="sourcehub-modal__actions">' +
            '<div class="selector sourcehub-modal__btn sourcehub-modal__retry">Повторить</div>' +
            '<div class="selector sourcehub-modal__btn sourcehub-modal__close">Закрыть</div>' +
          '</div>' +
          '</div>');
        html.find('.sourcehub-modal__retry').on('hover:enter', function () {
          L.Modal.update($('<div class="sourcehub-modal"><div class="sourcehub-modal__msg">Проверяем источники…</div></div>'));
          runCheck();
        });
        html.find('.sourcehub-modal__close').on('hover:enter', closeModal);
        try { L.Modal.update(html); } catch (e) { L.Modal.open({ title: 'Проверка источников', html: html, onBack: closeModal }); }
      });
    }
    runCheck();
  }

  // =========================================================================
  // Фильмоскоп Activity component
  // =========================================================================

  function ФильмоскопComponent(object) {
    var _this = this;
    var scroll = new L.Scroll({ mask: true, over: true });
    var files = new L.Explorer(object);
    var header = $('<div class="sourcehub-head"></div>');
    var ctx = createBrowserContext();
    var movie = movieInfo(object && object.movie);
    if (!isAnimeContent(movie.raw)) ctx.settings.enabled.anilibria = false;
    var initialized = false;
    var started = false;
    var destroyed = false;
    var stack = [];
    var results = [];
    var errors = [];
    var pending = 0;
    var status = 'loading';
    var lastFocused = null;
    var requestToken = 0;
    var pendingRequests = [];
    var probeQueue = [];
    var activeProbes = 0;
    var healthState = null;
    var healthLoading = false;
    var seriesNote = '';

    function makeCtxRequest(url, opts, cb) {
      // cancellable wrapper (we don't abort XHR, just ignore stale responses)
      ctx.request(url, opts, cb);
    }
    ctx.request = function (url, opts, cb) {
      if (typeof opts === 'function') { cb = opts; opts = {}; }
      var id = ++requestToken;
      pendingRequests.push(id);
      httpRequest(ctx, url, opts || {}, function (err, res) {
        if (destroyed) return;
        cb(err, res);
      });
    };

    function updateHeader() {
      var title = movie.title;
      var qsuffix = (ctx.settings.qualityLimit && ctx.settings.minQuality) ? (' · ' + qualityName(ctx.settings.minQuality) + '+') : '';
      var sub = '';
      if (status === 'loading') {
        sub = '<span class="sourcehub-pill sourcehub-pill--wait"><span class="sourcehub-dot"></span>Проверяем источники' + (pending > 0 ? ' · ' + pending : '') + '</span>';
      } else if (status === 'results') {
        sub = '<span class="sourcehub-pill sourcehub-pill--ok"><span class="sourcehub-dot sourcehub-dot--ok"></span>Найдено ' + results.length + ' ' + pluralRu(results.length, ['источник', 'источника', 'источников']) + qsuffix + (pending > 0 ? ' · проверяем ещё' : '') + '</span>';
      } else {
        sub = '<span class="sourcehub-pill sourcehub-pill--warn"><span class="sourcehub-dot"></span>Ничего не найдено' + qsuffix + '</span>';
      }
      header.html(
        '<div class="sourcehub-head__row">' +
          '<div class="sourcehub-head__titleblock">' +
            '<div class="sourcehub-brand"><span class="sourcehub-brand__dot"></span>Фильмоскоп</div>' +
            '<div class="sourcehub-head__title">' + escapeHtml(title) + '</div>' +
            '<div class="sourcehub-head__series' + (seriesNote ? '' : ' hide') + '">' + escapeHtml(seriesNote || '') + '</div>' +
            (stack.length > 1 ? '<div class="sourcehub-head__crumbs">' + escapeHtml(stack.map(function (s) { return s.title; }).join('  ›  ')) + '</div>' : '') +
          '</div>' +
          '<div class="sourcehub-head__right">' +
            '<div class="sourcehub-head__sub">' + sub + '</div>' +
            '<div class="sourcehub-healthbar">' + healthBarHtml() + '</div>' +
          '</div>' +
        '</div>'
      );
    }

    function formatSeriesDate(dateStr) {
      var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
      if (!m) return String(dateStr || '');
      var months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
      var d = parseInt(m[3], 10), mo = parseInt(m[2], 10) - 1, y = parseInt(m[1], 10);
      if (isNaN(d) || mo < 0 || mo > 11) return String(dateStr || '');
      return d + ' ' + months[mo] + (y !== new Date().getFullYear() ? ' ' + y : '');
    }

    function isStaleNextDate(ep) {
      if (!ep || !ep.air_date) return false;
      var t = Date.parse(String(ep.air_date) + 'T00:00:00');
      if (isNaN(t)) return false;
      var d0 = new Date();
      d0.setHours(0, 0, 0, 0);
      return t < d0.getTime();
    }

    function buildSeriesNote(data) {
      if (!data || typeof data !== 'object') return '';
      var next = data.next_episode_to_air || null;
      var last = data.last_episode_to_air || null;
      var d0 = new Date();
      d0.setHours(0, 0, 0, 0);
      var today = d0.getTime();
      function airTime(ep) {
        if (!ep || !ep.air_date) return NaN;
        var t = Date.parse(String(ep.air_date) + 'T00:00:00');
        return isNaN(t) ? NaN : t;
      }
      // TMDB may keep a stale next_episode_to_air whose date already passed
      if (next && next.air_date) {
        var nt = airTime(next);
        if (!isNaN(nt) && nt < today) next = null;
      }
      // Sometimes the upcoming episode is only present as last_episode_to_air (airs today or later)
      if (!next && last && last.air_date) {
        var lt = airTime(last);
        if (!isNaN(lt) && lt >= today) next = last;
      }
      if (next) {
        var ns = parseInt(next.season_number, 10) || parseInt(data.number_of_seasons, 10) || 1;
        var ne = parseInt(next.episode_number, 10) || 0;
        var text = 'Текущий сезон ' + ns + (ne ? ', следующая серия ' + ne : '');
        if (next.air_date) text += ' — ' + formatSeriesDate(next.air_date);
        else text += ' — дата не объявлена';
        return text;
      }
      var fin = 0;
      if (last) fin = parseInt(last.season_number, 10) || 0;
      if (!fin) fin = parseInt(data.number_of_seasons, 10) || 0;
      if (!fin) {
        try {
          var rec = getContinueRecord();
          if (rec && rec.isEpisode) fin = parseInt(rec.season, 10) || 0;
        } catch (e) {}
      }
      return 'Последний сезон ' + (fin || 1) + ' выпущен полностью';
    }

    function applySeriesData(data) {
      if (destroyed) return;
      seriesNote = buildSeriesNote(data);
      try {
        var el = header.find('.sourcehub-head__series');
        if (el.length) {
          if (seriesNote) el.text(seriesNote).removeClass('hide');
          else el.addClass('hide').text('');
        }
      } catch (e) {}
    }

    function fetchSeriesDetails(cb) {
      var raw = movie.raw || {};
      var src = String(raw.source || 'tmdb');
      if (!raw.id || (src && src !== 'tmdb')) return cb(null);
      var tmdb = L.TMDB;
      if (!tmdb || typeof tmdb.api !== 'function' || typeof tmdb.key !== 'function') return cb(null);
      var url;
      try { url = tmdb.api('tv/' + raw.id + '?api_key=' + tmdb.key() + '&language=ru'); } catch (e) { return cb(null); }
      ctx.request(url, { timeout: 5000, direct: true }, function (err, res) {
        if (destroyed || err || !res || res.status !== 200) return cb(null);
        var j = parseJson(res.text, null);
        cb(j || null);
      });
    }

    function storeSeriesDetails(j) {
      try {
        if (!movie.raw || !j) return;
        movie.raw.next_episode_to_air = j.next_episode_to_air || null;
        movie.raw.last_episode_to_air = j.last_episode_to_air || null;
        if (j.number_of_seasons !== undefined) movie.raw.number_of_seasons = j.number_of_seasons;
        if (j.number_of_episodes !== undefined) movie.raw.number_of_episodes = j.number_of_episodes;
      } catch (e) {}
    }

    function loadSeriesNote() {
      var raw = movie.raw || {};
      var isTv = raw.media_type === 'tv' || raw.first_air_date || raw.original_name || raw.number_of_seasons || raw.name;
      if (!isTv) { seriesNote = ''; return; }
      var hasNext = Object.prototype.hasOwnProperty.call(raw, 'next_episode_to_air');
      var hasLast = Object.prototype.hasOwnProperty.call(raw, 'last_episode_to_air');
      var hasSeasons = raw.number_of_seasons !== undefined || raw.number_of_episodes !== undefined;
      if (hasNext || hasLast || hasSeasons) {
        var d = {
          next_episode_to_air: raw.next_episode_to_air || null,
          last_episode_to_air: raw.last_episode_to_air || null,
          number_of_seasons: raw.number_of_seasons || raw.number_of_episodes || 0
        };
        applySeriesData(d);
        if (!isStaleNextDate(d.next_episode_to_air)) return;
        // Card data is outdated (its "next episode" already aired) — refresh from TMDB
        fetchSeriesDetails(function (j) {
          if (destroyed || !j) return;
          storeSeriesDetails(j);
          applySeriesData(j);
        });
        return;
      }
      // Card does not carry episode info — ask TMDB directly (as Lampa does)
      fetchSeriesDetails(function (j) {
        if (destroyed || !j) return;
        storeSeriesDetails(j);
        applySeriesData(j);
      });
    }

    function healthBarHtml() {
      if (!healthState) {
        if (healthLoading) return '<span class="sourcehub-healthchip"><span class="sourcehub-dot"></span>Проверяем источники…</span>';
        return '';
      }
      var order = [['rezka', 'HDrezka'], ['cdnvideohub', 'CDNVideoHub'], ['collaps', 'Collaps'], ['anilibria', 'AniLibria']];
      var parts = [];
      var en = ctx.settings.enabled || {};
      for (var i = 0; i < order.length; i++) {
        var id = order[i][0], name = order[i][1];
        if (en[id] === false) continue; // disabled sources are not shown at all
        var r = healthState[id];
        if (!r) continue;
        var ok = !!r.ok;
        var lat = r.latency ? ((r.latency / 1000).toFixed(1) + ' с') : '';
        parts.push('<span class="sourcehub-healthchip ' + (ok ? 'sourcehub-healthchip--ok' : 'sourcehub-healthchip--bad') + '" title="' + escapeHtml(r.message || '') + '">' +
          '<span class="sourcehub-dot ' + (ok ? 'sourcehub-dot--ok' : 'sourcehub-dot--bad') + '"></span>' +
          '<span class="sourcehub-healthchip__name">' + escapeHtml(name) + '</span>' +
          '<span class="sourcehub-healthchip__lat">' + (ok ? escapeHtml(lat) : 'ошибка') + '</span></span>');
      }
      return parts.join('');
    }

    function initHealth() {
      try {
        var cached = ctx.get('sourcehub_health_cache', null);
        if (cached && cached.results) {
          healthState = cached.results;
          var hasBad = false;
          for (var hk in cached.results) {
            if (Object.prototype.hasOwnProperty.call(cached.results, hk) && cached.results[hk] && !cached.results[hk].ok) { hasBad = true; break; }
          }
          if (!hasBad && Date.now() - (cached.ts || 0) < 5 * 60 * 1000) return;
        }
      } catch (e) {}
      if (healthLoading) return;
      healthLoading = true;
      updateHeader();
      var hctx = createBrowserContext();
      hctx.settings.enabled = ctx.settings.enabled;
      healthCheck(hctx, {}, function (res) {
        if (destroyed) return;
        healthLoading = false;
        healthState = res;
        try { ctx.set('sourcehub_health_cache', { ts: Date.now(), results: res }); } catch (e) {}
        updateHeader();
      });
    }

    function pluralRu(n, forms) {
      var n10 = n % 10, n100 = n % 100;
      if (n10 === 1 && n100 !== 11) return forms[0];
      if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
      return forms[2];
    }

    function refreshFocus() {
      setTimeout(function () {
        if (destroyed) return;
        try {
          L.Controller.collectionSet(scroll.render(), files.render());
          var first = scroll.render().find('.selector').first();
          if (first.length) {
            scroll.update(first, true);
            if (typeof Navigator !== 'undefined' && Navigator.focus) Navigator.focus(first[0]);
          }
        } catch (e) {}
      }, 20);
    }

    function clearScroll() {
      cancelQueuedProbes();
      try {
        scroll.clear();
        scroll.render().find('.empty').remove();
      } catch (e) {}
    }

    function makeItem(html, onClick) {
      var item = $(html);
      item.on('hover:enter', function () {
        if (item.hasClass('sourcehub-item--loading')) return;
        try { onClick(item); } catch (e) { showErrorModal('Ошибка', errorText(e)); }
      });
      item.on('hover:focus', function (e) {
        lastFocused = e.target;
        try { scroll.update($(e.target), true); } catch (err) {}
      });
      scroll.append(item);
      return item;
    }

    function sourceInitials(name) {
      var map = { 'HDrezka': 'HD', 'CDNVideoHub': 'CV', 'Collaps': 'CO', 'AniLibria': 'AN' };
      return map[name] || String(name || '?').slice(0, 2).toUpperCase();
    }

    function renderLoading() {
      clearScroll();
      updateHeader();
      var list = $('<div class="sourcehub-list"></div>');
      var contItem = makeContinueItem();
      if (contItem) list.append(contItem);
      var active = enabledAdapters(ctx.settings);
      active.forEach(function (a) {
        list.append('<div class="sourcehub-skeleton" data-source="' + a.id + '">' +
          '<div class="sourcehub-skeleton__icon" style="background:' + a.color + '33"></div>' +
          '<div class="sourcehub-skeleton__lines"><div class="sourcehub-skeleton__line"></div><div class="sourcehub-skeleton__line sourcehub-skeleton__line--short"></div></div>' +
          '</div>');
      });
      scroll.append(list);
      refreshFocus();
    }

    function renderResults() {
      clearScroll();
      updateHeader();
      var contItem = makeContinueItem();
      if (!results.length) {
        if (contItem) {
          contItem.css('margin-left', '0.8em').css('margin-right', '0.8em');
          scroll.append(contItem);
        }
        var box = $('<div class="sourcehub-empty">' +
          '<div class="sourcehub-empty__title">Нет доступных источников</div>' +
          '<div class="sourcehub-empty__text">' + (errors.length ? 'Ни один источник не дал видео. Подробности — в Настройки → Фильмоскоп → Проверить источники.' : 'Попробуйте повторить поиск или проверьте настройки прокси.') + '</div>' +
          '</div>');
        scroll.append(box);
        var retry = makeItem(
          '<div class="selector sourcehub-item sourcehub-item--play" style="margin-top:0.8em">' +
            '<div class="sourcehub-item__icon" style="background:#2ecc71">↻</div>' +
            '<div class="sourcehub-item__body"><div class="sourcehub-item__title">Повторить поиск</div><div class="sourcehub-item__meta">Проверить источники заново</div></div>' +
            '<div class="sourcehub-item__arrow">›</div>' +
          '</div>',
          function () { startSearch(); }
        );
        // append retry inside list container for padding
        retry.css('margin-left', '0.8em').css('margin-right', '0.8em');
        refreshFocus();
        return;
      }
      var listWrap = $('<div class="sourcehub-list"></div>');
      if (contItem) listWrap.append(contItem);
      results.forEach(function (res) {
        var img = $(
          '<div class="selector sourcehub-item" data-source="' + res.source.id + '">' +
            '<div class="sourcehub-item__icon sourcehub-icon--' + res.source.id + '">' + escapeHtml(sourceInitials(res.source.name)) + '</div>' +
            '<div class="sourcehub-item__body">' +
              '<div class="sourcehub-item__title">' + escapeHtml(res.source.name) + '</div>' +
              '<div class="sourcehub-item__meta">' + escapeHtml(res.meta || '') + '</div>' +
            '</div>' +
            '<div class="sourcehub-item__actions">' +
              '<div class="sourcehub-item__badge ' + ((res.qualityMax || 0) >= 1440 ? 'sourcehub-item__badge--gold' : '') + '">' + escapeHtml(res.qualityMaxLabel || qualityName(res.qualityMax || 0) || '—') + '</div>' +
              '<div class="sourcehub-item__arrow">›</div>' +
            '</div>' +
          '</div>'
        );
        img.on('hover:enter', function () { openSource(res); });
        img.on('hover:focus', function (e) { lastFocused = e.target; try { scroll.update($(e.target), true); } catch (err) {} });
        listWrap.append(img);
      });
      scroll.append(listWrap);
      refreshFocus();
    }

    function timelineViewForNode(node) {
      if (!node || node.type !== 'play') return null;
      if (!L.Timeline || typeof L.Timeline.view !== 'function' || !L.Utils || typeof L.Utils.hash !== 'function') return null;
      try {
        var raw = movie.raw || {};
        var titles = [];
        [movie.hash_title, raw.original_name, raw.original_title, movie.original_title, raw.title, raw.name, movie.title].forEach(function (t) {
          if (t && titles.indexOf(t) === -1) titles.push(t);
        });
        if (!titles.length) titles.push('');
        var meta = null;
        try {
          if (typeof L.Timeline.link === 'function' && raw) {
            meta = (node.season !== undefined && node.episode !== undefined)
              ? L.Timeline.link(raw, node.season, node.episode)
              : L.Timeline.link(raw);
          }
        } catch (e) { meta = null; }
        var firstView = null;
        for (var i = 0; i < titles.length; i++) {
          var title = titles[i];
          var hash;
          if (node.season !== undefined && node.episode !== undefined) {
            var sn = parseInt(node.season, 10) || 1;
            var en = parseInt(node.episode, 10) || 1;
            hash = L.Utils.hash([sn, sn > 10 ? ':' : '', en, title].join(''));
          } else {
            hash = L.Utils.hash(title);
          }
          var view = L.Timeline.view(hash, meta);
          if (!firstView) firstView = view;
          if (view && (view.percent || view.time || view.duration)) {
            node.timeline = view;
            return view;
          }
        }
        return firstView;
      } catch (e) { return null; }
    }

    function voiceMemoryKey() {
      var raw = movie.raw || {};
      var src = String(raw.source || 'tmdb');
      if (movie.id) return src + ':' + movie.id;
      return 't:' + normTitle(movie.hash_title || movie.title || '') + ':' + (movie.year || 0);
    }
    function readVoiceMemory() {
      try {
        var v = L.Storage.get('sourcehub_voice_memory', {});
        if (typeof v === 'string') v = parseJson(v, {});
        return v && typeof v === 'object' ? v : {};
      } catch (e) { return {}; }
    }
    function rememberPlayedVoice(node) {
      if (!node) return;
      var name = trim(node.voiceName || '');
      var id = node.voiceId !== undefined && node.voiceId !== null ? trim(String(node.voiceId)) : '';
      var provider = trim(node.provider || '');
      if (!name && !id && !provider) return;
      try {
        var all = readVoiceMemory();
        all[voiceMemoryKey()] = {
          provider: provider,
          voiceName: name,
          voiceId: id,
          isEpisode: !!node.isEpisode,
          season: node.season !== undefined ? node.season : undefined,
          episode: node.episode !== undefined ? node.episode : undefined,
          nodeTitle: node.title || '',
          ts: Date.now()
        };
        var keys = Object.keys(all);
        if (keys.length > 400) {
          keys.sort(function (a, b) { return ((all[a] && all[a].ts) || 0) - ((all[b] && all[b].ts) || 0); });
          keys.slice(0, keys.length - 400).forEach(function (k) { delete all[k]; });
        }
        L.Storage.set('sourcehub_voice_memory', all);
        if (provider) {
          L.Storage.set('sourcehub_last_provider', provider);
          L.Storage.set('sourcehub_last_provider_ts', Date.now());
        }
        try { syncPush(); } catch (e) {}
      } catch (e) {}
    }
    function getLastProvider() {
      try { return trim(L.Storage.get('sourcehub_last_provider', '')); } catch (e) { return ''; }
    }
    function sortResultsBySource(list) {
      if (!list || list.length < 2) return list;
      var rec = null;
      try { rec = readVoiceMemory()[voiceMemoryKey()] || null; } catch (e) {}
      var preferred = (rec && rec.provider) ? rec.provider : getLastProvider();
      list.sort(function (a, b) {
        if (preferred) {
          var an = a && a.source && a.source.name || '';
          var bn = b && b.source && b.source.name || '';
          var ap = an === preferred ? 1 : 0;
          var bp = bn === preferred ? 1 : 0;
          if (ap !== bp) return bp - ap;
        }
        return (b.qualityMax || 0) - (a.qualityMax || 0);
      });
      return list;
    }
    function voiceMatchScore(node, rec) {
      if (!node || !rec) return 0;
      var nName = normTitle(node.voiceName || '');
      var rName = normTitle(rec.voiceName || '');
      var nId = node.voiceId !== undefined && node.voiceId !== null ? String(node.voiceId) : '';
      var rId = rec.voiceId ? String(rec.voiceId) : '';
      var providerMatch = !rec.provider || node.provider === rec.provider;
      if (nId && rId && nId === rId && providerMatch) return 3;
      if (nName && rName && nName === rName && providerMatch) return 2;
      if (nName && rName && nName === rName) return 1;
      return 0;
    }
    function orderNodesByVoice(nodes) {
      if (!nodes || nodes.length < 2) return nodes;
      var rec = null;
      try { rec = readVoiceMemory()[voiceMemoryKey()] || null; } catch (e) {}
      if (!rec) return nodes;
      var scored = [];
      for (var i = 0; i < nodes.length; i++) {
        scored.push({ node: nodes[i], index: i, score: voiceMatchScore(nodes[i], rec) });
      }
      var any = false;
      for (var s = 0; s < scored.length; s++) if (scored[s].score > 0) { any = true; break; }
      if (!any) return nodes;
      scored.sort(function (a, b) { return b.score - a.score || a.index - b.index; });
      return scored.map(function (x) { return x.node; });
    }

    var resumeBusy = false;
    function recordFromTimeline() {
      try {
        var snap = getTimelineSnapshot();
        var key = cardKeyFor();
        if (!key) return null;
        var best = null;
        for (var h in snap) {
          if (!Object.prototype.hasOwnProperty.call(snap, h)) continue;
          var r = snap[h];
          if (!r || typeof r !== 'object') continue;
          if (String(r.card || '') !== key) continue;
          var pct = parseFloat(r.percent) || 0;
          if (pct <= 0) continue;
          var upd = parseFloat(r.updated) || 0;
          if (!best || upd > best.updated) best = { hash: h, season: r.season, episode: r.episode, percent: pct, updated: upd };
        }
        if (!best) return null;
        var isEp = best.season !== undefined && best.season !== null && best.episode !== undefined && best.episode !== null;
        var provider = chooseContinueProvider(getLastProvider());
        var sn = isEp ? (parseInt(best.season, 10) || 1) : undefined;
        var en = isEp ? (parseInt(best.episode, 10) || 1) : undefined;
        return {
          provider: provider,
          voiceName: '',
          voiceId: '',
          isEpisode: !!isEp,
          season: sn,
          episode: en,
          nodeTitle: isEp ? ('Серия ' + en) : '',
          ts: best.updated,
          fromTimeline: true
        };
      } catch (e) { return null; }
    }
    function getContinueRecord() {
      // Prefer this device's last played voice (remembers provider/voice too).
      try {
        var rec = readVoiceMemory()[voiceMemoryKey()];
        if (rec && rec.provider && typeof rec.isEpisode === 'boolean') return rec;
      } catch (e) {}
      // No local record (e.g. progress synced from another device): derive the
      // continue target from Lampa's timeline storage (synced via Lampa account).
      try {
        var synced = recordFromTimeline();
        if (synced) return synced;
      } catch (e) {}
      return null;
    }
    function recordProgress(rec) {
      if (!rec) return 0;
      var snap = getTimelineSnapshot();
      var titles = timelineTitleVariants();
      var useEp = !!(rec.isEpisode && rec.season !== undefined && rec.episode !== undefined);
      var sn = useEp ? (parseInt(rec.season, 10) || 1) : 0;
      var en = useEp ? (parseInt(rec.episode, 10) || 1) : 0;
      var best = 0;
      for (var i = 0; i < titles.length; i++) {
        var hash = useEp
          ? L.Utils.hash([sn, sn > 10 ? ':' : '', en, titles[i]].join(''))
          : L.Utils.hash(titles[i]);
        var r = snap[hash];
        if (r) {
          var val = typeof r === 'number' ? r : (parseFloat(r.percent) || 0);
          if (val > best) best = val;
          if (best > 0) break;
        }
      }
      // Cross-device sync: records carry card/season/episode binding — use it
      // when the title hash differs (or the title metadata changed).
      var ckey = cardKeyFor(useEp ? sn : undefined, useEp ? en : undefined);
      if (ckey) {
        for (var ch in snap) {
          if (!Object.prototype.hasOwnProperty.call(snap, ch)) continue;
          var rr = snap[ch];
          if (!rr || typeof rr !== 'object' || String(rr.card || '') !== ckey) continue;
          if (useEp) {
            if ((parseInt(rr.season, 10) || 0) !== sn || (parseInt(rr.episode, 10) || 0) !== en) continue;
          } else if (rr.season !== undefined && rr.season !== null && rr.episode !== undefined && rr.episode !== null) {
            continue;
          }
          var cv = parseFloat(rr.percent) || 0;
          if (cv > best) best = cv;
        }
      }
      return Math.min(100, Math.max(0, best));
    }
    function makeContinueItem() {
      var rec = getContinueRecord();
      if (!rec) return null;
      var target = rec;
      var pct = Math.round(recordProgress(rec));
      var autoNext = false;
      if (rec.isEpisode && pct >= 95) {
        var curEp = parseInt(rec.episode, 10) || 1;
        var nextEp = curEp + 1;
        target = extend({}, rec, { episode: nextEp, nodeTitle: '', _autoNext: true, _afterEpisode: curEp });
        pct = Math.round(recordProgress(target));
        if (pct >= 95) return null;
        autoNext = true;
      } else if (!rec.isEpisode && pct >= 95) {
        return null;
      }
      rec = target;
      var parts = [];
      if (rec.isEpisode) {
        if (autoNext) {
          parts.push('Следующая серия');
        } else {
          var t = trim(rec.nodeTitle || '');
          if (!t && rec.episode !== undefined) t = 'Серия ' + rec.episode;
          parts.push(t || 'Серия');
        }
      } else {
        parts.push('Фильм');
      }
      if (rec.voiceName) parts.push(rec.voiceName);
      if (rec.provider) parts.push(rec.provider);
      if (pct > 0) parts.push('просмотрено ' + pct + '%');
      var html =
        '<div class="selector sourcehub-item sourcehub-item--play sourcehub-item--continue">' +
          '<div class="sourcehub-item__icon" style="background:linear-gradient(135deg,#2be3a5,#2f9bff)">▶</div>' +
          '<div class="sourcehub-item__body">' +
            '<div class="sourcehub-item__title">Продолжить просмотр</div>' +
            '<div class="sourcehub-item__meta">' + escapeHtml(parts.join(' · ')) + '</div>' +
          '</div>' +
          (pct > 0 ? '<div class="sourcehub-item__badge">' + pct + '%</div>' : '') +
          '<div class="sourcehub-item__arrow" style="color:#7ff0a8">▶</div>' +
        '</div>';
      var it = $(html);
      it.on('hover:enter', function () { startContinueWatch(rec, it); });
      it.on('hover:focus', function (e) { lastFocused = e.target; try { scroll.update($(e.target), true); } catch (err) {} });
      if (autoNext) {
        // Verify that the next episode exists in the source (it may not be out yet);
        // if there is nothing to continue, hide the block instead of offering a dead link.
        (function (itemEl, recRef) {
          setTimeout(function () {
            if (destroyed) return;
            try {
              resolveNextEpisodeNode(recRef, null, function (err, node) {
                if (destroyed || err || node) return;
                try {
                  if (lastFocused && itemEl[0] && lastFocused === itemEl[0]) {
                    var fallback = itemEl.next('.selector');
                    if (!fallback.length) fallback = itemEl.prev('.selector');
                    if (fallback.length) { try { Navigator.focus(fallback[0]); } catch (e) {} }
                  }
                  itemEl.remove();
                } catch (e) {}
              });
            } catch (e) {}
          }, 1600);
        })(it, rec);
      }
      return it;
    }
    function continueAdapter(provider) {
      return provider === 'HDrezka' ? Rezka :
        provider === 'CDNVideoHub' ? CDNVideoHub :
        provider === 'Collaps' ? Collaps :
        provider === 'AniLibria' ? AniLibria : null;
    }
    function collectEpisodeNodes(roots, rec, cb) {
      var out = [];
      var visited = [];
      function visit(list, depth, done) {
        var i = 0;
        function next() {
          if (i >= list.length) return done();
          var n = list[i++];
          if (!n) return next();
          if (n.type === 'play') {
            if (n.isEpisode) out.push(n);
            return next();
          }
          if (n.type === 'folder' && typeof n.load === 'function' && depth < 3) {
            if (visited.indexOf(n) !== -1) return next();
            visited.push(n);
            var sn = parseInt(rec.season, 10) || 1;
            if (rec.season !== undefined && rec.season !== null && n.seasonNumber !== undefined && n.seasonNumber !== null) {
              if ((parseInt(n.seasonNumber, 10) || 1) !== sn) return next();
            }
            try {
              n.load(function (e, children) {
                if (e || !children || !children.length) return next();
                visit(children, depth + 1, next);
              });
            } catch (e) { next(); }
            return;
          }
          next();
        }
        next();
      }
      visit(roots || [], 0, function () { cb(null, out); });
    }
    function resolveNextEpisodeNode(rec, preloaded, cb) {
      var provider = chooseContinueProvider(rec.provider);
      var adapter = continueAdapter(provider);
      if (!adapter) return cb(new Error('Неизвестный источник: ' + rec.provider));
      var rec2 = extend({}, rec, { provider: provider });
      var season = parseInt(rec2.season, 10) || 1;
      var after = parseInt(rec2._afterEpisode, 10) || 0;
      function pick(eps) {
        var cands = (eps || []).filter(function (n) {
          return (parseInt(n.season, 10) || 1) === season && (parseInt(n.episode, 10) || 0) > after;
        });
        cands.sort(function (a, b) { return (parseInt(a.episode, 10) || 0) - (parseInt(b.episode, 10) || 0); });
        var best = null;
        for (var i = 0; i < cands.length; i++) {
          if (voiceMatchScore(cands[i], rec2) > 0) { best = cands[i]; break; }
        }
        return best || cands[0] || null;
      }
      function process(res) {
        if (!res || !res.root || !res.root.length) return cb(new Error('Источник не нашёл этот фильм.'));
        var roots = res.root.slice();
        var same = [], other = [];
        roots.forEach(function (n) {
          if ((rec2.voiceName || rec2.voiceId) && n && (n.voiceName || n.voiceId) && voiceMatchScore(n, rec2) > 0) same.push(n);
          else other.push(n);
        });
        var firstGroup = same.length ? same : other.slice(0, 2);
        collectEpisodeNodes(firstGroup, rec2, function (e1, eps1) {
          cb(null, pick(eps1));
        });
      }
      if (preloaded && preloaded.root && preloaded.root.length) return process(preloaded);
      var needIds = provider === 'CDNVideoHub' || provider === 'Collaps';
      function run() {
        try {
          adapter.search(ctx, movie, function (err, res) {
            if (err) return cb(err);
            process(res);
          });
        } catch (e) { cb(e); }
      }
      if (needIds && !movie.imdb_id && !movie.kinopoisk_id) {
        try { enrichMovieId(run); } catch (e) { cb(e); }
      } else run();
    }
    function resumeNodeMatches(node, rec) {
      if (!node || node.type !== 'play') return false;
      if (rec.provider && node.provider && node.provider !== rec.provider) return false;
      if (rec.isEpisode) {
        if (parseInt(node.season, 10) !== parseInt(rec.season, 10)) return false;
        if (parseInt(node.episode, 10) !== parseInt(rec.episode, 10)) return false;
      } else if (node.isEpisode) {
        return false;
      }
      if (rec.voiceId && node.voiceId) {
        if (String(node.voiceId) === String(rec.voiceId)) return true;
      }
      if (rec.voiceName && node.voiceName) {
        return normTitle(node.voiceName) === normTitle(rec.voiceName);
      }
      return !rec.voiceName && !rec.voiceId;
    }
    function resumeFolderMatches(node, rec) {
      if (!node || node.type !== 'folder') return false;
      if (rec.provider && node.provider && node.provider !== rec.provider) return false;
      if (node.voiceName && (rec.voiceName || rec.voiceId)) {
        var idMatch = node.voiceId && rec.voiceId && String(node.voiceId) === String(rec.voiceId);
        var nameMatch = node.voiceName && rec.voiceName && normTitle(node.voiceName) === normTitle(rec.voiceName);
        if (!idMatch && !nameMatch) return false;
      }
      if (rec.isEpisode && node.seasonNumber !== undefined && node.seasonNumber !== null) {
        if ((parseInt(node.seasonNumber, 10) || 1) !== (parseInt(rec.season, 10) || 1)) return false;
      }
      return true;
    }
    function findResumeNode(nodes, rec, cb) {
      if (!nodes || !nodes.length) return cb(null);
      var i = 0;
      function next() {
        if (i >= nodes.length) return cb(null);
        var n = nodes[i++];
        if (!n) return next();
        if (n.type === 'play') {
          if (resumeNodeMatches(n, rec)) return cb(n);
          return next();
        }
        if (n.type === 'folder') {
          if (!resumeFolderMatches(n, rec) || typeof n.load !== 'function') return next();
          n.load(function (err, children) {
            if (err || !children) return next();
            findResumeNode(children, rec, function (found) {
              if (found) return cb(found);
              next();
            });
          });
          return;
        }
        next();
      }
      next();
    }
    function startContinueWatch(rec, item) {
      if (!rec || resumeBusy) return;
      rec = extend({}, rec, { provider: chooseContinueProvider(rec.provider) });
      resumeBusy = true;
      try { if (item) item.addClass('sourcehub-item--loading'); } catch (e) {}
      try { L.Noty.show('Продолжаю просмотр…'); } catch (e) {}
      var settled = false;
      var timer = null;
      function finish() {
        if (settled) return;
        settled = true;
        resumeBusy = false;
        if (timer) clearTimeout(timer);
        try { if (item) item.removeClass('sourcehub-item--loading'); } catch (e) {}
      }
      function fail(msg) {
        finish();
        try {
          var title = (rec && rec._autoNext && msg && /Следующих серий пока нет/.test(msg)) ? 'Новых серий пока нет' : 'Не удалось продолжить просмотр';
          showErrorModal(title, msg || 'Источник не ответил.');
        } catch (e) {}
      }
      function findAndPlay() {
        var adapter = rec.provider === 'HDrezka' ? Rezka :
          rec.provider === 'CDNVideoHub' ? CDNVideoHub :
          rec.provider === 'Collaps' ? Collaps :
          rec.provider === 'AniLibria' ? AniLibria : null;
        if (!adapter) return fail('Неизвестный источник: ' + rec.provider);
        timer = setTimeout(function () { if (!settled) fail('Источник не ответил вовремя.'); }, 25000);
        var existing = null;
        if (results && results.length) {
          for (var i = 0; i < results.length; i++) {
            if (results[i] && results[i].source && results[i].source.name === rec.provider) { existing = results[i]; break; }
          }
        }
        function playNode(node) {
          if (settled) return;
          if (!node) return fail(rec._autoNext ? 'Следующих серий пока нет — все доступные уже просмотрены.' : 'Не нашёл сохранённую озвучку или серию в источнике.');
          try {
            node.play(function (e, stream) {
              if (settled) return;
              if (e || !stream || !stream.url) return fail(e ? errorText(e) : 'Источник не вернул ссылку.');
              finish();
              node._cachedStream = stream;
              playStream(stream, node, item || null);
            });
          } catch (e) { fail(errorText(e)); }
        }
        function proceed(err, res) {
          if (settled) return;
          if (err || !res || !res.root || !res.root.length) return fail(err ? errorText(err) : 'Источник не нашёл этот фильм.');
          if (rec._autoNext) {
            // Look up the next episode that actually exists in the source
            // (the "next" number may not have aired yet).
            resolveNextEpisodeNode(rec, res, function (e2, node) {
              if (settled) return;
              if (e2) return fail(errorText(e2));
              playNode(node);
            });
            return;
          }
          findResumeNode(res.root, rec, function (node) { playNode(node); });
        }
        if (existing) return proceed(null, existing);
        try { adapter.search(ctx, movie, proceed); } catch (e) { fail(errorText(e)); }
      }
      var needIds = rec.provider === 'CDNVideoHub' || rec.provider === 'Collaps';
      if (needIds && !movie.imdb_id && !movie.kinopoisk_id) {
        try { enrichMovieId(findAndPlay); } catch (e) { fail(errorText(e)); }
      } else {
        findAndPlay();
      }
    }

    var timelineSnapCache = null;
    var timelineSnapTime = 0;
    function timelineTitleVariants() {
      var raw = movie.raw || {};
      var titles = [];
      [movie.hash_title, raw.original_name, raw.original_title, movie.original_title, raw.title, raw.name, movie.title].forEach(function (t) {
        if (t && titles.indexOf(t) === -1) titles.push(t);
      });
      if (!titles.length) titles.push('');
      return titles;
    }
    function cardKeyFor(season, episode) {
      try {
        if (!L.Timeline || typeof L.Timeline.link !== 'function') return '';
        var raw = movie.raw || {};
        var meta = null;
        if (season !== undefined && season !== null && episode !== undefined && episode !== null) {
          meta = L.Timeline.link(raw, season, episode);
        }
        if (!meta) meta = L.Timeline.link(raw, 1, 1);
        if (!meta) meta = L.Timeline.link(raw);
        return meta && meta.card ? String(meta.card) : '';
      } catch (e) { return ''; }
    }
    function chooseContinueProvider(preferred) {
      var en = (ctx && ctx.settings && ctx.settings.enabled) || {};
      var known = { 'HDrezka': 'rezka', 'CDNVideoHub': 'cdnvideohub', 'Collaps': 'collaps', 'AniLibria': 'anilibria' };
      if (preferred && known[preferred] && en[known[preferred]]) return preferred;
      if (en.rezka) return 'HDrezka';
      if (en.cdnvideohub) return 'CDNVideoHub';
      if (en.anilibria) return 'AniLibria';
      return preferred || 'HDrezka';
    }
    function getTimelineSnapshot() {
      var t = now();
      if (timelineSnapCache && t - timelineSnapTime < 500) return timelineSnapCache;
      var snap = {};
      try {
        var name = (L.Timeline && typeof L.Timeline.filename === 'function') ? L.Timeline.filename() : 'file_view';
        var data = L.Storage.get(name, {});
        if (typeof data === 'string') data = parseJson(data, {});
        if (data && typeof data === 'object') snap = data;
      } catch (e) {}
      timelineSnapCache = snap;
      timelineSnapTime = t;
      return snap;
    }
    function summarizeEpisodeRefs(refs) {
      if (!refs || !refs.length) return null;
      var total = refs.length;
      var titles = timelineTitleVariants();
      var snap = getTimelineSnapshot();
      var hashCache = {};
      var byCard = {};
      var ckey = cardKeyFor();
      if (ckey) {
        for (var ch in snap) {
          if (!Object.prototype.hasOwnProperty.call(snap, ch)) continue;
          var cr = snap[ch];
          if (!cr || typeof cr !== 'object' || String(cr.card || '') !== ckey) continue;
          if (cr.season === undefined || cr.season === null || cr.episode === undefined || cr.episode === null) continue;
          var ck = (parseInt(cr.season, 10) || 1) + '|' + (parseInt(cr.episode, 10) || 1);
          var cval = parseFloat(cr.percent) || 0;
          if (!byCard[ck] || cval > byCard[ck]) byCard[ck] = cval;
        }
      }
      var sum = 0;
      var watched = 0;
      for (var i = 0; i < total; i++) {
        var ref = refs[i];
        var sn = parseInt(ref.season, 10) || 1;
        var en = parseInt(ref.episode, 10) || 1;
        var pct = 0;
        for (var ti = 0; ti < titles.length; ti++) {
          var hk = sn + '|' + en + '|' + titles[ti];
          var hash = hashCache[hk];
          if (!hash) {
            hash = L.Utils.hash([sn, sn > 10 ? ':' : '', en, titles[ti]].join(''));
            hashCache[hk] = hash;
          }
          var rec = snap[hash];
          if (rec) {
            var val = typeof rec === 'number' ? rec : (parseFloat(rec.percent) || 0);
            if (val > pct) pct = val;
            if (pct > 0) break;
          }
        }
        var cpct = byCard[sn + '|' + en] || 0;
        if (cpct > pct) pct = cpct;
        pct = Math.min(100, Math.max(0, pct));
        sum += pct;
        if (pct >= 95) watched++;
      }
      return {
        total: total,
        watched: watched,
        percent: watched >= total && total > 0 ? 100 : Math.round(sum / total)
      };
    }
    function collectEpisodeRefs(nodes) {
      var out = [];
      if (!nodes) return out;
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!n) continue;
        if (n._episodes && n._episodes.length) {
          for (var j = 0; j < n._episodes.length; j++) out.push(n._episodes[j]);
        } else if (n.type === 'play' && n.isEpisode && n.season !== undefined && n.episode !== undefined) {
          out.push({ season: n.season, episode: n.episode });
        }
      }
      return out;
    }

    var LOCK_SVG = '<svg class="sourcehub-lock" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="5" y="10" width="14" height="10" rx="2.2" fill="currentColor"/><path d="M8 10V7.5a4 4 0 118 0V10" stroke="currentColor" stroke-width="2"/></svg>';

    function qualityBadgesHtml(quals) {
      if (!quals || !quals.length) return '';
      return quals.map(function (q) {
        var paid = !!q.paid;
        var label = q.label || qualityName(q.quality);
        return '<span class="sourcehub-q' + (paid ? ' sourcehub-q--paid' : '') + '">' + escapeHtml(label) + (paid ? LOCK_SVG : '') + '</span>';
      }).join('');
    }

    function updateNodeQualities(node) {
      if (!node || !node._item || !node._item.length) return;
      var html = node.qualities && node.qualities.length ? qualityBadgesHtml(node.qualities) : '';
      node._item.find('.sourcehub-item__qualities').html(html);
    }

    function refreshNodeItemInPlace(node) {
      if (!node || !node._item || !node._item.length) return;
      try {
        var fresh = $(nodeItem(node)).html();
        node._item.html(fresh);
      } catch (e) {}
    }

    function refreshContinueBlock() {
      var root = scroll.render();
      var list = root.find('.sourcehub-list').first();
      var old = root.find('.sourcehub-item--continue');
      var hadFocus = old.length && document.activeElement && old[0] === document.activeElement;
      var next = null;
      try { next = makeContinueItem(); } catch (e) {}
      if (old.length) {
        if (next) old.first().replaceWith(next);
        old.slice(1).remove();
        if (!next) old.remove();
      } else if (next) {
        if (list.length) list.prepend(next); else root.prepend(next);
      }
      if (hadFocus) {
        var target = next || root.find('.selector').first();
        if (target && target.length) { try { Navigator.focus(target[0]); } catch (e) {} }
      }
    }

    // Returning from the player: re-read progress from Lampa's timeline storage
    // and refresh the visible list in place (keeps focus and scroll position).
    function refreshOnResume() {
      timelineSnapCache = null;
      timelineSnapTime = 0;
      try {
        if (stack.length === 0) {
          if (status === 'results' || status === 'empty' || status === 'loading') refreshContinueBlock();
          return;
        }
        var screen = stack[stack.length - 1];
        if (screen && screen.nodes && screen.nodes.length) {
          var nodes = screen.nodes;
          for (var i = 0; i < nodes.length; i++) {
            var n = nodes[i];
            if (!n) continue;
            if (n.type === 'play') n.timeline = null;
            refreshNodeItemInPlace(n);
          }
        }
      } catch (e) {}
      try { syncPush(); } catch (e) {}
    }

    var syncTimer = null;
    var syncPullAt = 0;
    var syncPulling = false;
    var syncApplying = false;

    function syncEndpoint() {
      try {
        if (!ctx || !ctx.settings) return '';
        var proxy = normalizeProxy(ctx.settings.proxy);
        var sid = shSyncId(ctx.settings);
        if (!proxy || !sid) return '';
        var u = proxy + '/sync?id=' + encodeURIComponent(sid);
        if (ctx.settings.token) u += '&token=' + encodeURIComponent(ctx.settings.token);
        return u;
      } catch (e) { return ''; }
    }

    function collectSyncProgress() {
      var out = {};
      try {
        var snap = getTimelineSnapshot();
        var cut = Date.now() - 120 * 24 * 60 * 60 * 1000;
        var list = [];
        for (var h in snap) {
          if (!Object.prototype.hasOwnProperty.call(snap, h)) continue;
          var r = snap[h];
          if (!r || typeof r !== 'object') continue;
          if (!r.card) continue;
          var upd = Number(r.updated) || 0;
          if (upd && upd < cut) continue;
          list.push({ h: h, r: r, upd: upd });
        }
        list.sort(function (a, b) { return b.upd - a.upd; });
        list = list.slice(0, 500);
        for (var i = 0; i < list.length; i++) {
          var r2 = list[i].r;
          var item = {
            percent: Math.round(Number(r2.percent) || 0),
            time: Number(r2.time) || 0,
            duration: Number(r2.duration) || 0,
            updated: Number(r2.updated) || 0,
            card: String(r2.card || '')
          };
          if (r2.season !== undefined && r2.season !== null) item.season = parseInt(r2.season, 10) || 0;
          if (r2.episode !== undefined && r2.episode !== null) item.episode = parseInt(r2.episode, 10) || 0;
          out[list[i].h] = item;
        }
      } catch (e) {}
      return out;
    }

    function syncPush(immediate) {
      if (!syncEndpoint()) return;
      if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
      syncTimer = setTimeout(function () {
        syncTimer = null;
        var ep = syncEndpoint();
        if (!ep) return;
        var payload;
        try {
          payload = JSON.stringify({
            voices: readVoiceMemory(),
            lastProvider: getLastProvider(),
            lastProviderTs: Number(L.Storage.get('sourcehub_last_provider_ts', 0)) || 0,
            progress: collectSyncProgress()
          });
        } catch (e) { return; }
        if (!payload || payload.length > 3000000) return;
        rawTransport('POST', ep, { 'Content-Type': 'application/json' }, payload, 15000, false, function () {});
      }, immediate ? 60 : 2500);
    }

    function applySyncState(state) {
      var changed = false;
      syncApplying = true;
      try {
        if (state.voices && typeof state.voices === 'object') {
          var local = readVoiceMemory();
          var vkeys = Object.keys(state.voices);
          var vchanged = false;
          for (var i = 0; i < vkeys.length; i++) {
            var k = vkeys[i];
            var rv = state.voices[k];
            if (!rv || typeof rv !== 'object') continue;
            var lv = local[k];
            if (!lv || (Number(rv.ts) || 0) > (Number(lv.ts) || 0)) { local[k] = rv; vchanged = true; }
          }
          if (vchanged) {
            var lkeys = Object.keys(local);
            if (lkeys.length > 400) {
              lkeys.sort(function (a, b) { return ((local[a] && local[a].ts) || 0) - ((local[b] && local[b].ts) || 0); });
              lkeys.slice(0, lkeys.length - 400).forEach(function (kk) { delete local[kk]; });
            }
            L.Storage.set('sourcehub_voice_memory', local);
            changed = true;
          }
        }
        if (state.lastProvider) {
          var curTs = Number(L.Storage.get('sourcehub_last_provider_ts', 0)) || 0;
          var remTs = Number(state.lastProviderTs) || 0;
          if (remTs > curTs) {
            L.Storage.set('sourcehub_last_provider', String(state.lastProvider));
            L.Storage.set('sourcehub_last_provider_ts', remTs);
            changed = true;
          }
        }
        if (state.progress && typeof state.progress === 'object' && L.Timeline && typeof L.Timeline.update === 'function') {
          var snap = getTimelineSnapshot();
          var profile = 0;
          try {
            var pr = L.Account && L.Account.Permit;
            if (pr && pr.account && pr.account.profile) profile = pr.account.profile.id || 0;
          } catch (e) {}
          var pkeys = Object.keys(state.progress);
          var applied = 0;
          for (var j = 0; j < pkeys.length; j++) {
            var h = pkeys[j];
            var rp = state.progress[h];
            if (!rp || typeof rp !== 'object') continue;
            var lp = snap[h];
            var lpUpd = (lp && typeof lp === 'object') ? (Number(lp.updated) || 0) : -1;
            var rpUpd = Number(rp.updated) || 0;
            if (!rpUpd || rpUpd <= lpUpd) continue;
            var params = {
              hash: h,
              percent: Math.max(0, Math.min(100, Number(rp.percent) || 0)),
              time: Number(rp.time) || 0,
              duration: Number(rp.duration) || 0,
              updated: rpUpd,
              received: true,
              profile: profile
            };
            if (rp.card) params.card = String(rp.card);
            if (rp.season !== undefined && rp.season !== null) params.season = parseInt(rp.season, 10) || 0;
            if (rp.episode !== undefined && rp.episode !== null) params.episode = parseInt(rp.episode, 10) || 0;
            try { L.Timeline.update(params); applied++; } catch (e) {}
          }
          if (applied) {
            timelineSnapCache = null;
            timelineSnapTime = 0;
            changed = true;
          }
        }
      } catch (e) {}
      syncApplying = false;
      return changed;
    }

    function syncPull() {
      var ep = syncEndpoint();
      if (!ep || syncPulling) return;
      var t = now();
      if (t - syncPullAt < 4000) return;
      syncPullAt = t;
      syncPulling = true;
      rawTransport('GET', ep, {}, null, 12000, false, function (err, res) {
        syncPulling = false;
        if (err || !res || res.status !== 200) return;
        var env = parseJson(res.text, null);
        if (!env || !env.ok || !env.state) return;
        var changed = applySyncState(env.state);
        // Upload this device's own history too, so a first-time device
        // (which has no remote data yet) seeds the shared state.
        try { syncPush(true); } catch (e) {}
        if (!changed || destroyed) return;
        try {
          if (stack && stack.length > 0) renderNodesScreen();
          else refreshOnResume();
        } catch (e) {}
      });
    }

    function refreshNodeTimelineUi(node) {
      if (!node || !node._item || !node._item.length) return;
      var view = timelineViewForNode(node) || node.timeline;
      if (!view) return;
      var pct = view.percent > 0 ? Math.min(100, Math.max(0, view.percent)) : 0;
      var metaText = node.meta || '';
      if (pct > 0) metaText += ' · ' + (pct >= 95 ? 'просмотрено' : ('просмотрено ' + Math.round(pct) + '%'));
      var metaEl = node._item.find('.sourcehub-item__meta');
      if (metaEl.length) {
        metaEl.text(metaText);
        metaEl.toggleClass('hide', !metaText);
      } else if (metaText) {
        var el = $('<div class="sourcehub-item__meta"></div>').text(metaText);
        node._item.find('.sourcehub-item__body').append(el);
      }
      var bar = node._item.find('.sourcehub-item__progress');
      if (pct > 0) {
        if (!bar.length) bar = $('<div class="sourcehub-item__progress"></div>').css('width', pct + '%').appendTo(node._item);
        else bar.css('width', pct + '%');
      } else if (bar.length) {
        bar.remove();
      }
    }

    function setNodeTimeline(node, mode) {
      timelineSnapCache = null;
      var view = timelineViewForNode(node) || node.timeline;
      if (!view || !view.hash) return;
      if (mode === 'clear') {
        view.percent = 0;
        view.time = 0;
        view.duration = 0;
      } else if (mode === 'full') {
        view.percent = 100;
        if (view.duration) view.time = view.duration;
      }
      view.updated = Date.now();
      node.timeline = view;
      try {
        if (L.Timeline && typeof L.Timeline.update === 'function') L.Timeline.update(view);
      } catch (e) {}
      refreshNodeTimelineUi(node);
      try { syncPush(true); } catch (e) {}
      try { L.Noty.show(mode === 'clear' ? 'Тайм-код сброшен' : 'Отмечено как просмотренное'); } catch (e) {}
    }

    function openNodeMenu(node, item) {
      var view = timelineViewForNode(node) || node.timeline;
      if (!view || !view.hash) {
        try { L.Noty.show('Не удалось определить прогресс просмотра'); } catch (e) {}
        return;
      }
      var enabled = 'content';
      try { if (L.Controller && L.Controller.enabled) enabled = L.Controller.enabled().name || 'content'; } catch (e) {}
      var items = [
        { title: 'Смотреть сначала', timeplay: true },
        { title: 'Сбросить тайм-код', timeclear: true },
        { title: 'Отметить посмотренным', timefull: true }
      ];
      function restore() { try { if (L.Controller && L.Controller.toggle) L.Controller.toggle(enabled); } catch (e) {} }
      try {
        L.Select.show({
          title: 'Действие',
          items: items,
          onBack: restore,
          onSelect: function (a) {
            if (a && a.timeclear) setNodeTimeline(node, 'clear');
            if (a && a.timefull) setNodeTimeline(node, 'full');
            restore();
            if (a && a.timeplay) {
              setNodeTimeline(node, 'clear');
              enterNode(node, node._item || item);
            }
          }
        });
      } catch (e) {
        try { L.Noty.show('Меню недоступно'); } catch (err) {}
      }
    }

    function cancelQueuedProbes() {
      for (var i = 0; i < probeQueue.length; i++) probeQueue[i]._probeQueued = false;
      probeQueue = [];
    }

    function pumpProbes() {
      while (activeProbes < 3 && probeQueue.length) {
        var node = probeQueue.shift();
        node._probeQueued = false;
        if (node.qualities && node.qualities.length) continue;
        if (node._probing) continue;
        node._probing = true;
        activeProbes++;
        (function (n) {
          function finish(err, stream) {
            n._probing = false;
            activeProbes--;
            if (destroyed) return;
            if (!err && stream) {
              if (!n._cachedStream) n._cachedStream = stream;
              if (stream.qualities && stream.qualities.length) {
                n.qualities = stream.qualities;
              } else if (stream.quality) {
                var qs = [];
                for (var k in stream.quality) if (Object.prototype.hasOwnProperty.call(stream.quality, k)) qs.push({ label: k, quality: parseQuality(k), paid: false });
                qs.sort(function (a, b) { return b.quality - a.quality; });
                if (qs.length) n.qualities = qs;
              }
            }
            updateNodeQualities(n);
            pumpProbes();
          }
          var runner = typeof n.probe === 'function' ? n.probe : n.play;
          if (typeof runner !== 'function') return finish(null, null);
          try { runner(finish); } catch (e) { finish(e); }
        })(node);
      }
    }

    function enqueueProbe(node) {
      if (!node || (node.qualities && node.qualities.length)) return;
      if (node.type !== 'play' && typeof node.probe !== 'function') return;
      if (node._probeQueued || node._probing) return;
      node._probeQueued = true;
      probeQueue.push(node);
      pumpProbes();
    }

    function nodeItem(node) {
      var isFolder = node.type === 'folder';
      var badge = node.badge || (node.quality ? qualityName(node.quality) : '');
      var icon = isFolder ? '›' : '▶';
      var view = isFolder ? null : timelineViewForNode(node);
      var summary = null;
      if (isFolder && node._episodes && node._episodes.length) {
        var showFolderSummary = node.seasonNumber !== undefined && node.seasonNumber !== null;
        if (!showFolderSummary && node.voiceName) {
          var voiceRec = getContinueRecord();
          showFolderSummary = !!(voiceRec && voiceRec.voiceName &&
            normTitle(voiceRec.voiceName) === normTitle(node.voiceName) &&
            (!voiceRec.provider || !node.provider || voiceRec.provider === node.provider));
        }
        if (!showFolderSummary && !node.voiceName) showFolderSummary = true;
        if (showFolderSummary) summary = summarizeEpisodeRefs(node._episodes);
      }
      var progressMeta = '';
      var progressHtml = '';
      if (view && view.percent > 0) {
        var pct = Math.min(100, Math.max(0, view.percent));
        progressMeta = ' · ' + (pct >= 95 ? 'просмотрено' : ('просмотрено ' + Math.round(pct) + '%'));
        progressHtml = '<div class="sourcehub-item__progress" style="width:' + pct + '%"></div>';
      } else if (summary && (summary.percent > 0 || summary.watched > 0)) {
        var spct = Math.min(100, Math.max(0, summary.percent));
        if (summary.watched >= summary.total) progressMeta = ' · просмотрено';
        else progressMeta = ' · просмотрено ' + summary.watched + ' из ' + summary.total;
        progressHtml = '<div class="sourcehub-item__progress" style="width:' + spct + '%"></div>';
      } else if (isFolder) {
        var crec = getContinueRecord();
        if (crec && crec.voiceName && node.voiceName &&
            normTitle(crec.voiceName) === normTitle(node.voiceName) &&
            (!crec.provider || !node.provider || crec.provider === node.provider)) {
          var lp = Math.round(recordProgress(crec));
          if (lp > 0 && lp < 95) {
            progressMeta = ' · продолжить ' + lp + '%';
            progressHtml = '<div class="sourcehub-item__progress" style="width:' + lp + '%"></div>';
          }
        }
      }
      var metaText = (node.meta || '') + progressMeta;
      var qualsHtml = '';
      if (node.qualities && node.qualities.length) qualsHtml = qualityBadgesHtml(node.qualities);
      else if (node.type === 'play' || typeof node.probe === 'function') qualsHtml = '<span class="sourcehub-q sourcehub-q--wait">проверяем…</span>';
      var html =
        '<div class="selector sourcehub-item ' + (isFolder ? '' : 'sourcehub-item--play') + '">' +
          '<div class="sourcehub-item__icon" style="background:' + (node.color || 'rgba(255,255,255,0.12)') + '">' + (isFolder ? '▸' : '▶') + '</div>' +
          '<div class="sourcehub-item__body">' +
            '<div class="sourcehub-item__title">' + escapeHtml(node.title || 'Без названия') + '</div>' +
            (metaText ? '<div class="sourcehub-item__meta">' + escapeHtml(metaText) + '</div>' : '') +
            '<div class="sourcehub-item__qualities">' + qualsHtml + '</div>' +
          '</div>' +
          (badge ? '<div class="sourcehub-item__badge' + (badge === 'Premium' ? ' sourcehub-item__badge--premium' : '') + '">' + escapeHtml(badge) + '</div>' : '') +
          '<div class="sourcehub-item__arrow" style="color:' + (isFolder ? 'rgba(255,255,255,.55)' : '#7ff0a8') + '">' + icon + '</div>' +
          progressHtml +
        '</div>';
      return html;
    }

    function renderNodesScreen() {
      clearScroll();
      updateHeader();
      var screen = stack[stack.length - 1];
      var listWrap = $('<div class="sourcehub-list"></div>');
      if (screen.loading) {
        listWrap.append('<div class="sourcehub-progress">Загружаем список…</div>');
        for (var s = 0; s < 4; s++) {
          listWrap.append('<div class="sourcehub-skeleton"><div class="sourcehub-skeleton__icon"></div><div class="sourcehub-skeleton__lines"><div class="sourcehub-skeleton__line"></div><div class="sourcehub-skeleton__line sourcehub-skeleton__line--short"></div></div></div>');
        }
        scroll.append(listWrap);
        refreshFocus();
        return;
      }
      if (screen.error) {
        listWrap.append('<div class="sourcehub-empty"><div class="sourcehub-empty__title">Не удалось получить список</div><div class="sourcehub-empty__text">' + escapeHtml(screen.error) + '</div></div>');
        var backItem = $('<div class="selector sourcehub-item"><div class="sourcehub-item__icon" style="background:#64748b">‹</div><div class="sourcehub-item__body"><div class="sourcehub-item__title">Назад</div></div></div>');
        backItem.on('hover:enter', function () { goBack(); });
        backItem.on('hover:focus', function (e) { lastFocused = e.target; try { scroll.update($(e.target), true); } catch (err) {} });
        listWrap.append(backItem);
        scroll.append(listWrap);
        refreshFocus();
        return;
      }
      var nodes = orderNodesByVoice(screen.nodes || []);
      if (!nodes.length) {
        listWrap.append('<div class="sourcehub-empty"><div class="sourcehub-empty__title">Пусто</div><div class="sourcehub-empty__text">В этом разделе нет видео.</div></div>');
      }
      nodes.forEach(function (node) {
        var it = $(nodeItem(node));
        it.on('hover:enter', function () {
          if (it.hasClass('sourcehub-item--loading')) return;
          enterNode(node, it);
        });
        it.on('hover:long', function () {
          if (node.type !== 'play') return;
          openNodeMenu(node, it);
        });
        it.on('hover:focus', function (e) { lastFocused = e.target; try { scroll.update($(e.target), true); } catch (err) {} });
        node._item = it;
        listWrap.append(it);
        enqueueProbe(node);
      });
      scroll.append(listWrap);
      refreshFocus();
    }

    function renderCurrent() {
      if (status === 'loading') renderLoading();
      else if (status === 'results' && stack.length === 0) renderResults();
      else if (stack.length > 0) {
        if (stack.length === 1 && stack[0].loading && status === 'loading') renderLoading();
        else renderNodesScreen();
      } else {
        stack.length ? renderNodesScreen() : renderResults();
      }
    }

    function openSource(res) {
      stack = [];
      enterNodes(res.source.name, res.root, true);
    }

    function enterNodes(title, nodes, auto) {
      nodes = nodes || [];
      if (auto && nodes.length === 1 && nodes[0].type === 'folder' && nodes[0].auto !== false) {
        stack.push({ title: title, nodes: nodes, loading: false });
        loadFolder(nodes[0], true);
        return;
      }
      stack.push({ title: title, nodes: nodes, loading: false });
      renderNodesScreen();
    }

    function loadFolder(node, replaceTop) {
      var screen = stack[stack.length - 1];
      screen.loading = true;
      screen.title = node.title || screen.title;
      delete screen.error;
      renderNodesScreen();
      if (node._loading) return;
      node._loading = true;
      node.load(function (err, children) {
        node._loading = false;
        if (destroyed) return;
        var current = stack[stack.length - 1];
        if (err) {
          current.loading = false;
          current.error = errorText(err);
          renderNodesScreen();
          return;
        }
        children = children || [];
        if (!children.length) {
          current.loading = false;
          current.error = 'В источнике нет видео в этом разделе.';
          renderNodesScreen();
          return;
        }
        if (children.length === 1 && children[0].type === 'folder' && children[0].auto !== false) {
          current.loading = false;
          current.nodes = children;
          loadFolder(children[0], true);
          return;
        }
        current.loading = false;
        current.nodes = children;
        var childRefs = collectEpisodeRefs(children);
        if (childRefs.length) node._episodes = childRefs;
        renderNodesScreen();
      });
    }

    function enterNode(node, item) {
      if (node.type === 'folder') {
        stack.push({ title: node.title || 'Раздел', nodes: [], loading: true });
        loadFolder(node, true);
        return;
      }
      if (node.type === 'play') {
        item.addClass('sourcehub-item--loading');
        function handleStream(err, stream) {
          if (destroyed) return;
          item.removeClass('sourcehub-item--loading');
          if (err) {
            var msg = errorText(err);
            showErrorModal('Не удалось запустить видео', msg,
              'Источник: ' + escapeHtml(providerNameFromError(err, node)) + '<br>Повторите попытку или выберите другой источник. Автопереключения нет — ничего не выбрано за вас.');
            return;
          }
          if (!stream || !stream.url) {
            showErrorModal('Не удалось запустить видео', 'Источник не вернул ссылку на видео.');
            return;
          }
          node._cachedStream = stream;
          if (stream.qualities && stream.qualities.length) {
            node.qualities = stream.qualities;
            updateNodeQualities(node);
          }
          playStream(stream, node, item);
        }
        if (node._cachedStream) {
          setTimeout(function () { handleStream(null, node._cachedStream); }, 0);
          return;
        }
        node.play(handleStream);
      }
    }

    function providerNameFromError(err, node) {
      return (err && err.provider) || (node && node.provider) || (typeof node === 'string' ? node : '') || 'источник';
    }

    function buildEpisodePlaylist(currentNode, currentPlay) {
      var screen = stack.length ? stack[stack.length - 1] : null;
      var nodes = screen && screen.nodes ? screen.nodes : [];
      var episodes = nodes.filter(function (n) { return n && n.type === 'play' && n.isEpisode; });
      if (episodes.length <= 1) return null;
      var playlist = [];
      episodes.forEach(function (n) {
        if (n === currentNode) { playlist.push(currentPlay); return; }
        var cell = {
          title: n.title || 'Серия',
          hls_type: 'hlsjs',
          timeline: timelineViewForNode(n) || n.timeline || undefined
        };
        cell.url = function (call) {
          function finish(err, stream) {
            if (!err && stream && stream.url) {
              if (!n._cachedStream) n._cachedStream = stream;
              cell.url = stream.url;
              cell.quality = stream.quality || undefined;
              cell.subtitles = stream.subtitles || false;
              if (stream.tracks && stream.tracks.length) cell.translate = { tracks: stream.tracks };
              if (stream.title) cell.title = stream.title;
              if (n.timeline) cell.timeline = n.timeline;
              if (stream.qualities && stream.qualities.length) {
                n.qualities = stream.qualities;
                updateNodeQualities(n);
              }
              call();
            } else {
              cell.url = '';
              call();
            }
          }
          if (n._cachedStream) return setTimeout(function () { finish(null, n._cachedStream); }, 0);
          try { n.play(finish); } catch (e) { finish(e); }
        };
        playlist.push(cell);
      });
      return playlist;
    }

    function playStream(stream, node, item) {
      try { rememberPlayedVoice(node); } catch (e) {}
      try {
        if (movie.raw && movie.raw.id && L.Favorite && L.Favorite.add) L.Favorite.add('history', movie.raw, 100);
      } catch (e) {}
      var freshTimeline = null;
      try { freshTimeline = timelineViewForNode(node); } catch (e) {}
      var play = {
        url: stream.url,
        quality: stream.quality || undefined,
        title: stream.title || node.title || movie.title,
        subtitles: stream.subtitles || false,
        hls_type: 'hlsjs',
        timeline: freshTimeline || node.timeline || undefined
      };
      if (stream.provider) play.provider = stream.provider;
      if (stream.tracks && stream.tracks.length) play.translate = { tracks: stream.tracks };
      var playlist = null;
      try { playlist = buildEpisodePlaylist(node, play); } catch (e) {}
      if (playlist && playlist.length > 1) play.playlist = playlist;
      try {
        L.Player.play(play);
        if (L.Player.playlist) L.Player.playlist(playlist && playlist.length > 1 ? playlist : [play]);
      } catch (e) {
        showErrorModal('Ошибка плеера', 'Не удалось открыть видео в плеере: ' + errorText(e));
      }
    }

    function goBack() {
      if (stack.length > 1) {
        stack.pop();
        renderNodesScreen();
        return;
      }
      if (stack.length === 1) {
        stack = [];
        if (results.length) renderResults(); else renderResults();
        return;
      }
      L.Activity.backward();
    }

    function enrichMovieId(cb) {
      var called = false;
      function done() {
        if (called) return;
        called = true;
        cb();
      }
      if (movie.imdb_id || movie.kinopoisk_id) return done();
      var raw = movie.raw || {};
      if (!movie.id) return done();
      var src = String(raw.source || 'tmdb');
      if (src && src !== 'tmdb' && src !== 'cub') return done();
      var tmdb = L.TMDB;
      if (!tmdb || typeof tmdb.api !== 'function' || typeof tmdb.key !== 'function') return done();
      var isTv = raw.media_type === 'tv' || raw.first_air_date || raw.original_name || raw.number_of_seasons || raw.seasons || raw.name;
      var type = isTv ? 'tv' : 'movie';
      var url;
      try {
        url = tmdb.api(type + '/' + movie.id + '/external_ids?api_key=' + tmdb.key() + '&language=ru');
      } catch (e) { return done(); }
      var fallback = setTimeout(done, 4500);
      ctx.request(url, { timeout: 4000, direct: true }, function (err, res) {
        clearTimeout(fallback);
        if (!err && res && res.status === 200) {
          var j = parseJson(res.text, null);
          if (j && j.imdb_id) {
            movie.imdb_id = j.imdb_id;
            if (movie.raw) movie.raw.imdb_id = j.imdb_id;
          }
        }
        done();
      });
    }

    function startSearch() {
      stack = [];
      results = [];
      errors = [];
      status = 'loading';
      pending = 0;
      try { syncPull(); } catch (e) {}
      try { loadSeriesNote(); } catch (e) {}
      renderLoading();
      var active = enabledAdapters(ctx.settings);
      if (!active.length) {
        status = 'empty';
        renderResults();
        return;
      }
      var needsId = { cdnvideohub: true, collaps: true };
      var immediate = [];
      var afterId = [];
      active.forEach(function (a) { (needsId[a.id] ? afterId : immediate).push(a); });
      pending = immediate.length + afterId.length;

      function finishOne(adapter, err, res) {
        pending--;
        if (res) results.push(res);
        else if (err) errors.push({ id: adapter.id, name: adapter.name, message: errorText(err) });
        if (results.length) {
          sortResultsBySource(results);
          if (status !== 'results') status = 'results';
          if (stack.length === 0) renderResults();
          else updateHeader();
        }
        if (pending <= 0) {
          sortResultsBySource(results);
          status = results.length ? 'results' : 'empty';
          if (stack.length === 0) renderResults();
          else updateHeader();
          setTimeout(function () { if (!destroyed) { try { initHealth(); } catch (e) {} } }, 1200);
        } else {
          updateHeader();
        }
      }

      function launch(adapter) {
        var finished = false;
        function done(err, res) {
          if (finished || destroyed) return;
          finished = true;
          finishOne(adapter, err, res);
        }
        try {
          adapter.search(ctx, movie, done);
        } catch (e) {
          done(e);
        }
      }

      immediate.forEach(launch);
      if (afterId.length) {
        enrichMovieId(function () {
          if (destroyed) return;
          afterId.forEach(launch);
        });
      }
    }

    this.initialize = function () {
      injectStyles();
      try { files.appendFiles(scroll.render()); } catch (e) {}
      try { files.appendHead(header); } catch (e) {}
      try { scroll.body().addClass('torrent-list sourcehub-scroll'); } catch (e) {}
      try { scroll.minus(files.render().find('.explorer__files-head')); } catch (e) {}
      try {
        if (L.Listener && typeof L.Listener.follow === 'function') {
          L.Listener.follow('state:changed', function (e) {
            if (destroyed || !e || e.target !== 'timeline' || e.reason !== 'update') return;
            if (syncApplying) return;
            try { refreshOnResume(); } catch (err) {}
            try { syncPush(); } catch (err) {}
          });
        }
      } catch (e) {}
    };

    this.create = function () { return this.render(); };

    this.start = function () {
      if (L.Activity.active().activity !== this.activity) return;
      if (!initialized) {
        initialized = true;
        this.initialize();
      }
      if (!started) {
        started = true;
        try { L.Background.immediately(L.Utils.cardImgBackgroundBlur(movie.raw || movie)); } catch (e) {}
        L.Controller.add('content', {
          toggle: function () {
            L.Controller.collectionSet(scroll.render(), files.render());
            if (lastFocused && document.body.contains(lastFocused)) {
              try { Navigator.focus(lastFocused); } catch (e) {}
            } else {
              var first = scroll.render().find('.selector').first();
              if (first.length) { try { Navigator.focus(first[0]); } catch (e) {} }
            }
          },
          up: function () { if (Navigator.canmove('up')) Navigator.move('up'); else L.Controller.toggle('head'); },
          down: function () { Navigator.move('down'); },
          right: function () { if (Navigator.canmove('right')) Navigator.move('right'); },
          left: function () { if (Navigator.canmove('left')) Navigator.move('left'); else L.Controller.toggle('menu'); },
          long: function () {
            if (!lastFocused || !document.body.contains(lastFocused)) return;
            try { $(lastFocused).trigger('hover:long'); } catch (e) {}
          },
          gone: function () {},
          back: function () { goBack(); }
        });
        L.Controller.toggle('content');
        startSearch();
      } else {
        refreshOnResume();
        try { syncPull(); } catch (e) {}
        L.Controller.toggle('content');
      }
    };

    this.render = function () { return files.render(); };
    this.back = function () { goBack(); };
    this.pause = function () {};
    this.stop = function () {};
    this.destroy = function () {
      destroyed = true;
      try { files.destroy(); } catch (e) {}
      try { scroll.destroy(); } catch (e) {}
    };
  }

  // =========================================================================
  // Settings + plugin launch
  // =========================================================================

  function showProxyHelpModal() {
    var deployUrl = 'https://deploy.workers.cloudflare.com/?url=https://github.com/anteaterantibus-tech/Lampa-toolkit/tree/main/sourcehub-proxy';
    function close() { L.Modal.close(); L.Controller.toggle('settings'); }
    var html = $('<div class="sourcehub-modal">' +
      '<div class="sourcehub-modal__msg">Чтобы HDrezka и CDNVideoHub работали, нужен свой прокси.</div>' +
      '<div class="sourcehub-modal__hint">1. Нажмите «Скопировать ссылку» и откройте её в браузере.<br>' +
      '2. Войдите в Cloudflare (бесплатно) и нажмите <b>Deploy</b>.<br>' +
      '3. Скопируйте полученный адрес вида https://...workers.dev.<br>' +
      '4. Вставьте его в поле «Прокси» в настройках Фильмоскопа.<br><br>' +
      'Без прокси работают Collaps и AniLibria.<br>Можно также запустить локальный прокси на ПК (sourcehub-proxy-local.js).</div>' +
      '<div class="sourcehub-modal__hint" style="word-break:break-all;font-size:0.78em;">' + escapeHtml(deployUrl) + '</div>' +
      '<div class="sourcehub-modal__actions">' +
        '<div class="selector sourcehub-modal__btn sourcehub-copy-deploy">Скопировать ссылку</div>' +
        '<div class="selector sourcehub-modal__btn sourcehub-close-help">Закрыть</div>' +
      '</div>' +
      '</div>');
    function copied() { L.Noty.show('Ссылка скопирована'); }
    function copyFail() { L.Noty.show('Не удалось скопировать — ссылка показана в окне'); }
    html.find('.sourcehub-copy-deploy').on('hover:enter', function () {
      try {
        if (L.Utils && L.Utils.copyTextToClipboard) L.Utils.copyTextToClipboard(deployUrl, copied, copyFail);
        else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(deployUrl).then(copied, copyFail);
        else copyFail();
      } catch (e) { copyFail(); }
    });
    html.find('.sourcehub-close-help').on('hover:enter', close);
    try {
      L.Modal.open({ title: 'Как настроить прокси', html: html, onBack: close });
    } catch (e) {
      L.Noty.show('Откройте: ' + deployUrl);
    }
  }

  function testHealthFromSettings() {
    showDiagnosticsModal(true);
  }

  function setupSettings() {
    if (!L.SettingsApi || !L.SettingsApi.addComponent) return false;
    if (L.SettingsApi.getComponent('sourcehub')) return true;
    try {
      L.SettingsApi.addComponent({
        component: 'sourcehub',
        name: 'Фильмоскоп',
        icon: '<svg width="39" height="39" viewBox="0 0 39 39" fill="none" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="shubG" x1="4" y1="4" x2="35" y2="35" gradientUnits="userSpaceOnUse"><stop stop-color="#7C5CFF"/><stop offset=".55" stop-color="#2F9BFF"/><stop offset="1" stop-color="#2BE3A5"/></linearGradient></defs><rect x="3" y="6" width="33" height="27" rx="8" fill="url(#shubG)" fill-opacity=".16" stroke="url(#shubG)" stroke-width="2.4"/><path d="M10 14.5h8M10 19.5h5M10 24.5h6" stroke="white" stroke-width="2" stroke-linecap="round" opacity=".82"/><circle cx="26" cy="19.5" r="8" fill="url(#shubG)"/><path d="M23.6 15.8l6 3.7-6 3.7v-7.4z" fill="white"/></svg>'
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_proxy', placeholder: 'https://ваш-worker.workers.dev', type: 'input', values: '', 'default': '' },
        field: { name: 'Прокси', description: 'Вставьте адрес своего прокси. Без него работают только Collaps и AniLibria.' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_proxy_help', type: 'button' },
        field: { name: 'Как настроить прокси', description: 'Короткая инструкция и ссылка для создания своего прокси.' },
        onChange: function () { setTimeout(showProxyHelpModal, 100); }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_quality_limit', type: 'trigger', 'default': false },
        field: { name: 'Ограничивать качество', description: 'Если выключено — показываются все источники и любое доступное качество, включая 720p/480p/360p.' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_min_quality', type: 'select', values: { '360': '360p', '480': '480p', '720': '720p', '1080': '1080p', '1440': '1440p', '2160': '4K' }, 'default': '1080' },
        field: { name: 'Минимальное качество', description: 'Работает только если включено «Ограничивать качество».' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_card_badges', type: 'trigger', 'default': true },
        field: { name: 'Качество на постерах', description: 'Показывать на карточках бейдж лучшего доступного качества: 4K, 2K, FHD, HD, SD.' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_rezka_mirror', placeholder: 'https://rezka.fi', type: 'input', values: '', 'default': REZKA_DEFAULT_MIRROR },
        field: { name: 'Зеркало HDrezka', description: 'Рабочие варианты: https://rezka.fi, https://kvk.zone. Зеркала с Anubis/MIRROR не подходят.' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_rezka_name', placeholder: 'email или логин', type: 'input', values: '', 'default': '' },
        field: { name: 'HDrezka: логин', description: 'Бесплатный аккаунт. Если пусто — берётся логин из Онлайн Мод → HDrezka.' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_hide_premium_voices', type: 'trigger', 'default': true },
        field: { name: 'Скрывать озвучки HDrezka Premium', description: 'Не показывать переводы, доступные только по подписке HDrezka Premium. Если у вас есть подписка — выключите.' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_rezka_password', placeholder: 'пароль', type: 'input', values: '', 'default': '' },
        field: { name: 'HDrezka: пароль', description: 'Если пусто — берётся пароль из Онлайн Мод → HDrezka.' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_enable_rezka', type: 'trigger', 'default': true },
        field: { name: 'Включить HDrezka' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_rezka_direct', type: 'trigger', 'default': true },
        field: { name: 'HDrezka: прямой поток', description: 'Видео идёт напрямую с CDN HDrezka (он отдаёт CORS), минуя прокси — быстрее и не расходует лимит запросов Worker. Выключите, если на устройстве прямой поток не открывается.' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_enable_cdnvideohub', type: 'trigger', 'default': true },
        field: { name: 'Включить CDNVideoHub' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_enable_collaps', type: 'trigger', 'default': false },
        field: { name: 'Включить Collaps (DASH)', description: 'Экспериментально: DASH/VP9 часто зависает на загрузке в Lampa на ПК/ТВ/приставках. Включайте только если хотите проверить.' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_enable_anilibria', type: 'trigger', 'default': true },
        field: { name: 'Включить AniLibria (аниме)' }
      });
      L.SettingsApi.addParam({
        component: 'sourcehub',
        param: { name: 'sourcehub_health_check', type: 'button' },
        field: { name: 'Проверить источники', description: 'Показать состояние источников, задержку и ошибки.' },
        onChange: function () { setTimeout(testHealthFromSettings, 100); }
      });
      return true;
    } catch (e) {
      try { console.log('Фильмоскоп settings error', e); } catch (err) {}
      return false;
    }
  }

  function openSourceHub(card) {
    try {
      L.Component.add('sourcehub', ФильмоскопComponent);
      L.Activity.push({
        url: '',
        title: 'Фильмоскоп',
        component: 'sourcehub',
        search: card && (card.title || card.name) || '',
        movie: card || {},
        page: 1
      });
    } catch (e) {
      showErrorModal('Ошибка запуска', 'Не удалось открыть Фильмоскоп: ' + errorText(e));
    }
  }

    function addButtonListener() {
    var iconHtml = '<svg class="sourcehub-btn-icon" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<defs><linearGradient id="shubBtnG" x1="4" y1="4" x2="44" y2="44" gradientUnits="userSpaceOnUse"><stop stop-color="#7C5CFF"/><stop offset=".55" stop-color="#2F9BFF"/><stop offset="1" stop-color="#2BE3A5"/></linearGradient></defs>' +
        '<rect x="3" y="7" width="42" height="34" rx="11" fill="url(#shubBtnG)" fill-opacity=".18" stroke="url(#shubBtnG)" stroke-width="2.6"/>' +
        '<path d="M11 17.5h11M11 24h7M11 30.5h8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" opacity=".8"/>' +
        '<circle cx="32" cy="24" r="10.5" fill="url(#shubBtnG)"/>' +
        '<path d="M28.6 18.4l9 5.6-9 5.6V18.4z" fill="#fff"/>' +
      '</svg>';
    var providerHtml = '<div class="full-start__button selector view--sourcehub sourcehub-provider" data-subtitle="Онлайн-источники · без подписки">' +
      iconHtml + '<span>Фильмоскоп</span></div>';
    var shortcutHtml = '<div class="full-start__button selector sourcehub-shortcut" data-subtitle="Онлайн-источники · без подписки">' +
      iconHtml + '<span>Фильмоскоп</span></div>';

    function bindOpen(btn, movie) {
      btn.on('hover:enter', function () { openSourceHub(movie); });
    }

    function installShortcut(root, movie) {
      var bar = root.find('.full-start-new__buttons').first();
      if (!bar.length || bar.find('.sourcehub-shortcut').length) return;
      var sc = $(shortcutHtml);
      bindOpen(sc, movie);
      bar.prepend(sc);
      setTimeout(function () {
        try {
          var ctrl = L.Controller;
          if (!ctrl || !ctrl.enabled || !ctrl.collectionAppend) return;
          var enabled = ctrl.enabled();
          if (enabled && enabled.name === 'full_start') ctrl.collectionAppend(sc);
        } catch (e) {}
      }, 30);
    }

    L.Listener.follow('full', function (e) {
      if (e.type !== 'complite') return;
      try {
        var root = e.object.activity.render();
        if (!root || !root.length) return;
        var movie = e.data && e.data.movie ? e.data.movie : {};
        if (!root.find('.sourcehub-provider').length) {
          var btn = $(providerHtml);
          bindOpen(btn, movie);
          var container = root.find('.buttons--container').first();
          if (container.length) {
            var trailer = container.find('.view--trailer').first();
            if (trailer.length) trailer.before(btn);
            else container.append(btn);
          } else {
            var place = root.find('.view--online_mod, .view--online, .view--torrent').last();
            if (place.length) place.after(btn);
            else {
              var buttons = root.find('.full-start__buttons');
              if (buttons.length) buttons.append(btn);
              else root.find('.full-start__buttons-line').append(btn);
            }
          }
        }
        installShortcut(root, movie);
      } catch (err) {
        try { console.log('Фильмоскоп button error', err); } catch (e2) {}
      }
    });
  }
  // =========================================================================
  // Poster quality badges (Lampa cards)
  // =========================================================================

  var CARD_QUALITY_CACHE_KEY = 'sourcehub_card_quality_cache_v3';
  var CARD_QUALITY_TTL = 24 * 60 * 60 * 1000;
  var CARD_QUALITY_NEGATIVE_TTL = 2 * 60 * 60 * 1000;

  var cardQualityBadges = (function () {
    var observer = null;
    var queue = [];
    var inflight = {};
    var active = 0;
    var MAX_ACTIVE = 6;
    var generation = 0;
    var diskCache = null;

    function isEnabled() {
      try { return boolVal(L.Storage.get('sourcehub_card_badges', true), true); } catch (e) { return true; }
    }
    function storageGet(key, def) {
      try {
        var v = L.Storage.get(key, def);
        return v === undefined || v === null ? def : v;
      } catch (e) { return def; }
    }
    function storageSet(key, val) { try { L.Storage.set(key, val); } catch (e) {} }
    var storageApi = { get: storageGet, set: storageSet };

    function cardSettings() {
      var base = getBrowserSettings();
      try {
        var st = L.Storage;
        base.enabled = {
          rezka: boolVal(st.get('sourcehub_enable_rezka', true), true),
          cdnvideohub: boolVal(st.get('sourcehub_enable_cdnvideohub', true), true),
          collaps: boolVal(st.get('sourcehub_enable_collaps', false), false),
          anilibria: boolVal(st.get('sourcehub_enable_anilibria', true), true)
        };
      } catch (e) {}
      return base;
    }

    function cardYear(card) {
      return parseInt(String(card && (card.release_date || card.first_air_date || card.year) || '').slice(0, 4), 10) || 0;
    }
    function cardKey(card) {
      if (!card) return '';
      var id = card.id ? String(card.id) : '';
      var title = String(card.original_name || card.original_title || card.name || card.title || '').toLowerCase().replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '').slice(0, 40);
      if (!id && !title) return '';
      return (id ? ('id:' + id) : 't:') + '|' + title + '|' + (cardYear(card) || 0) + '|' + (card.original_name || card.first_air_date ? 'tv' : 'mv');
    }

    function loadCache() {
      try {
        var raw = L.Storage.get(CARD_QUALITY_CACHE_KEY, null);
        var obj = raw;
        if (typeof raw === 'string') obj = parseJson(raw, null);
        if (!obj || typeof obj !== 'object') return {};
        return obj;
      } catch (e) { return {}; }
    }
    function saveCache(cache) {
      try {
        var keys = Object.keys(cache);
        if (keys.length > 400) {
          keys.sort(function (a, b) { return ((cache[a] && cache[a].ts) || 0) - ((cache[b] && cache[b].ts) || 0); });
          keys.slice(0, keys.length - 400).forEach(function (k) { delete cache[k]; });
        }
        L.Storage.set(CARD_QUALITY_CACHE_KEY, cache);
      } catch (e) {}
    }
    function cacheGet(key) {
      if (!diskCache) diskCache = loadCache();
      var rec = diskCache[key];
      if (!rec || typeof rec.ts !== 'number') return null;
      var ttl = rec.q > 0 ? CARD_QUALITY_TTL : CARD_QUALITY_NEGATIVE_TTL;
      if (Date.now() - rec.ts > ttl) return null;
      return typeof rec.q === 'number' ? rec.q : 0;
    }
    function cacheSet(key, q) {
      if (!diskCache) diskCache = loadCache();
      diskCache[key] = { q: parseInt(q, 10) || 0, ts: Date.now() };
      saveCache(diskCache);
    }

    function cardDataOf(el) {
      if (!el) return null;
      var d = el.card_data;
      if (!d && el[0]) d = el[0].card_data;
      if (!d && el.data && typeof el.data === 'object') d = el.data;
      if (!d || typeof d !== 'object') return null;
      if (!(d.id || d.title || d.name || d.original_title || d.original_name)) return null;
      return d;
    }

    function ensureTypeBadge(el) {
      if (!el || !el.querySelector) return;
      var card = cardDataOf(el);
      if (!card) return;
      var view = el.querySelector('.card__view');
      if (!view) return;
      if (view.querySelector('.card__type')) return;
      var isTv = !!(card.original_name || card.first_air_date || card.media_type === 'tv');
      var type = document.createElement('div');
      type.className = 'card__type sourcehub-card-type';
      type.setAttribute('data-sourcehub-created', '1');
      type.textContent = isTv ? 'TV' : 'MOV';
      view.appendChild(type);
    }

    function isInViewport(el) {
      try {
        var r = el.getBoundingClientRect();
        if (!r || r.width <= 0 || r.height <= 0) return false;
        var w = window.innerWidth || document.documentElement.clientWidth || 0;
        var h = window.innerHeight || document.documentElement.clientHeight || 0;
        return r.bottom >= -40 && r.top <= h + 40 && r.right >= -40 && r.left <= w + 40;
      } catch (e) { return false; }
    }

    function restoreNativeBadge(badge) {
      var orig = badge.getAttribute('data-sourcehub-orig');
      var inner = badge.querySelector('div');
      if (inner && orig !== null) inner.textContent = orig;
      badge.classList.remove('sourcehub-card-quality');
      badge.removeAttribute('data-sourcehub-orig');
      badge.removeAttribute('data-sourcehub-quality');
    }

    function applyBadge(el, q) {
      if (!el || !el.querySelector) return;
      var view = el.querySelector('.card__view');
      if (!view) return;
      var label = qualityBadgeLabel(q);
      var badge = view.querySelector('.sourcehub-card-quality');
      if (!label) {
        if (badge) {
          if (badge.getAttribute('data-sourcehub-created') === '1') {
            if (badge.parentNode) badge.parentNode.removeChild(badge);
          } else restoreNativeBadge(badge);
        }
        return;
      }
      if (!badge) {
        badge = view.querySelector('.card__quality');
        if (badge) {
          if (badge.getAttribute('data-sourcehub-orig') === null) {
            var oldInner = badge.querySelector('div');
            badge.setAttribute('data-sourcehub-orig', oldInner ? oldInner.textContent : badge.textContent);
          }
          badge.classList.add('sourcehub-card-quality');
        } else {
          badge = document.createElement('div');
          badge.className = 'card__quality sourcehub-card-quality';
          badge.setAttribute('data-sourcehub-created', '1');
          badge.appendChild(document.createElement('div'));
          view.appendChild(badge);
        }
      }
      var inner = badge.querySelector('div') || badge;
      inner.textContent = label;
      badge.setAttribute('data-sourcehub-quality', String(q));
    }

    function removeAllBadges() {
      try {
        var badges = document.querySelectorAll('.sourcehub-card-quality');
        for (var i = 0; i < badges.length; i++) {
          var b = badges[i];
          if (b.getAttribute('data-sourcehub-created') === '1') {
            if (b.parentNode) b.parentNode.removeChild(b);
          } else restoreNativeBadge(b);
        }
        var cards = document.querySelectorAll('.card');
        for (var j = 0; j < cards.length; j++) {
          cards[j].__sourcehubCardState = '';
          delete cards[j].__sourcehubCardKey;
        }
      } catch (e) {}
    }

    function processCard(el) {
      if (!isEnabled() || !el || !el.parentNode) return;
      var card = cardDataOf(el);
      if (!card) return;
      var key = cardKey(card);
      if (!key) return;
      if (el.__sourcehubCardKey !== key) {
        el.__sourcehubCardKey = key;
        el.__sourcehubCardState = '';
      }
      if (el.__sourcehubCardState === 'done' || el.__sourcehubCardState === 'queued' || el.__sourcehubCardState === 'loading') return;
      var cached = cacheGet(key);
      if (cached !== null) {
        applyBadge(el, cached);
        el.__sourcehubCardState = 'done';
        return;
      }
      if (inflight[key]) {
        inflight[key].push(el);
        el.__sourcehubCardState = 'loading';
        return;
      }
      el.__sourcehubCardState = 'queued';
      queue.push({ el: el, card: card, key: key });
      pump();
    }

    function pump() {
      if (!isEnabled()) return;
      while (active < MAX_ACTIVE && queue.length) {
        var job = queue.shift();
        if (!job || !job.el || !job.el.parentNode) continue;
        if (job.el.__sourcehubCardKey !== job.key) continue;
        if (inflight[job.key]) {
          inflight[job.key].push(job.el);
          continue;
        }
        inflight[job.key] = [job.el];
        job.el.__sourcehubCardState = 'loading';
        active++;
        (function (job, gen) {
          var called = false;
          function finish(q) {
            if (called) return;
            called = true;
            active--;
            if (gen !== generation) { pump(); return; }
            cacheSet(job.key, q);
            var waiters = inflight[job.key] || [];
            delete inflight[job.key];
            for (var i = 0; i < waiters.length; i++) {
              var el = waiters[i];
              if (el && el.parentNode && el.__sourcehubCardKey === job.key) {
                applyBadge(el, q);
                el.__sourcehubCardState = 'done';
              }
            }
            pump();
          }
          try {
            lookupCardQuality(job.card, cardSettings(), storageApi, L.TMDB, finish);
          } catch (e) { finish(0); }
        })(job, generation);
      }
    }

    function shouldProcessCard(el) {
      if (!el || !el.parentNode) return false;
      if (el.style && el.style.visibility === 'hidden') return false;
      return el.visible === true || isInViewport(el);
    }

    function bindCard(el) {
      if (!el || !el.classList || !el.classList.contains('card')) return;
      try { ensureTypeBadge(el); } catch (e) {}
      if (el.__sourcehubBadgeBound) return;
      el.__sourcehubBadgeBound = true;
      var onVisible = function () {
        try { ensureTypeBadge(el); } catch (e) {}
        if (isEnabled()) processCard(el);
      };
      try { el.addEventListener('visible', onVisible); } catch (e) {}
      try { el.addEventListener('visible:change', function () { if (isEnabled() && shouldProcessCard(el)) processCard(el); }); } catch (e) {}
      setTimeout(function () {
        try { ensureTypeBadge(el); } catch (e) {}
        if (isEnabled() && shouldProcessCard(el)) processCard(el);
      }, 250);
    }

    function scanNode(node) {
      if (!node || node.nodeType !== 1) return;
      if (node.classList && node.classList.contains('card')) bindCard(node);
      if (node.querySelectorAll) {
        var cards = node.querySelectorAll('.card');
        for (var i = 0; i < cards.length; i++) bindCard(cards[i]);
      }
    }

    function startObserver() {
      if (observer || typeof MutationObserver === 'undefined' || !document.body) return;
      observer = new MutationObserver(function (mutations) {
        if (!isEnabled()) return;
        for (var i = 0; i < mutations.length; i++) {
          var m = mutations[i];
          if (m.type !== 'childList' || !m.addedNodes) continue;
          for (var j = 0; j < m.addedNodes.length; j++) scanNode(m.addedNodes[j]);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }

    function stopObserver() {
      if (observer) { try { observer.disconnect(); } catch (e) {} observer = null; }
    }

    var refreshTimer = null;
    function refreshVisible() {
      scanNode(document.body);
      if (!isEnabled()) return;
      try {
        var cards = document.querySelectorAll('.card');
        for (var i = 0; i < cards.length; i++) {
          var el = cards[i];
          if (shouldProcessCard(el)) processCard(el);
          else if (el.__sourcehubBadgeBound && el.visible === true && el.style && el.style.visibility === 'hidden') {
            // hidden cards are skipped until they become actually visible
          }
        }
      } catch (e) {}
    }
    function scheduleRefresh() {
      if (refreshTimer) return;
      refreshTimer = setTimeout(function () {
        refreshTimer = null;
        refreshVisible();
      }, 120);
    }

    function init() {
      try {
        L.Storage.listener.follow('change', function (e) {
          if (!e) return;
          if (e.name === 'sourcehub_card_badges') {
            if (isEnabled()) {
              diskCache = null;
              startObserver();
              refreshVisible();
            } else {
              generation++;
              queue = [];
              inflight = {};
              removeAllBadges();
            }
          } else if (e.name === 'sourcehub_proxy' ||
            e.name === 'sourcehub_enable_rezka' || e.name === 'sourcehub_enable_cdnvideohub' ||
            e.name === 'sourcehub_enable_collaps' || e.name === 'sourcehub_enable_anilibria') {
            diskCache = null;
            if (isEnabled()) {
              removeAllBadges();
              refreshVisible();
            }
          }
        });
      } catch (e) {}
      startObserver();
      refreshVisible();
      setTimeout(function () { refreshVisible(); }, 1200);
      try {
        window.addEventListener('scroll', scheduleRefresh, true);
        window.addEventListener('resize', scheduleRefresh, false);
      } catch (e) {}
    }

    return { init: init };
  })();

  function startPlugin() {
    try { console.log('Фильмоскоп v' + VERSION + ' loaded'); } catch (e) {}
    injectStyles();
    addButtonListener();
    try { cardQualityBadges.init(); } catch (e) {}
    var manifest = {
      type: 'video',
      version: VERSION,
      name: 'Фильмоскоп',
      description: 'Онлайн-источники — HDrezka, CDNVideoHub, Collaps, AniLibria',
      component: 'sourcehub',
      onContextMenu: function () {
        return { name: 'Фильмоскоп', description: 'Смотреть онлайн' };
      },
      onContextLauch: function (object) {
        openSourceHub(object || {});
      }
    };
    try { L.Manifest.plugins = manifest; } catch (e) {}
    try { L.Component.add('sourcehub', ФильмоскопComponent); } catch (e) {}
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      if (setupSettings() || tries > 120) clearInterval(timer);
    }, 500);
    setupSettings();
  }

  if (L.Manifest && L.Manifest.app_digital >= 155) {
    if (window.appready) startPlugin();
    else {
      L.Listener.follow('app', function (e) {
        if (e.type === 'ready') startPlugin();
      });
    }
  } else {
    startPlugin();
  }

})(typeof window !== 'undefined' ? window : this);
