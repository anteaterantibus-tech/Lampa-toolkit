(function () {
  'use strict';
  var KEY = '__antistall_events';
  var stats = { count: 0, last: 0, lastAhead: 0 };
  try {
    var old = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (old && old.count) stats.count = old.count;
  } catch (e) {}

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(stats)); } catch (e) {}
  }

  try {
    if (window.Hls) {
      var Orig = window.Hls;
      function recover(inst, O) {
        var tries = 0;
        var lastTry = 0;
        try {
          inst.on(O.Events.ERROR, function (ev, data) {
            if (!data || !data.fatal) return;
            var d = String(data.details || '');
            if (!/fragLoad|fragParsing|fragGap|manifestLoad|levelLoad|keyLoad|bufferStalled|bufferAppend/i.test(d)) return;
            var now = Date.now();
            if (now - lastTry > 30000) tries = 0;
            if (tries >= 4) return;
            tries++;
            lastTry = now;
            stats.count++;
            stats.last = now;
            save();
            setTimeout(function () {
              try {
                if (/bufferStalled|bufferAppend|fragParsing/i.test(d)) inst.recoverMediaError();
                else inst.startLoad();
              } catch (e) {
                try { inst.startLoad(); } catch (e2) {}
              }
            }, 400);
          });
        } catch (e) {}
      }
      function Wrapped(config) {
        var c = config || {}, m = {};
        for (var k in c) m[k] = c[k];
        m.maxBufferLength = Math.min(m.maxBufferLength || 30, 30);
        m.maxMaxBufferLength = Math.min(m.maxMaxBufferLength || 600, 60);
        m.maxBufferSize = Math.min(m.maxBufferSize || 60000000, 30000000);
        m.backBufferLength = 30;
        m.fragLoadingTimeOut = Math.max(m.fragLoadingTimeOut || 20000, 45000);
        m.manifestLoadingTimeOut = Math.max(m.manifestLoadingTimeOut || 10000, 30000);
        m.levelLoadingTimeOut = Math.max(m.levelLoadingTimeOut || 10000, 30000);
        var inst = new Orig(m);
        recover(inst, Orig);
        return inst;
      }
      Wrapped.prototype = Orig.prototype;
      for (var k2 in Orig) {
        try { Wrapped[k2] = Orig[k2]; } catch (e) {}
      }
      Wrapped.isSupported = Orig.isSupported;
      Wrapped.DefaultConfig = Orig.DefaultConfig;
      Wrapped.Events = Orig.Events;
      Wrapped.ErrorTypes = Orig.ErrorTypes;
      Wrapped.ErrorDetails = Orig.ErrorDetails;
      window.Hls = Wrapped;
    }
  } catch (e) {}

  function ahead(v) {
    try {
      for (var i = 0; i < v.buffered.length; i++) {
        var s = v.buffered.start(i), e = v.buffered.end(i);
        if (s <= v.currentTime + 0.3 && e > v.currentTime + 0.6) return e - v.currentTime;
      }
    } catch (e) {}
    return 0;
  }

  function nudge(v) {
    if (!v || v.paused || v.ended || v.seeking) return;
    var a = ahead(v);
    if (a < 0.6) return;
    var now = Date.now();
    if (v.__asLast && now - v.__asLast < 2000) return;
    v.__asLast = now;
    stats.count++;
    stats.last = now;
    stats.lastAhead = Math.round(a * 10) / 10;
    save();
    try { v.currentTime = v.currentTime + 0.12; } catch (e) {}
    try {
      var p = v.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  function attach(v) {
    if (!v || v.__asAttached) return;
    v.__asAttached = true;
    v.addEventListener('waiting', function () { nudge(v); }, false);
    v.addEventListener('stalled', function () { nudge(v); }, false);
  }

  function scan() {
    var vs = document.querySelectorAll('video');
    for (var i = 0; i < vs.length; i++) attach(vs[i]);
  }

  try {
    new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
  scan();

  setInterval(function () {
    var vs = document.querySelectorAll('video');
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i];
      attach(v);
      if (v.paused || v.ended || v.seeking) {
        v.__asTime = v.currentTime;
        continue;
      }
      var t = v.currentTime;
      if (typeof v.__asTime === 'number' && Math.abs(t - v.__asTime) < 0.02 && ahead(v) > 0.8 && v.readyState >= 2) {
        nudge(v);
      }
      v.__asTime = t;
    }
  }, 3000);

  try { localStorage.setItem('__antistall_loaded', String(Date.now())); } catch (e) {}
})();
