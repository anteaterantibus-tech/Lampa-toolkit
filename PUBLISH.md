# Как выложить на GitHub

Репозиторий уже подготовлен локально: `D:\PROJECT\OpenCode\Lampa\lampa-toolkit`.
Внутри лежит готовый git-репозиторий с одним коммитом.

Нужен твой GitHub-аккаунт: на машине нет `gh`, и remote пока не задан.

## 1. Создай пустой репозиторий

На GitHub: **New repository** → имя `lampa-toolkit` → **Public** → **без** README, .gitignore и лицензии → Create.

Важно: репозиторий должен быть пустым, иначе первый push может конфликтовать.

## 2. Запушь

### Вариант А — скрипт

В PowerShell из папки `lampa-toolkit`:

```powershell
powershell -ExecutionPolicy Bypass -File .\publish.ps1 https://github.com/<USER>/lampa-toolkit.git
```

Git Credential Manager откроет вход в GitHub (или попросит токен). Скрипт ничего не сохраняет.

### Вариант Б — вручную

```powershell
cd D:\PROJECT\OpenCode\Lampa\lampa-toolkit
git remote add origin https://github.com/<USER>/lampa-toolkit.git
git push -u origin main
```

### Вариант В — без git

GitHub → репозиторий → **Add file → Upload files** → перетащи туда
`README.md`, `LICENSE`, `friendly-errors.js`, `anti-stall.js`,
`hdrezka-cookie-field.js`, `PUBLISH.md`, `publish.ps1` → Commit.

## 3. Дай Lampa URL плагина

Сразу после push работает jsDelivr (без GitHub Pages):

```
https://cdn.jsdelivr.net/gh/<USER>/lampa-toolkit@v1.0.13/friendly-errors.js
https://cdn.jsdelivr.net/gh/<USER>/lampa-toolkit@v1.0.13/anti-stall.js
https://cdn.jsdelivr.net/gh/<USER>/lampa-toolkit@v1.0.13/hdrezka-cookie-field.js
```

Либо включи GitHub Pages: **Settings → Pages → Deploy from a branch → main / (root)**.
После публикации:

```
https://<USER>.github.io/lampa-toolkit/friendly-errors.js
https://<USER>.github.io/lampa-toolkit/anti-stall.js
https://<USER>.github.io/lampa-toolkit/hdrezka-cookie-field.js
```

Замени `<USER>` на свой логин.

## 4. Добавь в Lampa

Настройки → Плагины (Расширения) → Добавить → вставь URL.

## Обновления

После изменений:

```powershell
git add .
git commit -m "Update plugins"
git push
```

jsDelivr может кэшировать файлы; для гарантии используй тег (`@v1.0.0`) или подожди обновления кэша. GitHub Pages обновляется после push.

## Если репозиторий приватный

jsDelivr и GitHub Pages не смогут отдать файл Lampa без авторизации. Для плагинов нужен **public** репозиторий.
