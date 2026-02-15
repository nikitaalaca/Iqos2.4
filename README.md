# Stick Catch — Telegram Mini App (Render‑Lite)

Кинематографичный “яйцелов” с уровнями, звуками (WebAudio), HUD и пост‑эффектами (bloom/grain/vignette).
Работает как обычный сайт **и** как Telegram Mini App.

## Быстрый старт локально
Открой `index.html` через любой локальный сервер (важно для iOS):

- VS Code Live Server
- `python -m http.server 8080`

## GitHub Pages
1) Залей репозиторий
2) Settings → Pages → Deploy from branch → `main` / root
3) Открой ссылку GitHub Pages

## Telegram Mini App
В BotFather укажи URL GitHub Pages как `Web App URL` для кнопки/мини‑приложения.

## Управление
- Touch: свайп/перетаскивание
- Keyboard: стрелки / A D

## Настройка
В `game.js` в объекте `CFG` можно менять:
- `title` (название на табличке)
- `levelSeconds`, `maxLevels`
- скорость/спавн/ветер
