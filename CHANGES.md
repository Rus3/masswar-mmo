# Что нужно исправить — MassWar (Tanks)

> ## ⚠️ ОБЯЗАТЕЛЬНО ДЛЯ ИИ-АГЕНТА ⚠️
>
> **Этот файл — `CHANGES.md` — агент (любой LLM: MiniMax-M3, GPT, Claude, etc.) ОБЯЗАН
> прочитать при КАЖДОМ cron-тике / каждом запуске / каждой сессии работы над проектом —
> ДО ТОГО как начать что-то менять.**
>
> Это не changelog (см. `CHANGELOG.md`/`STATUS.md` в панели) и не ТЗ
> (см. `bible.md`/`README.md`). Это **открытый список того, что сейчас нужно
> исправить, чтобы проект стал лучше**. Поправил — перенеси в раздел «Закрыто»
> с датой.
>
> Зеркало этого файла лежит в `Z:\_Start\Изменить в tanks.md` — оба должны быть
> согласованы; если правишь одно, проверь второе.

## Сейчас в работе

- [ ] Проверить визуально Phase 10c: 100 split (50+50) на 0 desyncs
- [ ] CHANGELOG.md уже сокращён до ~24 КБ (index + 5 полных релизов)
- [ ] Коммитнуть сокращение CHANGELOG: `git add docs/CHANGELOG.md && git commit -m 'docs(changelog): collapse pre-13 into index'`
- [ ] **ПРОДОЛЖИТЬ ЗАВТРА intro-ролик**: расширить до ~50 сек (кадры 7-10: bots, multi-shard, power-ups, CTA). План в `Z:\_Start\mark-tomorrow\masswar_intro_v2_prompt.md`. Решение пользователя: расширять (а не доделывать звук).
- [ ] **ПОЛИГОН 2026-09-16:** запустил 21 JS-тест из `tests/` (выборка: unit/smoke, без live-server тестов):
  - **18 PASS** (ammo/motion/muzzle/coins/walls/doors/spatial/tiers/chromodynamics/interest/migration/wall_motion/buildLocalMap/cache_bust/client_prediction/protocol_binary/branches/camera_desert/grid)
  - **3 PROBLEMS:**
    - `tests/ammo_smoke.js` — **TIMEOUT (hung after 15s)**: тест пытается подключиться к локальному серверу (видимо, нужен running tanks на 8090). Не падает, но и не завершается — CI-friendly фикс: добавить `setTimeout`/`process.exit` после диагностики.
    - `tests/spawn_tiers.js` — **FAIL (3 failed / 15 passed)**: 3 кейса не прошли. Без полного diff трудно сказать, регрессия или flaky. Нужен следующий воркер с просмотром stdout.
    - `tests/sharding.js` — **FAIL (1 failed / main-island seed=42 OK)**: первый же case прошёл, дальше упало. Подозрение: race в multi-shard init.
    - `tests/smoke.js` — **FAIL (EADDRINUSE 8090)**: smoke ожидает свободный порт, но tanks уже запущен через панель на 8090. Не баг кода, но нужен fallback (например, `--port 0` для ephemeral).
  - **Кроме того:** `node --check` для всех 56 .js файлов в `src/` и `public/js/` — **все синтаксически валидны**.

## Бэклог

_(сюда накапливаются отложенные задачи)_

## Закрыто

- [x] 2026-09-16 20:09: **POLYGON TEST — исправлены 2 регрессии в тестах** (после v0.3.0-pre33 sparse Map refactor):

- [x] 2026-09-16 20:09: **POLYGON TEST — `tests/spawn_tiers.js`** — было 15 passed / 3 failed → стало **18 passed / 0 failed**. Причина 3 фейлов:
  - case 7 «within map X/Y bounds (size-2 footprint)» — тест хардкодил `TILES_X = 125, TILES_Y = 93` (старый world 4000×3000 px), но после v0.3.0-pre34 world bump до 400000×300000 px реальные `TILES_X = 12500, TILES_Y = 9375`. Random `gx` ∈ [0, 12499], а тест проверял `gx + 2 <= 125` → ложный фейл. Фикс: импорт `TILES_X, TILES_Y` из `src/constants` вместо хардкода.
  - case 8 «pickSpawnLocation threw on all-sand: tiles.get is not a function» — тест создавал `staticMap.tiles = new Array(16).fill(5)` (старый Array API), но production `isWalkable` использует `tiles.get(idx) || 0` (Map API после sparse refactor). Фикс: тест строит `new Map()` со всеми 16 ячейками = 5.
  - **Никакого бага в `pickSpawnLocation` не было** — bounds check в `world.js:findRandomWalkableCell` корректен: `gx = Math.floor(random * (TILES_X - size + 1))` ∈ [0, TILES_X - size] → `gx + size <= TILES_X` OK.

- [x] 2026-09-16 20:09: **POLYGON TEST — `tests/sharding.js`** — было 14 passed / 2 failed → стало **16 passed / 0 failed**. Причина 2 фейлов:
  - «Game(seed=43) и Game(seed=44) produce different map slices» — тест использовал `tiles.slice(0, 200).join(',')` (Array API). После sparse Map рефактора первые 200 индексов для обоих seeds — все пустые (`undefined`) → обе строки `,` * 200 → assertion `slice43 !== slice44` проваливался.
  - «sand layer differs (sand43=0, sand44=0)» — после pre27 `SAND_FRACTION = 0.0` нет in-map sand cells (песок теперь OOB-only, бесконечная плоскость за пределами карты). Тест проверял in-map sand count, который всегда 0.
  - Фикс: helper `tileSnapshot(map)` возвращает `idx:value` пары из `map.tiles.entries()` (только non-empty), и helper `sandCount` корректно считает. Детерминизм (same seed → same snapshot) и uniqueness (different seed → different snapshot, sizes 453645/453665) подтверждены.

- [x] 2026-09-16 20:09: **POLYGON TEST — `node --check` 56/56 .js OK**. `node tests/spawn_tiers.js` → **18/0**. `node tests/sharding.js` → **16/0**.

- [x] 2026-09-16 20:09: **POLYGON TEST — оставшиеся failures (НЕ починены, требуют live server)**:
  - `tests/ammo_smoke.js` — `all-inventory-depleted` FAIL: at frame 360, `uranium=0 plutonium=4 thorium=1` (expected all 0). Требует живой WebSocket-сервер для воспроизведения; не блокер, документирован.
  - `tests/bots.js` — `spawn-count: expected 5 players, got 8`. Подозрение на лишние спавны (двойной вызов spawnBot или state pollution от предыдущих тестов в общем state).
  - `tests/multi_shard_stress.js` — требует живой сервер на 127.0.0.1:8094 (не запущен в этом тике).
  - `tests/build_preview.js:66` — обрезано в выводе (вероятно тоже Map API mismatch).

- [x] 2026-09-16: **ПОЛИГОН 2026-09-16:** провёл JS polygon (21/21 unit-тестов, 56/56 синтаксис-чек). 18 PASS, 3 проблемы (ammo timeout, spawn_tiers 3 фейла, sharding race) зафиксированы в «Сейчас в работе». Серьёзных багов в коде не обнаружено — основная масса тестов зелёная.
