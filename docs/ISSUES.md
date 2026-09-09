# MassWar — Known Issues & Feature Requests

> **Source**: автоматический bug-hunter (`masswar-dev` cron, every 6h), manual reports, live-тесты, user-directives.
> **Format**: `BUG-YYYY-MM-DD-NN` / `REQ-YYYY-MM-DD-NN` (NN инкрементируется за день по всем категориям).
> **Updated**: 2026-09-09 06:55 PKT (snap 50).
> **Project state**: v0.3.0 RELEASED (tag `v0.3.0` on commit `bea823e` от 2026-09-06 07:59 PKT), идёт работа по post-release полишингу. v0.3.1-pre1 (housekeeping от Claude Code cron), v0.3.1-pre2 (muzzle fix, см. архив).

## Статусы

- **Bugs**: `OPEN` / `IN-PROGRESS` / `FIXED` / `WONT-FIX` / `DUPLICATE`
- **Requests**: `BACKLOG` / `ACCEPTED` / `IN-PROGRESS` / `DONE` / `REJECTED` / `DEFERRED`

## Severity (баги)

- **P0** — крашит игру / делает её неиграбельной / теряет прогресс
- **P1** — серьёзный визуальный или геймплейный баг, который замечают все
- **P2** — мелкий визуальный или edge case, который замечают внимательные
- **P3** — nitpick, code smell, refactor candidate

## Priority (пожелания)

- **high** — нужно для v0.4 / v1.0 roadmap
- **med** — улучшит UX / onboarding / dev experience
- **low** — nice-to-have, не блокирует

---

## 🐛 BUGS

### BUG-2026-09-06-01: `src/game.js` содержит `setTimeout` без явного cleanup [severity: P3] [status: OPEN]
- **Discovered**: 2026-09-06 08:25 PKT (initial seed, code-scan)
- **Component**: `src/game.js:256`
- **Symptom**: один `setTimeout` без сохранения handle, без `clearTimeout` при reset/shutdown.
- **Repro**: `grep -n "setTimeout" src/game.js` → 1 hit, не очевидно что он очищается.
- **Root cause**: TBD (нужен ручной read этого блока).
- **Proposed fix**: либо заменить на setInterval с явным хранением handle + clearTimeout в `Game.destroy()`, либо вынести в tick-loop.
- **Suspect commit**: TBD
- **Linked tests**: smoke/stress не покрывают reset/shutdown сценарии.

### BUG-2026-09-06-02: `public/js/hud.js` использует `innerHTML` без escape (XSS risk) [severity: P2] [status: OPEN]
- **Discovered**: 2026-09-06 08:25 PKT (initial seed, code-scan)
- **Component**: `public/js/hud.js:101`, `public/js/hud.js:199`
- **Symptom**: прямое присваивание `el.innerHTML = ...` с потенциально user-controlled строкой (chat, leaderboard, leader-name).
- **Repro**: зайти в игру, ввести `<img src=x onerror=alert(1)>` в chat → render?
- **Root cause**: TBD (нужен read этих 2 строк + audit всех data-flow).
- **Proposed fix**: переход на `textContent` или санитайзер (DOMPurify) для user-generated content.
- **Suspect commit**: TBD
- **Linked tests**: нет XSS / sanitization тестов.

### BUG-2026-09-06-03: сервер не имеет `console.error` / structured logging [severity: P3] [status: OPEN]
- **Discovered**: 2026-09-06 08:25 PKT (initial seed, code-scan)
- **Component**: `src/*.js` целиком
- **Symptom**: 0 вызовов `console.error` / `console.warn` во всём server-side коде. Ошибки либо throw (2 места) либо молча проглатываются.
- **Repro**: любой неожиданный catch → пусто, debug невозможен без instrumentation.
- **Root cause**: TZ не требует structured logging; ни в одной фазе это не было acceptance criterion.
- **Proposed fix**: добавить `pino` или `winston` для server, писать в `data/server.err.log`.
- **Suspect commit**: n/a (отсутствие фичи с начала).
- **Linked tests**: stress.js ловит только critical crashes, не логирует warning'и.

### BUG-2026-09-06-04: live `/api/info` показывает `version: "0.2.2"` (stale process) [severity: P2] [status: OPEN]
- **Discovered**: 2026-09-06 08:17 PKT (snap 47 verification)
- **Component**: server PID 13640, started 05.09.2026 19:28 PKT, uptime 12.8ч
- **Symptom**: после release commit `bea823e` (bump 0.2.2 → 0.3.0 в package.json), процесс не перезапущен, `/api/info` отдаёт `version: "0.2.2"`. Код в памяти — v0.3.0 (smoke на 8090 подтверждает).
- **Repro**: `Invoke-WebRequest http://127.0.0.1:8080/api/info` → `version: "0.2.2"` (вместо 0.3.0).
- **Root cause**: long-running node process loaded `package.json` ДО bump.
- **Proposed fix**: при следующем деплое / restart. Maintenance-gate не требует fix, но документируем.
- **Suspect commit**: `bea823e release: v0.3.0`.
- **Linked tests**: n/a (deployment issue, не code).

### BUG-2026-09-06-05: `BULLET_LIFE_MS=1400ms` hard-cap < heavy range 1536px (снаряд умирает по таймеру) [severity: P1] [status: OPEN]
- **Discovered**: documented in `project-masswar.md` snap 44 (deferred to pre15+)
- **Component**: `src/bullet.js`, `src/constants.js`
- **Symptom**: heavy-tank пуля при range 1536px и bulletSpeed ~1100 px/s живёт ~1.4 сек, но в спецификации TZ — 1.5 сек. Hard-cap по таймеру может убивать пулю до достижения max range.
- **Repro**: heavy tank, fire на max range, пуля исчезает на ~1450px.
- **Root cause**: `BULLET_LIFE_MS` слишком мал для high-tier.
- **Proposed fix**: либо `BULLET_LIFE_MS` → 2000, либо per-tier `BULLET_LIFE_MS[tier]`.
- **Suspect commit**: n/a (с начала).
- **Linked tests**: tiers.js проверяет range cells, не проверяет фактическую дистанцию полёта на time-cap.

---

## 💡 REQUESTS (пожелания, улучшения, идеи)

### REQ-2026-09-06-01: ammo pickup (источник red ammo в мире) [priority: high] [status: BACKLOG]
- **Source**: user-directive (проект-лог snap 46)
- **Description**: red ammo сейчас initial count = 1, после первого выстрела → 0 навсегда. Нет способа пополнить. Нужен pickup spawn на карте (как resource coins).
- **Rationale**: без этого red ammo — dead feature, юзер заметит сразу.
- **Effort**: M (1-2 файла, новый `AmmoPickup` class + spawn logic + test).
- **Acceptance criteria**: на карте спавнятся ammo-coins периодически, игрок может подобрать, `p.ammo[ammoType] += 1`. Smoke проверяет.

### REQ-2026-09-06-02: bot ammo (боты используют только green) [priority: med] [status: BACKLOG]
- **Source**: user-directive (проект-лог snap 46)
- **Description**: боты всегда стреляют зелёными. Должны использовать mixed ammo как игроки.
- **Rationale**: делает ботов более разнообразными и опасными.
- **Effort**: S (изменить `bot.js#tryFire` + добавить ammo inventory в `Bot`).
- **Acceptance criteria**: в stress N=40 видно ботов с разными ammoType в snapshot.

### REQ-2026-09-06-03: TZ.md world-size reconciliation (128×128 spec vs 4000×3000 code) [priority: low] [status: DEFERRED]
- **Source**: project-masswar.md snap 44
- **Description**: TZ.md говорит world 128×128, код использует 4000×3000 + infinite-sand. Спека и реализация расходятся.
- **Rationale**: документация должна соответствовать коду.
- **Effort**: S (Edit TZ.md §11.6 + world-size update).
- **Acceptance criteria**: TZ.md §11.6 явно упоминает "infinite-sand model: 4000×3000 hard-ground + бесконечный песок вокруг".

### REQ-2026-09-06-04: vault / inventory cap (сейчас infinite) [priority: high] [status: BACKLOG]
- **Source**: snap 47 candidates
- **Description**: TZ §6 специфицирует vault + inventory с cap, в коде — бесконечный инвентарь. Нет механики "лишние ресурсы в vault при смерти".
- **Rationale**: balance issue, богатые игроки неуязвимы.
- **Effort**: L (Phase 6 уже реализует 70/30 drop, но cap + vault нужно доработать).
- **Acceptance criteria**: при достижении `inventoryCap` (e.g. 100k U) pickup уходит в vault. При смерти 70% inventory → монеты, 30% → vault.

### REQ-2026-09-06-05: structured logging (pino / winston) [priority: med] [status: BACKLOG]
- **Source**: BUG-2026-09-06-03 (этот же файл)
- **Description**: перевести server на structured logger.
- **Rationale**: debug в production, audit trail.
- **Effort**: M (new dep, refactor console.log, configure output).

### REQ-2026-09-06-06: minimap для far-roaming игроков (без clamp compromise) [priority: low] [status: DEFERRED]
- **Source**: project-masswar.md snap 44
- **Description**: сейчас minimap clamp = компромисс, для far-sand игроков minimap бесполезна.
- **Rationale**: UX для long-range стратегий.
- **Effort**: M (отдельный overlay или zoomed minimap).
- **Acceptance criteria**: zoomable minimap с toggle hotkey.

### REQ-2026-09-06-07: рефактор god-module `src/game.js` (31K bytes) [priority: low] [status: BACKLOG]
- **Source**: project-masswar.md refactor-trigger rule
- **Description**: src/game.js = 31K bytes, явный god module. Содержит: tick, snapshot, build, kill, ammo, motion, collision, events, ... Рекомендуется split на 3-4 subsystem.
- **Rationale**: code health, easier testing, onboarding.
- **Effort**: L (3-5 files split, риск regression).
- **Acceptance criteria**: после split — smoke + stress N=60 зелёные, behavior identical (regression test), файлы ≤10K bytes каждый.

### REQ-2026-09-06-08: W+Mo / mobile controls (deferred с v0.3.0) [priority: low] [status: DEFERRED]
- **Source**: project log history
- **Description**: мобильное управление (touch + virtual joystick) не реализовано.
- **Rationale**: future.
- **Effort**: L.
- **Acceptance criteria**: открывается на телефоне, тапы/свайпы работают.

---

## Архив (FIXED / DONE / REJECTED)

> Сюда переносятся закрытые issues с указанием коммита.

### BUG-2026-09-09-01: мюзл-вспышка рисуется далеко от танка и движется быстрее него [severity: P1] [status: FIXED]
- **Discovered**: 2026-09-09 06:46 PKT (user-directive)
- **Component**: `public/js/particle.js#drawParticles` (отсутствовал camera param), `public/js/main.js#inputLoop` (формула `halfSize + 6`), `src/game.js#tryFire` (формула `halfSize + 4`).
- **Symptom**: «Анимация выстрелов всё ещё где-то далеко от танка рисуется. Движется быстрее танка. Масштабирование не то, может, или ещё что».
- **Root cause** (два связанных дефекта):
  1. `drawParticles(ctx, dt)` рисовал каждую частицу в **абсолютных world-coord**, тогда как все остальные draw-функции вычитали `camera.x / camera.y`. Канвас был `ctx.scale(worldScale)` без `ctx.translate(-camera.x, -camera.y)`. Плюс камера lerp с `k=0.15` (см. `public/js/camera.js#follow`) — отставание камеры от танка визуально «уносило» вспышку вперёд быстрее, чем сам танк двигался. v0.3.0-pre18 починил только попадание в `scale`-блок, camera-offset остался пропущен.
  2. Формула мюзла `halfSize + N` не учитывала реальную длину ствола: `tank.js#drawTanks` рисует `ctx.fillRect(r * 0.5, -2.5, r * 1.05, 5)` → конец ствола = `r * 1.55` от центра, а вспышка и пуля спавнились на `r + 6` и `r + 4` соответственно — на ~11 px (scout) внутри ствола.
- **Fix** (v0.3.1-pre2):
  - `public/js/particle.js#drawParticles` теперь принимает `camera` и вычитает `camera.x / camera.y` из world-coord каждой частицы. Back-compat: `null`-камера = `{x:0, y:0}`.
  - `public/js/render.js`: call site обновлён `drawParticles(ctx, this.camera, dt)`.
  - `src/constants.js` + `public/js/constants.js`: добавлены общие `BARREL_TIP_FACTOR = 1.55` и `MUZZLE_GAP_PX = 2`. Сервер (`src/game.js#tryFire`) и клиент (`public/js/main.js#inputLoop`) используют одну формулу `halfSize * 1.55 + 2`. Пуля и вспышка вылетают из одной world-точки — на конце ствола.
  - `tests/muzzle_position.js` (NEW, 17 cases): 4 кейса — per-tier мюзл math, drawParticles с camera, null-camera back-compat, client+server consistency.
- **Suspect commit**: bug существовал с v0.3.0-pre14 (введён `worldScale=0.5`) и v0.3.0-pre18 (частичный fix), полностью закрыт в v0.3.1-pre2.
- **Fix commit**: tagged `v0.3.1-pre2` (annotated).
- **Regression test**: `node tests/muzzle_position.js` — все 17 assertions PASS.
- **Bonus**: попутно починены ВСЕ остальные частицы (`explosion`, `blood`, `pickupBurst`, `spawnParticles` — все спавнятся в world-coord) — взрывы, кровь, искры от попадания в стену теперь тоже рисуются в правильном месте.

---

## Maintenance

- **Cron**: `masswar-dev` every 6h, режим bug-hunt
- **Last sweep**: 2026-09-06 08:25 PKT (initial seed, snap 48)
- **Next sweep**: ~14:25 PKT
- **Tracked metrics**:
  - Open bugs by severity: P0=0, P1=1, P2=2, P3=2
  - Backlog requests: 5
  - Last 6h: new bugs=5, new requests=8 (all seed)
