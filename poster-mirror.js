(function () {
  'use strict';
  if (window.__posterMirrorInstalled) return;
  window.__posterMirrorInstalled = true;

  var HOST_ONE = /^(?:https?:\/\/)?(?:tmdb-img\.rootu\.top|image\.tmdb\.org|media\.themoviedb\.org)\//i;
  var HOST_ALL = /(?:https?:\/\/)(?:tmdb-img\.rootu\.top|image\.tmdb\.org|media\.themoviedb\.org)\//gi;
  var MIRROR = 'https://imagetmdb.com/';
  var LOG_KEY = '__poster_mirror_broken';

  function fixedUrl(value) {
    var src = String(value || '');
    return HOST_ONE.test(src) ? src.replace(HOST_ONE, MIRROR) : '';
  }

  function remember(src, fixed) {
    try {
      var list = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
      list.unshift({ at: Date.now(), from: String(src).slice(0, 120), to: String(fixed).slice(0, 120) });
      localStorage.setItem(LOG_KEY, JSON.stringify(list.slice(0, 5)));
    } catch (e) {}
  }

  function retryImage(img) {
    if (!img || img.tagName !== 'IMG' || img.__posterMirrorTried) return;
    var src = img.getAttribute('src') || '';
    var next = fixedUrl(src);
    if (!next) return;
    img.__posterMirrorTried = true;
    remember(src, next);
    var srcset = img.getAttribute('srcset');
    if (srcset) img.setAttribute('srcset', srcset.replace(HOST_ALL, MIRROR));
    img.setAttribute('src', next);
  }

  document.addEventListener('error', function (event) {
    retryImage(event.target);
  }, true);

  function fixStyles(scope) {
    var nodes = scope.querySelectorAll ? scope.querySelectorAll('[style]') : [];
    for (var i = 0; i < nodes.length; i++) {
      var style = nodes[i].getAttribute('style') || '';
      if (!HOST_ALL.test(style)) continue;
      nodes[i].setAttribute('style', style.replace(HOST_ALL, MIRROR));
    }
    HOST_ALL.lastIndex = 0;
  }

  function sweep(scope) {
    var root = scope || document;
    var list = root.querySelectorAll ? root.querySelectorAll('img') : [];
    for (var i = 0; i < list.length; i++) {
      var img = list[i];
      if (img.complete && img.naturalWidth === 0) retryImage(img);
    }
    fixStyles(root);
  }

  try { localStorage.setItem('__poster_mirror_loaded', String(Date.now())); } catch (e) {}

  if (window.MutationObserver) {
    var observer = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var nodes = records[i].addedNodes || [];
        for (var j = 0; j < nodes.length; j++) {
          var node = nodes[j];
          if (!node || node.nodeType !== 1) continue;
          if (node.tagName === 'IMG') retryImage(node);
          else sweep(node);
        }
      }
    });
    try { observer.observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
  }

  setInterval(function () { sweep(document); }, 4000);
})();
