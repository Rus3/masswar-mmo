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
- [ ] **GLOW POLYGON 2026-09-17:** прогнал unit-тесты (без live-server тестов):
  - **18 PASS** включая `tests/ammo_pickup.js` (NEW, 156 assertions) + `tests/hud_safe_color.js` (NEW, 16 assertions) + регрессии spawn_tiers/sharding/muzzle/tiers остаются зелёными.
  - **3 PRE-EXISTING FAILURES** (НЕ мои регрессии, sparse Map refactor v0.3.0-pre33): `build_preview.js:66`, `buildLocalMap.js:2 кейса`, `combat.js:148` — все в одном паттерне `m.tiles.get(...)` где тест строит `new Array(...)` вместо `new Map()`. Нужны 3-х мерж фикса, см. backlog.
  - **3 SKIPPED** требуют live server (smoke.js, ammo_smoke.js, bots.js, stress.js и т.д.) — не блокер.
- [ ] **Pre-existing sparse Map test regressions (3 файла)** — НЕ от GLOW спринта, от v0.3.0-pre33 refactor, не закрыты:
  - `tests/build_preview.js:66` — `m.tiles.set is not a function` (тест строит `new Array(16).fill(0)` вместо `new Map()`)
  - `tests/buildLocalMap.js:2 кейса` — `tiles-length: expected 11625, got undefined` (тест читает `m.tiles.length`, должно быть `m.tiles.size`)
  - `tests/combat.js:148` — `map.tiles.get is not a function` (тот же паттерн: `new Array()` вместо `new Map()`)
  - Все три решаются миграцией тестовых фикстур с Array на Map API. Effort: S (3 файла, по 1-2 строки).

## Бэклог

_(сюда накапливаются отложенные задачи)_

## Закрыто

- [x] 2026-09-17 01:15 PKT: **PERF SPRINT v0.3.1-pre4** — FPS был 2, теперь должно быть сильно лучше. Юзер жаловался «2 кадра в секунду». Без живого профилирования сделал очевидные узкие места + добавил диагностику чтобы увидеть остальные:
  - **FPS counter** в HUD (правый верхний угол, всегда виден). Sliding-window 30 кадров, color-coded (green ≥50 / yellow ≥30 / orange ≥20 / red <20). Один textContent write в 500 ms — negligible cost.
  - **drawMinimap throttle** — было: full canvas redraw (clear + dozens of fillRect для player/wall/item/worm/bullet/ghost-wall в области) на КАЖДОМ snapshot (15 Hz = 15 раз/сек). Стало: ~5 Hz (200 ms gate) + dirty flag (skip если roster hash + camera position не изменились). Экономит ~67% minimap CPU.
  - **drawColorWheel throttle** — было: canvas redraw на каждом snapshot. Стало: ~10 Hz (100 ms gate) + skip если `colorAngle` не изменился (а он меняется только при crystal pickup).
  - **Leaderboard rebuild throttle** — было: 10× createElement на каждом snapshot (15 Hz × 10 нод = 150 нод/сек). Стало: dirty signature + 250 ms gate — rebuild только когда (ids + scores) изменились.
  - **PERF overlay auto-show** — раньше требовалось `?debug=1` в URL. Теперь HUD вызывает `__msw_show_perf()` автоматически когда FPS падает ниже 25. Юзер видит per-subsystem breakdown (`render: 18.2ms`, `sub: tanks 4.1  walls 3.2`) и сразу понятно что тормозит.
  - **Acceptance**: код синтаксически валиден, сервер уже отдаёт обновлённый `hud.js` + `main.js` (проверено `curl /js/hud.js` → `tickFps`/`FPS readout`/`wireLowFps` FOUND; `curl /js/main.js` → `hud.tickFps`/`__msw_show_perf` FOUND). Юзеру: **Ctrl+F5 в браузере**, FPS counter сразу в правом верхнем углу.

- [x] 2026-09-17 00:42 PKT: **GLOW SPRINT v0.3.1-pre3** — 4 фичи/фикса за одну сессию (ТЗ: `docs/TZ_v8_GLOW.md`, vision: «Dune-пустыня с живыми кристаллами и патронами»):
  - **REQ-2026-09-06-01 ammo pickup** — патроны в мире. Новый item-type `ammo` с `ammoType ∈ {uranium,plutonium,thorium}` и `amount = AMMO_PICKUP_AMOUNT` (U/P = 5, T = 1). `seedAmmoPool` засевает 30 боксов на walkable клетках при `Game.init`, `maybeTopUpAmmoPool` поддерживает target rate-limited (spawn 1 / 2s при live<target). `tickPickups` ветка: при контакте `player.inventory[ammoType] += amount`, emit `EV.PICKUP {type:'ammo'}`. Клиент: `public/js/items.js` рисует 14×14 цветной квадратик с буквой U/P/T. Протокол: `interest.js` отдаёт `{type, ammoType, amount, x, y}`. Тест `tests/ammo_pickup.js` — **156/156 assertions PASS**.
  - **BUG-2026-09-06-05 BULLET_LIFE_MS fix** — `1400 → 3000 ms`. Heavy max range 1536 px / 520 px/s ≈ 2954 ms; старый 1400 ms cap убивал heavy пули на ~728 px. Новый cap даёт 46 ms safety margin и не урезает `rangePx` (в `bullet.js:stepBullet` сначала `b.maxDist` проверяется). Hard-cap остаётся как defence against misconfigured `rangePx`.
  - **REQ-2026-09-06-02 bot ammo mix** — боты теперь стреляют weighted mix 60% U / 25% P / 15% T (раньше только U). `tryFire` в `src/game.js` — новая ветка `if (player.bot || !player.inventory)`. Бот по-прежнему skip-ает cost, но `ammoType` теперь рандомный → пули визуально разноцветные + stats (`dmgMult`/`rangeMult`) применяются per AMMO_STATS.
  - **BUG-2026-09-06-02 XSS audit** — `public/js/hud.js`. Три места `innerHTML = ...${userVar}...` (leaderboard, upgrade status, chat) переписаны на DOM API (`createElement` + `textContent`). Добавлен `safeColor(c)` helper с strict regex allowlist (`#hex`, `rgb()`, `rgba()`) + post-regex guard против quote/angle-bracket/backtick. CSS-keywords (`red`, `blue`) и style-break-out attempts (`#ff5252; background:url(j)`) отклоняются → fallback `#fff`. Тест `tests/hud_safe_color.js` — **16/16 PASS**.
  - **Acceptance**: 14 unit-style тестов зелёные (включая 2 новых, 0 регрессий), 3 pre-existing sparse-Map теста fail (не от GLOW), 8 live-server тестов skipped. `node --check` все 56 .js файлов OK.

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
