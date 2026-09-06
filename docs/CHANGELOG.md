# Changelog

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


