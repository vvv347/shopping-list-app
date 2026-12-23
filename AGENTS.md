# AGENTS.md

## Проект
«Список покупок» — статическое PWA на чистом HTML/CSS/JS. Без фреймворка, сборщика, npm-зависимостей, тестов и деплой-скриптов. Весь код — в браузере.

## Стек
- Vanilla JavaScript (ES2020+), один файл `app.js`, обёрнутый в IIFE со `'use strict'`.
- `@supabase/supabase-js@2` — подключается только через CDN `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2` в `index.html` и `index-all-in-one.html`.
- Web Speech API (`SpeechRecognition`/`webkitSpeechRecognition`) — голосовой ввод, `lang = 'ru-RU'`.
- `localStorage` — локальное хранение состояния.
- PWA: `manifest.webmanifest` + service worker `sw.js`.

## Файлы
- `index.html` — точка входа. Подключает `style.css`, `app.js`, Supabase CDN.
- `app.js` — вся логика: состояние, рендер, ввод, голос, семейная синхронизация.
- `style.css` — стили.
- `sw.js` — service worker, кэш `CACHE_NAME = 'shopping-list-v5'`, strategy: navigation — network-first, статика — cache-first.
- `manifest.webmanifest` — PWA-манифест.
- `index-all-in-one.html` — самодостаточная копия (CSS и JS заинлайнены). Держать в синхроне с `index.html` + `app.js` + `style.css`.
- `icon.svg`, `icon-192.png`, `icon-512.png` — иконки PWA.

## Запуск
```bash
python3 -m http.server 8000
# открыть http://localhost:8000
```
Либо открыть `index.html` напрямую в браузере (голос требует HTTPS или localhost).

## Данные и константы (верх `app.js`)
- `STORAGE_KEY = 'shopping-list-app.v1'` — ключ localStorage.
- `FAMILY_CODE_KEY = 'shopping-list-app.familyCode'`.
- `DEFAULT_LIST_ID = 'default'`.
- `SUPABASE_URL` и `SUPABASE_KEY` — publishable-ключ, захардкожены константами.
- `SHOPPING_TABLE = 'shopping_items'`.
- `SORT_MODE_KEY = 'shopping-list-app.sortMode'` — режим сортировки `manual` / `alpha`.
- `APP_VERSION = '13'` — выводится в футере.
- Статус товара: `'to_buy' | 'in_cart' | 'done'` (typedef `ItemStatus`).
- Категории: `CATEGORIES` (`dairy`, `produce`, `meat`, `grocery`, `drinks`, `household`, `other`); вкладка `all` — виртуальная.
- Товар: `{id, name, status, listId, categoryId, order, createdAt, updatedAt, source}`.
- Ограничения: имя товара ≤ 120 символов; семейный код `^[A-Za-z0-9_-]{1,64}$`.

## Архитектура / состояние
- Локальный режим: `state` = `localState` из `localStorage`, сохраняется через `saveState()`.
- Семейный режим: `familyCode` активирует `supabaseClient`; `state.items` = `remoteItems`. Включён при `familyCode && supabaseClient` (`isRemoteMode()`).
- Рендер через `render()`: фильтрует `state.items` по `activeCategory`, сортирует через `sortForDisplay()` (`manual` по `order`, `alpha` по `localeCompare(..., 'ru')`), разбивает на три списка (`toBuy`, `inCart`, `done`). Статистика в шапке — по всем товарам, пилюли секций — по отфильтрованным. События кнопок — делегирование по `button[data-action]`.
- Сортировка: ручная — drag-and-drop за `.drag-handle` (Pointer Events) + `ArrowUp`/`ArrowDown` на ручке, `reorderVisible()`; в режиме `alpha` ручка скрыта. Смена категории — `<select class="cat-select">`.
- Realtime: `subscribeRealtime()` подписывается на `postgres_changes` таблицы `shopping_items` с фильтром `family_code=eq.<код>`.

## Supabase / семейный режим
- Таблица `shopping_items`. Ожидаемые колонки: `id, name, status, family_code, created_at, updated_at`; опциональные: `list_id, source, category, sort_order`.
- При ошибке схемы (`PGRST204` или `column`/`schema cache` в message) операции откатываются к минимальному набору колонок (`isColumnError`).
- RLS/публикация настраиваются на стороне Supabase (см. SQL в `README.md`). Фильтрация по `family_code` — на клиенте.
- Ссылка `?family=КОД` подхватывает код из URL, сохраняет в `localStorage` и чистит параметр через `history.replaceState`.

## Обработка ошибок
- `localStorage` и инициализация Supabase — только в `try/catch`; при сбое — тихий fallback.
- Удалённые операции — оптимистичный UI: изменение применяется сразу, при ошибке — откат и сообщение через `setFamilyStatus(..., 'error')`.
- Загрузка из Supabase защищена от гонок через `remoteLoadToken`.
- Все ошибки выносятся в UI-статус (`voiceStatus` / `familyStatus`), не в `throw`.

## Ограничения
- НЕ добавлять сборщик, npm-скрипты, `package.json`, тесты или линтеры — их нет в проекте.
- НЕ создавать `.env` и не выносить `SUPABASE_KEY` — ключ publishable, лежит константой в `app.js` (и в `index-all-in-one.html`). Секретный service-ключ в клиентский код не вносить.
- НЕ менять формат данных в `localStorage` (`STORAGE_KEY`/`FAMILY_CODE_KEY`) без миграции — загруженные списки станут невалидными.
- НЕ трогать `sw.js` `CACHE_NAME`: при смене имени инвалидируется кэш. После изменения статики — инкремент `CACHE_NAME`.
- Правки в `app.js`/`style.css`/`index.html` зеркалить в `index-all-in-one.html`.
- Деплой-конфигов нет; проект раздаётся любым статическим хостингом как есть.
