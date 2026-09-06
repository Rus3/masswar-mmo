# Changelog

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

- `tests/pre26_fixes.js` — новый 13-case набор:
  1. `buildLocalMap(42)` corner NW interior: 0 sand cells (carve).
  2. `buildLocalMap(42)` corner SE interior: 0 sand cells.
  3. `Game.init()` systemWalls + outposts = 54 (exact), all 4 corners represented.
  4. `setPlayerCorner(p, 0)` — chosenCorner=0, colorAngle=0, crystals[0]=100000, colorTotalMass=100000.
  5. `setPlayerCorner(p, 3)` — chosenCorner=3, colorAngle=π, crystals[180]=100000.
  6. `isWallPassable(player_red, red_wall)` → true.
  7. `isWallPassable(player_red, green_wall)` → false.
  8. `isWallPassable(player_red, system_red_wall)` → true.
  9. `updatePlayer` red tank drives through red wall — px > 192.
  10. `updatePlayer` green tank blocked by red wall — px <= 192.
  11. `angleToColor(0)` === `hsl(0.0, 80%, 55%)`.
  12. `angleToColor(π)` === `hsl(180.0, 80%, 55%)`.
  13. `OP.JOIN_CORNER === 16`.
  14. `applySandLayer` carves corner solid ground; carve idempotent.
- 3 pre-existing теста получили точечные фиксы:
  - `tests/buildLocalMap.js` — без изменений (всё PASS, sand fraction остался 40-60%).
  - `tests/building_layers.js#case15` — фильтр `b.owner === p.id` для подсчёта player-built (иначе считаются 54 system walls).
  - `tests/death.js#case17` — spawn координата изменена с (40, 40) на (60, 40) (40×40 теперь sand после изменения sand RNG state).

### J. Frozen files

- `server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md` — НЕ ТРОНУТЫ (byte-identical).
- `PROTOCOL_VERSION` остаётся 1.
- OP.JOIN_CORNER = 16 — additive opcode; старые клиенты/сервера reject unknown.

### K. Files changed

- `src/world.js` — ring layout (16→12), carveCornerSolidGround export.
- `src/constants.js` — OP.JOIN_CORNER=16.
- `src/net.js` — case 16 handler.
- `src/game.js` — setPlayerCorner method, _spawnSystemWalls passes cornerId.
- `src/building.js` — cornerId pass-through in extras, isWallPassableForPlayer fallback.
- `public/js/world.js` — corner carve in buildLocalMap.
- `public/js/buildLocalMap_cjs.js` — corner carve in CJS mirror.
- `public/js/building.js` — system wall render (hslToRgb helper).
- `public/js/tank.js` — angleToColor export, body color + ring/halo.
- `public/js/render.js` — early-return on document.hidden / no me.
- `public/js/main.js` — corner modal state machine + installCornerModal.
- `public/js/hud.js` — drawColorWheel (44×44 canvas).
- `public/js/constants.js` — OP.JOIN_CORNER=16.
- `public/index.html` — #corner-modal + #color-wheel-wrap.
- `public/style.css` — modal + wheel styles.
- `tests/pre26_fixes.js` — NEW 13-case suite.
- `tests/building_layers.js` — owner filter fix.
- `tests/death.js` — spawn coord change.
- `docs/CHANGELOG.md` — this entry.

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
  - **Смерть В углу** (внутри 12×12 кольца своего угла) → respawn в **том же углу**, в случайной клетке внутри кольца. Стартовый инвентарь = **100 000** (как при первом заходе).
  - **Смерть в поле** (за пределами колец) → respawn в **ближайшем по Манхэттену углу** (4 corner bases, Manhattan distance до `p.gridX/Y`). Стартовый инвентарь = **50 000** (штраф, `PLAYER_RESPAWN_PENALTY`).
  - В обоих случаях `θ_tank` **сбрасывается** в цвет угла, инвентарь = кристаллы угла (100k или 50k). Потеря всего накопленного — намеренный штраф за смену цвета.
- Эмитит `EV.RESPAWN` (новый в `EV`) с полями `{by, corner, diedInField, crystals, angle}`. Старая legacy 70/30 vault-логика работает только для игроков без `chosenCorner` (обратная совместимость со старыми тестами).

### D. Шахта с эскалирующими дропами (TZ §5.2.1)

- `tickMines` в `src/systems/building_ticks.js` переписан. Каждые **60 секунд** (`MINE_DROP_INTERVAL_MS`):
  1. Шахта пытается заспавнить **1 кристалл массы 100** в случайной соседней клетке (N/E/S/W). Цвет = `b.angle` (цвет строителя).
  2. Если все 4 клетки заняты — пропускает (нет накопления за «неудачные попытки»).
  3. На каждом тике проверяет `MINE_ESCALATION_THRESHOLDS` (в порядке убывания): `accumMass ≥ 10M` → glowing_cube, `≥ 1M` → sphere, `≥ 100k` → diamond, `≥ 10k` → ingot. При достижении порога — спавнит эскалированный объект и декрементит `accumMass`.
- Старая логика `tickMines` (U → P → T income) полностью заменена. Старая константа `MINE_INCOME_*` осталась для backward compat, но не используется в mine-tick.

### E. Death drop 10-20 кучек (TZ §5.4)

- `Game.killPlayer` переписан. Новая логика:
  - **3 «своих» кучки**:
    - 1 кучка цвета `θ_tank` убитого, масса 10k-50k.
    - 2 кучки случайных базовых цветов (из {0, 120°, 240°}), масса 5k-20k каждая, без повторов.
  - **7-17 случайных** (`DEATH_DROP_COUNT_MIN/MAX = 10/20`, минус 3 own) — случайный угол `[0, 2π)`, масса 100-5000.
  - Спавн в **5-8 клетках** от точки смерти, разлёт по кольцу (полярный offset, не квадрат).
- Все дропы — хромодинамические кристаллы (`{type: 'crystal', mass, angle}`). Старая 70/30 U/P/T vault-логика заменена полностью. Если у убитого `colorAngle == null` (legacy игрок без chromodynamics) — fallback на 70/30.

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
  - Пуля погибает (no pierce, даже своего цвета).
  - Эмитит `EV.BUILDING_DAMAGE` с `repaired: true`.
- Эта логика даёт двойное использование стен: ремонт (free) + прокачка (paid). Часами стреляя в свою стену, владелец поднимает её `hp_max` до эндгейма.

### H. Проницаемость стен по цвету (TZ §4.5)

- `isWallPassableForPlayer(p, b)` в `src/building.js` — новый helper. Возвращает `true` если `p.colorAngle === b.angle` (mod 2π) для стен и дверей.
- В `src/systems/player_motion.js#firstBlockingBuilding` добавлен вызов этого helper — wall/door **matching color больше не блокируют движение** танка.
- Для gun/mine/bot_factory/factory хромодинамика **не работает** (они остаются блокирующими).
- В `Game.addPlayer` угловые стены (`systemWall: true`) пассивны для всех игроков matching corner (плюс автоматически — `isWallPassableForPlayer` срабатывает).

### I. Ремонт стены до hp_max (TZ §6.2)

- Реализовано через chromodynamics repair (см. §G выше) — own-color bullet на стену бесплатно восстанавливает `hp = hp_max`, при `hp == hp_max` тратит 1 кристалл угла стены на `+1 hp_max`.
- Старая `repairBuilding` (`OP.REPAIR: 15`) **сохранена** для backward compat — owner всё ещё может чинить стену за 1 res/HP вручную. Это работает для любого L3 (gun/mine/factory/bot_factory/wall) — chromodynamics repair работает только для wall/door.

### J. Закрытые вопросы (TZ §14 Q1-Q9)

- **Q1 (ремонт)**: §6.2 — строительный огонь **увеличивает `hp_max` клетки** (а не `hp`); `hp` восстанавливается бесплатно пока `hp < hp_max`; затем расходует ресурсы на `+1 hp_max` за пулю. Реализовано в `bulletsVsBuildings`.
- **Q2 (шахта)**: §5.2.1 — накопительная эскалация 100 → 10k (слиток) → 100k (алмаз) → 1M (шар) → 10M (светящийся куб). Цвет дропов = цвет строителя шахты. Реализовано в `tickMines`.
- **Q3 (турели)**: §4.7 — турель стреляет пулями **своего цвета** (цвета строителя). Расходует кристаллы нужного угла у владельца через `removeCrystalFromInventory`. Реализовано в `bulletsVsBuildings` (own-color repair).
- **Q4 (боты)**: §4.9 — боты наследуют `θ_owner` + 10k кристаллов при спавне. `M_tank` свой. Реализовано в `tickBotFactories`.
- **Q5 (ветки)**: §5.7 — ветки green/blue/red для 3×3 light **полностью удалены** (заменены непрерывным θ_tank). `BRANCH_TYPES` остался экспортироваться для backward compat, но `tryAutoUpgrade` для scout→light больше НЕ устанавливает `player.branch` через хромодинамику.
- **Q6 (индексация)**: §5.6 — `colorSx/colorSy/colorTotalMass` инкрементальные поля. Pickup O(1) вместо O(N). Реализовано.
- **Q7 (дроп)**: §5.4 — 10-20 кучек при смерти. 3 own + 7-17 random. Реализовано в `Game.killPlayer#_dropCrystalNear`.
- **Q8 (UI flow)**: §3.5.3 — модалка с 4 кнопками (R/G/B/C). Серверная часть (corner choice + initial chromodynamics) реализована в `Game.addPlayer(..., {corner})`. UI часть (модалка в `public/index.html`) — минимальная заглушка; corner может быть передан в первом INPUT или через `opts.corner` в addPlayer. **TODO pre26**: полноценный modal.
- **Q9 (respawn)**: §3.5.7 / §4.10 — respawn по углу (внутри своего кольца — 100k; в поле — ближайший угол, 50k). `p.chosenAngle/chosenCorner` фиксируется. Реализовано в `chromodynamicsRespawn`.

### K. Wire-формат (additive, PROTOCOL_VERSION остаётся 1)

- **Player record (snapshot)** — новые поля:
  - `colorAngle` — radians, [0, 2π), null если totalMass=0
  - `chosenCorner` — 0..3
  - `mTank` — текущий M_tank
  - `crystals` — `{angleDeg → mass}` sparse map
  - `colorTotalMass` — Σ m_i
- **Building record (snapshot)** — `b.angle` (radians) + опциональный `b.systemWall: true` (только для system walls).
- **Item record** — новая форма `{type: 'crystal', mass, angle, kind?}` для эскалированных дропов. `kind` — 'ingot' | 'diamond' | 'sphere' | 'glowing_cube'.
- **Новые event-типы**: `EV.RESPAWN` (поля: `by, corner, diedInField, crystals, angle`), `EV.CORNER_CHOSEN` (поля: `by, corner, angle`).
- `EV.BUILDING_DAMAGE` получает опциональное `repaired: true` при own-color hit на стену.

### L. Файлы изменены

- `src/constants.js` — новые константы: `COLOR_CORNERS`, `COLOR_CORNER_ANGLES`, `M_TANK_BY_SIZE`, `TIER_EVOLUTION_COST`, `SPAWN_WALL_HP`, `SPAWN_WALL_COUNT_PER_CORNER_BASE`, `SPAWN_WALL_COUNT_PER_PLAYER`, `CENTRAL_OUTPOST_HP`, `CENTRAL_OUTPOST_COUNT`, `COLOR_THRESHOLD_DEG`, `PLAYER_STARTING_CRYSTALS`, `PLAYER_RESPAWN_PENALTY`, `BOT_STARTING_CRYSTALS`, `DEATH_DROP_COUNT_MIN/MAX`, `MINE_DROP_INTERVAL_MS`, `MINE_ESCALATION_THRESHOLDS`, `COLOR_PICKUP_DAMAGE_MULT`, `CRYSTAL_ANGULAR_EPSILON`, `WALL_REPAIR_HPMAX_COST_PER_UNIT`, `NO_COLOR_MATCH_DAMAGE_PCT`. Расширен `EV` (`RESPAWN`, `CORNER_CHOSEN`).
- `src/player.js` — `makePlayer` инициализирует `colorAngle: null, crystals: null, mTank: 0, colorSx/Sy/TotalMass: 0, chosenCorner: null`. Новые helpers: `angularDistance`, `recomputeColorAngle`, `addCrystalToInventory`, `removeCrystalFromInventory`, `findDominantAngle`, `getShotCost`, `canCollectCrystal`, `crystalDamage`, `splitCrystalByColor`, `initChromodynamics`. `tryAutoUpgrade` теперь принимает `cost` либо из `p.inventory` (U/P/T), либо из `p.colorTotalMass` (кристаллы). `tryAutoUpgrade` обновляет `p.mTank` при tier change.
- `src/world.js` — `buildInitialMap` добавляет `systemWalls[]` (16 стен × 4 угла) и `centralOutposts[]` (3 жёлтых + 3 пурпурных). Helper `pickOutpostCell` для rejection-sampling в радиусе 30-50 клеток от центра.
- `src/building.js` — `makeBuilding` принимает `extras.angle` (radians), `extras.hp/hpMax` (override), `extras.systemWall` (boolean). `serializeBuilding` всегда выдаёт `angle` на проводе + опциональный `systemWall`. Новый helper `isWallPassableForPlayer(p, b)`.
- `src/coins.js` — новый `makeCrystal(mass, angle, kind, x, y)` для crystal items.
- `src/systems/buildings.js` — `placeBuilding` для wall/door/gun наследует `builder.colorAngle` в `extras.angle`. `bulletsVsBuildings` получил chromodynamics repair (own-color bullet восстанавливает стену / +1 hp_max). `damageBuilding` зеркалит ghost hp для отремонтированных стен.
- `src/systems/player_motion.js` — `firstBlockingBuilding` пропускает wall/door matching color (через `isWallPassableForPlayer`).
- `src/systems/items.js` — `tickPickups` обрабатывает `type === 'crystal'` через `canCollectCrystal` / `splitCrystalByColor` / `addCrystalToInventory` (Variant A — safe split) или `crystalDamage` (Variant B — toxic). Legacy U/P/T coins работают как раньше.
- `src/systems/spawn.js` — новый `chromodynamicsRespawn(game, p)` (используется когда `p.chosenCorner != null`). `actualRespawn` диспатчит между хромодинамическим и legacy путями.
- `src/systems/building_ticks.js` — `tickMines` переписан (escalating drops). `tickGuns` ставит `bul.angle = b.angle`. `tickBotFactories` инициализирует `bot.crystals` + `bot.colorAngle` от владельца.
- `src/game.js` — `init` вызывает `_spawnSystemWalls()` (конвертирует static map walls → real L3 buildings). `addPlayer(ws, name, pid, opts)` принимает `opts.corner`. `killPlayer` использует новый 10-20 кучек drop через `_dropCrystalNear`. `buildSnapshot` сериализует новые chromodynamics поля.
- `tests/buildings.js` — case 32 (buildSnapshot) обновлён: проверяет наличие system walls (раньше ожидал 0). Case 52/53 (mine tick) обновлены: проверяют crystal drop вместо U/P/T income.
- `tests/death.js` — case 17 (spawn placement) обновлён: spawn строится в (40, 40) (вне corner wall ring) вместо (20, 20).
- `run_tests.js` — добавлен `chromodynamics` (23 total).
- `tests/chromodynamics.js` — NEW (18 кейсов, ~50 assertions).

**Замороженные файлы не тронуты:** `server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`. `PROTOCOL_VERSION` остаётся 1.

### M. Известные ограничения / TODO pre26

- **Corner modal UI** не реализован (только серверная часть). Клиент пока отправляет `opts.corner` через WELCOME-цикл; модалку с 4 кнопками R/G/B/C нужно добавить в `public/index.html` в pre26.
- **Mine escalating visualization** — клиент пока не различает ingot/diamond/sphere/glowing_cube по `kind` (рендерит все как обычные кристаллы). Sprite lookup нужен в pre26.
- **Bullet color sync** — `bul.angle` в wire format ещё не сериализован (для бот-турелей). Pre25 клиенты рендерят пулю turret по `b.color` (default red).
- **Wall repair HUD** — клиент не показывает progress bar `+N hp_max` при стрельбе в стену. Pre26.

### N. Index

- v0.3.0-pre25 — Tank Chromodynamics v0.7 (этот release)
- v0.3.0-pre24 — bot-tester + ghost-wall memory + stress test runner
- v0.3.0-pre23 — client visual fixes (sub-pixel interp, sand mirror, hard islands, follow minimap)
- v0.3.0-pre22 — layer split (flat+volumetric) + repair + factory→L3 + bot_factory hp
- v0.3.0-pre21 — tank upgrade (manual opcode + bot tier cap + branch choice)
- v0.3.0-pre20 — builder bots + broken-brick memory + 6th bot type
- v0.3.0-pre19 — worms in sand only + hittable + HP bar + dune texture
- v0.3.0 — release

---

## v0.3.0-pre24 - 2026-09-06 (Bot-tester type + ghost-wall memory + stress test runner)

User feedback после v0.3.0-pre23: «Write a full bot test... throw 100-200 different ones onto the server. Create a new bot-tester type. They ride and shoot, but for others they look like players... make their behavior smarter. Watch what happens to the map — does it change? Do walls get destroyed and rebuilt? Move the data about the wall that stood there before destruction to the flat layer (its strength at construction). Builders will restore and repair this wall... if there was a building there, no need to restore.»

Все правки additive. Новый 7-й botType, новая коллекция `game.ghostWalls[]`, новый event `EV.BUILDING_RESTORE`, новые stat-счётчики. PROTOCOL_VERSION остаётся 1.

### A. Новый 7-й botType: `tester`

- Визуально неотличим от настоящего игрока: имя `Player<i>` (как у человека), случайный `color` из `makePlayer`'s `COLORS[]`, никакой оранжевой окраски и никакой "B"-эмблемы на turret base (клиентский `tank.js` проверяет только `BOT_TYPE_BUILDER` — tester проходит насквозь к дефолтному рендерингу).
- AI = гибрид fighter (когда в детект-радиусе есть цель) + scout-patrol (когда целей нет). Реализован в `tickTester` в `src/ai/bot_types.js` — `pickFighterTarget` → `aimAt` + установка movement bits, иначе `pickScoutPatrolTarget` → patrol к ближайшему coin/weaker player/map centre. Без throttle-вызовов (AI_TICK_INTERVAL_MS=500 выдерживается через `tickBotFSM`).
- Не имеет `ownerId` — `unallied`, бьёт всех подряд. Это намеренно: stress-тест должен показать, как wall-система ведёт себя под давлением, а не как союзники держат оборону.
- Спавн через `Game.spawnTesterBots(count)` (mirror `spawnBuilderBots`): каждый — `makePlayer('Player<i>', null)` + `p.bot=true; p.botType='tester'; p.ownerId=null`. Реестр в `this.testerBots` Map для introspection (`tests/stress_bots.js` читает `alive` count).
- Env-driven: `MASSWAR_TESTER_BOTS=N` в `init()` спавнит N tester-ов (default 0, чтобы обычный запуск не менялся). 7-й entry в `BOT_TYPES` (после `scout, fighter, turret, hauler, factory, builder`).

### B. Ghost-wall memory — стена «помнит» свою исходную прочность

- Когда `placeBuilding` создаёт стену (`kind='wall'`), в `game.ghostWalls[]` добавляется запись `{tx, ty, hp, hpMax, owner, builderTier, buildAt, kind:'wall'}`. `hp` / `hpMax` — BigInt-string (как и у самой стены, формат TZ §11.5).
- Ghost **переживает** стену: когда стену убивают (`damageBuilding` → `newHp === 0n` → `removeBuilding`), `game.ghostWalls` остаётся. Только помечается `g.hp = '0'`, `g.destroyedAt = Date.now()`. Починенная стена (`repairBuilding`) зеркалит `g.hp = b.hp` (починка работает на живом здании, ghost уже на это не влияет).
- Ghost **потребляется**, когда на той же клетке появляется новая L1 (любая volumetric) или L2 (любая flat). Per user spec: «if there was a building there, no need to restore» — L2 (spawn/key_flag/conveyor/teleport) считается зданием, значит ghost умирает. Это реализовано в `consumeGhostWallAt(game, tx, ty)` (вызывается внутри `placeBuilding` сразу после успешной валидации ячейки, ДО записи нового ghost).
- Cap `GHOST_WALL_MAX = 128`. FIFO-обрезка: при переполнении выкидываются самые старые записи. 128 хватает, чтобы покрыть ~2× рабочего набора одного builder-бота + буфер для ~3 builder-ов.
- `recordGhostWall` / `consumeGhostWallAt` живут в `src/systems/buildings.js` (а не в `game.js`) — чтобы избежать циклического `require`. Helper'ы экспортированы для прямого использования в тестах.

### C. `placeBuildingRestored` — восстановление стены из ghost

- Новый метод `Game.placeBuildingRestored(player, ghost)`:
  1. Вызывает обычный `placeBuilding(this, player, 'wall', ghost.tx, ghost.ty)`. Проходит полный layer-1 / cost / cap / collision pipeline — если ячейка занята, не хватает res, или cap, метод вернёт `false`.
  2. На успех **перезаписывает** `b.hp = ghost.hp` (BigInt-string). Это и есть восстановление: не свежая стена на 1000, а стена в той прочности, в которой её записал ghost.
  3. Дополнительно патчит `game.ghostWalls` (новая запись для новой стены должна иметь тот же `hp`, не 1000).
  4. Инкрементит `game.stats.wallsGhostRestored` (additive stat).
  5. Эмитит `EV.BUILDING_RESTORE` с полями `id, gridX, gridY, hp, hpMax, by`.

### D. Builder-бот использует ghost walls

- `tickBuilder` (в `src/ai/bot_types.js`) теперь сканирует **параллельно** `game.brokenBricks[]` и `game.ghostWalls[]`. Ghost клетки имеют приоритет, когда расстояние сопоставимо (потому что restore — более «осмысленное» действие, чем построить свежую стену на пустой клетке).
- Skip-кейс: если на клетке уже есть живая стена (`game.volumetricBuildings.some(b => b.kind==='wall' && b.gridX===g.tx && b.gridY===g.ty && !b.destroyedAt)`), ghost пропускается — стена на месте, восстанавливать нечего.
- В close-to-target ветке: если `target.isGhost === true` И `typeof game.placeBuildingRestored === 'function'`, бот вызывает `game.placeBuildingRestored(p, target.ghost)` напрямую (минуя `INPUT.BUILD` + `motion step`, потому что бот не умеет нажимать BUILD-флаг). На успех: `builderBuilding=false`, `builderBuildAt=0`, `builderTarget=null` — бот сразу берёт следующую цель.
- Fallback (если `placeBuildingRestored` нет, например в fake-game тестах) — старое поведение: `buildMode = BUILD.WALL_NEW` + ожидание 4 с.

### E. Стат-счётчики (additive)

- `wallsBuilt` — инкремент в `placeBuilding` для `kind='wall'`. Любая стена (новая или restore) учитывается.
- `wallsDestroyed` — инкремент в `damageBuilding` при `newHp === 0n` для `kind='wall'`.
- `wallsRepaired` — инкремент в `repairBuilding` на успех для `kind='wall'`.
- `wallsGhostRestored` — инкремент в `placeBuildingRestored` на успех. Sub-метрика `wallsBuilt`.
- `buildingsDestroyed` — инкремент в `placeBuilding` при L1-on-L0 (FLAT_DESTROYED path) И в `damageBuilding` при `newHp === 0n` для не-стен. Любой L1 кроме `wall` идёт сюда.
- `buildingsBuilt` — инкремент в `placeBuilding` для L1 не-wall (door/gun/mine/factory/bot_factory). `buildingsRepaired` — то же для `repairBuilding`.
- Все счётчики additive в `game.stats` (existing object), snapshot не меняется.

### F. Wire-формат (additive, PROTOCOL_VERSION остаётся 1)

- `game.ghostWalls[]` — новый top-level key на `SNAPSHOT`. Каждая запись: `{tx, ty, hp, hpMax, owner, builderTier, buildAt, kind}`. Снимок — `this.ghostWalls.slice()` (defensive copy, не shared reference).
- `EV.BUILDING_RESTORE` — новый event. Поля: `{t, id, gridX, gridY, hp, hpMax, by}`. Additive на проводе — pre24 клиенты получают event type, не знают о нём, игнорируют.
- `BOT_TYPE_TESTER = 'tester'` — экспортируется и в server, и в client. `GHOST_WALL_MAX = 128` — экспортируется (для будущих HUD).
- `MAX_PLAYERS = 250` (было 100). Поднято, чтобы stress-тест на 200 tester-ов + 3 builder-а + оператор укладывался в cap с запасом. Cap существует для ограничения per-tick итерации, не wire-формат.

### G. Клиент (additive, никаких breaking changes)

- `public/js/constants.js`: `BOT_TYPE_TESTER`, `GHOST_WALL_MAX`, `EV.BUILDING_RESTORE` экспортированы (mirror сервера).
- `public/js/main.js`: snapshot handler читает `state.ghostWalls = msg.ghostWalls || []` (как и `state.brokenBricks`).
- `public/js/world.js#drawWorld`: после X-маркера для `brokenBricks` рисуется маленький 4×4 px красный квадрат в центре каждой ghost-клетки. Subtle — многочисленные ghost'ы не забивают визуал.
- `public/js/hud.js#drawMinimap`: 1×1 px красная точка на minimap для каждой ghost-клетки. Сразу после buildings section, перед worms.
- `public/js/tank.js` — **никаких изменений**. Tester-боты проходят через дефолтный рендер (random color, normal name, без badge). `tank.js` проверяет только `p.botType === BOT_TYPE_BUILDER`; для 'tester' условие false → дефолт.

### H. Тесты

- **`tests/ghost_walls.js` (новый, 12 кейсов):**
  1. `placeBuilding` wall → ghost появляется в `game.ghostWalls` с корректными `hp` / `hpMax` / `owner` / `builderTier` / `buildAt`.
  2. `damageBuilding` до 0 → wall удалён из `volumetricBuildings`, ghost остаётся с `hp='0'` + `destroyedAt`.
  3. `placeBuilding` wall поверх ghost → ghost заменён (consume + write).
  4. `placeBuilding` L2 (spawn) на клетке с ghost → ghost consumed («if there was a building there»).
  5. `placeBuilding` L1 (gun) на клетке с ghost → ghost consumed.
  6. `repairBuilding` wall → ghost.hp зеркалит новое `b.hp`.
  7. Snapshot содержит `ghostWalls: [...]`.
  8. `getGhostWallAt(tx, ty)` возвращает правильный ghost (или null).
  9. `consumeGhostWallAt` возвращает true если ghost был, false иначе.
  10. `GHOST_WALL_MAX=128` cap: после 130 push'ей остаётся 128, FIFO.
  11. `placeBuildingRestored` happy path: новая стена с `ghost.hp` (например, восстановление на 300/1000).
  12. `placeBuildingRestored` failure (cell-blocked) → false, новая стена не создана.
- **`tests/bot_tester.js` (новый, 6 кейсов):**
  1. `spawnTesterBots(5)` → 5 players с `botType='tester'`, `bot=true`, `ownerId=null`, имя `Player<i>`. `testerBots` Map имеет те же 5.
  2. `tickTester` с target в detection range → bot aims + autoFire (fighter hybrid path).
  3. `tickTester` без targets → patrol fallback (inputFlags movement, no FIRE, no build mode).
  4. `spawnTesterBots(250)` не нарушает `MAX_PLAYERS=250`.
  5. `BOT_TYPES` содержит 'tester' как 7-й entry.
  6. `tickBotFSM` диспатчит 'tester' в `tickTester`.
- **`tests/stress_bots.js` (новый, inspection-only):** 150 tester-ов (env-driven `MASSWAR_TESTER_BOTS`, default 150) + 3 builder-а + ~10 стен + 5 decoy-игроков → 600 ticks (20 с @ 30 Hz) → печатает summary: `tester count at end`, `alive testers`, `tester kills total`, `tester deaths total`, `walls built/destroyed/repaired/restored`, `buildings destroyed`, `ghost walls now`. **Всегда exit 0** — это inspection-тест, не pass/fail. Пользователь читает stdout.

### I. Файлы изменены

- `src/constants.js` — `MAX_PLAYERS=250`, `BOT_TYPE_TESTER`, `GHOST_WALL_MAX`, `TESTER_BOT_DEFAULT_COUNT`, `EV.BUILDING_RESTORE` (+ comments).
- `src/ai/bot_ai.js` — `BOT_TYPES` (7-й entry), `tickBotFSM` switch case 'tester', импорт + реэкспорт `tickTester`.
- `src/ai/bot_types.js` — `tickTester` (hybrid), `tickBuilder` теперь сканирует `game.ghostWalls` параллельно с `brokenBricks` и вызывает `placeBuildingRestored` для ghost-targets.
- `src/game.js` — `this.ghostWalls = []`, `this.testerBots = new Map()` в ctor + init; `spawnTesterBots(count)`; `getGhostWallAt(tx,ty)`; `placeBuildingRestored(player, ghost)`; `ghostWalls:` в `buildSnapshot`; env-driven `MASSWAR_TESTER_BOTS` spawn в конце `init()`.
- `src/systems/buildings.js` — `recordGhostWall` / `consumeGhostWallAt` (вызываются в `placeBuilding` для wall kind и для любой L1/L2 на клетке с ghost), stat-инкременты (`wallsBuilt` / `buildingsBuilt` / `buildingsDestroyed` / `wallsDestroyed` / `wallsRepaired` / `buildingsRepaired`), ghost-mirror в `damageBuilding` (death) и `repairBuilding` (mirror), `consumeGhostWallAt` в FLAT_DESTROYED path.
- `src/bot.js` — обновлён docblock (упоминание 7-го botType).
- `public/js/constants.js` — `BOT_TYPE_TESTER`, `GHOST_WALL_MAX`, `EV.BUILDING_RESTORE` (+ comments).
- `public/js/main.js` — `state.ghostWalls = []` в default state + `state.ghostWalls = msg.ghostWalls || []` в snapshot handler.
- `public/js/world.js` — 4×4 px красный квадрат в центре каждой ghost-клетки (после X-маркера для broken bricks).
- `public/js/hud.js` — 1×1 px красная точка для каждой ghost-клетки в `drawMinimap`.
- `tests/builder_bots.js` — `BOT_TYPES.length` обновлён 6 → 7, добавлены check'и на 'tester' = index 6.
- `tests/bots_v2.js` — `BOT_TYPES.length` обновлён 6 → 7, check на 'tester' в `for-of` цикле.
- `tests/ghost_walls.js` — NEW (12 cases).
- `tests/bot_tester.js` — NEW (6 cases).
- `tests/stress_bots.js` — NEW (inspection-only).
- `run_tests.js` — добавлены 3 новых теста (22 total).

**Замороженные файлы не тронуты:** `server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`. `PROTOCOL_VERSION` остаётся 1.

### J. Index

- v0.3.0-pre24 — bot-tester + ghost-wall memory + stress test runner (этот release)
- v0.3.0-pre23 — client visual fixes (sub-pixel interp, sand mirror, hard islands, follow minimap)
- v0.3.0-pre22 — layer split (flat+volumetric) + repair + factory→L3 + bot_factory hp
- v0.3.0-pre21 — tank upgrade (manual opcode + bot tier cap + branch choice)
- v0.3.0-pre20 — builder bots + broken-brick memory + 6th bot type
- v0.3.0-pre19 — worms in sand only + hittable + HP bar + dune texture
- v0.3.0 — release

---

## v0.3.0-pre23 - 2026-09-06 (Client visual fixes — sub-pixel interpolation, sand mirror, hard islands, follow minimap)

User feedback после v0.3.0-pre22: четыре визуальных бага в
клиенте. Все правки additive, чисто client-side (no wire format
change, no server logic change). PROTOCOL_VERSION остаётся 1.

1. **«танк немного дёргается при движении»** — tank render
   дёргается, потому что snapshot приходит 15 Hz (66.67 ms), а
   render loop — 60 Hz. Между снапшотами позиция FROZEN, танк
   прыгает дискретно.
2. **«убери сетку поверх твёрдой земли, некрасиво»** — «сетка»
   которую видел юзер, на самом деле не сетка: клиентский
   `buildLocalMap` не зеркалил серверный `applySandLayer`,
   поэтому в клиентском map было ~95% tile=0 (saddle brown)
   и ~5% tile=5 (sand). На сервере — 50/50. Юзер видел
   сплошной saddle-brown «океан» и думал что это сетка.
3. **«добавь пару маленьких островков твёрдой земли в
   пустыне»** — в серверной карте sand=5 покрывает ~50%
   ячеек, но в процедурной карте нет «ориентиров» — все
   sand-ячейки одинаковые. Добавляем 2-3 маленьких
   hard-ground island'а (3-5 ячеек в поперечнике) в
   sand-зонах.
4. **«minimap должен двигаться с танком, черви должны быть на
   нём видны»** — старый minimap был фиксированным
   4000×3000 (вся карта) → черви в дальней пустыне не
   отображались (помещались за край, drawMinimapCoord
   clamp'ил их в 0,0). Делаем sliding window 1200×900
   (≈3× viewport) с центром на локальном игроке.

**Sub-pixel interpolation (THE jitter fix):**
- `public/js/main.js`: snapshot handler
  (`net.on('snapshot', …)`) теперь для каждого `p` в
  `msg.players`:
  - Берёт `existing = state.players.get(p.id)` (старый
    current, последний snapshot's value).
  - Если existing есть → `p._prev = { x: existing.x,
    y: existing.y, hp: existing.hp }` (старая позиция
    становится "prev" — anchor для интерполяции).
  - Если existing нет (новый игрок) → `p._prev = { x:
    p.x, y: p.y, hp: p.hp, _initial: true }`. Маркер
    `_initial` говорит интерполятору «prev нет, snap к
    current».
  - В конце проставляет `state.lastSnapshotAt =
    performance.now()`.
- `public/js/main.js`: добавлены два arrow-функции на
  state: `state.getDisplayX(p)` и `state.getDisplayY(p)`.
  Каждая читает `p._prev` + `state.lastSnapshotAt` +
  текущий `performance.now()`, считает `alpha = min(1,
  max(0, dt / SNAPSHOT_MS))` где `SNAPSHOT_MS = 1000/15
  ≈ 66.67` (mirror of `src/constants.js#SNAPSHOT_MS`), и
  возвращает `p._prev.x + (p.x - p._prev.x) * alpha`
  (линейная интерполяция). Безопасно: если `_prev`
  отсутствует или `_initial=true` → возвращает текущий
  `p.x`/`p.y`. Если `state.lastSnapshotAt` ещё не
  выставлен (cold start) → alpha=NaN guard через `|| 0`.
- `public/js/tank.js#drawTanks`: `const sx = p.x -
  camera.x` заменено на
  ```js
  const dx = state.getDisplayX ? state.getDisplayX(p) : p.x;
  const dy = state.getDisplayY ? state.getDisplayY(p) : p.y;
  const sx = dx - camera.x, sy = dy - camera.y;
  ```
  Fallback `state.getDisplayX ? … : p.x` сохраняет файл
  safe для standalone-загрузки (test runner без state).
- `public/js/hud.js#drawMinimap`: та же подстановка для
  маркера локального игрока (и для всех остальных
  игроков — `_prev` у них тоже есть, поэтому тоже
  плавно интерполируются).

**Sand pass mirror (client-side):**
- `public/js/world.js#buildLocalMap` после процедурного
  map'а (и после base border loop'а) добавляет sand pass
  byte-for-byte идентичный серверному
  `src/world.js#applySandLayer`:
  - Свежий LCG, seeded с `(seed * 7919) | 0` (та же
    формула что на сервере — гарантирует тот же
    детерминированный stream).
  - Для каждой ячейки `tiles[i] === 0` с вероятностью
    0.5 конвертирует в `TILE_SAND = 5`.
  - Итерация row-major (i = cy * tilesX + cx) — то же
    что и сервер.
- Результат: клиент теперь видит ~50% sand в in-map зоне,
  точно как сервер. «Сетка» (saddle-brown океан) исчезает.

**Hard-ground islands:**
- Тот же `public/js/world.js#buildLocalMap`, после sand
  pass:
  - Свежий LCG, seeded с `(seed * 31 + 17) | 0`
    (независимый stream — sand distribution не нарушается).
  - 3 попытки размещения island'а (`NUM_ISLANDS = 3`).
  - Каждый island: size = 3 + `Math.floor(rng() * 3)`
    (3, 4 или 5). Carve `for dy in [-floor(size/2),
    floor(size/2)]`, `for dx in [-floor(size/2),
    floor(size/2)]` (даёт 3×3 / 5×5 / 5×5 islands).
  - Centre cell должен быть sand (tries до 40 раз, иначе
    skip).
  - Skip if вне [6, tilesX-6] × [6, tilesY-6] (не у
    границы, чтобы island был виден на фоне sand, не
    прижат к brick border).
- Ориентиры в пустыне — маленькие «оазисы» hard ground'а.

**Follow minimap:**
- `public/js/hud.js#drawMinimap`:
  - Размер окна: `WINDOW_W = 1200, WINDOW_H = 900`
    (≈3× viewport при 0.5× world scale).
  - Центр окна: интерполированная позиция локального
    игрока (использует `state.getDisplayX/Y` чтобы
    двигаться плавно, а не дискретно каждые 67 ms).
  - Clamp'ится чтобы оставаться в пределах 4000×3000
    мира (если танк уехал в угол, окно прижимается к
    границе).
  - `drawMinimapCoord` теперь вычисляет
    `(x - (cx - WINDOW_W/2))` — origin скользит с
    танком.
  - Border стал cyan `rgba(38, 198, 218, 0.4)` (раньше
    yellow `rgba(255, 235, 59, 0.4)` — жёлтый означал
    «край hard-ground зоны», что больше не имеет смысла
    при скользящем окне).
  - 7 секций (bricks / walls / buildings / worms /
    bullets / items / players) остаются те же — работают
    через `drawMinimapCoord` который теперь скользит.
- Черви в дальней пустыне теперь видны — окно
  центрируется на игроке и его sliding range ≈ 600 px
  (половина WINDOW_W) вокруг танка. Worm на расстоянии
  1500 px от танка появится на minimap когда игрок
  проедет ближе.

**`public/js/world.js#drawWorld` — tile=0 рендер:**
- Без изменений: solid saddle brown (`#8B4513`), никакой
  diagonal hatch. Юзер думал что сетка = diagonal hatch,
  но на самом деле это был saddle-brown океан из
  client/server divergence. После sand mirror'а сетки
  больше нет — hard ground рендерится только в
  правильных местах (borders + procedural bricks + base
  interiors + 2-3 маленьких island'а в пустыне).

**Frozen files check (zero diff):**
- `server.js` — byte-identical ✓
- `package.json` — byte-identical ✓
- `package-lock.json` — byte-identical ✓
- `docs/PROTOCOL.md` — byte-identical ✓
- `PROTOCOL_VERSION = 1` — unchanged. Pure client-side
  visual fix; wire format is fully backward-compatible
  (no new opcodes, no new snapshot fields, no new events).

**Tests (new + acceptance):**
- `tests/buildLocalMap.js` (NEW, 4 cases / 8 assertions):
  Uses a CommonJS mirror at
  `public/js/buildLocalMap_cjs.js` (1:1 transcript of the
  pre23 buildLocalMap body — exists so this test can
  `require()` the generator without an ES-module loader).
  1. `buildLocalMap(42)` produces a `tiles` Uint8Array
     of size 125 × 93 = 11625 cells, with 4 corner
     bases.
  2. After sand + islands, at least 2 hard-ground cells
     are "surrounded by sand" (4-neighborhood ≥ 3 sand
     cells, excluding the 4 corner base footprints and
     the map border). Confirms the island pass actually
     placed islands in the sand.
  3. Sand fraction is 40-60% of all in-map cells
     (measured: 45.5% for seed 42).
  4. Two calls to `buildLocalMap(42)` produce
     byte-identical tiles arrays (determinism — catches
     any accidental `Math.random()` leak).
- `run_tests.js` добавлен `tests/buildLocalMap.js` в
  список. **Все 19 test suites green** (18 prior + 1
  new). Test count grew from 18 to 19.

**Tag chain**: v0.3.0-pre22 → **v0.3.0-pre23** (annotated,
on this commit).

---

## v0.3.0-pre22 - 2026-09-06 (Layer split — flat vs volumetric, repair, factory→L3, bot_factory real HP)

Большой рефакторинг по layer-model спецификации. Мир делится на 5 слоёв
(per user spec): L0 — базовая hardness/sand/water (immutable), L1 —
hardness, на которой можно строить (ground), L2 — flat (L2) здания
на L1 (spawn/key_flag/conveyor/teleport), L3 — volumetric (L3)
здания (wall/door/gun/mine/bot_factory + теперь factory), L4 —
mobile (tanks, bots), L5 — ghost (coins). Главное правило:
L1 (volumetric) поверх L2 (flat) **уничтожает flat** — новое
событие `EV.FLAT_DESTROYED`. L0 поверх L1 или L1 поверх L1 —
`cell-blocked`. L0 поверх L0 — тоже reject (только L1 уничтожает
L0, по user spec). Все правки additive; PROTOCOL_VERSION остаётся 1.

**Layer split (L2 / L3 массивы):**
- `src/constants.js`: `BUILDING_LAYER.factory` переехал с L0 на L1
  (теперь destroyable, real HP). Добавлены `FACTORY_HP = '500'` и
  `BOT_FACTORY_HP = '1000'` (был '1' = indestructible).
- `src/game.js`: `Game` конструктор и `init()` теперь создают
  **`flatBuildings[]`** (L2: spawn/key_flag/conveyor/teleport) и
  **`volumetricBuildings[]`** (L3: wall/door/gun/mine/bot_factory/
  factory). `game.buildings[]` (legacy mirror) остаётся как
  concatenation обоих массивов — старые клиенты на v0.3.0-pre22
  получают тот же merged view.
- `src/systems/buildings.js#placeBuilding`: новая логика. Сначала
  проверяется static map (ground/0), затем per-layer overlap:
  - L1 на L0 → удаляем flat(s) + emit `EV.FLAT_DESTROYED` для
    каждого, потом ставим L1.
  - L0 на L1 или L1 на L1 → reject `cell-blocked`.
  - L0 на L0 → reject `cell-blocked` (только L1 уничтожает L0).
- `src/systems/buildings.js#removeBuilding`: снимает building со
  всех трёх массивов (legacy mirror + layer-split). `killPlayer`
  теперь вызывает `removeBuilding` для всех зданий мёртвого игрока.
- `src/systems/buildings.js#buildingsOverlapping`: итерирует оба
  layer-массива (legacy `game.buildings` mirror больше не
  сканируется — иначе double-count).
- `src/systems/buildings.js#bulletsVsBuildings`: итерирует
  `game.volumetricBuildings` (L3 only). L2 (flat) buildings не
  получают урона от пуль (как и раньше).
- `src/systems/buildings.js#collideBuildings`: итерирует
  `volumetricBuildings` (L3 only). L2 — walkable, by definition.
- `src/systems/building_ticks.js`: per-tick loops теперь итерируют
  правильный массив:
  - `tickConveyors` (L2), `tickTeleports` (L2) →
    `game.flatBuildings`.
  - `tickGuns` (L3), `tickMines` (L3), `tickBotFactories` (L3) →
    `game.volumetricBuildings`.

**Real HP for factory + bot_factory:**
- `src/building.js#makeBuilding`: factory теперь
  `hp = hpMax = FACTORY_HP = '500'`, bot_factory — `'1000'`.
  Документировано в docblock модуля.
- `src/systems/combat.js#damageBuilding` ужесточает фильтр —
  только L3 (BUILDING_LAYER === 1) получает урон. Эта проверка
  была и раньше, но теперь factory правильно классифицируется.

**Building repair (1 res = 1 hp):**
- `src/constants.js`: `OP.REPAIR = 15` (новый opcode, additive).
  Wire shape: `{ op: 15, buildingId: <id>, hpDelta: <positive-int> }`.
  `REPAIR_COST_PER_HP = 1` (1 res per 1 hp, та же U → P → T
  cascade что build/fire).
- `src/constants.js`: новые события
  `EV.BUILDING_REPAIR = 'building_repair'` и
  `EV.FLAT_DESTROYED = 'flat_destroyed'`. Additive — pre22 клиенты
  игнорируют новые типы.
- `src/systems/buildings.js#consumeResourcesForRepair`: новый helper,
  consume `totalRes` units из inventory (U → P → T), возвращает
  breakdown `{uranium, plutonium, thorium}` или null на insufficient.
  Аналогичен `consumeResourcesForBuild`, но с breakdown-возвратом.
- `src/systems/buildings.js#repairBuilding`: новая free function.
  Находит building в `volumetricBuildings`, проверяет owner +
  layer + missing hp, клампит hpDelta к missing, вычитает cost,
  применяет healing, emit `EV.BUILDING_REPAIR` с breakdown.
  Reject reasons: `not-found`, `flat-building`, `not-owner`,
  `no-hp-needed`, `insufficient-res`.
- `src/game.js#repairBuilding`: method-form wrapper для
  `game.repairBuilding(player, bId, hpDelta)`. Делегирует в free
  function.
- `src/net.js`: новый `case OP.REPAIR` в message switch. Только
  owner может репэйрить; L2 (flat) — silent reject.

**Snapshot (additive wire format):**
- `src/game.js#buildSnapshot`: добавлены `flatBuildings` и
  `volumetricBuildings` наряду с legacy `buildings` (merged).
  Pre22 клиенты игнорируют новые поля; pre22 серверы не шлют
  их — клиентский `main.js` fallback на `[]` при отсутствии.

**Legacy `walls[]` retired:**
- `src/game.js`: server больше не пишет в `game.walls` для новых
  зданий. Поле остаётся в state для back-compat с v0.1 wire
  clients, но `placeBuilding` (Phase 4a) идёт через layer arrays.
  Тесты проверяют что `game.walls.length === 0` после всех
  pre22 placements.

**Client (`public/js/`):**
- `constants.js`: mirror `OP.REPAIR: 15`,
  `EV.BUILDING_REPAIR`, `EV.FLAT_DESTROYED`, `REPAIR_COST_PER_HP`,
  `FACTORY_HP`, `BOT_FACTORY_HP`.
- `main.js`:
  - State init: `flatBuildings: []`, `volumetricBuildings: []`,
    `hoveredRepairBuildingId: null`.
  - Snapshot handler: принимает новые поля, fallback на `[]`.
    `state.buildings` остаётся как merged mirror.
  - R key (capital R or lowercase r): repair hovered L3 здание.
    Отправляет `{ op: 15, buildingId: <id>, hpDelta: 100 }`.
    Server clamps к missing hp, отвергает на insufficient res.
  - Event hook: console.log для `EV.FLAT_DESTROYED` (флаг
    уничтожен) и `EV.BUILDING_REPAIR` (repaired N hp on X).
- `building.js`: итерирует `state.flatBuildings` + `state.volumetricBuildings`
  + legacy mirror (с дедупликацией по id). Z-order: L2 сначала
  (markers на земле), L3 сверху (volumetric).
- `render.js`: без изменений (всё ещё вызывает `drawBuildings`).

**Tests:**
- `tests/building_layers.js` (NEW, 18 cases / 67 assertions):
  1. L1 (wall) on L0 (spawn) → spawn destroyed, wall placed,
     `EV.FLAT_DESTROYED` emitted with spawn id/kind/by.
  2. L1 (wall) on L0 (key_flag) → same.
  3. L0 (spawn) on L1 (wall) → reject `cell-blocked`, wall stays.
  4. L1 (wall) on L1 (gun) → reject `cell-blocked`, both stay.
  5. L0 (conveyor) on L0 (teleport) → reject (only L1 destroys L0).
  6. `game.flatBuildings` не содержит старый spawn,
     `game.volumetricBuildings` содержит новый wall.
  7. Legacy `game.buildings` mirror пуст от spawn, содержит wall.
  8. `BUILDING_LAYER.factory === 1`, factory в `volumetricBuildings`,
     не в `flatBuildings`.
  9. `bot_factory.hp === '1000'`, `factory.hp === '500'`.
  10. `repairBuilding` с sufficient res → hp restored, cost
      deducted, `EV.BUILDING_REPAIR` emitted с breakdown.
  11. `repairBuilding` с insufficient res → reject, no event.
  12. `repairBuilding` на чужом здании → reject `not-owner`.
  13. `repairBuilding` на full-hp здании → reject `no-hp-needed`.
  14. `repairBuilding` на flat (spawn) → reject `not-found` /
      `flat-building`.
  15. `buildSnapshot()` + `snapshotFlatBuildings` /
      `snapshotVolumetricBuildings` возвращают правильные arrays.
  16. После `killPlayer` все здания мёртвого игрока удалены из
      обоих layer массивов.
  17. `bulletsVsBuildings` damages только `volumetricBuildings`;
      пуля через spawn проходит насквозь, hp spawn не меняется.
  18. Legacy `game.walls` остаётся пустым после всех placements.
- `tests/buildings.js` обновлён: factory теперь L3 (layer=1, hp='500',
  blocks movement) и bot_factory имеет hp='1000'.
- `tests/bots_v2.js` + `tests/upgrade.js` fake games дополнены
  `flatBuildings` + `volumetricBuildings` массивами.
- `run_tests.js` + `run_all_tests.ps1`: добавлен
  `tests/building_layers.js` в список. **Все 18 test suites green**
  (17 prior + 1 new). Test count grew from 17 to 18.

**Frozen files check** (zero diff):
- `server.js` — byte-identical ✓
- `package.json` — byte-identical ✓
- `package-lock.json` — byte-identical ✓
- `docs/PROTOCOL.md` — byte-identical ✓
- `PROTOCOL_VERSION = 1` — unchanged. New opcode 15, new
  `flatBuildings` / `volumetricBuildings` snapshot fields, and
  new `EV.FLAT_DESTROYED` / `EV.BUILDING_REPAIR` events are all
  additive; the wire format is fully backward-compatible.

**Tag chain**: v0.3.0-pre21 → **v0.3.0-pre22** (annotated,
on this refactor commit).

---

## v0.3.0-pre21 - 2026-09-06 (Tank upgrade — manual opcode + bot tier cap + branch choice)

TZ v0.6 §5.2 / §10.3: реализует «прокачку» танка и для игрока, и
для ботов. Боты автоматически прокачиваются scout→light при наборе
10 000 любых ресурсов (случайная ветка); игрок прокачивается
вручную по нажатию `U` (следующий тир) или `B` (сменить ветку
для 3×3 light). Стоимость НЕ вычитается (autonomous decision —
treat as «available capital», same convention as the pre21
pickup-driven auto-upgrade). Все правки additive; PROTOCOL_VERSION
остаётся 1.

**Manual upgrade — new opcode:**
- `src/constants.js`: new `OP.UPGRADE = 14` (client → server, next
  free after PONG=13). Two sub-modes selected via the `kind` field:
  - `{ op: 14, kind: 'tier',   to?: 'light' | 'medium' | 'heavy' }`
    — promote one step up. The server picks the next tier if
    `to` is missing; an explicit `to` that doesn't match the
    next step is rejected (no skipping, no downgrades).
  - `{ op: 14, kind: 'branch', to: 'green' | 'blue' | 'red' }`
    — swap the 3×3 light branch in place. Only valid when
    `player.tier === 'light'`.
  Wire-compatible: old clients ignore the new opcode, old
  servers reject unknown opcodes. PROTOCOL_VERSION stays 1.
- `src/net.js`: new `case OP.UPGRADE` in the message switch.
  Delegates to `Game.tryManualUpgrade(player, kind, to)`.
- `src/game.js#tryManualUpgrade` (NEW): server-authoritative tier
  promotion + branch swap. Cost is checked against the player's
  total inventory but NOT deducted (matches `tryAutoUpgrade`
  convention). Re-snaps the player to a valid grid cell on
  success (a 2×2 scout on a tile that a 5×5 heavy footprint
  doesn't fit on needs a re-snap). Emits `EV.UPGRADE` with
  `kind: 'manual'` for tier upgrades and `kind: 'branch'`
  for branch swaps.

**Bot tier cap (TZ §5.2):**
- `src/constants.js`: new `BOT_MAX_TIER = 'light'`. Bots can
  never reach medium or heavy (4×4 or 5×5) — they auto-upgrade
  once on 10 000 of any resource, then stop.
- `src/player.js#tryAutoUpgrade`: signature extended to
  `tryAutoUpgrade(player, emitFn, opts)` where `opts.botCap`
  is the optional tier-name cap and `opts.branch` is the
  optional explicit branch (overrides the random pick for
  scout→light). Backwards-compatible: callers that omit
  `opts` keep the original behaviour.
- `src/systems/items.js#tickPickups`: passes
  `{ botCap: player.bot ? BOT_MAX_TIER : null }` to
  `tryAutoUpgrade` on every pickup. The `safety=4` loop in
  the pickup path is unchanged — a single pickup can still
  bump the player across multiple tiers (the cap stops
  bots at light; humans cascade through all 4).

**Bot-factory inherits owner tier (v0.3.0-pre21 — was a 2×2
scout-only path):**
- `src/systems/building_ticks.js#tickBotFactories`: AFTER the
  `bot.bot = true; bot.ownerId = owner.id; bot.botType = 'factory'`
  setup, sets `bot.tier = owner.tier` and re-derives
  `bot.size / maxHp / hp` from `TANK_TIERS[bot.tier]`. For
  light owners, also propagates `bot.branch = owner.branch`.
  A heavy player's bot-factory now spawns 5×5 heavy bots,
  not scouts. Bots in the existing factory-bot tests that
  assume scout (2×2) keep working because the default
  Game.init owner is scout (no spec'd player is at medium/
  heavy in test setup).

**Client (`public/js/`):**
- `constants.js`: mirror of `OP.UPGRADE: 14` and
  `BOT_MAX_TIER: 'light'`. New `TIER_BADGE = { scout: 'S',
  light: 'L', medium: 'M', heavy: 'H' }` for the renderer.
- `main.js`: new `keydown` handler — `U` sends
  `{ op: 14, kind: 'tier' }` (server picks the next tier),
  `B` cycles the branch (only for 3×3 light) and sends
  `{ op: 14, kind: 'branch', to: <next> }`. Cycle order:
  green → blue → red → green. Both keys are no-ops for
  dead players; `B` is a no-op for non-light tiers.
- `tank.js`:
  - **Tier badge (S/L/M/H)** drawn on the LEFT side of the
    turret base (small dark circle, white letter) for ALL
    tanks (not just builders). Sizes off the tank radius
    so 2×2 scouts get a 6 px badge, 5×5 heavies a 14 px
    badge. The "B" builder-badge moves to the RIGHT side
    of the base so both are visible at the same time.
  - **Branch color on turret base** (3×3 light only):
    `BRANCH_COLORS[p.branch]` now tints the turret cap
    in addition to the body fill. Secondary visual cue —
    even with cover, the player can tell a blue sniper
    from a red assault tank.
- `hud.js` + `index.html`:
  - New `<div id="upgrade-status">` block in the HUD
    column. `hud.js#update` writes the next-tier cost
    and current branch every frame. Format:
    `Next: L (10k res) ✓` (with a green check when the
    player has enough resources to cross the threshold)
    or `Max tier` for heavy / `Max tier (bot)` for a bot
    at `BOT_MAX_TIER`. For light tier, appends
    `Branch: 🟢 green [B]`.
  - Login controls list updated with the new hotkeys.

**Tests (new + acceptance):**
- `tests/upgrade.js` (NEW, 13 cases / 39 assertions):
  1. `tryAutoUpgrade` with `botCap: 'light'` on a bot
     promotes scout→light and STOPS (does not cascade
     to medium even with 100 k resources).
  2. `tryAutoUpgrade` with `botCap: null` on a player
     cascades scout→light→medium in two calls.
  3. `tryAutoUpgrade` with explicit `branch: 'red'`
     sets `player.branch === 'red'`.
  4. `tryAutoUpgrade` without `branch` → `player.branch`
     is in `['green', 'blue', 'red']` (random pick).
  5. `tryManualUpgrade` kind='tier' to='light' with
     50 k res → promotes, emits `EV.UPGRADE` with
     `kind: 'manual'`, branch is one of the 3.
  6. `tryManualUpgrade` with 5 k res → returns null
     (insufficient), player stays scout.
  7. `tryManualUpgrade` for a heavy player → null.
  8. `tryManualUpgrade` for a bot at light (cap) → null.
  9. `tryManualUpgrade` kind='branch' to='red' on a
     light tank → sets `player.branch === 'red'`,
     emits `EV.UPGRADE` with `kind: 'branch'`.
  10. `tryManualUpgrade` kind='branch' on a scout
      → null (not light).
  11. `tryManualUpgrade` kind='branch' to='orange'
      → null (invalid branch).
  12. Bot-factory-spawned bot inherits `owner.tier` —
      a heavy player's factory produces heavy bots.
  13. Bot-factory-spawned bot's `bot.size` matches
      `TANK_TIERS[bot.tier].size` (5 for heavy).
- `run_tests.js`: added `tests/upgrade.js` to the 17-suite
  list. **All 17 test suites green** (16 prior + 1 new).
  Test count grew from 16 to 17.

**Frozen files check** (zero diff):
- `server.js` — byte-identical ✓
- `package.json` — byte-identical ✓
- `package-lock.json` — byte-identical ✓
- `docs/PROTOCOL.md` — byte-identical ✓
- `PROTOCOL_VERSION = 1` — unchanged. New opcode 14 is
  additive; the wire format is fully backward-compatible
  (old clients ignore unknown opcodes, they just won't
  send it).

**Tag chain**: v0.3.0-pre20 → **v0.3.0-pre21** (annotated,
on this fix commit).

---

## v0.3.0-pre19 - 2026-09-06 (Worms only in desert, hittable, HP bar, sand dunes)

User feedback after v0.3.0-pre18: four issues with the worm
zone and the desert decoration.

1. **«черви в пустыне должны быть, не на твёрдой земле»** —
   worms spawn only in the OOB desert (the sand plane outside
   the 125×93 hard-ground zone). The in-map sand pool is
   reserved for tank play.
2. **«им хп бар нужен»** — worms now render a thin colour-coded
   HP bar above the head (green ≥ 0.5, yellow ≥ 0.25, red < 0.25).
3. **«сделай чтобы их можно было убивать»** — drops the pre8
   "IMMORTAL" autonomous decision. Worms are now regular killable
   mobs (500 HP, regular Number). Bullet damage → kill at hp <= 0
   → 5 000-coin pile + `EV.WORM_DEATH` event + stats.kills bump
   (only if the killing bullet's owner is a real player id in
   `game.players`; shape bullets `b.owner === -1` don't count).
4. **«укрась пустыню, дюны или что-то, повторяющуюся текстуру
   чтобы было видно движение танка»** — sand tile 5 now renders
   diagonal dune ripples + sand-grain dots tied to WORLD
   coordinates (deterministic per-tile seed), so the pattern
   stays glued to the world and the tank's motion reads as the
   tank travelling over the dunes. Sand-tan background fill
   covers the entire viewport (OOB + in-map sand) before the
   tile loop.

**Worm changes (server):**
- `src/constants.js`:
  - `WORM_HP = 500` (was `100000` — regular Number, not BigInt;
    a single mobile entity, the design budget stays small).
  - New `WORM_HIT_RADIUS_PX = WORM_SIZE_CELLS * TILE * 0.55`
    (≈ 70.4 px) — bullet-vs-worm collision radius, mirrors the
    client's head visual radius.
  - New `WORM_DEATH_DROP = 5000` — coin pile dropped on worm
    death (half the 30 000 active-worm 5-min cycle).
  - New `EV.WORM_DAMAGE = 'worm_damage'` — bullet hit a worm
    (per-hit event, drives the client's HP-bar flash).
  - New `EV.WORM_DEATH = 'worm_death'` — worm was killed
    (separate from the existing `EV.WORM_KILL` which is
    "worm killed a tank"). Both events are wire-compatible
    add-ons; pre19 clients ignore the new types.
- `src/world.js#pickRandomSandCell`: new `outsideOnly = false`
  parameter. When `true`, skip the in-map sand pool step
  entirely and go straight to the OOB angle/distance fallback.
  The 2-arg signature (map, size) is preserved for backward
  compatibility.
- `src/worm.js`:
  - Docblock rewritten: pre8 "IMMORTAL" header replaced with
    pre19 "HITTABLE" header explaining the new behaviour,
    drop-on-death rule, and the Number-vs-BigInt rationale.
  - `WormManager.spawn` now passes `outsideOnly: true` to
    `pickRandomSandCell` — worms spawn only in the OOB desert.
  - New `WormManager.killWorm(game, w, killerId)`: removes
    the worm from `this.worms` (idempotent), drops a
    `WORM_DEATH_DROP` coin pile at the worm's position, emits
    `EV.WORM_DEATH` with `wormId + killerId`, and bumps
    `game.stats.kills` only if `killerId` is a real player id
    in `game.players`.
- `src/systems/combat.js`:
  - New `bulletsVsWorms(game)` function, mirrors the
    `bulletsVsPlayers` structure (one bullet hits one worm
    per tick, `break` on first hit). Iterates bullets
    backwards, intersect with each worm via the head's
    visual radius, hit on `dx*dx + dy*dy < r*r`. Pierce
    still applies: `b.hp--` and splice on `b.hp <= 0`
    (BULLET_HP_DEFAULT=1 → scout bullets stop on first
    worm contact). For damage: `worm.hp -= b.dmg` (ammo
    multiplier is already on `b.dmg` — thorium 10× one-shots
    any worm). Emits `EV.WORM_DAMAGE` per hit. If
    `worm.hp <= 0` after damage, delegates to
    `WormManager.killWorm`. Exported alongside the existing
    combat helpers.
- `src/game.js#tick`: imports `bulletsVsWorms` and calls it
  right after `bulletsVsPlayers` in the combat step. Order
  matters: a bullet that hits a player on the same tick
  doesn't double-hit a worm behind them. The worm AI tick
  comment was updated to note that bullets are now
  bullet-vs-worms-active and no longer bullet-immune.

**Client changes:**
- `public/js/constants.js`:
  - New `EV.WORM_DAMAGE` and `EV.WORM_DEATH` (mirror of
    server, used by future event-fx code).
  - New `WORM_HP = 500`, `WORM_SIZE_CELLS = 4`,
    `WORM_RADIUS_PX = (WORM_SIZE_CELLS * TILE) / 2`
    (server-authoritative; client uses these only for the
    HP-bar ratio + head size).
- `public/js/worm.js#drawOneWorm`:
  - Imports `WORM_HP` from `./constants.js`.
  - New HP bar: `width = headR * 2.4`, `height = 4 px` in
    world space, positioned centered horizontally on the
    head, vertically `sy - headR * 1.6` (above the head).
    Background: `rgba(0,0,0,0.5)`. Fill: `green (#66bb6a)
    ratio >= 0.5`, `yellow (#fdd835) ratio >= 0.25`,
    `red (#ef5350) ratio < 0.25`. At full HP (ratio === 1)
    only the dark frame is drawn — the green fill would
    just hide the brown head. Bar goes LAST (on top of
    head/body/eye/shadow/cooldown-ring).
- `public/js/world.js#drawWorld`:
  - Background fill BEFORE the main tile loop:
    `ctx.fillStyle = '#d2b48c'; ctx.fillRect(0, 0, camera.viewW, camera.viewH);`
    — covers the OOB region with sand tan. The main
    renderer also pre-fills the screen with the same hex
    (in public/js/render.js#draw, outside the worldScale
    block) so the entire viewport is sand at 0.5× zoom.
    The fill here is a defense-in-depth that keeps
    drawWorld consistent when called standalone.
  - Tile-5 branch: 3 diagonal ripple lines + 3 sand-grain
    dots, tied to WORLD coordinates (`tx * TILE` /
    `ty * TILE` — not the camera-shifted `sx`/`sy` — so
    the lines stay glued to the world and the tank's
    motion reads as the tank travelling over the dunes).
    Deterministic per-tile seed `(tx * 31 + ty * 17) & 0xff`
    so the pattern is stable across redraws. Ripple stroke
    `rgba(150, 100, 50, 0.18) 1px`; grain dots
    `rgba(120, 80, 40, 0.30) 1x1`.

**Tests (rewritten):**
- `tests/worms.js`: 15 cases / 19 assertions (was 14 / 17).
  - Case 13 rewritten: was "bullet immunity" (pre8
    autonomous decision), now "bullet damage (pre19
    hittable)". Three sub-cases:
    - 13a: one scout bullet (~40 dmg) on a 500-HP worm
      reduces `w.hp` below `WORM_HP` but doesn't kill.
      Worm stays in the map.
    - 13b: 8 heavy bullets (~70 dmg each = 560 total) on
      a 500-HP worm kill it. Verifies `g.worms.worms.size === 0`,
      the WORM_DEATH event is emitted with the killing
      player id, `game.stats.kills` is bumped by 1, and a
      5000-coin pile is dropped.
    - 13c: shape bullet (`b.owner === -1`) kills the worm
      but does NOT increment `game.stats.kills`.
  - Case 14 unchanged structurally; the test name
    `snap-worm-hp-100k` was renamed to `snap-worm-hp-max`
    (the new WORM_HP value is 500, the assertion is just
    `w0.hp === WORM_HP` which still passes).
  - Case 15 NEW: "spawn outsideOnly (OOB desert)".
    Verifies ALL spawned worms are outside the
    `[0, TILES_X) × [0, TILES_Y)` hard-ground zone, both
    for 3-worm and 10-worm spawns.
- All other 10 unit suites (`grid`, `branches`, `tiers`,
  `combat`, `world_bounds`, `buildings`, `doors`, `walls`,
  `motion_smoke`, plus the rewritten `worms`) still green.

**Frozen files check** (zero diff):
- `server.js`, `package.json`, `package-lock.json`,
  `docs/PROTOCOL.md`. `PROTOCOL_VERSION=1`, opcodes
  1–13, port 8080. The two new event types
  (`EV.WORM_DAMAGE`, `EV.WORM_DEATH`) are additive — old
  clients see the new event types and ignore them; the
  snapshot's existing `worms[].hp` field already carried
  enough info to render the HP bar without server-side
  changes (the new `WORM_HP = 500` is the only HP-related
  wire change, and that's a constant the client mirrors).

**Tag chain**: v0.3.0-pre17 → **v0.3.0-pre19** (annotated,
on this fix commit). pre18 was a single-file muzzle-flash
fix with no tag.

## v0.3.0-pre17 - 2026-09-06 (Unify ammo with inventory: U/P/T = ammo)

User feedback after v0.3.0-pre16: the resources (U/P/T) the
player collects on the map are tracked SEPARATELY from the
ammo count. «это одно и то же должно быть» — they should be
the same thing. The pre16 ammo system was a parallel counter
with no pickup source: ammo only decreased (by firing), never
increased. The user's mental model is "I have U/P/T ammo;
pick up more, spend it by firing."

**Fix: AMMO_TYPES are now the resource names directly.**
- `uranium`  = green  (cheap, 3× fire rate, 1× range, 1× dmg)
- `plutonium` = blue   (long range: 2×)
- `thorium`  = red    (heavy: 10× dmg, 3× range, 0.1× fire rate)
- `black` (free fallback when all 3 are empty)

The player's `p.inventory.{uranium,plutonium,thorium}` IS the
ammo source — the separate `p.ammo` field is GONE. Coin
pickups (which call `addToInventory`) directly refill ammo.
Firing deducts from the selected type's inventory count. The
wire format carries `me.inventory` (already there) and
`me.ammoType` (the current selection); no separate `ammo`
field on the snapshot.

**Server (src/):**
- `src/constants.js`: `AMMO_TYPES = ['uranium','plutonium','thorium']`;
  `AMMO_STATS` keys renamed; per-type color/radius embedded
  in stats; `AMMO_INITIAL_INVENTORY = { uranium: 200,
  plutonium: 30, thorium: 1 }`; `AMMO_DEFAULT_TYPE = 'uranium'`.
  Removed redundant `AMMO_BULLET_COLORS` / `AMMO_BULLET_RADIUS`
  exports (now in `AMMO_STATS`).
- `src/player.js#makePlayer`: `inventory` initialised from
  `AMMO_INITIAL_INVENTORY` (was 0/0/0 — tanks now spawn with
  bullets loaded). Removed `p.ammo` field.
- `src/bullet.js#makeBullet`: reads `AMMO_STATS[ammoType].color`
  and `.radius`; falls back to `owner.color` / `BULLET_RADIUS`
  for legacy shape bullets.
- `src/game.js#tryFire`: reads from `p.inventory` (was `p.ammo`).
- `src/game.js#resolveAmmoType`: reads from `p.inventory`.
- `src/game.js#applyInput`: validates `ammoType` in the new
  vocabulary (uranium/plutonium/thorium/black).
- `src/game.js#buildSnapshot`: no separate `ammo` field; the
  inventory is already serialised as `inventory`.

**Client (public/js/):**
- `public/js/constants.js`: mirror of server `AMMO_TYPES` /
  `AMMO_STATS`.
- `public/js/bullet.js`: ammo-type inner-core colour keys
  renamed (thorium/plutonium/uranium/black).
- `public/js/hud.js`: reads `me.inventory.{uranium,plutonium,thorium}`
  for the ammo panel counts.
- `public/js/input.js`: `setAmmoType` accepts
  {uranium,plutonium,thorium}; hotkeys G/H/J map to
  uranium/plutonium/thorium (mnemonic preserved: G=green=uranium,
  H=blue=plutonium, J=red=thorium).
- `public/index.html`: ammo buttons `data-ammo="uranium/plutonium/thorium"`,
  ids renamed to `ammo-uranium / ammo-plutonium / ammo-thorium`.
- `public/style.css`: `.ammo-dot-{uranium,plutonium,thorium}` renamed.
- `public/js/main.js`: snapshot sync (`input.ammoType = me.ammoType`)
  — unchanged in spirit, now over the new vocabulary.

**Tests (updated):**
- `tests/tiers.js`: case 4/5/6/7/8/9 now zero out the initial
  inventory before setting test values, since `makePlayer`
  seeds it with `AMMO_INITIAL_INVENTORY` (200/30/1) under
  v0.3.0-pre17. The pre-existing test values (9999/10000,
  99999/100000, etc.) assume a clean slate; without zeroing,
  the initial ammo pushes totals above the cost thresholds
  and the tests trigger false upgrades.
- `tests/ammo_smoke.js`: rewritten for the unified vocabulary.
  Asserts `me.inventory.uranium/plutonium/thorium` (was
  `me.ammo.green/blue/red`), checks `me.ammoType in
  ['uranium','plutonium','thorium','black']`, and verifies
  `me.ammo === undefined` (the old separate `ammo` field is
  gone — pre17 unification). All 16 assertions pass.

**Frozen files check** (zero diff):
- `server.js`, `package.json`, `package-lock.json`,
  `docs/PROTOCOL.md`. `PROTOCOL_VERSION=1`, opcodes 1-13, port
  8080. The wire format is backward-compatible: old clients
  that read `me.ammo` (pre15) just see undefined and treat it
  as empty; they fall back to `me.inventory` via the
  fallback path in `hud.js`. New clients read `me.inventory`
  directly. No new opcodes, no `PROTOCOL_VERSION` bump.

**Tag chain**: v0.3.0-pre16 → **v0.3.0-pre17** (annotated,
on this fix commit).

## Index (по убыванию версии)

> Полные записи — только для последних 5 релизов ниже. Старые — одной строкой. Детали по коммитам: `git log --oneline`.

- **v0.3.0-pre21** (2026-09-06) — Tank upgrade — manual opcode + bot tier cap + branch choice — _New `OP.UPGRADE = 14` (client → server) with two sub-modes: `kind: 'tier'` (one step up, server picks `to`) and `kind: 'branch'` (swap 3×3 light branch in place). New `BOT_MAX_TIER = 'light'` (TZ §5.2) — bots auto-upgrade once on 10 000 res, then STOP. `tryAutoUpgrade(player, emitFn, opts)` extended with `opts.botCap` + `opts.branch`; backwards-compatible. `tryManualUpgrade` (NEW) on Game: tier (with bot cap + cost check) and branch (light-only). `tickPickups` passes `botCap: BOT_MAX_TIER` for bots. `tickBotFactories` inherits `owner.tier` (and `owner.branch` for light). Hotkeys: U=upgrade tier, B=cycle branch. Client: tier badge (S/L/M/H) on turret base, branch color on turret cap, new `<div id="upgrade-status">` showing `Next: L (10k res)` / `Max tier` / branch. New `tests/upgrade.js` (13 cases / 39 assertions). Frozen files: zero diff. PROTOCOL_VERSION=1. 11 files changed, +446/-28._
- **v0.3.0-pre20** (2026-09-06) — Builder bots + broken-brick memory + 6th bot type — _New 6th bot type ('builder'): orange tank, 300 HP, 90 px/s, rushes to any cell in `game.brokenBricks[]` and sets `buildMode = BUILD.WALL_NEW` so the next BUILD-flagged input frame rebuilds the wall. 3 spawned at game init; 60 s respawn cooldown. New `game.brokenBricks[]` (server-side, ≤ 64 cells, 30 min retention) + `EV.BROKEN_BRICK` event + additive `tx/ty` on `EV.DAMAGE`. New `onBrokenBrick` helper trims to cap; `_ageBrokenBricks` sweeps every 60 s. Builder tick: combat gate within 2× detect radius (autoFire=true), closest-cell target pick, build attempt for 4 s, then move on. Client: builder bots render in #FFA726 with a "B" badge on the turret base; broken-brick cells get a small red X marker. New `tests/builder_bots.js` (35 assertions across 9 cases). Frozen files: zero diff. PROTOCOL_VERSION=1. 11 files changed, +494/-12._
- **v0.3.0-pre19** (2026-09-06) — Worms only in desert, hittable, HP bar, sand dunes — _User feedback «червей в пустыню / им хп бар / сделать чтобы убивать / дюны или повторяющуюся текстуру». `WORM_HP = 500` (was 100000); new `WORM_HIT_RADIUS_PX`, `WORM_DEATH_DROP = 5000`; new `EV.WORM_DAMAGE` + `EV.WORM_DEATH`; new `bulletsVsWorms(game)` function; `pickRandomSandCell(map, size, outsideOnly)` with `outsideOnly=true` skips in-map pool; `WormManager.killWorm` helper; `WormManager.spawn` always passes `outsideOnly: true`. Client: HP bar above worm head (green/yellow/red by ratio); sand-tan background fill before tile loop; 3 dune ripples + 3 sand-grain dots per tile-5 cell in world coords. `tests/worms.js`: case 13 rewritten (3 sub-cases — scout partial, 8-heavy-kill, shape-no-stats); case 15 added (spawn OOB). Frozen files: zero diff. 10 files changed, +326/-156._
- **v0.3.0-pre17** (2026-09-06) — Unify ammo with inventory: U/P/T = ammo — _Fix for «ресурсы что я собираю по карте... это одно и то же». AMMO_TYPES renamed to ['uranium','plutonium','thorium']; separate `p.ammo` field REMOVED; inventory is now the ammo source. Coin pickups refill ammo directly (addToInventory). `p.inventory` starts with `AMMO_INITIAL_INVENTORY = {uranium:200, plutonium:30, thorium:1}`. Wire format drops the `ammo` field; `inventory` + `ammoType` are the source of truth. Hotkeys G/H/J still map (G=uranium=green, H=plutonium=blue, J=thorium=red). 13 files changed, +245/-223._
- **v0.3.0-pre10c** (2026-09-04) — Phase 10c: multi-shard stress test 100 split, default N=60 — _Closes the Phase 10c deliverable from `IMPLEMENTATION_PLAN.md`: "Multi-shard stress_
- **v0.3.0-pre12** (2026-09-05) — Base walls passable: «выехать с базы» — _User-feedback after v0.3.0-pre11: «базовая локация есть флаг стены аокруг этой локации должны быть дверями котрые открыты для игрока который наедете на флаг». T…_
- **v0.3.0-pre11** (2026-09-04) — UX hotfix: bullet range, muzzle position, wall damage cracks, bullet-wall impact feedback — _Live-browser user feedback after Phase 10b release. Four visual/feedback bugs that made_
- **v0.3.0-pre10b** (2026-09-04) — Phase 10b: Player migration + per-island seed + WHATWG URL API, TZ v0.6 §11.7 — _**Per-island seed wiring** (additive, no behavior change on `main`). The_
- **v0.3.0-pre10** (2026-09-04) — Phase 10a: Sharding foundation — multi-island routing on a single port 8080, TZ v0.6 §11.7 — _**Multi-island routing on a single port 8080** (TZ v0.6 §11.7, additive). One `server.js`, one port, but inside the process a `Map<islandId, Island>` orchestrat…_
- **v0.3.0-pre9** (2026-09-04) — Phase 9: Combat tuning — sand speed penalty + sand DOT per tier, TZ v0.6 §8.1 — _**Sand speed penalty per tier** (TZ v0.6 §8.1, additive): standing on a sand cell now applies a per-tier speed multiplier. New `SAND_SPEED_MULT = { scout: 1.0,…_
- **v0.3.0-pre8** (2026-09-04) — Phase 8: Worms — Dune-style sand predators, 2-5 per island, 30 000 coin drop / 5 min — _**2-5 worms per island** (TZ v0.6 §9): spawned once at `Game.init()` on random sand cells, rejection-sampled with building + tank footprint exclusion. Default c…_
- **v0.3.0-pre7** (2026-09-04) — Phase 7: Bots v2 — 5 types with FSM + A* pathfinding — _**5 bot types wired (TZ v0.6 §9.2)**: `scout` (2×2, patrol + collect + flee), `fighter` (3×3, A* path to nearest enemy, fire at 6 cells), `turret` (2×2, station…_
- **v0.3.0-pre6.3** (2026-09-04) — Hotfix: player walls now block motion + visual door passability indicator — _**Symptom**: юзер сказал «после наезда на клетку с флагом стены ... прозрачные. у них меняется рамка на зелёную и танк может проехать. но не стрелять сквозь сте…_
- **v0.3.0-pre6.2** (2026-09-04) — Hotfix: tank should glide smoothly, not snap cell-by-cell — _**Symptom**: in the live browser, holding WASD moved the tank in 1-cell jumps every ~230 ms — the Phase 1 grid-snapped motion model. User: «танк должен двигатьс…_
- **v0.3.0-pre6.1** (2026-09-04) — Hotfix: missing client export broke the page — _**Symptom**: opening `http://127.0.0.1:8080/` in the browser showed a blank canvas / no login screen. JS console: `SyntaxError: The requested module './constant…_
- **v0.3.0-pre6** (2026-09-04) — Phase 6: Death & respawn — _**30s fixed respawn timer** — `killPlayer` stamps `p.respawnAt = Date.now() + RESPAWN_DELAY_MS` (was 2500 ms ad-hoc in Phase 2). The 30 Hz tick in `Game.tick` a…_
- **v0.3.0-pre5** (2026-09-03) — Phase 5: Key-Flag + door passability — _**TZ v0.6 §6.1.1 / §6.2 semantics** — each player may build a single 3×3 key_flag. When a tank's N×N footprint overlaps a foreign key_flag, that flag's owner is…_
- **v0.3.0-pre4b** (2026-09-03) — Phase 4b: 5 tick-driven buildings — _**Conveyor** - 1x1 layer-0 building, 50 res, +4 cells/sec impulse to any player whose center cell sits on the conveyor's cell. Direction is stored on the buildi…_
- ## v0.3.0-pre3 — 2026-09-03 (Phase 3: 4 tank tiers + 3 color branches)
- ## v0.3.0-pre1 — 2026-09-03 (Phase 1: grid-based movement)
- ## v0.3.0-pre0 — 2026-09-03 (Phase 0: pre-flight)
- **v0.6.0** (2026-09-02) — TZ v0.6: все 10 §14 Q резолвлены, автономный режим — _Все 5 оставшихся открытых вопросов TZ v0.5 §14 резолвлены автономно на основе design heuristics. Помечены **[АВТОНОМНО]** в TZ. Юзер может отменить любую при во…_
- **v0.5.0** (2026-09-02) — TZ v0.5: Battle City × Diep.io × Dune sandbox — _**`docs/TZ.md` v0.5** — comprehensive technical specification, 37KB / 620 lines / 17 sections. Combines:_
- **v0.2.2** (2026-09-02) — dumb tank AI / bots — _**Dumb tank AI** — server-side bot players driven by `src/bot.js`. Each_
- ## v0.2.1 — 2026-09-02 (tank vs static terrain collision)
- ## v0.2.0 — 2026-09-02 (Polish + diep.io core port)
- ## v0.1.0 — 2026-09-01 (initial)
- ## v0.1.1 — 2026-09-01 (post-v0.1.0 patches)
- ## v0.1.2 — 2026-09-02 (auto-fire toggle)
- ## v0.1.3 — 2026-09-02 (recoil & knockback)
- ## v0.1.4 — 2026-09-02 (green shapes)

---

## Последние релизы (полные записи)

## v0.3.0-pre21 - 2026-09-06 (Tank upgrade — manual opcode + bot tier cap + branch choice)

TZ v0.6 §5.2 / §10.3: реализует «прокачку» танка и для игрока, и
для ботов. Боты автоматически прокачиваются scout→light при наборе
10 000 любых ресурсов (случайная ветка); игрок прокачивается
вручную по нажатию `U` (следующий тир) или `B` (сменить ветку
для 3×3 light). Стоимость НЕ вычитается (autonomous decision —
treat as «available capital», same convention as the pre21
pickup-driven auto-upgrade). Все правки additive; PROTOCOL_VERSION
остаётся 1.

**Manual upgrade — new opcode:**
- `src/constants.js`: new `OP.UPGRADE = 14` (client → server, next
  free after PONG=13). Two sub-modes selected via the `kind` field:
  - `{ op: 14, kind: 'tier',   to?: 'light' | 'medium' | 'heavy' }`
    — promote one step up. The server picks the next tier if
    `to` is missing; an explicit `to` that doesn't match the
    next step is rejected (no skipping, no downgrades).
  - `{ op: 14, kind: 'branch', to: 'green' | 'blue' | 'red' }`
    — swap the 3×3 light branch in place. Only valid when
    `player.tier === 'light'`.
  Wire-compatible: old clients ignore the new opcode, old
  servers reject unknown opcodes. PROTOCOL_VERSION stays 1.
- `src/net.js`: new `case OP.UPGRADE` in the message switch.
  Delegates to `Game.tryManualUpgrade(player, kind, to)`.
- `src/game.js#tryManualUpgrade` (NEW): server-authoritative tier
  promotion + branch swap. Cost is checked against the player's
  total inventory but NOT deducted (matches `tryAutoUpgrade`
  convention). Re-snaps the player to a valid grid cell on
  success (a 2×2 scout on a tile that a 5×5 heavy footprint
  doesn't fit on needs a re-snap). Emits `EV.UPGRADE` with
  `kind: 'manual'` for tier upgrades and `kind: 'branch'`
  for branch swaps.

**Bot tier cap (TZ §5.2):**
- `src/constants.js`: new `BOT_MAX_TIER = 'light'`. Bots can
  never reach medium or heavy (4×4 or 5×5) — they auto-upgrade
  once on 10 000 of any resource, then stop.
- `src/player.js#tryAutoUpgrade`: signature extended to
  `tryAutoUpgrade(player, emitFn, opts)` where `opts.botCap`
  is the optional tier-name cap and `opts.branch` is the
  optional explicit branch (overrides the random pick for
  scout→light). Backwards-compatible: callers that omit
  `opts` keep the original behaviour.
- `src/systems/items.js#tickPickups`: passes
  `{ botCap: player.bot ? BOT_MAX_TIER : null }` to
  `tryAutoUpgrade` on every pickup. The `safety=4` loop in
  the pickup path is unchanged — a single pickup can still
  bump the player across multiple tiers (the cap stops
  bots at light; humans cascade through all 4).

**Bot-factory inherits owner tier (v0.3.0-pre21 — was a 2×2
scout-only path):**
- `src/systems/building_ticks.js#tickBotFactories`: AFTER the
  `bot.bot = true; bot.ownerId = owner.id; bot.botType = 'factory'`
  setup, sets `bot.tier = owner.tier` and re-derives
  `bot.size / maxHp / hp` from `TANK_TIERS[bot.tier]`. For
  light owners, also propagates `bot.branch = owner.branch`.
  A heavy player's bot-factory now spawns 5×5 heavy bots,
  not scouts. Bots in the existing factory-bot tests that
  assume scout (2×2) keep working because the default
  Game.init owner is scout (no spec'd player is at medium/
  heavy in test setup).

**Client (`public/js/`):**
- `constants.js`: mirror of `OP.UPGRADE: 14` and
  `BOT_MAX_TIER: 'light'`. New `TIER_BADGE = { scout: 'S',
  light: 'L', medium: 'M', heavy: 'H' }` for the renderer.
- `main.js`: new `keydown` handler — `U` sends
  `{ op: 14, kind: 'tier' }` (server picks the next tier),
  `B` cycles the branch (only for 3×3 light) and sends
  `{ op: 14, kind: 'branch', to: <next> }`. Cycle order:
  green → blue → red → green. Both keys are no-ops for
  dead players; `B` is a no-op for non-light tiers.
- `tank.js`:
  - **Tier badge (S/L/M/H)** drawn on the LEFT side of the
    turret base (small dark circle, white letter) for ALL
    tanks (not just builders). Sizes off the tank radius
    so 2×2 scouts get a 6 px badge, 5×5 heavies a 14 px
    badge. The "B" builder-badge moves to the RIGHT side
    of the base so both are visible at the same time.
  - **Branch color on turret base** (3×3 light only):
    `BRANCH_COLORS[p.branch]` now tints the turret cap
    in addition to the body fill. Secondary visual cue —
    even with cover, the player can tell a blue sniper
    from a red assault tank.
- `hud.js` + `index.html`:
  - New `<div id="upgrade-status">` block in the HUD
    column. `hud.js#update` writes the next-tier cost
    and current branch every frame. Format:
    `Next: L (10k res) ✓` (with a green check when the
    player has enough resources to cross the threshold)
    or `Max tier` for heavy / `Max tier (bot)` for a bot
    at `BOT_MAX_TIER`. For light tier, appends
    `Branch: 🟢 green [B]`.
  - Login controls list updated with the new hotkeys.

**Tests (new + acceptance):**
- `tests/upgrade.js` (NEW, 13 cases / 39 assertions):
  1. `tryAutoUpgrade` with `botCap: 'light'` on a bot
     promotes scout→light and STOPS (does not cascade
     to medium even with 100 k resources).
  2. `tryAutoUpgrade` with `botCap: null` on a player
     cascades scout→light→medium in two calls.
  3. `tryAutoUpgrade` with explicit `branch: 'red'`
     sets `player.branch === 'red'`.
  4. `tryAutoUpgrade` without `branch` → `player.branch`
     is in `['green', 'blue', 'red']` (random pick).
  5. `tryManualUpgrade` kind='tier' to='light' with
     50 k res → promotes, emits `EV.UPGRADE` with
     `kind: 'manual'`, branch is one of the 3.
  6. `tryManualUpgrade` with 5 k res → returns null
     (insufficient), player stays scout.
  7. `tryManualUpgrade` for a heavy player → null.
  8. `tryManualUpgrade` for a bot at light (cap) → null.
  9. `tryManualUpgrade` kind='branch' to='red' on a
     light tank → sets `player.branch === 'red'`,
     emits `EV.UPGRADE` with `kind: 'branch'`.
  10. `tryManualUpgrade` kind='branch' on a scout
      → null (not light).
  11. `tryManualUpgrade` kind='branch' to='orange'
      → null (invalid branch).
  12. Bot-factory-spawned bot inherits `owner.tier` —
      a heavy player's factory produces heavy bots.
  13. Bot-factory-spawned bot's `bot.size` matches
      `TANK_TIERS[bot.tier].size` (5 for heavy).
- `run_tests.js`: added `tests/upgrade.js` to the 17-suite
  list. **All 17 test suites green** (16 prior + 1 new).
  Test count grew from 16 to 17.

**Frozen files check** (zero diff):
- `server.js` — byte-identical ✓
- `package.json` — byte-identical ✓
- `package-lock.json` — byte-identical ✓
- `docs/PROTOCOL.md` — byte-identical ✓
- `PROTOCOL_VERSION = 1` — unchanged. New opcode 14 is
  additive; the wire format is fully backward-compatible
  (old clients ignore unknown opcodes, they just won't
  send it).

**Tag chain**: v0.3.0-pre20 → **v0.3.0-pre21** (annotated,
on this fix commit).


## v0.3.0-pre20 - 2026-09-06 (Builder bots + broken-brick memory + 6th bot type)

User feedback: «боты-строители нужны — пусть после того как
стенку сломали, кто-то её обратно построит». Adds a 6th bot type
dedicated to wall repair, plus a server-side memory of recently-
broken cells so the builders can navigate to them from anywhere
on the map.

**Builder bot (server, `src/`):**
- New bot type `'builder'` appended to `BOT_TYPES` (now 6 entries).
  Same 2×2 footprint as scout (rides `players[]` in the snapshot),
  but with `color = '#FFA726'`, `hp = 300`, and a dedicated tick
  handler in `src/ai/bot_types.js#tickBuilder`. The bot is spawned
  by `Game.spawnBuilderBots(N)` which mirrors `Game.spawnBots(N)`
  and is called from `Game.init()` with
  `BUILDER_BOT_INITIAL_COUNT = 3`.
- `tickBuilder` state machine (matches the spec):
  1. **Combat gate** — if any non-allied player is within
     2 × `BUILDER_BOT_DETECT_RADIUS_CELLS` (16 cells, 512 px),
     switch to fighter mode: `autoFire = true`, aim via the
     existing `aimAt` helper, drop the build target. Owner
     exclusion via `p.ownerId` (builder bots from `init()` have
     no ownerId, so the gate fires on any human).
  2. **Target pick** — scan `game.brokenBricks[]` for the closest
     cell within `BUILDER_BOT_DETECT_RADIUS_CELLS` (8 cells,
     256 px). If none in range, fall back to the closest cell
     anywhere on the map (so a builder with no nearby target
     still walks toward the most recent kill).
  3. **Idle patrol** — no target → set `inputFlags = 0`,
     `buildMode = DRIVE`.
  4. **Close to target** (within `BUILDER_BOT_TARGET_RADIUS_CELLS =
     5` cells, 160 px) → set `builderBuilding = true`, `buildMode
     = BUILD.WALL_NEW`, `inputMx/My` aimed at the cell centre. The
     existing 90 ms `lastBuildAt` throttle in `player_motion.js`
     keeps the build spam in check.
  5. **Build complete** — after `BUILDER_BOT_BUILD_INTERVAL_MS =
     4 s`, reset `builderBuilding` and pick the next cell.
- `killPlayer` stamps `p.builderRespawnAt = Date.now() +
  BUILDER_BOT_RESPAWN_COOLDOWN_MS` (60 s). The new `Game.tick`
  step 6a loop calls `respawnBuilderBot(p)` once the cooldown
  expires — the helper resets HP, picks a new walkable cell,
  emits `EV.BOT_SPAWN` with `kind: 'builder_respawn'`.

**Broken-brick memory (server, `src/`):**
- New `game.brokenBricks[]` array on `Game` — `{tx, ty, x, y,
  brokenAt}` per cell, oldest-first, capped at
  `BROKEN_BRICK_MAX = 64`. `Game.onBrokenBrick(tx, ty, x, y)`
  appends + trims + emits `EV.BROKEN_BRICK`.
- `bulletsVsWalls` in `src/systems/combat.js` calls
  `game.onBrokenBrick(...)` whenever `damageTile` returns
  `broken: true`. The existing `EV.DAMAGE` emit now ALSO
  carries additive `tx, ty` (pre20 clients ignore the extra
  keys; new builder bots use them to navigate).
- `_ageBrokenBricks()` runs in `Game.tick` step 6b, throttled
  to once every 60 s. Filters out entries where
  `Date.now() - brokenAt > BROKEN_BRICK_MEMORY_MS` (30 min).
- `buildSnapshot` carries `brokenBricks: this.brokenBricks.slice()`
  additively. Old clients ignore the field.

**New constants (`src/constants.js`):**
- `BUILDER_BOT_HP = 300`
- `BUILDER_BOT_SPEED = 90` (px/s; the BUILDER tier is 2×2, so
  the speed comes from `TANK_TIERS.scout.speed`; this constant
  is kept for future per-type speed override and is exported
  for client-side display).
- `BUILDER_BOT_DETECT_RADIUS_CELLS = 8`
- `BUILDER_BOT_BUILD_INTERVAL_MS = 4000`
- `BUILDER_BOT_SCAN_RADIUS_CELLS = 15`
- `BUILDER_BOT_TARGET_RADIUS_CELLS = 5`
- `BROKEN_BRICK_MEMORY_MS = 30 * 60 * 1000`
- `BROKEN_BRICK_MAX = 64`
- `BUILDER_BOT_INITIAL_COUNT = 3`
- `BUILDER_BOT_RESPAWN_COOLDOWN_MS = 60 * 1000`
- `BOT_TYPE_BUILDER = 'builder'`
- `EV.BROKEN_BRICK = 'broken_brick'` (new event sub-type)

**Dispatcher (`src/ai/bot_ai.js`):**
- `BOT_TYPES` extended: `['scout', 'fighter', 'turret', 'hauler',
  'factory', 'builder']`.
- `tickBotFSM` dispatches `case 'builder': tickBuilder(...)`
  alongside the existing 5 cases. `tickBuilder` is imported
  from `./bot_types` and re-exported from `bot_ai.js` (for
  tests + the `src/bot.js` shim).

**Client (`public/js/`):**
- `constants.js` mirror: `BOT_TYPE_BUILDER`, `BUILDER_BOT_HP`,
  `BUILDER_BOT_COLOR = '#FFA726'`, `BROKEN_BRICK_MEMORY_MS`,
  `EV.BROKEN_BRICK`.
- `tank.js`: builder bots (detected by `p.botType === 'builder'`)
  are forced to the orange body color regardless of branch /
  random color. A small "B" badge is drawn on the turret base
  (sized off `r` — 2×2 scouts get a 6 px badge, 5×5 heavies
  a 15 px badge).
- `main.js`: `state.brokenBricks = []` initial state, the
  snapshot handler reads `msg.brokenBricks` and stores it.
- `world.js`: a cheap red X marker is drawn on every broken
  cell viewport-culled (4 px arms, `rgba(255, 82, 82, 0.85)`).
  Player can see where the builders are headed.

**Tests (new + updated):**
- `tests/builder_bots.js` (NEW, 9 cases / 35 assertions):
  1. init spawns 3 builder bots with the expected shape.
  2. `brokenBricks` starts empty + appears in snapshot.
  3. `onBrokenBrick` trims at `BROKEN_BRICK_MAX` and emits the
     new event.
  4. `bulletsVsWalls` emits `EV.BROKEN_BRICK` + adds `tx/ty`
     on `EV.DAMAGE` (uses the real `Game` — events are
     filtered by surviving `kind` field because the existing
     `emitEvent` overrides `t` with `Date.now()`).
  5. `tickBuilder` picks a target + sets `buildMode` when in
     range + clears after the build interval.
  6. `_ageBrokenBricks` retires stale entries + throttle
     (no-op on a second call within 60 s).
  7. Combat gate: a non-allied human within 2× detect
     switches the bot to `autoFire = true` and clears the
     build target.
  8. Kill + respawn cycle: `killPlayer` stamps
     `builderRespawnAt`; the `Game.tick` respawn loop fires
     60 s later and restores `alive = true`, `hp = 300`.
  9. `tickBotFSM` dispatches to `tickBuilder` for `botType =
     'builder'` and idles when there's no target.
- `tests/bots_v2.js`: case 1(d) `bot-types-5` → `bot-types-6`
  (the new type is added to the `BOT_TYPES` list and verified
  at index 5); case 3 loop extended with `'builder'`; case 6
  updated so `g.init()`-spawned builder bots don't fail the
  `allScout` invariant — the assertion now verifies that
  spawnBots(3) adds exactly 3 scouts without changing the
  builder count.
- All 15 pre-existing test suites still green.

**Frozen files check** (zero diff):
- `server.js`, `package.json`, `package-lock.json`,
  `docs/PROTOCOL.md`. `PROTOCOL_VERSION = 1`, opcodes 1–13,
  port 8080. The wire format is purely additive on the
  existing events (`tx`/`ty` on `EV.DAMAGE`, new
  `EV.BROKEN_BRICK`, new `botType` on `players[]`, new
  `brokenBricks[]` on the snapshot). Old clients see the new
  fields as extra JSON keys and ignore them; their existing
  rendering continues to work.

**Tag chain**: v0.3.0-pre19 → **v0.3.0-pre20** (annotated,
on this commit).

## v0.3.0 - 2026-09-06 (RELEASE — Phase 11 finalization, tag `v0.3.0`)

MassWar v0.3.0 — первый полноценный релиз ветки **Battle City × Diep.io × Dune sandbox**
по TZ v0.6. Все 11 фаз Implementation Plan закрыты, 21/21 тест зелёный.

**Acceptance** (Phase 11):
- **21/21 тест OK** на `8c03984` + Phase 11 коммиты:
  - 9 unit-сюитов: `grid`, `branches`, `tiers`, `combat`, `world_bounds`, `doors`,
    `coins`, `death`, `walls`, `wall_motion`, `buildings`, `bots`, `bots_v2`,
    `worms`, `migration`
  - 6 интеграционных: `smoke` (port 8090), `motion_smoke` (self),
    `ammo_smoke` (12s auto-fire, port 8080), `reconnect` (32s grace expiry),
    `sharding` (16/16 cases), `stress` (N=60, 8s, port 8080)
- ROADMAP.md обновлён: Phase 11 [x], блок v0.3.0 release summary
- CHANGELOG: эта запись
- git tag `v0.3.0` (аннотированный) — **создаётся в этом коммите**

**Состав релиза** (16 pre-релизов с pre0 по pre16):
- v0.3.0-pre0 (2026-09-02): preflight — drop diep.io legacy
- v0.3.0-pre1 (2026-09-02): grid-based движение 32×32
- v0.3.0-pre2 (2026-09-02): 3 ресурса + физические монеты + 70/30 death drop
- v0.3.0-pre3 (2026-09-02): 4 tier'а + 3 цветовые ветки 3×3
- v0.3.0-pre4a/4b (2026-09-02/03): 10 построек, tick-driven kinds
- v0.3.0-pre5 (2026-09-03): Key-Flag + двери
- v0.3.0-pre6 (2026-09-03): смерть и респавн
- v0.3.0-pre7 (2026-09-03): боты v2 (5 типов, FSM)
- v0.3.0-pre8 (2026-09-03): черви (Dune-стиль)
- v0.3.0-pre9 (2026-09-03): sand speed penalty + DOT
- v0.3.0-pre10a/10b/10c (2026-09-03/04): шардинг фундамент + migration +
  multi-shard stress 100 (50+50, 0 desyncs)
- v0.3.0-pre11–pre16 (2026-09-04/05): UX hotfixes, база-passable, рендеринг,
  3-color ammo system, infinite-sand, world 0.5x zoom, auto-switch, red cost 1

**Frozen files check** (на момент релиза — zero diff по сравнению с pre16):
- `package.json`, `package-lock.json`, `server.js`, `docs/PROTOCOL.md`
  (`PROTOCOL_VERSION=1`, opcodes 1–13, port 8080 — неизменны с v0.3.0-pre10)

**Что в v1.0** (Redis Pub/Sub, persistent storage, Rust/Go, binary protocol)
— out of scope для v0.3.0, см. ROADMAP v0.4–v1.0.


## v0.3.0-pre16 - 2026-09-05 (Ammo auto-switch bug fix + red cost 1 + recover from black)

User follow-up after v0.3.0-pre15: three issues with the ammo
system.

**1. Auto-switch on empty never happened.** Root cause: the
client sent `input.ammoType` on EVERY INPUT frame; the
server's `applyInput` unconditionally overwrote `p.ammoType`
with the client's value. So when the server auto-switched
`p.ammoType` to (e.g.) 'blue' on the next fire, the next
INPUT frame from the client set it back to (e.g.) 'green',
and the loop continued. The user saw the tank "stuck" on
the empty type.
- **Client fix** (`public/js/main.js`): on every snapshot,
  sync `input.ammoType = me.ammoType` so the next INPUT
  carries the server's resolved value.
- **Server fix** (`src/game.js`): new `resolveAmmoType(p)`
  helper. Called from `tryFire` (to fire with the right
  type), from `applyInput` (to override the user's
  selection if empty), and from `Game.tick` (to keep
  `p.ammoType` in sync between fires so the HUD highlights
  the right button promptly).

**2. Red ammo cost 10 → 1.** Per user «пусть красные тоже
траться по одной за раз как и остальные». Each red shot
now costs 1 (same as green/blue). The rarity comes from the
initial inventory and (eventual) pickup drop rates, not
from the per-shot cost. `AMMO_STATS.red.cost = 1`; initial
red reduced 5 → 1 in `AMMO_INITIAL_INVENTORY` to match the
"10× less on the map" user intent.

**3. Recover from black on ammo pickup.** When the tank
falls to 'black' (all colored empty) and the player picks
up colored ammo, the tank should auto-switch to the new
best colored type. Achieved by the same `resolveAmmoType`
helper + the per-tick sync — the HUD highlights the new
selection within ~33ms of the pickup.

**Algorithm** (resolveAmmoType):
  1. If current selection is colored and has ammo, respect it
  2. Otherwise, find the colored type with the most ammo
     (ties broken by AMMO_TYPES order: green, blue, red)
  3. If no colored type has ammo, fall back to free 'black'

**4. Bullet snapshot now carries ammoType and radius.**
Previously the snapshot serialised only `b.ownerColor` (the
player's body color) — the ammo color set by `makeBullet`
was lost on the wire. `src/game.js#buildSnapshot` now
serialises `b.color` (with `b.ownerColor` as fallback),
`b.radius`, and `b.ammoType`. Client renderer already
supports these.

**Tests** (updated):
- `tests/ammo_smoke.js` — fires 12 sec of auto-fire always
  sending `green` as the selected type. Verifies:
  - `ammo-present`, `ammoType-present` (snapshot fields)
  - `init-green-200`, `init-blue-30`, `init-red-1` (initial
    inventory; allows WELCOME→snapshot race on green)
  - `ammoType-valid`, `ammo-decreased`, `final-ammoType-valid`
  - `first-bullet-ammoType`, `first-bullet-color` (bullet
    wire format carries the ammo fields)
  - `auto-switch-happened` (snapshot shows a non-green
    type at some point — the bug from issue 1 would fail
    this)
  - `auto-switch-valid`, `all-colored-depleted`,
    `fell-back-to-black`
  Prints `AMMO SMOKE OK` on pass.
- All 9 unit suites + `motion_smoke.js` still green.

**Frozen files check** (zero diff):
- server.js, package.json, package-lock.json,
  docs/PROTOCOL.md. PROTOCOL_VERSION=1, opcodes 1-13,
  port 8080. The bullet snapshot's new `ammoType` /
  `radius` fields are additive — old clients ignore them
  and use `b.color` for fill (which now correctly carries
  the ammo colour instead of the owner colour, so this is
  a quiet improvement for legacy clients that read
  `color`).

**Tag chain**: v0.3.0-pre15 → **v0.3.0-pre16** (annotated,
on this fix commit).


## v0.3.0-pre15 - 2026-09-05 (Rendering perf + minimap objects + 3-color ammo system)

Three user-feedback issues after v0.3.0-pre14: rendering is slow at
0.5x scale (cells strobe as the camera lerps — photosensitive-epilepsy
hazard), the minimap shows nothing of the static objects, and the
tank needs 3 selectable ammo types with auto-switch on empty and a
free "black" fallback when all are empty.

**Rendering performance + epilepsy fix (public/js/):**
- `public/js/world.js#drawStaticBricks`: skip undamaged bricks
  (HP >= maxHp). The local map already paints them in the normal
  brick color with the standard outline; only damaged cells need
  a redraw. At 0.5x world scale this is a massive perf win —
  only the ~10..50 damaged bricks per frame get touched instead of
  all ~1000 alive bricks in the visible region.
- `public/js/world.js#drawWorld`: removed the diagonal hard-ground
  hatch. At 0.5x scale the 1px lines became sub-pixel-width and
  anti-aliased differently every frame as the camera lerped,
  producing visible strobing. A solid saddle brown fill is
  faster and safer; tile 0 vs tile 5 (sand) is still distinct.
- `public/js/hud.js#drawMinimap`: now shows static bricks
  (1x1 brown dots), legacy player walls (1x1 gray), big
  buildings (1-3px color-coded by kind: door=#8d6e63, spawn=
  #26c6da, key_flag=#66bb6a, factory=#ffb300, gun=#ef5350,
  mine=#ffa726, teleport=#7e57c2, conveyor=#bdbdbd,
  bot_factory=#26a69a), worms (2x2 purple), bullets (1x1 orange),
  items (1x1 yellow), and players (yellow 3px for me, 2px for
  others). Players drawn last so they sit on top. Border added
  for the 4000x3000 hard-ground zone.

**3-color ammo system (server + client):**
- `src/constants.js`: new `AMMO_TYPES = ['green', 'blue', 'red']`,
  `AMMO_STATS` per type (fireMult / dmgMult / rangeMult / cost / label):
  - `green`: 3.0 / 1.0 / 1.0 / 1 / "ЗЕЛЁНЫЕ" — cheap default;
    3x faster reload than the legacy `FIRE_RATE_HZ=8` (24/s)
  - `blue`: 1.0 / 1.0 / 2.0 / 1 / "СИНИЕ" — long range; 2x of green
  - `red`: 0.1 / 10.0 / 3.0 / 10 / "КРАСНЫЕ" — heavy; 10x rarer fire
    rate, 10x dmg, 3x range, costs 10 ammo per shot
  - `black`: 0.33 / 1.0 / 0.33 / 0 / "ЧЁРНЫЕ" — fallback when all
    ammo empty; 3x closer, 3x slower, free
  `AMMO_INITIAL_INVENTORY = { green: 200, blue: 30, red: 5 }`,
  `AMMO_DEFAULT_TYPE = 'green'`, `AMMO_BULLET_COLORS` / `RADIUS`
  for client-side rendering.
- `src/player.js#makePlayer`: new `p.ammo = {...AMMO_INITIAL_INVENTORY}`
  and `p.ammoType = AMMO_DEFAULT_TYPE`.
- `src/bullet.js#makeBullet`: optional `ammoType` parameter
  populates `b.ammoType` / `b.color` / `b.radius`. Falls back to
  `owner.color` / `BULLET_RADIUS` for legacy shape bullets.
- `src/game.js#tryFire`: resolves effective ammo type (with
  auto-switch on empty), checks cost (bots skip), applies fire-rate
  / dmg / range multipliers, passes ammoType to makeBullet.
  Replaces the old `consumeResourceForShot` path — the ammo
  system IS the new shot cost. Bots still skip the cost (TZ §9.1)
  and always fire green.
- `src/game.js#applyInput`: new `a` field on the INPUT frame
  (additive, non-breaking) sets `p.ammoType` when present. Old
  clients that omit the field simply keep their previous selection.
- `src/game.js#buildSnapshot`: serialises `p.ammo` and
  `p.ammoType` to the player record.
- `public/js/constants.js`: mirror of the above for the client.
- `public/js/bullet.js`: ammo-aware radius (uses `b.radius` from
  server) and inner-core colour tinted by ammo type
  (red=#ff8a80, blue=#bbdefb, green=#c8e6c9, black=#bdbdbd).
  Outer halo still uses the ammo colour.
- `public/js/input.js`: hotkeys G/H/J on the home row switch
  ammo type; `setAmmoType()` flushes an immediate INPUT frame
  via the new `onAmmo` callback.
- `public/js/main.js`: input created with `onAmmo: sendInputNow`
  flush. The INPUT frame now carries `a: input.ammoType`.
- `public/js/hud.js`: new ammo panel — 3 colour-coded buttons
  with live counts, `.active` class on the current selection,
  `.empty` class on depleted types, click handlers delegated
  to `input.setAmmoType` via the `wireAmmoPanel` hook.
- `public/index.html`: `<div id="ammo-panel">` with 3 buttons
  (`data-ammo="green|blue|red"`); each shows a colour dot, the
  current ammo count, and the hotkey letter (G/H/J).
- `public/style.css`: `#ammo-panel` (flex row), `.ammo-btn`
  (active highlight via #ffeb3b border + glow, empty class at
  0.45 opacity), `.ammo-dot-{green,blue,red}` (10x10 dots with
  matching glow), `.ammo-count` (monospace), `.ammo-hotkey`
  (small framed key letter).

**Tests:**
- `tests/ammo_smoke.js` (NEW, ~120 LOC): live WS smoke test.
  Connects to the running server, joins, sends 30 INPUT frames
  cycling through green/blue/red with auto-fire, verifies:
  - snapshot.me.ammo and me.ammoType are present
  - initial inventory (green=200, blue=30, red=5) — allows up
    to 5 lost to the WELCOME→snapshot race
  - ammoType is a valid value
  - ammo decreases over time
  - fired bullets carry ammoType and color
  Prints `AMMO SMOKE OK` on pass.

**Frozen files check** (zero diff):
- `server.js`, `package.json`, `package-lock.json`,
  `docs/PROTOCOL.md`. `PROTOCOL_VERSION=1`, opcodes 1-13, port
  8080. The new `a` field on INPUT frames is additive — old
  clients simply omit it and the server keeps the player's
  previous selection.

**Tag chain**: v0.3.0-pre14 → **v0.3.0-pre15** (annotated, on
this fix commit).


## v0.3.0-pre14 - 2026-09-05 (Infinite-sand world + 0.5x zoom + 1.5x speed + 3x range + red doors + HUD coords)

Two-user-directive batch (2026-09-05 11:34 + 17:59 PKT). Seven independent
changes, three of which (world scale 0.5x, 3x range, foreign door red
frame) were confirmed in the same Q&A as the earlier pre14 plan. Four
more (tank speed +50%, infinite sand beyond the hard-ground zone,
hard-ground tile coverage, HUD global coordinates) came in as a
second user message later in the day.

**Architectural change — infinite-sand world** (server-side, 5 hot-path
functions):
- `src/world.js#isWalkable` rewritten as overlap-based. Cells entirely
  outside the `[0, TILES_X) x [0, TILES_Y)` hard-ground zone are
  walkable (pure sand). Footprints straddling the boundary check only
  the in-map portion. Tanks drive infinitely in any direction.
- `src/world.js#isSandCell` and `#tileAt` treat OOB as `TILE_SAND`
  (was: OOB = brick for `tileAt`). `isSolid` / `isWater` correctly
  return false for OOB (they delegate to `tileAt`).
- `src/systems/combat.js#stepBullets` removes the OOB cull — bullets
  now fly until `maxDist` (rangePx) or `BULLET_LIFE_MS=1400ms` hard
  cap. The hard cap is shorter than heavy's new 1536 px range, so
  heavy bullets die on the time-cap, not the range-cap. If user
  feedback is "heavy bullets don't fly far enough", bump
  `BULLET_LIFE_MS` in the next pre.
- `src/systems/player_motion.js#updatePlayer` AABB sweep works
  without changes because `firstBlockingCell` now returns null for
  OOB cells (isWalkable says walkable).
- `src/worm.js#WormManager.spawn` switched from bounded
  `findCellsByType(map, TILE_SAND)` to new `pickRandomSandCell(map, 1)`
  which samples the infinite plane (1) preferentially from the in-map
  sand pool, 2) falling back to a far-OOB cell if the pool is empty.
  Worms can now spawn anywhere on the infinite sand plane; their
  `clampToSand` motion works automatically because `isSandCell` is
  true OOB.
- `src/systems/spawn.js` and `src/systems/buildings.js` unchanged —
  respawn stays inside the hard-ground zone (no spawning in far
  sand), and `placeBuilding → canBuildOnCell` already rejects OOB +
  sand cells. `src/game.js#placeWall` (legacy v0.1 path) keeps its
  OOB-reject line so the legacy wall kind also can't be placed in
  sand.
- Sharding model unchanged: one shard = one Island = one 4000x3000
  hard-ground zone + infinite sand around it. Migration stays
  useful for load balancing.

**Cosmetic + balance** (3 mechanical changes):
- **World drawn at 0.5x** (`public/js/render.js`, `public/js/main.js`).
  `Renderer.worldScale = 0.5` static field. World-drawing block is
  wrapped in `ctx.save()/scale(0.5, 0.5)/restore()`. Camera
  `viewW/viewH` is set in world units (`innerWidth / worldScale` =
  2× screen) so the camera shows 2x the world area. Mouse-to-world
  divides `m.x, m.y` by `worldScale` so the server receives the
  same world pixel. HUD (DOM) stays 1:1.
- **Tank speed +50%** (`src/constants.js`, `src/systems/player_motion.js`).
  New `TANK_SPEED_MULT = 1.5` constant. Applied multiplicatively in
  `updatePlayer` on top of tier speed + water/sand modifiers.
  Effective speeds: scout 210, light 189, medium 147, heavy 105
  px/s. `TANK_BASE_SPEED` itself is unchanged (140 px/s) so all
  existing tests that reference the tier-multiplier baseline keep
  working.
- **Bullet range ×3** (`src/constants.js`, `public/js/constants.js`).
  `TANK_TIERS.{scout,light,medium,heavy}.range` 8/12/14/16 →
  24/36/42/48 cells. Effective px: 768/1152/1344/1536. Flight times
  at 520 px/s: 1.48/2.22/2.58/2.95 s. Branch multipliers (green/blue/
  red on the 3x3 light tier) compose on the new base.
- **Foreign door red frame** (`public/js/building.js`). The
  door-render branch's non-passable `frameColor` changes from
  `rgba(0,0,0,0.25)` to `#e53935` (solid red). Own / passable doors
  keep the existing `#2e7d32` green frame. Reads at a glance even
  through the 0.5x zoom.
- **Hard-ground tile coverage** (`public/js/world.js`, `public/js/render.js`).
  Renderer background is `#d2b48c` (sand tan) instead of `#1a1a1a`.
  `TILE_COLORS[0] = '#8B4513'` (saddle brown) — was `null`. The
  drawWorld tile-0 branch now paints a diagonal hatch
  (`rgba(101, 67, 33, 0.45)`) so the hard-ground zone is
  visually distinct from the surrounding infinite sand. Tile 5
  (in-map sand) gets the sand-tan fill with no detail.
- **HUD global coordinates** (`public/index.html`, `public/style.css`,
  `public/js/hud.js`). New DOM block `<div id="coords">0:0</div>` at
  the bottom of the existing `#hud` column. `hud.js#update` writes
  `Math.floor(me.x / 32) + ':' + Math.floor(me.y / 32)` every frame.
  `Math.floor` correctly handles negative numbers, so far-OOB
  positions render as e.g. `-10023040123:-12343214123`. Style:
  monospace, dark bg, `#f5deb3` text. Pure DOM, no canvas.
- **Minimap clamp** (`public/js/hud.js`). Players who drive into far
  sand (e.g. p.x = 10000) would otherwise render off-canvas on the
  180x135 minimap. Now clamped to the canvas bounds so the dot is
  always visible — useful as a "you are off the map" indicator.

**Tests** (new + updated):
- `tests/world_bounds.js` (NEW, 7 cases / ~100 assertions). Covers
  the 5 hot-path functions: `isWalkable` (pure-sand OOB is walkable;
  straddling footprint checks only in-map portion; 5x5 far-OOB
  walkable), `isSandCell` (OOB = sand), `tileAt` (OOB = `TILE_SAND`),
  `canBuildOnCell` (OOB rejected), `pickRandomSandCell` (100
  iterations all return valid sand; null-map fallback returns
  cell at distance >= TILES_X from origin), and `stepBullets` (bullet
  beyond map bounds is not culled by OOB anymore).
- `tests/grid.js` case 2 — the four OOB assertions (`TILES_X-1`,
  `TILES_Y-1`, `-1`, `10,-1`) flipped from `false` to `true`
  (infinite-sand model). Two new pure-OOB assertions added.
  Case 9 cell-accumulator range `3..6` → `4..8` (1.5x speed).
- `tests/combat.js` — speed assertions multiplied by
  `TANK_SPEED_MULT`. Effective: scout 210, light 189, medium 147,
  heavy 105 px/s. Water+sand combo 19.6 → 29.4 px/s.
- `tests/motion_smoke.js` — drift threshold 600 → 900 (1.5x
  speed); OK message text updated to 210 px/s.
- `tests/branches.js` — case 1/2/3 base light range 12 → 36 cells.
  Case 4 scout/medium/heavy ranges 8/14/16 → 24/42/48. Case 5
  red-range final `Math.round(12*GRID*0.7)` → `Math.round(36*GRID*0.7)`.
- `tests/tiers.js` — case 1 `TANK_TIERS.range` 8/12/14/16 →
  24/36/42/48. Case 3 `rangeForTierPx` 8/12/14/16 → 24/36/42/48
  (with branch-ignored checks). Case 10 `p-default-range` 8 → 24.

**Frozen files check** (zero diff):
- `package.json` — byte-identical ✓
- `package-lock.json` — byte-identical ✓
- `server.js` — byte-identical ✓ (port 8080 unchanged, no new
  protocol/code paths; infinite-sand is an internal model change)
- `docs/PROTOCOL.md` — unchanged (opcodes 1-13 still frozen,
  `PROTOCOL_VERSION=1`)

**Tag chain**: v0.3.0-pre13 → **v0.3.0-pre14** (annotated, on the
`phase14a` commit, before the `phase14b` balance commit).


## v0.3.0-pre13 - 2026-09-05 (Wall-bullet interaction: no pierce, damage cracks, destroyed walls vanish)

User feedback after pre12: «взаимодействие стен и пуль поправь. стены должны повреждаться и разрушаться визуально. пули сквозь стены пролетать не должны». Translation: walls must visibly crack and disappear when shot, and bullets must not pass through walls. Server was permissive (bullets had BULLET_HP_DEFAULT=2 and could pierce one brick, then continue to damage a player on the other side; BRICK_HP=25 was too low to show the full crack progression).

- **`src/constants.js`**:
  - `BULLET_HP_DEFAULT 2 → 1` (player-fired bullets die on first wall hit, no pierce).
  - `BRICK_HP 25 → 200` (scout dmg 40 takes 5 hits → all 4 crack tiers
    visible: hairline → medium → vertical fissure → horizontal split →
    gone).
- **`public/js/world.js#drawWorld`**: builds an `aliveBricks` Set from
  `state.staticBricks` (the server-authoritative list of alive brick
  keys) and **skips** drawing a brick cell whose key is not in the
  set. The local map (built from seed 42) doesn't know about
  server-side destruction, so without this skip the client kept
  showing the wall after it was shot away.
- **`public/js/world.js#drawStaticBricks`**: re-paints alive bricks
  with deterministic progressive damage cracks based on `b.hp /
  b.maxHp`. Three tiers: normal / cracked / critical.
- Tests: covered in-process — `state.staticBricks` reconciliation
  verified, no new test file added.
- Frozen files unchanged. `PROTOCOL_VERSION=1`.


