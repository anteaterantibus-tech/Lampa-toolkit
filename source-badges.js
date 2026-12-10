(function () {
  'use strict';
  if (window.__sourceBadgesInstalled) return;
  window.__sourceBadgesInstalled = true;

  var CACHE_TTL = 30 * 60 * 1000;
  var BAR_ID = 'source-badges-float';
  var cache = {};
  var hooked = false;
  var currentMovie = null;

  var SOURCES = [
    { id: 'rezka2', name: 'HDrezka' },
    { id: 'filmix', name: 'Filmix' }
  ];

  function safeString(value) {
    return String(value == null ? '' : value).replace(/[\uD800-\uDFFF]/g, '');
  }

  function debug(data) {
    try {
      var imgs = (data.imgs || []).map(function (img) {
        return {
          cls: safeString(img.cls),
          src: safeString(img.src),
          html: safeString(img.html).slice(0, 260),
          naturalWidth: img.naturalWidth || 0,
          complete: !!img.complete
        };
      });
      var safe = {
        at: data.at || Date.now(),
        type: safeString(data.type),
        hasFull: data.hasFull || 0,
        hasButton: data.hasButton || 0,
        activeComponent: safeString(data.activeComponent),
        activeActivity: safeString(data.activeActivity),
        activeUrl: safeString(data.activeUrl),
        movie: safeString(data.movie),
        id: safeString(data.id),
        detailsHtml: safeString(data.detailsHtml).slice(0, 2500),
        imgs: imgs
      };
      var text = JSON.stringify(safe);
      try { localStorage.setItem('__source_badges_debug', text); } catch (e) {}
      try { sessionStorage.setItem('__source_badges_debug', text); } catch (e) {}
      try {
        var broken = imgs.filter(function (img) { return img.naturalWidth === 0; });
        localStorage.setItem('__source_badges_img', JSON.stringify(broken.slice(0, 3)));
      } catch (e) {}
    } catch (e) {}
  }

  function norm(value) {
    return String(value || '').toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^a-zа-я0-9]+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function titlesOf(movie) {
    var list = [];
    ['title', 'original_title', 'original_name', 'name'].forEach(function (key) {
      if (movie && movie[key]) list.push(movie[key]);
    });
    if (movie && movie.alternative_titles && movie.alternative_titles.results) {
      movie.alternative_titles.results.forEach(function (item) {
        if (item && item.title) list.push(item.title);
      });
    }
    return list.filter(function (value, index) { return value && list.indexOf(value) === index; });
  }

  function yearOf(movie) {
    var date = movie && (movie.release_date || movie.first_air_date || movie.last_air_date);
    var year = parseInt(String(date || '').slice(0, 4), 10);
    return isNaN(year) ? 0 : year;
  }

  function matchTitle(resultTitles, movieTitles) {
    for (var i = 0; i < resultTitles.length; i++) {
      var r = norm(resultTitles[i]);
      if (!r) continue;
      for (var j = 0; j < movieTitles.length; j++) {
        var m = norm(movieTitles[j]);
        if (!m) continue;
        if (r === m) return true;
        if (r.length >= 4 && m.length >= 4 && (r.indexOf(m) !== -1 || m.indexOf(r) !== -1)) return true;
      }
    }
    return false;
  }

  function matchYear(resultYear, movieYear) {
    if (!resultYear || !movieYear) return true;
    return Math.abs(resultYear - movieYear) <= 1;
  }

  function findMatch(items, movie) {
    var movieTitles = titlesOf(movie);
    var movieYear = yearOf(movie);
    for (var i = 0; i < items.length; i++) {
      var item = items[i] || {};
      var titles = [item.title, item.orig].filter(Boolean);
      if (matchTitle(titles, movieTitles) && matchYear(item.year, movieYear)) return item;
    }
    return null;
  }

  function hasMatch(items, movie) {
    return !!findMatch(items, movie);
  }

  function parseJson(text) {
    try { return JSON.parse(text); } catch (e) { return null; }
  }

  function xhr(url, options, callback) {
    var x = new XMLHttpRequest();
    x.open(options.method || 'GET', url, true);
    x.timeout = 8000;
    x.withCredentials = !!options.withCredentials;
    if (options.headers) {
      for (var key in options.headers) {
        try { x.setRequestHeader(key, options.headers[key]); } catch (e) {}
      }
    }
    x.onload = function () { callback(null, { status: x.status, text: x.responseText || '', url: x.responseURL || '' }); };
    x.onerror = function () { callback('network'); };
    x.ontimeout = function () { callback('timeout'); };
    try { x.send(options.body || null); } catch (e) { callback(String(e)); }
  }

  function mirror() {
    var value = '';
    try { value = Lampa.Storage.get('online_mod_rezka2_mirror', '') + ''; } catch (e) {}
    value = (value || '').trim();
    if (!value) value = 'https://rezka.fi';
    if (value.indexOf('://') === -1) value = 'https://' + value;
    return value.replace(/\/+$/, '');
  }

  function checkHdrezka(movie, callback) {
    var host = mirror();
    var headers = {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      'Referer': host + '/'
    };
    try {
      if (Lampa.Platform.is('android')) {
        var cookie = Lampa.Storage.get('online_mod_rezka2_cookie', '') + '';
        if (cookie) headers.Cookie = cookie;
      }
    } catch (e) {}
    var title = titlesOf(movie)[0] || '';
    xhr(host + '/engine/ajax/search.php', {
      method: 'POST',
      body: 'q=' + encodeURIComponent(title),
      headers: headers,
      withCredentials: true
    }, function (error, response) {
      if (error) return callback('?');
      var text = response.text || '';
      if (response.status === 503 || response.status === 504 ||
          /Ошибка \((503|504)\)/.test(text) ||
          /<!DOCTYPE|<html/i.test(text)) return callback('?');
      if (!window.jQuery) return callback('?');
      var box = jQuery('<div>').html(text);
      var items = [];
      box.find('li a').each(function () {
        var link = jQuery(this);
        var titleText = (link.find('.enty').text() || link.text() || '').trim();
        var info = (link.parent().find('div').text() || link.text() || '').trim();
        var year = parseInt((info.match(/\b(19|20)\d{2}\b/) || [])[0], 10) || 0;
        items.push({ title: titleText, orig: '', year: year });
      });
      callback(hasMatch(items, movie) ? '✓' : '—');
    });
  }

  function isTrue(key) {
    try {
      var value = Lampa.Storage.field(key);
      return value === true || value === 'true' || value === 1;
    } catch (e) {
      return false;
    }
  }

  function filmixProxy() {
    if (!isTrue('online_mod_proxy_filmix')) return '';
    var other = isTrue('online_mod_proxy_other');
    var otherUrl = '';
    try {
      otherUrl = other ? (Lampa.Storage.field('online_mod_proxy_other_url') + '') : '';
    } catch (e) {}
    var base = otherUrl || (new Date().getHours() % 2 ? 'https://cors.nb557.workers.dev/' : 'https://cors.fx666.workers.dev/');
    if (base.charAt(base.length - 1) !== '/') base += '/';
    return base;
  }

  function proxyLink(link, proxy, proxyEnc) {
    var posEnd = link.lastIndexOf('?');
    var posStart = link.lastIndexOf('://');
    if (posEnd === -1 || posEnd <= posStart) posEnd = link.length;
    if (posStart === -1) posStart = -3;
    var name = link.substring(posStart + 3, posEnd);
    var slash = name.lastIndexOf('/');
    name = slash !== -1 ? name.substring(slash + 1) : '';
    name = name.replace(/\.(php|asp|aspx|jsp|jspx|cgi|pl|py|rb|env|ini|conf|config|htaccess|htpasswd|git|yml|yaml|sql)$/, '.txt');
    return proxy + 'enc2/' + encodeURIComponent(btoa(proxyEnc + link)) + '/' + name + '?jacred.test';
  }

  function filmixBlocked(json) {
    try {
      if (!json) return false;
      if (json.is_blocked_by_copyrights || json.blocked_by_copyrights) return true;
      var stack = [json.player_links || {}];
      var seen = [];
      while (stack.length) {
        var obj = stack.pop();
        if (!obj || typeof obj !== 'object' || seen.indexOf(obj) !== -1) continue;
        seen.push(obj);
        if (obj.translation &&
            /правообладат|заблокир/i.test(String(obj.translation)) &&
            /\/abuse_/i.test(String(obj.link || ''))) return true;
        for (var key in obj) {
          if (obj[key] && typeof obj[key] === 'object') stack.push(obj[key]);
        }
      }
    } catch (e) {}
    return false;
  }

  function filmixHasLinks(json) {
    var pl = json && json.player_links || {};
    return !!(pl.movie && Object.keys(pl.movie).length) || !!(pl.playlist && Object.keys(pl.playlist).length);
  }

  function filmixProbe(data) {
    try { localStorage.setItem('__source_badges_filmix', JSON.stringify(data)); } catch (e) {}
  }

  function filmixDev() {
    return '?user_dev_id=' + Math.random().toString(16).slice(2, 18) +
      '&user_dev_name=Xiaomi&user_dev_token=aaaabbbbccccddddeeeeffffaaaabbbb' +
      '&user_dev_vendor=Xiaomi&user_dev_os=14&user_dev_apk=2.2.0&app_lang=ru-rRU';
  }

  function filmixRequest(target, callback) {
    xhr(target, { headers: { 'User-Agent': 'okhttp/3.10.0' } }, function (error, response) {
      if (!error && response && response.status >= 200 && response.status < 400 && response.text) {
        return callback(null, response, 'direct');
      }
      xhr(target + '&_r=' + Date.now(), {}, function (error2, response2) {
        if (!error2 && response2 && response2.status >= 200 && response2.status < 400 && response2.text) {
          return callback(null, response2, 'retry');
        }
        var prox = filmixProxy();
        if (!prox) {
          return callback(
            error2 || error || ('http ' + ((response2 && response2.status) || (response && response.status))),
            response2 || response,
            'retry'
          );
        }
        var url = proxyLink(target, prox, 'param/User-Agent=' + encodeURIComponent('okhttp/3.10.0') + '/');
        xhr(url, {}, function (error3, response3) {
          if (error3) return callback(error3, response3, 'proxy');
          callback(null, response3, 'proxy');
        });
      });
    });
  }

  function checkFilmixPost(id, callback) {
    var target = 'http://filmixapp.cyou/api/v2/post/' + encodeURIComponent(id) + filmixDev();
    filmixRequest(target, function (error, response, via) {
      var json = error ? null : parseJson(response.text);
      filmixProbe({
        at: Date.now(),
        stage: 'post',
        id: String(id),
        url: target.slice(0, 64) + '...',
        resolved: response && response.url ? String(response.url).slice(0, 64) + '...' : '',
        via: via,
        status: response && response.status,
        error: error ? safeString(error) : '',
        len: response ? String(response.text || '').length : 0,
        snippet: response ? safeString(response.text).slice(0, 120) : '',
        playerLinks: json ? Object.keys((json && json.player_links) || {}) : []
      });
      if (!json) return callback('?');
      if (filmixBlocked(json)) return callback('©');
      if (filmixHasLinks(json)) return callback('✓');
      callback('—');
    });
  }

  function checkFilmix(movie, callback) {
    var title = titlesOf(movie)[0] || '';
    var url = 'http://filmixapp.cyou/api/v2/search' + filmixDev() + '&story=' + encodeURIComponent(title);

    filmixRequest(url, function (error, response, via) {
      var json = error ? null : parseJson(response.text);
      var list = Array.isArray(json) ? json : ((json && json.posts) || []);
      var items = list.map(function (post) {
        return { id: post.id, title: post.title, orig: post.original_title || post.original_name, year: post.year };
      });
      var found = findMatch(items, movie);
      filmixProbe({
        at: Date.now(),
        stage: 'search',
        via: via,
        title: safeString(title),
        status: response && response.status,
        error: error ? safeString(error) : '',
        len: response ? String(response.text || '').length : 0,
        count: items.length,
        found: found && found.id ? found.id : 0,
        snippet: response ? safeString(response.text).slice(0, 120) : ''
      });
      if (found && found.id) return checkFilmixPost(found.id, callback);
      if (!Array.isArray(list) && !error) return callback('?');
      callback('—');
    });
  }

  function stateText(state) {
    return state === '✓' ? '✓' : state === '©' ? '©' : state === '—' ? '—' : state === '?' ? '?' : '…';
  }

  function stateClass(state) {
    return state === '✓' ? 'ok' : state === '©' ? 'blocked' : state === '—' ? 'no' : state === '?' ? 'unknown' : 'loading';
  }

  function stateTitle(state, name) {
    if (state === '✓') return name + ': доступно';
    if (state === '©') return name + ': заблокировано правообладателем';
    if (state === '—') return name + ': не найдено';
    if (state === '?') return name + ': не удалось проверить';
    return 'Проверяю ' + name + '…';
  }

  function setBadge(bar, id, state) {
    var badge = bar.find('.source-badge[data-source="' + id + '"]');
    badge.find('.source-badge__state').text(stateText(state));
    badge.attr('title', stateTitle(state, badge.find('.source-badge__name').text()));
    badge.removeClass('ok blocked no unknown loading').addClass(stateClass(state));
  }

  function openBalancer(id) {
    try { Lampa.Storage.set('online_mod_balanser', id); } catch (e) {}
    if (currentMovie && window.Lampa && Lampa.Activity) {
      try {
        Lampa.Activity.push({
          url: '',
          title: (Lampa.Lang && Lampa.Lang.translate('online_mod_title_full')) || 'Онлайн Мод',
          component: 'online_mod',
          search: currentMovie.title,
          search_one: currentMovie.title,
          search_two: currentMovie.original_title || currentMovie.original_name || '',
          movie: currentMovie,
          page: 1
        });
        return;
      } catch (e) {}
    }
    var button = jQuery('.view--online_mod').filter(':visible').last();
    if (button.length) {
      button.trigger('hover:enter');
      return;
    }
    try { Lampa.Noty.show('Не удалось открыть Online Mod'); } catch (e) {}
  }

  function style() {
    if (jQuery('#source-badges-style').length) return;
    jQuery('head').append(
      '<style id="source-badges-style">' +
      '#' + BAR_ID + '{position:fixed;right:24px;bottom:96px;left:auto;max-width:calc(100% - 48px);z-index:2147483000;display:flex;flex-direction:column;align-items:flex-end;gap:clamp(5px,.6vw,7px);pointer-events:none}' +
      '#' + BAR_ID + ' .source-badges__label{font-size:clamp(9px,.8vw,10px);line-height:1;text-transform:uppercase;letter-spacing:.14em;color:rgba(255,255,255,.45);text-shadow:0 1px 2px rgba(0,0,0,.35);pointer-events:none;align-self:flex-start;text-align:left}' +
      '#' + BAR_ID + ' .source-badges__row{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap;max-width:100%;pointer-events:auto}' +
      '#' + BAR_ID + ' .source-badge{display:inline-flex;align-items:center;gap:clamp(5px,.6vw,7px);height:clamp(28px,2.4vw,36px);padding:0 clamp(8px,.9vw,11px);border-radius:clamp(8px,.7vw,9px);' +
      'border:1px solid rgba(255,255,255,.18);background:rgba(10,12,16,.38);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);' +
      'font-size:clamp(11px,1vw,13px);font-weight:500;color:#f2f4f6;cursor:pointer;user-select:none;white-space:nowrap;' +
      'box-shadow:0 4px 14px rgba(0,0,0,.18);transition:background .18s,border-color .18s,transform .18s}' +
      '#' + BAR_ID + ' .source-badge:hover{background:rgba(255,255,255,.13);border-color:rgba(255,255,255,.35);transform:translateY(-1px)}' +
      '#' + BAR_ID + ' .source-badge__name{line-height:1}' +
      '#' + BAR_ID + ' .source-badge__state{font-weight:700;font-size:clamp(12px,1.1vw,14px);line-height:1;margin-left:1px}' +
      '#' + BAR_ID + ' .source-badge.ok{border-color:rgba(94,224,138,.32);background:rgba(94,224,138,.08)}' +
      '#' + BAR_ID + ' .source-badge.ok .source-badge__state{color:#5ee08a}' +
      '#' + BAR_ID + ' .source-badge.blocked{border-color:rgba(255,107,107,.36);background:rgba(255,107,107,.08)}' +
      '#' + BAR_ID + ' .source-badge.blocked .source-badge__state{color:#ff6b6b}' +
      '#' + BAR_ID + ' .source-badge.no{border-color:rgba(255,255,255,.1);background:rgba(255,255,255,.03);opacity:.72}' +
      '#' + BAR_ID + ' .source-badge.no .source-badge__state{color:#8f98a3}' +
      '#' + BAR_ID + ' .source-badge.unknown{border-color:rgba(255,180,84,.35);background:rgba(255,180,84,.07)}' +
      '#' + BAR_ID + ' .source-badge.unknown .source-badge__state{color:#ffb454}' +
      '#' + BAR_ID + ' .source-badge.loading{opacity:.8}' +
      '#' + BAR_ID + ' .source-badge.loading .source-badge__state{color:#fff}' +
      '</style>'
    );
  }

  function ensureBar() {
    style();
    var bar = jQuery('#' + BAR_ID);
    if (!bar.length) {
      bar = jQuery('<div id="' + BAR_ID + '" class="source-badges-float"></div>');
      jQuery('body').append(bar);
    }
    bar.css('display', 'flex');
    return bar;
  }

  function anchorRect() {
    var selectors = ['.full-start-new__rate-line', '.full-start__status', '.full-start__pg'];
    for (var i = 0; i < selectors.length; i++) {
      var el = jQuery(selectors[i]).filter(':visible').last();
      if (el.length) {
        var rect = el[0].getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) return rect;
      }
    }
    return null;
  }

  function placeBar() {
    var bar = jQuery('#' + BAR_ID);
    if (!bar.length || bar.css('display') === 'none') return;
    var rect = anchorRect();
    var row = bar.find('.source-badges__row');
    var natural = 0;
    var count = 0;
    row.find('.source-badge').each(function () {
      natural += jQuery(this).outerWidth(true);
      count++;
    });
    if (count > 1) natural += 6 * (count - 1);

    var available = Math.max(200, window.innerWidth - 48);
    var width = 0;
    var wrap = 'nowrap';

    if (natural) {
      if (natural <= available) {
        width = natural + 1;
      } else {
        width = available;
        wrap = 'wrap';
      }
    }

    bar.css({ width: width ? width + 'px' : 'auto', maxWidth: available + 'px' });
    row.css({ width: '100%', justifyContent: 'flex-end', flexWrap: wrap });

    var height = bar.outerHeight() || 60;
    var right = 24;
    var bottom = 96;
    if (rect) {
      right = Math.max(12, window.innerWidth - rect.right);
      bottom = Math.min(window.innerHeight - height - 12, window.innerHeight - rect.top + 22);
      bottom = Math.max(12, bottom);
    }
    bar.css({ right: right + 'px', bottom: bottom + 'px', left: 'auto' });
  }

  function renderBar(movie) {
    var bar = ensureBar();
    bar.empty();
    bar.append('<div class="source-badges__label">Источники</div><div class="source-badges__row"></div>');
    var row = bar.find('.source-badges__row');

    SOURCES.forEach(function (source) {
      var badge = jQuery(
        '<div class="source-badge" data-source="' + source.id + '">' +
        '<span class="source-badge__name">' + source.name + '</span> ' +
        '<span class="source-badge__state">…</span></div>'
      );
      badge.on('click', function () { openBalancer(source.id); });
      badge.attr('title', stateTitle('', source.name));
      row.append(badge);
    });
    placeBar();

    var key = movie && movie.id ? String(movie.id) : (titlesOf(movie)[0] || '');
    var cached = cache[key];
    if (cached && Date.now() - cached.t < CACHE_TTL) {
      SOURCES.forEach(function (source) {
        setBadge(bar, source.id, cached.data[source.id] || '?');
      });
      placeBar();
      return;
    }

    var data = {};
    var done = 0;
    SOURCES.forEach(function (source) {
      var check = source.id === 'rezka2' ? checkHdrezka : checkFilmix;
      check(movie, function (state) {
        data[source.id] = state;
        setBadge(bar, source.id, state);
        if (++done === SOURCES.length) {
          cache[key] = { t: Date.now(), data: data };
          placeBar();
        }
      });
    });
  }

  function onFull(event) {
    if (!event || event.type !== 'complite' || !event.data || !event.data.movie) return;
    var movie = event.data.movie;
    currentMovie = movie;
    var act = null;
    try { act = Lampa.Activity.active(); } catch (e) {}
    var details = jQuery('.full-start-new__details, .full-start__details, .cardify__details').first();
    var imgs = [];
    jQuery('.full-start img, .full-start-new img, .cardify img').each(function () {
      var img = jQuery(this);
      imgs.push({
        cls: img.attr('class') || '',
        src: img.attr('src') || '',
        html: (this.outerHTML || '').slice(0, 260),
        naturalWidth: this.naturalWidth || 0,
        complete: !!this.complete
      });
    });
    debug({
      at: Date.now(),
      type: event.type,
      hasFull: jQuery('.full-start').length,
      hasButton: jQuery('.view--online_mod').length,
      hasButtons: jQuery('.full-start__buttons').length,
      activeComponent: act && act.component,
      activeActivity: act && act.activity,
      activeUrl: act && act.url,
      movie: movie.title,
      id: movie.id,
      detailsHtml: (details.html() || '').slice(0, 2500),
      imgs: imgs.slice(0, 12)
    });
    renderBar(movie);
  }

  function proxyAlive(callback) {
    var settled = false;
    function finish(alive) { if (!settled) { settled = true; callback(alive); } }
    try {
      var timer = setTimeout(function () { finish(false); }, 4000);
      fetch('https://cors.nb557.workers.dev/', { mode: 'no-cors', cache: 'no-store' })
        .then(function () { clearTimeout(timer); finish(true); })
        .catch(function () { clearTimeout(timer); finish(false); });
    } catch (e) {
      finish(false);
    }
  }

  function patchFilmixProxy() {
    try {
      if (!window.Lampa || !Lampa.Storage || Lampa.Storage.__filmixDirect) return;
      if (Lampa.Platform && Lampa.Platform.is('android')) return;
      var original = Lampa.Storage.field;
      Lampa.Storage.field = function (name) {
        if (name === 'online_mod_proxy_filmix') return false;
        return original.apply(this, arguments);
      };
      Lampa.Storage.__filmixDirect = true;
    } catch (e) {}
  }

  function hook() {
    if (hooked) return;
    if (!window.Lampa || !Lampa.Listener) return;
    hooked = true;
    proxyAlive(function (alive) {
      if (!alive) patchFilmixProxy();
    });
    Lampa.Listener.follow('full', onFull);
    try { localStorage.setItem('__source_badges_loaded', String(Date.now())); } catch (e) {}
  }

  hook();
  var timer = setInterval(function () {
    if (window.Lampa && Lampa.Listener) {
      clearInterval(timer);
      hook();
    }
  }, 500);

  setInterval(function () {
    var bar = jQuery('#' + BAR_ID);
    if (!bar.length) return;
    var show = false;
    if (jQuery('.full-start').length) show = true;
    try {
      var act = Lampa.Activity.active();
      if (act && (act.component === 'full' || act.activity === 'full' || act.url === 'full')) show = true;
      if (act && act.component === 'online_mod') show = false;
    } catch (e) {}
    bar.css('display', show ? 'flex' : 'none');
    if (show) placeBar();
  }, 500);

  window.addEventListener('resize', placeBar);
  setInterval(placeBar, 300);
})();
