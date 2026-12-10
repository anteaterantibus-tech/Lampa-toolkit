(function () {
  'use strict';
  if (window.__posterMirrorInstalled) return;
  window.__posterMirrorInstalled = true;

  var BROKEN = /^(?:https?:)?\/\/(?:tmdb-img\.rootu\.top|image\.tmdb\.org|media\.themoviedb\.org)\//i;
  var MIRROR = 'https://imagetmdb.com/';

  function fixedUrl(src) {
    var value = String(src || '');
    if (!value || !BROKEN.test(value)) return '';
    return value.replace(BROKEN, MIRROR);
  }

  function retry(img) {
    if (!img || img.tagName !== 'IMG' || img.__posterMirrorTried) return;
    var next = fixedUrl(img.getAttribute('src'));
    if (!next) return;
    img.__posterMirrorTried = true;
    img.setAttribute('src', next);
  }

  document.addEventListener('error', function (event) {
    retry(event.target);
  }, true);

  function sweep(root) {
    var list = (root || document).querySelectorAll ? (root || document).querySelectorAll('img') : [];
    for (var i = 0; i < list.length; i++) {
      var img = list[i];
      if (img.complete && img.naturalWidth === 0) retry(img);
    }
  }

  try { localStorage.setItem('__poster_mirror_loaded', String(Date.now())); } catch (e) {}

  if (window.MutationObserver) {
    var observer = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var nodes = records[i].addedNodes || [];
        for (var j = 0; j < nodes.length; j++) {
          var node = nodes[j];
          if (!node || node.nodeType !== 1) continue;
          if (node.tagName === 'IMG') sweep(node.parentNode || document);
        }
      }
    });
    try { observer.observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
  }

  setInterval(function () { sweep(document); }, 4000);
})();
