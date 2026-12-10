(function () {
  'use strict';
  if (window.__friendlyErrorsInstalled) return;
  window.__friendlyErrorsInstalled = true;

  function clean(text) {
    if (typeof text !== 'string') return text;
    var s = text;
    var low = s.toLowerCase();
    var isHtml = /<(!doctype|html|head|body|title|div|p|style|meta)\b/i.test(s) || s.indexOf('<!DOCTYPE') === 0 || s.indexOf('<html') !== -1;
    var is504 = /\b504\b/.test(s) || low.indexOf('gateway timeout') !== -1;
    var is503 = /\b503\b/.test(s) || low.indexOf('service unavailable') !== -1;
    var isBlocked = /cloudflare|just a moment|ddos|captcha|anubis|проверяем, что вы не бот/i.test(s);
    var isLogin = /loginform|требуется авторизация|authorization required/i.test(s);

    if ((is504 || is503) && (isHtml || /ошибка|error|service|gateway|timeout/i.test(s))) {
      return 'Источник временно недоступен (ошибка ' + (is504 ? '504' : '503') + '). Попробуйте другой балансер или повторите через несколько минут.';
    }
    if (isBlocked && (isHtml || s.length > 300)) {
      return 'Источник вернул страницу проверки или блокировки. Попробуйте другое зеркало или балансер.';
    }
    if (isLogin) {
      if (!isHtml) return text;
      return 'Требуется вход в аккаунт источника. Проверьте логин и куки в настройках Online Mod.';
    }
    if (isHtml) {
      var plain = s
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&[a-z]+;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (plain.length > 220) plain = plain.slice(0, 220) + '…';
      return 'Источник вернул неожиданный ответ. ' + (plain || 'Попробуйте другой балансер или повторите позже.');
    }
    if (/^\s*[\[{]/.test(s) && s.length > 300) {
      return 'Источник вернул неожиданный ответ. Попробуйте другой балансер или повторите позже.';
    }
    return text;
  }

  function hookJQuery() {
    if (!window.jQuery || !jQuery.fn || jQuery.fn.__friendlyErrors) return;
    var orig = jQuery.fn.text;
    jQuery.fn.text = function (value) {
      if (arguments.length && typeof value === 'string' && this && this.hasClass && this.hasClass('empty__descr')) {
        value = clean(value);
      }
      return orig.apply(this, arguments);
    };
    jQuery.fn.__friendlyErrors = true;
  }

  function hookNoty() {
    if (!window.Lampa || !Lampa.Noty || Lampa.Noty.__friendlyErrors) return;
    var orig = Lampa.Noty.show;
    Lampa.Noty.show = function (text) {
      if (typeof text === 'string') text = clean(text);
      return orig.apply(this, arguments);
    };
    Lampa.Noty.__friendlyErrors = true;
  }

  function hook() {
    hookJQuery();
    hookNoty();
  }

  hook();
  var timer = setInterval(function () {
    hook();
    if (window.jQuery && jQuery.fn.__friendlyErrors &&
        window.Lampa && Lampa.Noty && Lampa.Noty.__friendlyErrors) {
      clearInterval(timer);
    }
  }, 500);

  try { localStorage.setItem('__friendly_errors_loaded', String(Date.now())); } catch (e) {}
})();
