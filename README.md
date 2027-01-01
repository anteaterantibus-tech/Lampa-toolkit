# Lampa Toolkit

Небольшие открытые плагины для [Lampa](https://lampa.mx/), которые решают конкретные бытовые проблемы: понятные сообщения об ошибках, зависания встроенного плеера, скрытое поле куки для HDrezka и бесплатные онлайн-источники 1080p+.

Плагины — обычные `*.js`, без телеметрии и передачи логинов/паролей. Исключение — Фильмоскоп: для HDrezka и CDNVideoHub используется собственный прокси-слой (Cloudflare Worker или локальный Node-сервер), код которого лежит в этом же репозитории.

## Плагины

### Фильмоскоп
Сборник бесплатных онлайн-источников в качестве 1080p и выше: **HDrezka** (бесплатный аккаунт), **CDNVideoHub**, **Collaps** (DASH), **AniLibria** (аниме). Показывает только источники, где реально есть видео 1080p+; автопереключения нет. Есть проверка источников, понятные ошибки, собственный прокси-слой против CORS/403 и бейджи лучшего доступного качества (`4K / 2K / FHD / HD / SD`) на постерах Lampa (включая сериалы и мультфильмы) с кэшем на 24 часа.

- Плагин: `sourcehub.js`
- Прокси для Cloudflare Workers: `sourcehub-proxy-worker.js`
- Локальный прокси на Node.js: `sourcehub-proxy-local.js`
- Подробная инструкция: [SOURCEHUB.md](SOURCEHUB.md)

### Friendly Errors
Переводит ошибки Online Mod в понятный текст вместо простыни HTML.

Примеры:
- `503/504` → «Источник временно недоступен. Попробуйте другой балансер…»
- HTML-страница входа → «Требуется вход в аккаунт источника…»
- капча/Anubis/Cloudflare → «Источник вернул страницу проверки…»
- сырой JSON/HTML → короткое описание

Хукает `$.fn.text` для `.empty__descr` и `Lampa.Noty.show`. Нормальные сообщения не трогает.

Файл: `friendly-errors.js`

### AntiStall
Помощник для встроенного плеера Lampa (WebView/hls.js):

- ограничивает буфер hls.js: 30 с вперёд, максимум 60 с, 30 МБ, back-buffer 30 с;
- следит за `<video>`: если воспроизведение встало, а в буфере уже есть данные, делает мягкий толчок `currentTime += 0.12` и `play()`;
- реагирует на события `waiting`/`stalled`.

Важно: помогает только там, где Lampa использует **встроенный WebView-плеер с hls.js**. Если выбран нативный плеер (ExoPlayer/Vimu и т.п.), JS-плагин до его буфера не достанет.

Файл: `anti-stall.js`

### HDrezka Cookie Field
Добавляет в настройки Online Mod (компонент HDrezka) скрытое поле **«Куки для HDrezka»**.

Полезно, когда плагин online_mod сохранил обрезанный email или когда нужно вручную перенести cookies с другого устройства. Требует установленный `online_mod.js` от nb557.

Файл: `hdrezka-cookie-field.js`

### Source Badges
Показывает на странице фильма бейджи доступности источников:

```
HDrezka ✓   Filmix ✓
```

- `✓` — найден подходящий фильм/сериал;
- `—` — не найден;
- `©` — Filmix: заблокировано правообладателем;
- `?` — источник недоступен или не удалось проверить.

Клик по бейджу открывает Online Mod с выбранным балансером (`rezka2`, `filmix`). Результаты кэшируются на 30 минут. Требует установленный `online_mod.js`.

Проверка Filmix идёт тем же путём, что и в моде: через его прокси, если тот включён в настройках, иначе напрямую. Если прокси недоступен (например, выключен обход блокировок), бейдж показывает `?` — это значит «не удалось проверить», а не «фильма нет».

Файл: `source-badges.js`

### Poster Mirror
Чинит картинки карточки, которые не загрузились с заблокированных зеркал TMDB: постеры, логотипы фильмов (`clearlogo`), флаги и фоны. При ошибке загрузки `<img>` (или фоновой картинки в `style`) адрес `image.tmdb.org` / `media.themoviedb.org` / `tmdb-img.rootu.top` заменяется на рабочее зеркало `https://imagetmdb.com`, и картинка грузится заново. Последние замены пишутся в `localStorage.__poster_mirror_broken`.

Файл: `poster-mirror.js`

## Установка

Актуальные ссылки (GitHub Pages, всегда последняя версия из `main`):

```
https://anteaterantibus-tech.github.io/Lampa-toolkit/friendly-errors.js
https://anteaterantibus-tech.github.io/Lampa-toolkit/anti-stall.js
https://anteaterantibus-tech.github.io/Lampa-toolkit/hdrezka-cookie-field.js
https://anteaterantibus-tech.github.io/Lampa-toolkit/source-badges.js
https://anteaterantibus-tech.github.io/Lampa-toolkit/poster-mirror.js
https://anteaterantibus-tech.github.io/Lampa-toolkit/sourcehub.js
```

Для `sourcehub.js` также нужен прокси-слой и настройка — см. [SOURCEHUB.md](SOURCEHUB.md).

Старые версии через jsDelivr:

```
https://cdn.jsdelivr.net/gh/anteaterantibus-tech/Lampa-toolkit@v1.0.13/friendly-errors.js
https://cdn.jsdelivr.net/gh/anteaterantibus-tech/Lampa-toolkit@v1.0.13/anti-stall.js
https://cdn.jsdelivr.net/gh/anteaterantibus-tech/Lampa-toolkit@v1.0.13/hdrezka-cookie-field.js
https://cdn.jsdelivr.net/gh/anteaterantibus-tech/Lampa-toolkit@v1.0.13/source-badges.js
https://cdn.jsdelivr.net/gh/anteaterantibus-tech/Lampa-toolkit@v1.0.13/poster-mirror.js
```

1. Опубликуйте этот репозиторий на GitHub (см. `PUBLISH.md`) или используйте свой хостинг.
2. В Lampa: **Настройки → Плагины (Расширения) → Добавить**.
3. Вставьте URL нужного файла.

Вариант через jsDelivr (работает сразу после push, без GitHub Pages):

```
https://cdn.jsdelivr.net/gh/<USER>/lampa-toolkit@v1.0.13/friendly-errors.js
https://cdn.jsdelivr.net/gh/<USER>/lampa-toolkit@v1.0.13/anti-stall.js
https://cdn.jsdelivr.net/gh/<USER>/lampa-toolkit@v1.0.13/hdrezka-cookie-field.js
```

Вариант через GitHub Pages (включить Pages: Settings → Pages → main / root):

```
https://<USER>.github.io/lampa-toolkit/friendly-errors.js
https://<USER>.github.io/lampa-toolkit/anti-stall.js
https://<USER>.github.io/lampa-toolkit/hdrezka-cookie-field.js
https://<USER>.github.io/lampa-toolkit/sourcehub.js
```

Замените `<USER>` на ваш GitHub-логин, а `lampa-toolkit` — на имя репозитория, если оно другое.

## Удаление

Удалите соответствующий плагин в списке плагинов Lampa. Сами файлы на GitHub можно оставить.

## Совместимость

- Проверялось на портативной Lampa для Windows (NW.js 0.65.1, Chromium 102).
- AntiStall также рассчитан на Android WebView/hls.js; на нативном плеере не работает.
- Friendly Errors не зависит от версии Lampa, но использует jQuery и `Lampa.Noty`.
- Плагины не связаны с авторами Lampa, online_mod, HDrezka и другими сервисами.

## Безопасность

- Код не содержит логинов, паролей, токенов и URL ваших серверов.
- Плагины не отправляют данные наружу; Friendly Errors и AntiStall работают только с DOM/localStorage.
- HDrezka Cookie Field только добавляет поле в настройки; куки хранятся локально в Lampa.
- Публикуя репозиторий, вы делаете код публичным. Не добавляйте в него личные данные.

## Лицензия

MIT. См. `LICENSE`.
