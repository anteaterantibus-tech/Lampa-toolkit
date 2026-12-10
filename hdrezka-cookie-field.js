(function () {
  'use strict';
  var n = 0;
  var timer = setInterval(function () {
    n++;
    try {
      if (window.Lampa && Lampa.SettingsApi && Lampa.SettingsApi.getComponent &&
          Lampa.SettingsApi.getComponent('online_mod_rezka2')) {
        clearInterval(timer);
        try {
          Lampa.SettingsApi.addParam({
            component: 'online_mod_rezka2',
            param: {
              name: 'online_mod_rezka2_cookie',
              placeholder: 'PHPSESSID=...; dle_user_id=...; dle_password=...; dle_hash=...',
              type: 'input',
              values: '',
              'default': ''
            },
            field: { name: 'Куки для HDrezka' }
          });
          localStorage.setItem('__cookie_settings_added', '1');
        } catch (e) {
          localStorage.setItem('__cookie_settings_error', String(e));
        }
      } else if (n > 900) {
        clearInterval(timer);
        localStorage.setItem('__cookie_settings_timeout', '1');
      }
    } catch (e) {
      if (n > 900) {
        clearInterval(timer);
        localStorage.setItem('__cookie_settings_timeout', '1');
      }
    }
  }, 100);
})();
