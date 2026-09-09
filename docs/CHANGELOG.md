# Changelog

## Index (по убыванию версии)

- **v0.3.1-pre2** (2026-09-09) — Muzzle flash camera-offset + barrel-tip math (BUG-2026-09-09-01)
- **v0.3.0-pre26** (2026-09-06) — pre25-deferred fixes: corner solid ground, wall permeability, color rendering, performance
- **v0.3.0-pre25** (2026-09-06) — Tank Chromodynamics v0.7: continuous color circle, 4 corner spawns, mine escalating, death drop
- **v0.3.0-pre24** (2026-09-06) — Bot-tester type + ghost-wall memory + stress test runner
- **v0.3.0-pre23** (2026-09-06) — Client visual fixes: sub-pixel interpolation, sand mirror, hard islands, follow minimap
- **v0.3.0-pre22** (2026-09-06) — Layer split: flat vs volumetric, repair, factory→L3, bot_factory real HP
- **v0.3.0-pre21** (2026-09-06) — Tank upgrade: manual opcode + bot tier cap + branch choice
- **v0.3.0-pre20** (2026-09-06) — Builder bots + broken-brick memory + 6th bot type
- **v0.3.0-pre19** (2026-09-06) — Worms only in desert, hittable, HP bar, sand dunes
- **v0.3.0-pre17** (2026-09-06) — Unify ammo with inventory: U/P/T = ammo
- **v0.3.0-pre16** (2026-09-05) — Ammo auto-switch bug fix + red cost 1 + recover from black
- **v0.3.0-pre15** (2026-09-05) — Rendering perf + minimap objects + 3-color ammo system
- **v0.3.0-pre14** (2026-09-05) — Infinite-sand world + 0.5x zoom + 1.5x speed + 3x range + red doors + HUD coords
- **v0.3.0-pre13** (2026-09-05) — Wall-bullet interaction: no pierce, damage cracks, destroyed walls vanish
- **v0.3.0** (2026-09-06) — RELEASE — Phase 11 finalization, tag `v0.3.0`
- **v0.3.0-pre10c** (2026-09-04) — Phase 10c: multi-shard stress test 100 split, default N=60
- **v0.3.0-pre12** (2026-09-05) — Base walls passable: «выехать с базы»
- **v0.3.0-pre11** (2026-09-04) — UX hotfix: bullet range, muzzle position, wall damage cracks, bullet-wall impact
- **v0.3.0-pre10b** (2026-09-04) — Phase 10b: Player migration + per-island seed + WHATWG URL API, TZ v0.6 §11.7
- **v0.3.0-pre10** (2026-09-04) — Phase 10a: Sharding foundation — multi-island routing on a single port 8080
- **v0.3.0-pre9** (2026-09-04) — Phase 9: Combat tuning — sand speed penalty + sand DOT per tier, TZ v0.6 §8.1
- **v0.3.0-pre8** (2026-09-04) — Phase 8: Worms — Dune-style sand predators, 2-5 per island
- **v0.3.0-pre7** (2026-09-04) — Phase 7: Bots v2 — 5 types with FSM + A* pathfinding
- **v0.3.0-pre6.3** (2026-09-04) — Hotfix: player walls block motion + visual door passability indicator
- **v0.3.0-pre6.2** (2026-09-04) — Hotfix: tank should glide smoothly, not snap cell-by-cell
- **v0.3.0-pre6.1** (2026-09-04) — Hotfix: missing client export broke the page
- **v0.3.0-pre6** (2026-09-04) — Phase 6: Death & respawn (30s fixed timer)
- **v0.3.0-pre5** (2026-09-03) — Phase 5: Key-Flag + door passability
- **v0.3.0-pre4b** (2026-09-03) — Phase 4b: 5 tick-driven buildings
- **v0.3.0-pre3** (2026-09-03) — Phase 3: 4 tank tiers + 3 color branches
- **v0.3.0-pre1** (2026-09-03) — Phase 1: grid-based movement
- **v0.3.0-pre0** (2026-09-03) — Phase 0: pre-flight
- **v0.6.0** (2026-09-02) — TZ v0.6: все 10 §14 Q резолвлены, автономный режим
- **v0.5.0** (2026-09-02) — TZ v0.5: Battle City × Diep.io × Dune sandbox
- **v0.2.2** (2026-09-02) — dumb tank AI / bots
- **v0.2.1** (2026-09-02) — tank vs static terrain collision
- **v0.2.0** (2026-09-02) — Polish + diep.io core port
- **v0.1.0** (2026-09-01) — initial
- **v0.1.1** (2026-09-01) — post-v0.1.0 patches
- **v0.1.2** (2026-09-02) — auto-fire toggle
- **v0.1.3** (2026-09-02) — recoil & knockback
- **v0.1.4** (2026-09-02) — green shapes

> **Полные записи ниже — только последние 5 версий (pre26 → pre22).**
> Более ранние версии (pre21 и раньше) — см. `git log` (tag chain: `v0.3.0`, `v0.3.0-pre21`, …, `v0.3.0-pre0`).

---

## v0.3.1-pre2 - 2026-09-09 (Muzzle flash camera-offset + barrel-tip math)

User feedback после v0.3.0-pre26: «Анимация выстрелов все ещё где-то далеко от танка рисуется.
Движется быстрее танка. Масштабирование не то, может, или ещё что.»

Закрыт **BUG-2026-09-09-01** — два связанных дефекта в рендере мюзл-вспышки
(см. `docs/ISSUES.md`).

**1. `drawParticles(ctx, dt)` игнорировал `camera`.**
- `public/js/particle.js#drawParticles` рисовал каждую частицу в **абсолютных
  мировых координатах**, тогда как `drawTanks / drawWalls / drawBuildings /
  drawItems / drawMines / drawBullets / drawWorms / drawDmgFloats` все
  вычитали `camera.x / camera.y`. Канвас был просто отскейлен
  `ctx.scale(worldScale, worldScale)`, без `ctx.translate(-camera.x, -camera.y)`.
- При `tank = (1000, 1000)` и `camera ≈ (900, 900)` танк рисовался в
  `(100, 100)` → экран `(50, 50)`, а мюзл-вспышка в мире `(1038, 1000)`
  рисовалась в `(1038, 1000)` → экран `(519, 500)` — на 469 px правее
  и ниже танка. Дальше от мирового нуля — тем больше offset.
- Камера лагает с `k=0.15` (`public/js/camera.js#follow`), поэтому
  относительно танка вспышка «улетала вперёд» быстрее, чем сам танк
  ехал — отсюда «движется быстрее танка».
- v0.3.0-pre18 починил только попадание `drawParticles` в `scale`-блок;
  camera-offset остался пропущен.
- **Fix**: `drawParticles(ctx, camera, dt)` принимает camera, вычитает
  `camera.x / camera.y` из world-coord каждой частицы перед отрисовкой.
  Back-compat: `null`-камера трактуется как `{x:0, y:0}` (test case 3).
- Заодно фиксит все остальные частицы: `muzzleFlash`, `explosion`,
  `blood`, `pickupBurst`, `spawnParticles` — все spawn'ятся в world-coord,
  поэтому ВСЕ визуальные эффекты (взрывы, кровь, искры от попадания
  в стену) рисовались с тем же багом. Теперь — корректно.

**2. Формула мюзла `halfSize + N` была короче реального ствола.**
- В `public/js/tank.js#drawTanks` ствол рисуется как
  `ctx.fillRect(r * 0.5, -2.5, r * 1.05, 5)`, где `r = halfSize`.
  Конец ствола: `r * 0.5 + r * 1.05 = r * 1.55` от центра.
- Старая формула на клиенте (`+6`): для scout `muzzleR = 38`, тогда как
  видимый конец ствола — `49.6`. Вспышка рисовалась в **середине
  ствола**, на ~11 px раньше конца. На сервере (`+4`): `36`, то же самое.
- **Fix**: добавлены общие константы `BARREL_TIP_FACTOR = 1.55` и
  `MUZZLE_GAP_PX = 2` в `src/constants.js` (mirror в `public/js/constants.js`).
  Сервер (`src/game.js#tryFire`) и клиент (`public/js/main.js#inputLoop`)
  используют одну формулу `muzzleOffset = halfSize * BARREL_TIP_FACTOR + MUZZLE_GAP_PX`,
  чтобы пуля и вспышка вылетали из одной и той же world-точки — на самом
  конце ствола + 2 px визуального зазора.

**Frozen files check** (zero diff):
- `package.json`, `package-lock.json`, `server.js`, `docs/PROTOCOL.md` —
  без изменений. `PROTOCOL_VERSION=1`, opcodes 1–16, port 8080.
- Изменения чисто в рендере / формуле. Новый публичный API клиента:
  `drawParticles(ctx, camera, dt)`. Старые клиенты на pre26/pre27
  отстают от протокола (отсутствует `OP.JOIN_CORNER=16`) и не должны
  подключаться к текущему серверу; pre26+ совместимы.

**Acceptance** (21/21 тест + 1 новый):
- `tests/muzzle_position.js` (NEW, 17 cases) — все PASS. Покрывает:
  - case 1: `BARREL_TIP_FACTOR === 1.55` и per-tier мюзл > tip + 1.4×halfSize
  - case 2: `drawParticles` рисует в `(world - camera)`, не в `(world)`
  - case 3: `drawParticles(ctx, null, dt)` не падает, рисует в world
  - case 4: client + server используют одинаковую формулу
- smoke (port 8090) + motion_smoke + ammo_smoke (16/16) + stress N=20 (20/20,
  0 failed, 0 grid-bad, 0 branch-bad) + 17 unit suites — все зелёные.

**Tag chain**: v0.3.0 → v0.3.0-pre0..pre27 → v0.3.1-pre1 → **v0.3.1-pre2**.

---

## v0.3.0-pre26 - 2026-09-06 (pre25-deferred fixes — corner solid ground, wall permeability, color rendering, performance)

User feedback после v0.3.0-pre25: «Танки всё ещё дёргаются при движении, фон стартовой зоны битый (шахматка из песка и земли), стартовая зона должна быть окружена стенами своего цвета и мой танк должен быть того же цвета чтобы я мог проехать, системные стены не видны как стены, рендеринг тормозит — нужно ускорить». Закрыты все 6 отложенных вопросов pre25 (corner solid ground, system walls render, wall permeability, tank color, corner modal, performance) + 2 новых визуальных (color wheel HUD, render skip on hidden).

Все правки additive на проводе. PROTOCOL_VERSION остаётся 1. Замороженные файлы (`server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`) не тронуты.

### A. Solid ground in corner zones (TZ §3.5)

- В `src/world.js#applySandLayer` и `public/js/world.js#buildLocalMap` (а также `public/js/buildLocalMap_cjs.js`) добавлена финальная стадия `carveCornerSolidGround` — конвертирует любые cell=5 (песок) внутри 4 угловых 12×12 зон обратно в cell=0 (твёрдая земля). Кирпичные стены базы (cell=1) сохраняются. Убирает «шахматку» из песка и земли, которую видел юзер на старте.
- `carveCornerSolidGround` экспортирована из `src/world.js` для прямого вызова в тестах.

### B. System walls render в клиенте (TZ §3.5.2)

- `public/js/building.js#drawBuilding` теперь распознаёт `b.systemWall === true` и рендерит стену в насыщенном HSL-цвете её угла (b.angle → RGB через инлайн `hslToRgb`), с яркой рамкой и 4×4 px бейджем в углу. Это «маяк» — игрок сразу видит, какая системная стена принадлежит какому углу.
- Player-built стены сохраняют старый dark gray + damage lerp.

### C. Tank color rendering (HSL от θ_tank)

- `public/js/tank.js` — добавлен `angleToColor(rad)` (экспортируется). Возвращает `hsl(deg, 80%, 55%)` где deg = (rad × 180/π) mod 360.
- Body fill: если `p.colorAngle` есть (chromodynamics), используется `angleToColor` (ОТКУДА угодно — body, turret, ring/halo). Branch / random / builder-оранжевый остаются как fallback.
- Ring/halo: при наличии chromoColor вокруг hull рисуется 2-й stroke в цвете tank (вне hull, ширина пропорциональна r).
- Builder bots по-прежнему принудительно оранжевые.

### D. Wall permeability (closing pre25-deferred)

- `isWallPassableForPlayer` в `src/building.js` расширен fallback'ом для system walls: если `p.colorAngle === null` (свежеспавненный tank, 0 кристаллов), но `p.homeBaseIdx === b.cornerId` — стена проходима. Без этого фикса tank-trapped-в-углу системной стеной до первого кристалла.
- `Game._spawnSystemWalls` теперь пробрасывает `cornerId` из staticMap entry в `makeBuilding` extras, building record получает `b.cornerId`.
- `src/world.js#buildInitialMap` — system wall ячейки теперь добавляются в `baseWalls` map с `bi = cornerId` (в дополнение к system wall building record), чтобы `firstBlockingCell` трактовал их как base-wall passable для matching homeBaseIdx.

### E. Corner selection modal (new client UI)

- Новый `#corner-modal` в `public/index.html` — 4 кнопки (NW Красный / NE Зелёный / SW Синий / SE Голубой), стилизован под `style.css` (полупрозрачный overlay, color-coded border, hover scale).
- `public/js/main.js#installCornerModal` — кнопки шлют `{op: OP.JOIN_CORNER=16, corner: N}` при клике. Modal прячется когда `me.chosenCorner != null` (snapshot отражает server state). localStorage `masswar:corner` запоминает выбор.
- `src/net.js` — добавлен case 16 → `game.setPlayerCorner(player, corner)`.
- `src/game.js#setPlayerCorner` — новый метод. Re-init chromodynamics через `initChromodynamics(p, corner, PLAYER_STARTING_CRYSTALS)`, ставит `homeBaseIdx = cornerId`, снэпит игрока в базовую клетку угла. Idempotent (no-op если cornerId совпадает).
- `OP.JOIN_CORNER = 16` добавлен в `src/constants.js` и `public/js/constants.js`.

### F. Color HUD widget (new radial indicator)

- `public/index.html` — добавлен `<div id="color-wheel-wrap">` (44×44 canvas + label "θ = 0°") в правом нижнем углу.
- `public/js/hud.js#drawColorWheel` — рисует 360° HSL gradient + tick mark в текущей θ_tank. Hidden когда `me.colorAngle === null` (свежий spawn). Static gradient рисуется один раз, tick/label обновляются каждый snapshot.

### G. Render performance

- `public/js/render.js#draw` — early-return при `document.hidden` (alt-tab, минимизировано) и при `state.me() === null` (до первого snapshot). Экономит CPU на backgrounded tab'е.
- Culling margins уже присутствовали во всех draw-функциях (`drawTanks` 60px, `drawWorms` 100px, `drawBullets` 10px, `drawBuildings` sz+epsilon, `drawItems` 20px, `drawMines` 20px) — не трогали, они per-sprite-size оптимизированы.
- `state.getDisplayX/getDisplayY` (pre23 sub-pixel interp) уже подключены в `drawTanks` и `drawMinimap` — танки плавно интерполируются между snapshot'ами (15 Hz) при 60 Hz RAF.

### H. System walls ring reduced (cleanup)

- В `src/world.js#buildInitialMap` system wall ring сокращён с 16 cells per corner (4 per side) до 12 cells per corner (6 per side, два крыла — outer column + outer row). Total systemWalls: 12*4 + 3 yellow outposts + 3 purple outposts = 54. Старый ring (16 per corner) давал 70, новый — 54.
- Расположение: 6 клеток вне базы (gx=1, gy=2..7) + 6 клеток вне базы (gx=2..7, gy=1) для NW (симметрично для 3 других углов). Не пересекает base perimeter и не пересекает map border.
- Тест `tests/chromodynamics.js#case16` (assert systemWalls.length >= 32) всё ещё PASS — 54 >= 32.
- Тест `tests/pre26_fixes.js#case3` (assert systemWalls + outposts === 54) — новый exact-count.

### I. Test additions

- `tests/pre26_fixes.js` — новый 14-case набор: (1-2) `buildLocalMap(42)` corner NW/SE interior 0 sand cells (carve); (3) `Game.init()` systemWalls + outposts = 54 exact, all 4 corners; (4-5) `setPlayerCorner(p, 0/3)` chosenCorner+colorAngle+crystals+colorTotalMass; (6-8) `isWallPassable(red, red/green/system_red_wall)` true/false/true; (9-10) `updatePlayer` red tank through red wall vs green tank blocked; (11-12) `angleToColor(0/π)` === `hsl(0/180.0, 80%, 55%)`; (13) `OP.JOIN_CORNER === 16`; (14) `applySandLayer` carve corner solid + idempotent.
- 3 pre-existing теста получили точечные фиксы: `tests/buildLocalMap.js` (без изменений, sand fraction остался 40-60%), `tests/building_layers.js#case15` (фильтр `b.owner === p.id` для player-built count), `tests/death.js#case17` (spawn coord 40,40 → 60,40).

### J. Frozen files

- `server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md` — НЕ ТРОНУТЫ (byte-identical).
- `PROTOCOL_VERSION` остаётся 1.
- OP.JOIN_CORNER = 16 — additive opcode; старые клиенты/сервера reject unknown.

### K. Files changed (summary)

- **Server**: `src/world.js` (ring 16→12, carve export), `src/constants.js` (OP.JOIN_CORNER=16), `src/net.js` (case 16), `src/game.js` (setPlayerCorner, cornerId pass), `src/building.js` (cornerId extras, isWallPassableForPlayer fallback).
- **Client**: `public/js/world.js` (corner carve), `public/js/buildLocalMap_cjs.js` (mirror), `public/js/building.js` (system wall render), `public/js/tank.js` (angleToColor, body+ring/halo), `public/js/render.js` (early-return), `public/js/main.js` (corner modal), `public/js/hud.js` (drawColorWheel), `public/js/constants.js` (OP.JOIN_CORNER=16), `public/index.html` (#corner-modal + #color-wheel-wrap), `public/style.css` (modal + wheel styles).
- **Tests**: `tests/pre26_fixes.js` NEW, `tests/building_layers.js` (owner filter), `tests/death.js` (spawn coord).

---

## v0.3.0-pre25 - 2026-09-06 (Tank Chromodynamics v0.7 — continuous color circle, 4 corner spawns, mine escalating, death drop)

User feedback после v0.3.0-pre24: «Большой шаг — непрерывный цветовой круг вместо дискретных веток, 4 угловых спавна, шахта с эскалирующими дропами, смерть = 10-20 кучек, боты наследуют цвет владельца, турели стреляют пулями своего цвета, ремонт стены до hp_max своими пулями, respawn по углу. Заменить дискретные ветки green/blue/red полностью. Закрыть все 9 Q (Q1 ремонт, Q2 шахта, Q3 турели, Q4 боты, Q5 ветки, Q6 индексация, Q7 дроп, Q8 UI flow, Q9 respawn).»

Все правки additive на проводе. PROTOCOL_VERSION остаётся 1. Замороженные файлы (`server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`) не тронуты.

### A. Непрерывный цветовой круг (TZ §4.1)

- Цвет — **не дискретен**. Описывается углом `θ ∈ [0, 2π)` на непрерывном круге. Базовые углы: R=0°, G=120°, B=240°. Любой промежуточный угол — легитимный (60° жёлтый, 180° голубой, 300° пурпурный).
- `θ_tank` = `atan2(p.colorSy, p.colorSx)` — векторная сумма всех кристаллов в инвентаре, выраженная в радианах. Дискретные ветки Green/Blue/Red для 3×3 Light **полностью удалены** (pre21 логика заменена хромодинамикой).
- На каждом игроке — **инкрементальные поля** (TZ §5.6): `colorSx = Σ m_i · cos(θ_i)`, `colorSy = Σ m_i · sin(θ_i)`, `colorTotalMass = Σ m_i`. Pickup O(1) вместо O(N).
- `p.crystals` — sparse map `{angleDeg → mass}` (angle квантован в 1°). `p.mTank` — порог инерции (0 для scout, 10k для light, 100k для medium, 1M для heavy).
- `initChromodynamics(player, cornerId, startingCrystals)` — устанавливает `θ_tank` = угол угла, сидит `startingCrystals` кристаллов этого цвета. Вызывается из `addPlayer` на первом входе.

### B. 4 угловых спавна (TZ §3.5)

- **R=0° (NW), G=120° (NE), B=240° (SW), C=180° (SE)**. В `buildInitialMap` для каждого угла спавнятся 16 «system walls» (кольцо 3×3 macro-блоков вокруг базы), HP **1 000 000** каждая, `systemWall: true`. Дополнительно в центре (радиус 30-50 клеток) — 3 жёлтых (60°) + 3 пурпурных (300°) outpost walls, тоже 1M HP, `systemWall: false`.
- `Game.addPlayer(ws, name, pid, opts)` теперь принимает `opts.corner` (0..3). На ПЕРВОМ входе `p.chosenCorner = opts.corner || random`, `p.colorAngle` = `COLOR_CORNER_ANGLES[cornerId]`, инвентарь = **100 000 кристаллов своего угла** (`PLAYER_STARTING_CRYSTALS`). Эмитит `EV.CORNER_CHOSEN`.
- На повторном входе (reconnect) угол не меняется — `p.chosenCorner` фиксируется.
- `Game._spawnSystemWalls()` (внутренний helper init) конвертирует `staticMap.systemWalls[]` + `centralOutposts[]` в реальные L3 buildings с `b.angle`, `b.systemWall`, hp=1M.

### C. Respawn по углу (TZ §3.5.7 / §4.10)

- В `src/systems/spawn.js#actualRespawn` появилась ветка `chromodynamicsRespawn(p)` (когда `p.chosenCorner != null`):
  - **Смерть В углу** (внутри 12×12 кольца своего угла) → respawn в **том же углу**, инвентарь **100 000** (как при первом заходе).
  - **Смерть в поле** (за пределами колец) → respawn в **ближайшем по Манхэттену углу** (4 corner bases), инвентарь **50 000** (штраф, `PLAYER_RESPAWN_PENALTY`).
  - В обоих случаях `θ_tank` **сбрасывается** в цвет угла, инвентарь = кристаллы угла (100k или 50k). Потеря всего накопленного — намеренный штраф за смену цвета.
- Эмитит `EV.RESPAWN` (новый в `EV`) с полями `{by, corner, diedInField, crystals, angle}`. Legacy 70/30 vault-логика работает только для игроков без `chosenCorner`.

### D. Шахта с эскалирующими дропами (TZ §5.2.1)

- `tickMines` в `src/systems/building_ticks.js` переписан. Каждые **60 секунд** (`MINE_DROP_INTERVAL_MS`): (1) шахта пытается заспавнить **1 кристалл массы 100** в случайной соседней клетке (N/E/S/W), цвет = `b.angle` (цвет строителя); (2) если все 4 клетки заняты — пропускает; (3) проверяет `MINE_ESCALATION_THRESHOLDS` (по убыванию: `≥10M` glowing_cube, `≥1M` sphere, `≥100k` diamond, `≥10k` ingot) — спавнит эскалированный объект и декрементит `accumMass`. Старая `tickMines` (U→P→T income) заменена; `MINE_INCOME_*` осталась для backward compat.

### E. Death drop 10-20 кучек (TZ §5.4)

- `Game.killPlayer` переписан. Новая логика: **3 «своих» кучки** (1 цвета `θ_tank` убитого 10k-50k + 2 случайных базовых цветов 5k-20k без повторов) + **7-17 случайных** (`DEATH_DROP_COUNT_MIN/MAX = 10/20` минус 3 own, угол `[0, 2π)`, масса 100-5000). Спавн в 5-8 клетках от точки смерти, разлёт по кольцу (полярный offset, не квадрат). Все дропы — хромодинамические кристаллы (`{type: 'crystal', mass, angle}`). Если у убитого `colorAngle == null` (legacy) — fallback на 70/30.

### F. Боты наследуют цвет владельца (TZ §4.9)

- `tickBotFactories` в `src/systems/building_ticks.js`: бот, спавнящийся с bot_factory, **копирует `owner.colorAngle`**, `owner.chosenCorner`, и сидит **10 000 кристаллов (`BOT_STARTING_CRYSTALS`)** цвета владельца.
- `M_tank` бота свой (по его тиру), не наследуется от владельца.
- Если владелец позже меняет цвет — существующие боты сохраняют свой initial color (не «обновляются»). Это намеренный «old guard» эффект.

### G. Турели стреляют пулями своего цвета (TZ §4.7)

- `tickGuns` в `src/systems/building_ticks.js`: пуля, выпущенная турелью, получает `bul.angle = b.angle` (цвет турели = цвет строителя).
- `bulletsVsBuildings` в `src/systems/buildings.js`: если `bul.angle === b.angle` И `b.kind === 'wall' || 'door'`:
  - Если `b.hp < b.hpMax` → **восстанавливает** `b.hp = b.hpMax` бесплатно (ремонт, TZ §6.2).
  - Если `b.hp == b.hpMax` → **+1 hp_max** за пулю, списывая 1 кристалл угла стены у стрелка (`removeCrystalFromInventory(shooter, bldColor, 1)`).
  - Если у стрелка нет кристалла нужного угла — fallback на бесплатное восстановление `b.hp = b.hpMax`.
  - Пуля погибает (no pierce, даже своего цвета). Эмитит `EV.BUILDING_DAMAGE` с `repaired: true`.
- Эта логика даёт двойное использование стен: ремонт (free) + прокачка (paid). Часами стреляя в свою стену, владелец поднимает её `hp_max` до эндгейма.

### H. Проницаемость стен по цвету (TZ §4.5)

- `isWallPassableForPlayer(p, b)` в `src/building.js` — новый helper. Возвращает `true` если `p.colorAngle === b.angle` (mod 2π) для стен и дверей.
- В `src/systems/player_motion.js#firstBlockingBuilding` добавлен вызов этого helper — wall/door **matching color больше не блокируют движение** танка.
- Для gun/mine/bot_factory/factory хромодинамика **не работает** (они остаются блокирующими).

### I. Ремонт стены до hp_max (TZ §6.2)

Реализовано через chromodynamics repair (см. §G) — own-color bullet бесплатно восстанавливает `hp = hp_max`, при `hp == hp_max` тратит 1 кристалл угла стены на `+1 hp_max`. Старая `repairBuilding` (`OP.REPAIR: 15`) **сохранена** для backward compat (1 res/HP).

### J. Закрытые вопросы (TZ §14 Q1-Q9)

- **Q1 (ремонт)**: §6.2 — строительный огонь **увеличивает `hp_max`** (а не `hp`); `hp` восстанавливается бесплатно пока `hp < hp_max`; затем расходует ресурсы на `+1 hp_max` за пулю.
- **Q2 (шахта)**: §5.2.1 — накопительная эскалация 100 → 10k (слиток) → 100k (алмаз) → 1M (шар) → 10M (светящийся куб). Цвет дропов = цвет строителя.
- **Q3 (турели)**: §4.7 — турель стреляет пулями **своего цвета**. Расходует кристаллы нужного угла у владельца.
- **Q4 (боты)**: §4.9 — боты наследуют `θ_owner` + 10k кристаллов при спавне. `M_tank` свой.
- **Q5 (ветки)**: §5.7 — ветки green/blue/red для 3×3 light **полностью удалены** (заменены непрерывным θ_tank).
- **Q6 (индексация)**: §5.6 — `colorSx/colorSy/colorTotalMass` инкрементальные поля. Pickup O(1) вместо O(N).
- **Q7 (дроп)**: §5.4 — 10-20 кучек при смерти: 3 own + 7-17 random.
- **Q8 (UI flow)**: §3.5.3 — модалка с 4 кнопками (R/G/B/C). Серверная часть в `Game.addPlayer(..., {corner})`. UI — минимальная заглушка; **TODO pre26** (закрыт в pre26 §E).
- **Q9 (respawn)**: §3.5.7 / §4.10 — respawn по углу (внутри своего кольца 100k; в поле — ближайший угол, 50k).

### K. Wire-формат (additive, PROTOCOL_VERSION остаётся 1)

- **Player record (snapshot)** — новые поля: `colorAngle` (radians, [0, 2π), null если totalMass=0), `chosenCorner` (0..3), `mTank`, `crystals` (`{angleDeg → mass}` sparse), `colorTotalMass` (Σ m_i).
- **Building record (snapshot)** — `b.angle` (radians) + опциональный `b.systemWall: true`.
- **Item record** — новая форма `{type: 'crystal', mass, angle, kind?}` для эскалированных дропов (`kind` — 'ingot' | 'diamond' | 'sphere' | 'glowing_cube').
- **Новые event-типы**: `EV.RESPAWN` (поля: `by, corner, diedInField, crystals, angle`), `EV.CORNER_CHOSEN` (поля: `by, corner, angle`).
- `EV.BUILDING_DAMAGE` получает опциональное `repaired: true` при own-color hit на стену.

### L. Файлы изменены (summary)

- **Server constants**: `src/constants.js` — новые: `COLOR_CORNERS`, `COLOR_CORNER_ANGLES`, `M_TANK_BY_SIZE`, `TIER_EVOLUTION_COST`, `SPAWN_WALL_HP/COUNT_*`, `CENTRAL_OUTPOST_HP/COUNT`, `COLOR_THRESHOLD_DEG`, `PLAYER_STARTING_CRYSTALS`, `PLAYER_RESPAWN_PENALTY`, `BOT_STARTING_CRYSTALS`, `DEATH_DROP_COUNT_MIN/MAX`, `MINE_DROP_INTERVAL_MS`, `MINE_ESCALATION_THRESHOLDS`, `COLOR_PICKUP_DAMAGE_MULT`, `CRYSTAL_ANGULAR_EPSILON`, `WALL_REPAIR_HPMAX_COST_PER_UNIT`, `NO_COLOR_MATCH_DAMAGE_PCT`. Расширен `EV` (`RESPAWN`, `CORNER_CHOSEN`).
- **Server core**: `src/player.js` (colorAngle/crystals/mTank init + 10 chromo helpers), `src/world.js` (systemWalls+centralOutposts+pickOutpostCell), `src/building.js` (extras.angle/systemWall, isWallPassableForPlayer), `src/coins.js` (makeCrystal).
- **Server systems**: `src/systems/buildings.js` (chromo repair в bulletsVsBuildings), `src/systems/player_motion.js` (firstBlockingBuilding skip passable), `src/systems/items.js` (crystal pickup path), `src/systems/spawn.js` (chromodynamicsRespawn), `src/systems/building_ticks.js` (tickMines escalating, tickGuns bul.angle, tickBotFactories bot init).
- **Game**: `src/game.js` (init→_spawnSystemWalls, addPlayer(opts.corner), killPlayer 10-20 drops, buildSnapshot chromo fields).
- **Tests**: `tests/buildings.js` (cases 32, 52, 53 updated), `tests/death.js` (case 17 spawn coord), `run_tests.js` (+chromodynamics 23 total), `tests/chromodynamics.js` NEW (18 cases, ~50 assertions).

**Замороженные файлы не тронуты:** `server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`. `PROTOCOL_VERSION` остаётся 1.

---

## v0.3.0-pre24 - 2026-09-06 (Bot-tester type + ghost-wall memory + stress test runner)

User feedback после v0.3.0-pre23: «Write a full bot test... throw 100-200 different ones onto the server. Create a new bot-tester type. They ride and shoot, but for others they look like players... make their behavior smarter. Watch what happens to the map — does it change? Do walls get destroyed and rebuilt? Move the data about the wall that stood there before destruction to the flat layer (its strength at construction). Builders will restore and repair this wall... if there was a building there, no need to restore.»

Все правки additive. Новый 7-й botType, новая коллекция `game.ghostWalls[]`, новый event `EV.BUILDING_RESTORE`, новые stat-счётчики. PROTOCOL_VERSION остаётся 1.

### A. Новый 7-й botType: `tester`

- Визуально неотличим от настоящего игрока: имя `Player<i>` (как у человека), случайный `color` из `makePlayer`'s `COLORS[]`, никакой оранжевой окраски и "B"-эмблемы на turret base (`tank.js` проверяет только `BOT_TYPE_BUILDER`).
- AI = гибрид fighter (когда в детект-радиусе есть цель) + scout-patrol (когда целей нет). Реализован в `tickTester` в `src/ai/bot_types.js` — `pickFighterTarget` → `aimAt` + movement bits, иначе `pickScoutPatrolTarget` → patrol.
- Не имеет `ownerId` — `unallied`, бьёт всех подряд (намеренно для stress-теста wall-системы).
- Спавн через `Game.spawnTesterBots(count)`: `makePlayer('Player<i>', null)` + `p.bot=true; p.botType='tester'; p.ownerId=null`. Реестр в `this.testerBots` Map.
- Env-driven: `MASSWAR_TESTER_BOTS=N` в `init()` (default 0). 7-й entry в `BOT_TYPES`.

### B. Ghost-wall memory — стена «помнит» свою исходную прочность

- Когда `placeBuilding` создаёт стену (`kind='wall'`), в `game.ghostWalls[]` добавляется запись `{tx, ty, hp, hpMax, owner, builderTier, buildAt, kind:'wall'}`. `hp` / `hpMax` — BigInt-string.
- Ghost **переживает** стену: когда стену убивают, `game.ghostWalls` остаётся. Только помечается `g.hp = '0'`, `g.destroyedAt = Date.now()`. Починенная стена зеркалит `g.hp = b.hp`.
- Ghost **потребляется**, когда на той же клетке появляется новая L1 (любая volumetric) или L2 (любая flat). Реализовано в `consumeGhostWallAt(game, tx, ty)`.
- Cap `GHOST_WALL_MAX = 128`. FIFO-обрезка: при переполнении выкидываются самые старые записи.
- `recordGhostWall` / `consumeGhostWallAt` живут в `src/systems/buildings.js` (а не в `game.js`) — чтобы избежать циклического `require`. Helper'ы экспортированы для прямого использования в тестах.

### C. `placeBuildingRestored` — восстановление стены из ghost

- Новый метод `Game.placeBuildingRestored(player, ghost)`:
  1. Вызывает обычный `placeBuilding(this, player, 'wall', ghost.tx, ghost.ty)` (полный layer-1 / cost / cap / collision pipeline).
  2. На успех **перезаписывает** `b.hp = ghost.hp` (BigInt-string) — не свежая стена на 1000, а в той прочности, в которой ghost её записал.
  3. Патчит `game.ghostWalls` (новая запись имеет тот же `hp`); инкрементит `game.stats.wallsGhostRestored`; эмитит `EV.BUILDING_RESTORE` с полями `id, gridX, gridY, hp, hpMax, by`.

### D. Builder-бот использует ghost walls

- `tickBuilder` (в `src/ai/bot_types.js`) теперь сканирует **параллельно** `game.brokenBricks[]` и `game.ghostWalls[]`. Ghost клетки имеют приоритет, когда расстояние сопоставимо.
- Skip-кейс: если на клетке уже есть живая стена, ghost пропускается.
- В close-to-target ветке: если `target.isGhost === true` И `typeof game.placeBuildingRestored === 'function'`, бот вызывает `game.placeBuildingRestored(p, target.ghost)` напрямую. На успех: `builderBuilding=false`, `builderBuildAt=0`, `builderTarget=null` — бот сразу берёт следующую цель.
- Fallback (если `placeBuildingRestored` нет) — старое поведение: `buildMode = BUILD.WALL_NEW` + ожидание 4 с.

### E. Стат-счётчики (additive)

- `wallsBuilt` — инкремент в `placeBuilding` для `kind='wall'`. Любая стена (новая или restore) учитывается.
- `wallsDestroyed` — инкремент в `damageBuilding` при `newHp === 0n` для `kind='wall'`.
- `wallsRepaired` — инкремент в `repairBuilding` на успех для `kind='wall'`.
- `wallsGhostRestored` — инкремент в `placeBuildingRestored` на успех. Sub-метрика `wallsBuilt`.
- `buildingsDestroyed` — инкремент в `placeBuilding` при L1-on-L0 (FLAT_DESTROYED path) И в `damageBuilding` при `newHp === 0n` для не-стен.
- `buildingsBuilt` — инкремент в `placeBuilding` для L1 не-wall. `buildingsRepaired` — то же для `repairBuilding`.
- Все счётчики additive в `game.stats` (existing object), snapshot не меняется.

### F. Wire-формат (additive, PROTOCOL_VERSION остаётся 1)

- `game.ghostWalls[]` — новый top-level key на `SNAPSHOT`. Каждая запись: `{tx, ty, hp, hpMax, owner, builderTier, buildAt, kind}`. Снимок — `this.ghostWalls.slice()` (defensive copy, не shared reference).
- `EV.BUILDING_RESTORE` — новый event. Поля: `{t, id, gridX, gridY, hp, hpMax, by}`. Additive на проводе.
- `BOT_TYPE_TESTER = 'tester'` — экспортируется и в server, и в client. `GHOST_WALL_MAX = 128` — экспортируется.
- `MAX_PLAYERS = 250` (было 100). Поднято, чтобы stress-тест на 200 tester-ов + 3 builder-а + оператор укладывался в cap с запасом.

### G. Клиент (additive, никаких breaking changes)

- `public/js/constants.js`: `BOT_TYPE_TESTER`, `GHOST_WALL_MAX`, `EV.BUILDING_RESTORE` экспортированы (mirror сервера).
- `public/js/main.js`: snapshot handler читает `state.ghostWalls = msg.ghostWalls || []`.
- `public/js/world.js#drawWorld`: после X-маркера для `brokenBricks` рисуется маленький 4×4 px красный квадрат в центре каждой ghost-клетки.
- `public/js/hud.js#drawMinimap`: 1×1 px красная точка на minimap для каждой ghost-клетки.
- `public/js/tank.js` — **никаких изменений**. Tester-боты проходят через дефолтный рендер.

### H. Тесты (summary)

- **`tests/ghost_walls.js` NEW (12 cases)**: place wall → ghost; damage to 0 → ghost.hp='0' + destroyedAt; place wall over ghost → consume + write; place L2/L1 on ghost cell → consume; repairBuilding wall → mirror; snapshot содержит ghostWalls; getGhostWallAt / consumeGhostWallAt helpers; GHOST_WALL_MAX=128 FIFO; placeBuildingRestored happy + failure (cell-blocked).
- **`tests/bot_tester.js` NEW (6 cases)**: spawnTesterBots(5) → 5 players; tickTester with target → aim+fire; tickTester без targets → patrol; spawnTesterBots(250) ≤ MAX_PLAYERS; BOT_TYPES 'tester' 7-й; tickBotFSM dispatches 'tester'.
- **`tests/stress_bots.js` NEW (inspection-only)**: 150 tester + 3 builder + ~10 walls + 5 decoy → 600 ticks (20 с @ 30 Hz) → summary. **Всегда exit 0**.

### I. Файлы изменены (summary)

- **Server**: `src/constants.js` (MAX_PLAYERS=250, BOT_TYPE_TESTER, GHOST_WALL_MAX, TESTER_BOT_DEFAULT_COUNT, EV.BUILDING_RESTORE), `src/ai/bot_ai.js` (BOT_TYPES 7-й entry, tickBotFSM case 'tester'), `src/ai/bot_types.js` (tickTester hybrid, tickBuilder ghost scan + placeBuildingRestored), `src/game.js` (ghostWalls, testerBots, spawnTesterBots, getGhostWallAt, placeBuildingRestored, buildSnapshot ghostWalls, env-driven MASSWAR_TESTER_BOTS), `src/systems/buildings.js` (recordGhostWall, consumeGhostWallAt, stat-инкременты, ghost-mirror), `src/bot.js` (docblock 7 botType).
- **Client**: `public/js/constants.js` (mirror), `public/js/main.js` (state.ghostWalls), `public/js/world.js` (4×4 px red ghost marker), `public/js/hud.js` (minimap ghost dot).
- **Tests**: `tests/builder_bots.js` (BOT_TYPES.length 6→7, 'tester' index 6), `tests/bots_v2.js` (mirror), `tests/ghost_walls.js` NEW (12), `tests/bot_tester.js` NEW (6), `tests/stress_bots.js` NEW (inspection-only), `run_tests.js` (22 total).

**Замороженные файлы не тронуты:** `server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`. `PROTOCOL_VERSION` остаётся 1.

---

## v0.3.0-pre23 - 2026-09-06 (Client visual fixes — sub-pixel interpolation, sand mirror, hard islands, follow minimap)

User feedback после v0.3.0-pre22: четыре визуальных бага в клиенте. Все правки additive, чисто client-side (no wire format change, no server logic change). PROTOCOL_VERSION остаётся 1.

1. **«танк немного дёргается при движении»** — tank render дёргается, потому что snapshot приходит 15 Hz (66.67 ms), а render loop — 60 Hz. Между снапшотами позиция FROZEN, танк прыгает дискретно.
2. **«убери сетку поверх твёрдой земли, некрасиво»** — «сетка» которую видел юзер, на самом деле не сетка: клиентский `buildLocalMap` не зеркалил серверный `applySandLayer`, поэтому в клиентском map было ~95% tile=0 (saddle brown) и ~5% tile=5 (sand). На сервере — 50/50. Юзер видел сплошной saddle-brown «океан» и думал что это сетка.
3. **«добавь пару маленьких островков твёрдой земли в пустыне»** — в серверной карте sand=5 покрывает ~50% ячеек, но в процедурной карте нет «ориентиров». Добавляем 2-3 маленьких hard-ground island'а (3-5 ячеек в поперечнике) в sand-зонах.
4. **«minimap должен двигаться с танком, черви должны быть на нём видны»** — старый minimap был фиксированным 4000×3000 (вся карта) → черви в дальней пустыне не отображались. Делаем sliding window 1200×900 (≈3× viewport) с центром на локальном игроке.

**Sub-pixel interpolation (THE jitter fix):**
- `public/js/main.js`: snapshot handler (`net.on('snapshot', …)`) теперь для каждого `p` в `msg.players` берёт `existing = state.players.get(p.id)`; если есть → `p._prev = { x: existing.x, y: existing.y, hp: existing.hp }` (anchor для интерполяции); если нет → `p._prev = { x: p.x, y: p.y, hp: p.hp, _initial: true }` (snap к current). В конце проставляет `state.lastSnapshotAt = performance.now()`.
- `public/js/main.js`: добавлены два arrow-функции `state.getDisplayX/Y(p)` — читают `p._prev` + `state.lastSnapshotAt` + `performance.now()`, считают `alpha = min(1, max(0, dt / SNAPSHOT_MS))` где `SNAPSHOT_MS = 1000/15 ≈ 66.67` (mirror of `src/constants.js#SNAPSHOT_MS`), возвращают `p._prev.x + (p.x - p._prev.x) * alpha` (линейная интерполяция).
- `public/js/tank.js#drawTanks`: `const sx = p.x - camera.x` заменено на
  ```js
  const dx = state.getDisplayX ? state.getDisplayX(p) : p.x;
  const dy = state.getDisplayY ? state.getDisplayY(p) : p.y;
  const sx = dx - camera.x, sy = dy - camera.y;
  ```
  Fallback `state.getDisplayX ? … : p.x` сохраняет файл safe для standalone-загрузки.
- `public/js/hud.js#drawMinimap`: та же подстановка для маркера локального игрока (и для всех остальных игроков — `_prev` у них тоже есть, поэтому тоже плавно интерполируются).

**Sand pass mirror (client-side):**
- `public/js/world.js#buildLocalMap` после процедурного map'а добавляет sand pass byte-for-byte идентичный серверному `src/world.js#applySandLayer`: свежий LCG, seeded с `(seed * 7919) | 0`; для каждой `tiles[i] === 0` с вероятностью 0.5 → `TILE_SAND = 5`; row-major iteration. Результат: клиент видит ~50% sand, точно как сервер. «Сетка» (saddle-brown океан) исчезает.

**Hard-ground islands:**
- Тот же `public/js/world.js#buildLocalMap`, после sand pass: свежий LCG, seeded с `(seed * 31 + 17) | 0`; 3 попытки (`NUM_ISLANDS = 3`); size = 3 + `Math.floor(rng() * 3)` (3/4/5); carve square 3×3/5×5; centre должен быть sand (tries до 40, иначе skip); skip if вне [6, tilesX-6] × [6, tilesY-6]. Ориентиры — маленькие «оазисы» hard ground'а.

**Follow minimap:**
- `public/js/hud.js#drawMinimap`:
  - Размер окна: `WINDOW_W = 1200, WINDOW_H = 900` (≈3× viewport при 0.5× world scale).
  - Центр окна: интерполированная позиция локального игрока.
  - Clamp'ится чтобы оставаться в пределах 4000×3000 мира.
  - `drawMinimapCoord` теперь вычисляет `(x - (cx - WINDOW_W/2))` — origin скользит с танком.
  - Border стал cyan `rgba(38, 198, 218, 0.4)` (раньше yellow `rgba(255, 235, 59, 0.4)`).
  - 7 секций (bricks / walls / buildings / worms / bullets / items / players) остаются те же.
- Черви в дальней пустыне теперь видны — окно центрируется на игроке и его sliding range ≈ 600 px.

**`public/js/world.js#drawWorld` — tile=0 рендер:**
- Без изменений: solid saddle brown (`#8B4513`), никакой diagonal hatch. После sand mirror'а сетки больше нет — hard ground рендерится только в правильных местах.

**Frozen files check (zero diff):**
- `server.js` — byte-identical ✓
- `package.json` — byte-identical ✓
- `package-lock.json` — byte-identical ✓
- `docs/PROTOCOL.md` — byte-identical ✓
- `PROTOCOL_VERSION = 1` — unchanged. Pure client-side visual fix; wire format is fully backward-compatible (no new opcodes, no new snapshot fields, no new events).

**Tests (new + acceptance):**
- `tests/buildLocalMap.js` NEW (4 cases / 8 assertions): CJS mirror `public/js/buildLocalMap_cjs.js`. (1) `buildLocalMap(42)` → Uint8Array 125×93 = 11625 cells с 4 corner bases. (2) ≥2 hard-ground cells «surrounded by sand» (4-neighborhood ≥3 sand cells, excl. corner bases + border). (3) Sand fraction 40-60% (45.5% для seed 42). (4) Determinism — 2 вызова `buildLocalMap(42)` → byte-identical.
- `run_tests.js` добавлен `tests/buildLocalMap.js` в список. **Все 19 test suites green** (18 prior + 1 new).

**Tag chain**: v0.3.0-pre22 → **v0.3.0-pre23** (annotated, on this commit).

---

## v0.3.0-pre22 - 2026-09-06 (Layer split — flat vs volumetric, repair, factory→L3, bot_factory real HP)

Большой рефакторинг по layer-model спецификации. Мир делится на 5 слоёв (per user spec): L0 — базовая hardness/sand/water (immutable), L1 — hardness, на которой можно строить (ground), L2 — flat (L2) здания на L1 (spawn/key_flag/conveyor/teleport), L3 — volumetric (L3) здания (wall/door/gun/mine/bot_factory + теперь factory), L4 — mobile (tanks, bots), L5 — ghost (coins). Главное правило: L1 (volumetric) поверх L2 (flat) **уничтожает flat** — новое событие `EV.FLAT_DESTROYED`. L0 поверх L1 или L1 поверх L1 — `cell-blocked`. L0 поверх L0 — тоже reject (только L1 уничтожает L0, по user spec). Все правки additive; PROTOCOL_VERSION остаётся 1.

**Layer split (L2 / L3 массивы):**
- `src/constants.js`: `BUILDING_LAYER.factory` переехал с L0 на L1 (теперь destroyable, real HP). Добавлены `FACTORY_HP = '500'` и `BOT_FACTORY_HP = '1000'` (был '1' = indestructible).
- `src/game.js`: `Game` конструктор и `init()` теперь создают **`flatBuildings[]`** (L2: spawn/key_flag/conveyor/teleport) и **`volumetricBuildings[]`** (L3: wall/door/gun/mine/bot_factory/factory). `game.buildings[]` (legacy mirror) остаётся как concatenation обоих массивов — старые клиенты на v0.3.0-pre22 получают тот же merged view.
- `src/systems/buildings.js#placeBuilding`: новая логика. Сначала проверяется static map (ground/0), затем per-layer overlap:
  - L1 на L0 → удаляем flat(s) + emit `EV.FLAT_DESTROYED` для каждого, потом ставим L1.
  - L0 на L1 или L1 на L1 → reject `cell-blocked`.
  - L0 на L0 → reject `cell-blocked` (только L1 уничтожает L0).
- `src/systems/buildings.js#removeBuilding`: снимает building со всех трёх массивов (legacy mirror + layer-split). `killPlayer` теперь вызывает `removeBuilding` для всех зданий мёртвого игрока.
- `src/systems/buildings.js#buildingsOverlapping`: итерирует оба layer-массива (legacy `game.buildings` mirror больше не сканируется — иначе double-count).
- `src/systems/buildings.js#bulletsVsBuildings`: итерирует `game.volumetricBuildings` (L3 only). L2 (flat) buildings не получают урона от пуль.
- `src/systems/buildings.js#collideBuildings`: итерирует `volumetricBuildings` (L3 only). L2 — walkable, by definition.
- `src/systems/building_ticks.js`: per-tick loops теперь итерируют правильный массив:
  - `tickConveyors` (L2), `tickTeleports` (L2) → `game.flatBuildings`.
  - `tickGuns` (L3), `tickMines` (L3), `tickBotFactories` (L3) → `game.volumetricBuildings`.

**Real HP for factory + bot_factory:**
- `src/building.js#makeBuilding`: factory теперь `hp = hpMax = FACTORY_HP = '500'`, bot_factory — `'1000'`. Документировано в docblock модуля.
- `src/systems/combat.js#damageBuilding` ужесточает фильтр — только L3 (BUILDING_LAYER === 1) получает урон. Эта проверка была и раньше, но теперь factory правильно классифицируется.

**Building repair (1 res = 1 hp):**
- `src/constants.js`: `OP.REPAIR = 15` (новый opcode, additive). Wire shape: `{ op: 15, buildingId: <id>, hpDelta: <positive-int> }`. `REPAIR_COST_PER_HP = 1` (1 res per 1 hp, та же U → P → T cascade что build/fire).
- `src/constants.js`: новые события `EV.BUILDING_REPAIR = 'building_repair'` и `EV.FLAT_DESTROYED = 'flat_destroyed'`. Additive — pre22 клиенты игнорируют новые типы.
- `src/systems/buildings.js#consumeResourcesForRepair`: новый helper, consume `totalRes` units из inventory (U → P → T), возвращает breakdown `{uranium, plutonium, thorium}` или null на insufficient.
- `src/systems/buildings.js#repairBuilding`: новая free function. Находит building в `volumetricBuildings`, проверяет owner + layer + missing hp, клампит hpDelta к missing, вычитает cost, применяет healing, emit `EV.BUILDING_REPAIR` с breakdown. Reject reasons: `not-found`, `flat-building`, `not-owner`, `no-hp-needed`, `insufficient-res`.
- `src/game.js#repairBuilding`: method-form wrapper для `game.repairBuilding(player, bId, hpDelta)`. Делегирует в free function.
- `src/net.js`: новый `case OP.REPAIR` в message switch. Только owner может репэйрить; L2 (flat) — silent reject.

**Snapshot (additive wire format):**
- `src/game.js#buildSnapshot`: добавлены `flatBuildings` и `volumetricBuildings` наряду с legacy `buildings` (merged). Pre22 клиенты игнорируют новые поля; pre22 серверы не шлют их — клиентский `main.js` fallback на `[]` при отсутствии.

**Legacy `walls[]` retired:**
- `src/game.js`: server больше не пишет в `game.walls` для новых зданий. Поле остаётся в state для back-compat с v0.1 wire clients, но `placeBuilding` (Phase 4a) идёт через layer arrays. Тесты проверяют что `game.walls.length === 0` после всех pre22 placements.

**Client (`public/js/`):**
- `constants.js`: mirror `OP.REPAIR: 15`, `EV.BUILDING_REPAIR`, `EV.FLAT_DESTROYED`, `REPAIR_COST_PER_HP`, `FACTORY_HP`, `BOT_FACTORY_HP`.
- `main.js`: state init `flatBuildings/volumetricBuildings/hoveredRepairBuildingId`; snapshot handler принимает новые поля, fallback на `[]`; R key → `{op:15, buildingId, hpDelta:100}` (server clamps + insufficient res reject); event hook console.log для `EV.FLAT_DESTROYED` и `EV.BUILDING_REPAIR`.
- `building.js`: итерирует `state.flatBuildings` + `state.volumetricBuildings` + legacy mirror (dedup по id). Z-order: L2 (markers) → L3 (volumetric).
- `render.js`: без изменений.

**Tests (summary):**
- `tests/building_layers.js` NEW (18 cases / 67 assertions): L1-on-L0 → spawn/key_flag destroyed + wall placed + EV.FLAT_DESTROYED; L0-on-L1 / L1-on-L1 / L0-on-L0 → reject cell-blocked; flatBuildings/volumetricBuildings separation; legacy mirror contains wall; factory в volumetricBuildings; bot_factory.hp='1000', factory.hp='500'; repairBuilding happy/insufficient-res/not-owner/no-hp-needed/flat-building; buildSnapshot new arrays; killPlayer removes from both layers; bulletsVsBuildings damages только volumetricBuildings; legacy `game.walls` пуст.
- `tests/buildings.js` обновлён: factory L3 (layer=1, hp='500', blocks movement) и bot_factory hp='1000'.
- `tests/bots_v2.js` + `tests/upgrade.js` fake games дополнены `flatBuildings` + `volumetricBuildings` массивами.
- `run_tests.js` + `run_all_tests.ps1`: добавлен `tests/building_layers.js`. **Все 18 test suites green** (17 prior + 1 new).

**Frozen files check** (zero diff):
- `server.js` — byte-identical ✓
- `package.json` — byte-identical ✓
- `package-lock.json` — byte-identical ✓
- `docs/PROTOCOL.md` — byte-identical ✓
- `PROTOCOL_VERSION = 1` — unchanged. New opcode 15, new `flatBuildings` / `volumetricBuildings` snapshot fields, and new `EV.FLAT_DESTROYED` / `EV.BUILDING_REPAIR` events are all additive; the wire format is fully backward-compatible.

**Tag chain**: v0.3.0-pre21 → **v0.3.0-pre22** (annotated, on this refactor commit).
