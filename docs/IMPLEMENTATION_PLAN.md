# MassWar v0.3.0 — План реализации

> **Назначение**: разбить TZ v0.3 на исполнимые фазы для cron-тиков (1 фаза = 1 тик ≈ 1 час).
> **Текущее состояние**: v0.2.2 (agar.io mass + diep.io shapes + walls). См. `docs/CHANGELOG.md`.
> **Скоуп TZ v0.3**: 11 фич из §13 + 10 открытых вопросов из §14.
> **Главное предупреждение**: текущая архитектура (pixel-physics, mass-based) несовместима с grid-based дизайном TZ v0.3 — **Phase 1 = глубокий рефактор фундамента**.

---

## 0. Ключевые предупреждения

### 0.1. Архитектурный разрыв
- **Сейчас**: танки движутся в пикселях, размер = функция массы (agar.io), 1 ресурс ("mass"), стены только brick/steel/mine, боты — diep.io shapes.
- **TZ v0.3 требует**: grid-based движение (32×32 клетки), 4 фиксированных размера, 3 типа ресурсов, 9 объектов строительства, физические монеты, ключ-флаги, иерархия респавна.
- **Следствие**: Phase 1 нельзя пропустить — это базис для всех остальных фаз.

### 0.2. Стратегия
- Каждый phase = 1-2 cron-tick'а. Внутри phase — `worker` пишет код, `verifier` валидирует.
- **Hard rule**: перед каждым phase — обновить `docs/ROADMAP.md` (отметить начатый пункт как `[~]`).
- **Hard rule**: после каждого phase — `git tag v0.3.0-preN` для отката.

### 0.3. Что НЕ трогать
- `docs/PROTOCOL.md` opcode list (1-13) — менять ТОЛЬКО при breaking change.
- Порт 8080.
- `package.json` dependencies (express, ws).
- Текущие `tests/smoke.js`, `tests/stress.js` — обновлять под новые фичи, не ломать.

---

## Phase 0: Pre-flight (0.5 тика)

**Цель**: убрать diep.io legacy код (shapes.js, mass-based механика) перед началом refactor.

**Зависимости**: нет.

**Файлы**:
- Удалить: `src/shapes.js`, `src/powerup.js` (будут переписаны).
- Backup: `git tag v0.2.2-final` перед началом.
- Обновить: `docs/ROADMAP.md` — пометить v0.2 как закрытое.

**Acceptance**: `git grep "KIND_SQUARE\|KIND_TRIANGLE\|KIND_CRASHER"` = 0 совпадений. Smoke + stress всё ещё ОК.

---

## Phase 1: Grid-based движение (2 тика)

**Цель**: перевести движение танков с pixel-physics на grid-snapped. Фундамент для всех остальных фаз.

**Зависимости**: Phase 0.

**Файлы**:
- `src/constants.js` — добавить `GRID = 32`, `TANK_SIZE_GRID = 2/3/4/5` (по умолчанию 2), `TANK_TILE_OFFSET = TANK_SIZE_GRID / 2`.
- `src/player.js` — `x/y` теперь `gridX/gridY` (целочисленные), `pixelX/pixelY` для клиента. Конвертация обе стороны.
- `src/systems/player_motion.js` — **полный rewrite**: входные флаги → grid move с проверкой соседних клеток.
- `src/world.js` — `isWalkable(tx, ty, tankSize)` учитывает размер танка.
- `public/js/main.js`, `public/js/tank.js` — рендер в пикселях, но входные данные в grid.

**Acceptance**:
- Танк двигается строго по клеткам, нет «проскальзывания» между.
- Поворот 3×3 на 90° в коридоре 2×2 → запрещён (коллизия).
- Smoke + stress ОК.

**Риски**:
- Текущий radiusForMass используется для коллизий — нужно заменить на grid-snap.
- Recoil в v0.2.0 (`RECOIL_PUSH_PX`) — убрать, grid не имеет «отдачи».

---

## Phase 2: 3 типа ресурсов (1.5 тика)

**Цель**: заменить единую "mass" на uranium/plutonium/thorium. Добавить физические монеты на карте.

**Зависимости**: Phase 1.

**Файлы**:
- `src/constants.js` — `RESOURCE_TYPES = ['uranium', 'plutonium', 'thorium']`, цвета (🟢/🔵/🔴), стартовые количества.
- `src/powerup.js` (rewrite) — `makeCoin(x, y, type, value)` → 3 номинала (1/10/100) × 3 типа = 9 комбинаций.
- `src/systems/items.js` (rewrite) — pickup: проверка `p.resource_inventory[type] < limit`, иначе — в Vault.
- `src/player.js` — `inventory: { uranium: 0, plutonium: 0, thorium: 0 }` + `vault: {...}`.

**Acceptance**:
- При подборе — `inventory` растёт, при смерти 70% `inventory` выпадает как монеты.
- Монеты 1/10/100 рендерятся разным размером (4/6/8 px).
- Smoke ОК с ботом-тестом, который подбирает 100 ресурсов.

---

## Phase 3: 4 размера танков + 3 цвета 3×3 (2 тика)

**Цель**: заменить mass-based размер на 4 фиксированных + цветовые ветки.

**Зависимости**: Phase 2 (ресурсы для апгрейда).

**Файлы**:
- `src/constants.js` — `TANK_TIERS = { scout: { size: 2, hp: 100, cost: 0 }, light: { size: 3, hp: 200, cost: 10000 }, ... }`. `COLOR_BRANCHES = { green, blue, red }`.
- `src/player.js` — `tier: 'scout'`, `color: 'green'`, `size: 2`. Конструктор без mass.
- `src/systems/player_motion.js` — учитывать `tier.size` для коллизий.
- `src/systems/items.js` — pickup ресурса → `if (p.tier === 'scout' && total >= 10000) autoUpgrade(p, 'light', randomBranch)`.
- `public/js/tank.js` — рендер 4 размеров, 3 цветов.

**Acceptance**:
- Бот за 10к собирает 10к любых → автомапгрейд 3×3 random ветка.
- Скорость 4×4 = 70%, 5×5 = 50% (согласно TZ §4.1).
- Урон 5×5 = 70, 4×4 = 60, 3×3 = 50, 2×2 = 40 (согласно TZ §4.3).
- Smoke ОК.

**Риски**:
- Баланс: 1M для 5×5 = долго. Калибровать в Phase 9.

---

## Phase 4: Строительство — Слой 0/1 (2.5 тика)

**Цель**: 9 объектов (Spawn, Key-Flag, Conveyor, Teleport, Wall, Door, Factory, Gun, Mine, Bot-Factory).

**Зависимости**: Phase 3 (размеры для проверки коллизий построек).

**Файлы**:
- `src/wall.js` (rewrite) → `src/building.js`: `Building` с `layer: 0|1`, `kind`, `owner`, `hp`, `doorKeyOwner?`.
- `src/constants.js` — `BUILDING_DEFS = { wall: { layer: 1, costPerHp: 10, hp: 100 }, door: { layer: 1, costPerHp: 100, ... }, ... }`.
- `src/systems/buildings.js` (новый) — `placeBuilding`, `damageBuilding`, `removeBuilding`, `canBuildOnCell`.
- `src/player.js` — `buildings: Map<id, Building>`, `resources_spent: number` (не возвращается).

**Acceptance**:
- Можно строить все 9 объектов на твёрдой земле.
- Wall/Door/Mine — Слой 1, блокируют движение.
- Spawn/Key-Flag/Conveyor/Teleport/Coin — Слой 0, проходимые.
- Bot-Factory: 3×3, 10 000 ресурсов.
- Smoke ОК, бот строит 1 стенку + 1 спавн.

---

## Phase 5: Key-Flag + двери (1 тик)

**Цель**: механика «зелёных дверей» — наехал на чужой флаг → его двери проходимы.

**Зависимости**: Phase 4.

**Файлы**:
- `src/building.js` — `KeyFlag` с `allowedPlayers: Set<playerId>`.
- `src/systems/buildings.js` — `tankOnFlag(flag, player)` → обновить `flag.allowedPlayers`.
- `src/systems/player_motion.js` — при попытке пройти Door: `if (door.owner === flag.owner && player.id ∈ flag.allowedPlayers) pass`.
- `public/js/door.js` (новый) — визуализация: красная / зелёная / серая.

**Acceptance**:
- Игрок A наезжает на флаг игрока B → его двери становятся зелёными для A.
- Уехал с флага → двери снова красные.
- Можно наехать на несколько флагов → доступ ко всем владельцам.

---

## Phase 6: Смерть и респавн — 70/30 + иерархия (1.5 тика)

**Цель**: 70% inventory выпадает, 30% + vault в spawnpoint.

**Зависимости**: Phase 4 (Spawn/Factory здания).

**Файлы**:
- `src/systems/spawn.js` (rewrite) — `actualRespawn(p)`: 
  1. Если есть Spawn → 100% vault в inventory
  2. Иначе если есть Factory → 50%
  3. Иначе random cell → 10%
  - 30 сек таймер
- `src/player.js` — `respawnAt: timestamp`, `vault: {u,p,t}`.
- `src/systems/items.js` — death drop: 70% inventory → монеты на площади 3×3.

**Acceptance**:
- Смерть → 70% выпадает, 30% в vault.
- Respawn на Spawn с 100% vault.
- Респаун на Factory с 50%.
- Респаун на random с 10%.
- Таймер 30 сек.

---

## Phase 7: Боты v2 (2 тика)

**Цель**: 5 типов ботов (Scout, Fighter, Turret, Hauler, Factory), FSM.

**Зависимости**: Phase 3 (размеры), Phase 4 (Bot-Factory здание).

**Файлы**:
- `src/bot.js` (rewrite) — `Bot` class с `type`, `state: 'PATROL'|'ENGAGE'|'RETREAT'|'IDLE'`, `target`.
- `src/ai/fsm.js` (новый) — общий FSM с переходами.
- `src/systems/bot_ai.js` (новый) — tick ботов, простой A* pathfinding.
- `src/constants.js` — `BOT_DEFS = { scout: { size: 2, ... }, fighter: { size: 3, ... } }`.

**Acceptance**:
- Scout-bot патрулирует, собирает ресурсы.
- Fighter-bot атакует ближайшего врага в радиусе 8 клеток.
- Turret-bot стоит, стреляет по танкам в радиусе 4.
- Hauler-bot несёт ресурсы на свою «базу» (если есть).
- Factory-bot спавнится из Bot-Factory игрока каждые 30 сек.
- 5 ботов, 60 сек стресс, 0 crashes.

---

## Phase 8: Черви (1.5 тика)

**Цель**: 2-5 червей на остров, Dune-стиль, иммунны к пулям.

**Зависимости**: Phase 4 (sand tile), Phase 1 (grid).

**Файлы**:
- `src/worm.js` (новый) — `Worm` class с `position`, `target`, `speed = 4 cells/sec`, `detectionRadius = 15`.
- `src/systems/worm_ai.js` (новый) — каждый N тиков: найти ближайший танк в sand, скорректировать вектор.
- `src/systems/combat.js` — `bulletsVsPlayers`: если пуля попадает в червя → ignore.
- `public/js/worm.js` (новый) — визуализация «горбика» + screen-shake за 2 клетки.

**Acceptance**:
- 3 червя спавнятся в sand зонах.
- Каждые 0.5 сек выбирают ближайший танк в sand.
- Двигаются к нему со скоростью 4 клетки/сек.
- При контакте — мгновенная смерть танка (no loot drop).
- Smoke ОК, 3 червя + 1 бот = 0 crashes за 30 сек.

---

## Phase 9: Combat tuning (1 тик)

**Цель**: новые формулы урона/дальности, penetration, таран.

**Зависимости**: Phase 3 (размеры).

**Файлы**:
- `src/constants.js` — `damage = 20 + size * 10`, `range[2]=4, 3]=6, 4]=8, 5]=10`, `bulletSpeed = 16 cells/sec`.
- `src/systems/combat.js` — пересмотр `bulletsVsWalls`, `bulletsVsPlayers` под новые формулы.
- `src/systems/player_motion.js` — sand penalty: 4×4 = ×0.5 speed + 5 HP/sec, 5×5 = ×0.2 + 20 HP/sec.
- `src/world.js` — `isSand(tx, ty)` уже есть, добавить damage tick в combat.

**Acceptance**:
- Урон пули 2×2 = 40, 3×3 = 50, 4×4 = 60, 5×5 = 70.
- Пуля имеет HP-пул = 2 клетки (penetration).
- Танк в sand получает DOT по типу.
- Smoke + damage-event в event log.

---

## Phase 10: Шардинг (3 тика)

**Цель**: 1 остров → 2+ острова с миграцией игроков.

**Зависимости**: Phase 1 (grid), Phase 6 (respawn логика).

**Файлы**:
- `server.js` — multi-island routing: `Map<islandId, Game>`.
- `src/island.js` (новый) — `Island` class с `id`, `seed`, `Game` instance, `wsClients`.
- `src/shard_manager.js` (новый) — оркестратор: при достижении max_players → spawn new island.
- `src/migration.js` (новый) — сериализация/десериализация `Player` + `Player.buildings[]` при миграции.
- `public/js/main.js` — UI: «Переезд на остров N...» overlay.

**Acceptance**:
- Запустить 2 шарда.
- Игрок достигает границы острова → seamless WS reconnect.
- Состояние (позиция, ресурсы, постройки) перенесено.
- 100 игроков (50+50) на 2 шардах — 0 desyncs.

**Риски**:
- Без Redis между шардами — не production-ready, но для MVP in-process Map сойдёт.

---

## Phase 11: Финализация (1 тик)

**Цель**: баланс, документация, теги.

**Зависимости**: все предыдущие.

**Файлы**:
- `docs/CHANGELOG.md` — обновить до v0.3.0.
- `docs/ROADMAP.md` — отметить все 11 фич как `[x]`.
- `docs/PROTOCOL.md` — добавить новые event-типы (BUILD, DEATH, UPGRADE, WORM_HIT).
- `tests/stress.js` — увеличить N до 60, добавить assertion на building spawn.
- `src/constants.js` — final баланс-цифры.

**Acceptance**:
- Smoke + stress 60 ботов, 0 errors, server alive.
- git tag `v0.3.0`.
- ROADMAP все `[x]`.

---

## Сводка

| Phase | Тиков | Файлов | Зависит от |
|---|---|---|---|
| 0 Pre-flight | 0.5 | 3 | — |
| 1 Grid | 2 | 5 | 0 |
| 2 Resources | 1.5 | 4 | 1 |
| 3 Tank sizes | 2 | 4 | 2 |
| 4 Build system | 2.5 | 4 | 3 |
| 5 Key+Door | 1 | 3 | 4 |
| 6 Death/Respawn | 1.5 | 3 | 4 |
| 7 Bots v2 | 2 | 4 | 3, 4 |
| 8 Worms | 1.5 | 4 | 4, 1 |
| 9 Combat | 1 | 3 | 3 |
| 10 Sharding | 3 | 6 | 1, 6 |
| 11 Final | 1 | 5 | all |
| **TOTAL** | **~19 тиков ≈ 19 часов** | | |

## Стратегия cron-tick'ов

- **Один phase за тик** (или 0.5 phase для малых).
- После каждого phase: `git add -A && git commit -m "feat(phaseN): <title>" && git tag v0.3.0-preN`.
- **Smoke + stress** после каждого phase. Если RED → `git reset --hard v0.3.0-preN-1`, репорт.
- **Verifier** — отдельный `task` на каждый phase ≥ 1 тика.
- При ≥3 ACCEPT подряд → maintenance-gate, только status.

## Открытые вопросы (из TZ §14)

Нужно решить перед Phase 3 (иначе калибровка невозможна):
1. Какой ресурс тратится на выстрел? (любой / цвет ветки)
2. Ёмкость инвентаря? (безлимит / cap)
3. Bot-Factory: атакуют по команде?
4. Черви: можно ли их убить?
5. Прокачка 5×5 = 1M: калибровка

Технические (перед Phase 10):
8. Шардинг протокол: Redis vs in-process Map.
10. Стоимость стен 10 res/HP: калибровка.

---

**Готов к старту с Phase 0 → Phase 1.**
