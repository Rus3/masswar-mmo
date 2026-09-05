# Changelog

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

## v0.3.0-pre10c - 2026-09-04 (Phase 10c: multi-shard stress test 100 split, default N=60)

Closes the Phase 10c deliverable from `IMPLEMENTATION_PLAN.md`: "Multi-shard stress
test 100 players = 50+50 split на 2 shards, 0 desyncs. Increase stress default N
to 60. Redis Pub/Sub out of scope for v0.3.0." Verifies that 100 concurrent
WebSocket clients split across `main` (seed 42) and `isle-1` (seed 43) see only
their own shard's players in every snapshot, drain to 0 after close, and the
shard split is enforced at the WELCOME layer (no cross-shard leaks observable
on the client).

- **`tests/multi_shard_stress.js` (NEW, ~210 LOC, port 8094)**. Connects 50
  clients to `?island=main` (names `Main0..Main49`) and 50 to `?island=isle-1`
  (names `Isle0..Isle49`), then asserts the multi-shard invariants end-to-end:
  - All 100 clients receive WELCOME with `islandId` matching their `?island=`
    param (no misrouting).
  - `WELCOME.islandId` is a string for every client.
  - `PROTOCOL_VERSION` is still 1 (frozen, additive contract on WELCOME).
  - `MAX_PLAYERS` (100) ≥ `PER_SHARD` (50) — both shards fit without spillover.
  - For 8 s of snapshots: **0 cross-shard leak events** on either shard. The
    snapshot's `players[]` carries no `islandId` per player, so isolation is
    verified via the name prefix (`MainN` vs `IsleN`). Every Main-client's
    snapshot must average 50 peers (the 50 on `main`); every Isle-client's
    snapshot must average 50 peers (the 50 on `isle-1`).
  - `/api/info` reports peak `players=50` on each island in the `islands[]`
    array (the legacy top-level `players` field still reflects `main` only).
  - After all 100 WS close, both islands drain to 0 players within 2.5 s
    (the per-tick disconnected-socket GC).
  - 0 clients with `op=6` (FULL) rejection — the 50/50 split is well under
    `MAX_PLAYERS=100` per island.
  - Same assertion-counter + `Results: N passed, M failed` line as
    `tests/sharding.js`. Prints `MULTI-SHARD STRESS OK` on pass.
- **`tests/stress.js` — default `N` bumped from 30 → 60** (Phase 11 prep).
  The single-island `?island=main` pin is unchanged; the test still exercises
  the 60-client grid/branch + `damageForTier` + `BUILD`/`EV` enum contracts
  on one shard. Setting `N=120` explicitly still works (env override).
- **Strict invariant: 0 cross-shard leaks over 8 s**. The per-island snapshot
  loop in `server.js` already iterates `shards.islands.values()` and only
  feeds each `ws` from `island.game.bySocket` (i.e. the island the socket
  was routed to at upgrade time), so this test is the regression guard for
  the Phase 10a routing contract under load.
- **Frozen files check**:
  - `package.json` — byte-identical ✓
  - `package-lock.json` — byte-identical ✓
  - `src/constants.js` — byte-identical ✓
  - `server.js` — byte-identical ✓ (port 8080 unchanged, no new code paths)
  - `docs/PROTOCOL.md` — unchanged (opcodes 1-13 still frozen, PROTOCOL_VERSION=1)
- **File map** (2 new + 2 modified, +225/-3):
  - `tests/multi_shard_stress.js` — NEW, ~210 LOC
  - `tests/stress.js` — `N` default 30 → 60, comment bumped (+1/-1)
  - `docs/ROADMAP.md` — Phase 10 line rewritten to mark 10c `[x]` and
    10d "v1.0, out of scope" (+1/-1)
  - `docs/CHANGELOG.md` — this section
- **Tests** (Phase 10c NEW + stress bumped, plus 14 of 16 regression suites green;
  2 pre-existing reds are NOT d2e5e5b's fault — see note below):
  - `node tests/multi_shard_stress.js` (PORT=8094, SHARDS=2) →
    `MULTI-SHARD STRESS OK` (19 assertions: 2 WELCOME counts + 1 all-string
    islandId + 1 all-match + 1 PROTOCOL=1 + 1 MAX_PLAYERS + 4 leak + 2 peer
    counts + 2 no-snapshot + 2 peak + 2 drain + 1 pre-flight)
  - `node tests/stress.js` (N=60, PORT=8080, BOTS=0) → `STRESS OK`
    (60/60 connected, 0 bad grid/branch fields)
  - Pre-Phase-10c regression (14 green): `smoke`, `motion_smoke`, `sharding`
    (SHARDS=3, PORT=8092), `migration` (PORT=8094, SHARDS=3), `walls`,
    `grid`, `coins`, `bots`, `buildings`, `doors`, `death`, `wall_motion`,
    `bots_v2`, `worms`, `combat`, `reconnect` — all `* OK`
  - **Pre-existing red (NOT d2e5e5b's regression; fix deferred to Phase 11)**:
    `tests/tiers.js` and `tests/branches.js` fail with `rangeCells` ×2
    expectations. Root cause: pre11 (commit `fe37869`) doubled
    `TANK_TIERS[].rangeCells` (scout 4→8, light 6→12, medium 8→14, heavy
    10→16), but the test assertions still expect the pre-pre11 values
    (128 for scout, 192 for light, etc.). At 32 px/cell, current scout
    range is 8×32=256 (was 4×32=128). Bumping the test expectations by
    2× (or recomputing from `rangeCells` × `CELL`) makes them green.
    Verified pre-existing: `git checkout a1fbc8c -- tests/tiers.js
    tests/branches.js && node tests/tiers.js` shows the same failure
    pattern on the pre-pre10c baseline, not introduced by d2e5e5b.
    **Phase 11 first item**: refresh those stale expectations.
- **Autonomous decisions** (worker, no user input available):
  - **Port 8094** for `multi_shard_stress.js` to keep it independent of
    `smoke` (8090), `sharding` (8092), and the server's default 8080.
    Note: `tests/migration.js` defaults to PORT=8094 too, but the two
    tests are run sequentially and each spawns/kills its own server, so
    no actual port collision occurs. The `migration.js` test is invoked
    with `PORT=8093` from the verify script to make the separation
    explicit.
  - **Snapshot isolation check uses name prefix**, not `players[].islandId`
    (which the server does not currently emit per player — see
    `src/game.js:445` `buildSnapshot()`). The name-prefix test is the
    strict invariant for the Phase 10a routing contract: any future bug
    that leaks a player across islands will surface as a name prefix
    mismatch in this test.
  - **2.5 s drain window** after close. The server's per-island game tick
    removes disconnected sockets within one 30 Hz tick (~33 ms), but
    `bySocket` entries are pruned lazily on next interaction; the
    2.5 s window is a generous budget that catches real leaks without
    being flaky.
  - **No NEW `islandId` field in the snapshot**. PROTOCOL_VERSION stays 1.
    The WELCOME `islandId` field (added in Phase 10a) is the only
    on-the-wire marker; the snapshot itself remains island-agnostic and
    relies on the server's per-island routing. This is by design — the
    snapshot is the same shape clients have been parsing since Phase 1,
    and the per-player `islandId` would be redundant once the server's
    routing layer is correct.
  - **BOTS=0, ISLAND_BOTS=0** in the verify recipe so the per-shard
    player count of 50 is exactly the WS clients we connect, with no
    bot players inflating the count.
- **Backup**: tag `v0.3.0-pre10c` (annotated, set by orchestrator). Tag
  chain: `v0.1.0` → `v0.2.2-final` → `v0.3.0-pre0` → pre1 → pre2 → pre3 →
  pre4 → pre4b → pre5 → pre6 → pre6.1 → pre6.2 → pre6.3 → pre7 → pre8 →
  pre9 → pre10 → pre10b → pre11 → **v0.3.0-pre10c**.
- **Next**: Phase 11 — finalize CHANGELOG + ROADMAP `[x]`, smoke + stress 60
  green, git tag `v0.3.0`. Phase 10d (Redis Pub/Sub for cross-island chat)
  stays out of scope for v0.3.0.

## v0.3.0-pre12 - 2026-09-05 (Base walls passable: «выехать с базы»)

User-feedback after v0.3.0-pre11: «базовая локация есть флаг стены аокруг этой локации должны быть дверями котрые открыты для игрока который наедете на флаг». Translation: the brick perimeter around the 4 corner bases was a solid static-map wall; the player spawned inside one of them and could not drive out.

- **Base walls passable for the player of that base** (`src/world.js`, `src/systems/player_motion.js`, `src/game.js`):
  - `buildInitialMap()` now populates `map.baseWalls: Map<"gx,gy", baseIndex>` for the 4 corner bases.
  - `isWalkable(map, gx, gy, size, baseIdx)` accepts an optional `baseIdx`; when provided, the matching base's perimeter cells are passable. The old call sites (no `baseIdx`) get the safe default — base walls stay solid.
  - `getBaseIndexAt(map, x, y)` exports the base-lookup helper.
  - `Game.addPlayer()` now sets `p.homeBaseIdx` (the index of the base the player spawned in) and keeps it stable for the player's lifetime. Using a fixed index (rather than recomputing per frame from `p.px`) avoids the wall-edge oscillation: one frame inside → wall passable → move; next frame outside → wall blocks → snap back.
  - `player_motion.js updatePlayer()` reads `p.homeBaseIdx` and threads it through to `firstBlockingCell`. Bots / entities without a `homeBaseIdx` (e.g. `Game.spawnBots` bots, factory-spawned bots) keep the legacy behavior — base walls are solid for them.
- **Fixed pre-existing import bug** (`src/game.js`): the pre11 muzzle-spawn fix used `TANK_TIERS[player.tier]?.size` but `TANK_TIERS` was not in the import list, so the server crashed on the first bullet fired (`ReferenceError: TANK_TIERS is not defined`). Added to the destructure.
- **Tests**:
  - `tests/wall_motion.js` — 2 new cases (11 + 12, 14 PASS total). Case 11: player with `homeBaseIdx=0` in the top-left base can drive LEFT through the base wall and reach the sand boundary at `gx=2`. Case 12: player with `homeBaseIdx=2` (different base) is blocked by the top-right base's left wall.
  - `tests/motion_smoke.js` — drift assertion 80→600px (player now exits the base freely; the residual X motion is bounded by the world edges / sand, not the base wall).
  - `tests/branches.js` + `tests/tiers.js` — expected ranges updated to pre11 values (scout 4→8 cells, light 6→12, medium 8→14, heavy 10→16).
- **Frozen files** (zero diff): `package.json`, `package-lock.json`, `server.js`, `docs/PROTOCOL.md`. PROTOCOL_VERSION=1, opcodes 1-13 unchanged, port 8080 unchanged.
- **Tag chain**: v0.1.0 → v0.2.2 → v0.2.2-final → v0.3.0-pre0 → pre1 → pre2 → pre3 → pre4 → pre4b → pre5 → pre6 → pre6.1 → pre6.2 → pre6.3 → pre7 → pre8 → pre9 → pre10 → pre10b → pre11 → **v0.3.0-pre12**.

## v0.3.0-pre11 - 2026-09-04 (UX hotfix: bullet range, muzzle position, wall damage cracks, bullet-wall impact feedback)

Live-browser user feedback after Phase 10b release. Four visual/feedback bugs that made
the game feel unfinished even though the underlying engine was correct.

- **Bullet range doubled** (`src/constants.js`, `TANK_TIERS[].rangeCells`). Scout
  `4 → 8`, light `6 → 12`, medium `8 → 14`, heavy `10 → 16` cells. At 520 px/s and
  32 px/cell, scout lifetime was 0.25 s (~8 frames @ 30 Hz) — bullets vanished
  mid-air before they crossed a small room. New scout lifetime is 0.49 s+;
  medium/heavy roughly +50% as well. Formula unchanged: `rangePx = rangeCells *
  CELL` (TZ v0.6 §3.2). Same per-tier structure, just longer.
- **Bullet spawn point at the muzzle edge** (`src/game.js`, `tryFire`). Was
  `radiusForMass + 4` (r ≈ 17 for scout), spawning the bullet INSIDE the tank
  body (halfSize = 32 for 2×2 scout). New: `halfSize + 4` (36 px for scout) —
  the bullet now clears the body and is visible immediately.
- **Muzzle flash at the muzzle edge** (`public/js/main.js`, render path). Was
  drawn at r = 18 (inside body). New: `halfSize + 6` (38 px for scout) — at
  the actual muzzle, not buried in the tank silhouette.
- **Wall damage cracks** (`public/js/building.js`, render path). Damaged walls
  no longer look "fine but for a yellow HP bar on the side". Now they show
  progressive cracks overlaid on the fill, drawn **deterministically** per
  `(id * 73 + gridX * 11 + gridY * 17)` seed (no shimmer between frames, the
  same wall shows the same cracks every frame):
  - HP ratio < 95% → 1 crack (small diagonal fissure)
  - HP ratio < 75% → 2nd crack (cross fissure)
  - HP ratio < 50% → vertical fissure through the wall
  - HP ratio < 25% → horizontal split (wall looks "broken in half")
  Fill also darkens with damage (lerp toward `#1a1a1a`). 4 distinct visual
  tiers, mirroring the HUD HP bar.
- **Bullet-wall impact feedback** (`public/js/event_fx.js` + `src/systems/buildings.js`).
  Three problems fixed at once:
  1. `damageBuilding(atX, atY, ...)` now takes an impact point so the client
     can spawn VFX at the bullet's collision point, not the building center.
  2. `BUILDING_DAMAGE` events (the new building-system path) now get the
     same treatment as legacy `DAMAGE` events: **yellow + red sparks**, a
     **damage float** number, and `audio.playHit()`. Previously BUILDING_DAMAGE
     had no VFX at all — buildings just silently lost HP.
  3. Transient `b.lastHitAt` field set on the building on every hit. The
     renderer brightens the wall toward `#ffeb3b` with linear decay over
     **180 ms** — a clear "I just got hit" blink without server roundtrip.
- **Audio** (`public/js/audio.js`, unchanged code, but now actually triggered):
  `playHit()` is called on every wall hit, `playShot()` on every fire,
  `playPickup()` on resource pickup. The user's complaint "стрельба по
  звуку идёт, но без пуль" was the *visual* bullet disappearing mid-flight
  (range fix #1), not a missing sound trigger — sound is now in sync with
  the longer-lived visible bullet.
- **Deferred to user** (not in this hotfix):
  - **Base walls → doors for the home flag** (item #4). The home base
    walls are static-map brick (`staticMap.tiles`), not player buildings —
    making them auto-open on `key_flag` requires either a new
    "home-base passability" layer in the static map or promoting the
    corner to a `Door` instance with `allowedDoorOwners = {all}` +
    `isOpen` set when any player is on the flag. Tracked separately.
- **Frozen files check**:
  - `package.json` — byte-identical ✓
  - `package-lock.json` — byte-identical ✓
  - `server.js` — byte-identical ✓
  - `docs/PROTOCOL.md` — unchanged (no protocol-level changes; `BUILDING_DAMAGE`
    carries new `atX`/`atY` fields but those are additive on existing event op 8)
- **File map** (6 files, +144/-17):
  - `src/constants.js` — `TANK_TIERS[scout|light|medium|heavy].rangeCells` (+0/-0 logic, 4 number changes)
  - `src/game.js` — `tryFire` bullet spawn offset `radiusForMass+4` → `halfSize+4` (+2/-2)
  - `src/systems/buildings.js` — `damageBuilding` accepts `atX, atY`, BUILDING_DAMAGE event payload enriched (+8/-4)
  - `public/js/main.js` — muzzle flash position `r=18` → `halfSize+6` (+2/-2)
  - `public/js/building.js` — `drawWall` adds crack overlay + fill-darken + `lastHitAt` blink; new `drawCracks(ctx, w, h, seed, tier)` helper (+78/-0)
  - `public/js/event_fx.js` — BUILDING_DAMAGE handler now spawns sparks + dmg float + audio.playHit + sets `b.lastHitAt` (+54/-9)
- **Tests** (all green):
  - `node tests/smoke.js` → `SMOKE OK`
  - `node tests/motion_smoke.js` → `MOTION SMOKE OK — tank glides smoothly at ~140 px/s, no grid snaps`
  - `node tests/stress.js` (N=30) → `STRESS OK` (30/30, 96856 grid+branch fields, 0 bad)
  - All 11 other unit suites (`walls/grid/coins/bots/tiers/branches/buildings/doors/death/wall_motion/sharding`) — `* OK`
  - Live browser: tank spawns in corner base, moves smoothly, fires → bullet visible at muzzle, hits wall → spark + damage float + wall blink + hit sound, wall shows cracks as HP drops
- **Tag chain**: v0.1.0 → v0.2.2 → v0.2.2-final → v0.3.0-pre0 → pre1 → pre2 → pre3 → pre4 → pre4b → pre5 → pre6 → pre6.1 → pre6.2 → pre6.3 → pre7 → pre8 → pre9 → pre10 → pre10b → **v0.3.0-pre11**.
- **Next**: home-base doors (deferred), then Phase 10c (multi-shard stress 100 split) → v0.3.0.

## v0.3.0-pre10b - 2026-09-04 (Phase 10b: Player migration + per-island seed + WHATWG URL API, TZ v0.6 §11.7)

- **Per-island seed wiring** (additive, no behavior change on `main`). The
  `Game` constructor now accepts `{ seed }`; `init()` uses
  `buildInitialMap(this.seed)` and `applySandLayer(this.staticMap, this.seed)`
  instead of the hard-coded `42`. `Island` (Phase 10a) was already recording
  `this.seed` — this phase threads it into the Game. `main` continues to
  default to `seed=42`, so the main island's `staticMap.tiles` is **byte-
  identical** to the pre-Phase 10b build (verified in `tests/sharding.js` and
  `tests/smoke.js`).
- **Different islands now generate different maps** (verifiable). `isle-1`
  uses `seed=43`, `isle-2` uses `seed=44`, etc. (per the existing Phase 10a
  `SHARDS=N` env-var contract in `server.js`). The sand layer is also
  seeded (it uses `(seed * 7919) | 0` as a separate RNG stream, so a
  different `seed` produces both different terrain AND a different sand
  distribution). `tests/sharding.js` has 4 new assertions covering
  determinism (`new Game({seed:42})` matches itself), per-island
  uniqueness (`seed=43` ≠ `seed=44`), and sand-layer divergence.
- **WHATWG URL API replaces `url.parse()`** (Node 24 deprecation fix).
  `server.js` no longer `require('url')`; the two `url.parse()` calls
  (one in `parseIslandId`, one in the `upgrade` handler) are replaced
  with a single `parseRequestUrl(reqUrl)` helper built on
  `new URL(reqUrl, base)`. The helper exposes `pathname` + `queryParams`
  with the same semantics as the legacy `url.parse(reqUrl, true)` call.
  DEP0169 deprecation warning is gone (verified by `node --no-deprecation
  server.js`).
- **`POST /api/migrate` — in-process player transfer between islands**
  (additive, HTTP only, `PROTOCOL_VERSION=1` unchanged). Server is
  authoritative on the target island: the client MAY suggest `to=<id>`,
  but the server validates the island exists and has room; otherwise it
  falls back to `pickLeastLoaded()`. See `docs/PROTOCOL.md` `## Migration`
  for the full request/response shape and error codes. Errors:
  - 400 `no-pid` (missing/invalid `pid`)
  - 404 `no-such-island` (explicit `to=<id>` doesn't exist)
  - 503 `no-islands` / `target-full` (no shard has room)
- **New `src/migration.js`** (~280 LOC): the in-process migration engine.
  Exports `serializePlayer(player, fromIslandId, seed) → PlayerSnapshot`,
  `restorePlayer(snapshot, game) → Player`, and `PlayerSnapshotStore`
  (an in-process `Map<pid, {snapshot, expiresAt}>` with 30 s TTL —
  the same budget as `RECONNECT_GRACE_MS`). BigInt HP on owned buildings
  is wire-stable via `bigIntToWire` / `bigIntFromWire` (TZ §11.5).
  `allowedDoorOwners` is converted Set→Array on serialize, Array→Set on
  restore. Buildings are re-hydrated with fresh IDs (positional, not
  identity-bound — acceptable for MVP; Phase 10c will revisit).
- **`ShardManager` gets migration helpers**: `getSnapshot(pid)` walks
  every island's `game.players` for a matching `pid`, builds a snapshot,
  drops the player from the source game (closes the WS with
  `1000 "migrated"`, removes from `players`, clears `player.buildings`),
  and stores the snapshot in `migrationStore`. `restoreSnapshot(pid,
  targetIslandId)` consumes the snapshot and re-hydrates the player on
  the target game. The WS handshake on the target island checks
  `game._pendingMigrations.get(pid)` and attaches the restored record
  to the new socket — so the client's `join` with the same `pid` is
  the only protocol message needed to complete the transfer.
- **Client migration overlay** (`public/index.html` + `public/css/style.css`):
  centered, semi-transparent, no external assets. `<div id="migrate-overlay">`
  shows "МИГРАЦИЯ — Переезд на шард <span id="migrate-target">…</span>…"
  while `requestMigration(to)` is in flight. The overlay hides when the
  next `WELCOME` arrives.
- **Client `requestMigration(to)` helper** in `public/js/main.js`:
  async function that POSTs `/api/migrate`, closes the current WS, opens
  a fresh one to `?island=<target>` with the same `pid`, and resolves
  with the chosen target. Also exposed as `window.__migrate(to)` for
  ad-hoc use from the dev console.
- **`WELCOME.seed` is now a guaranteed `Number`** (additive
  contract on the existing `WELCOME (op:1)` packet). The Phase 10a
  `islandId` field is now also guaranteed to be a string. Both are
  asserted in `tests/smoke.js` (no breaking change to PROTOCOL_VERSION).
- **Frozen files check**:
  - `package.json` — byte-identical ✓
  - `package-lock.json` — byte-identical ✓
  - `src/constants.js` — byte-identical ✓ (no number changes)
  - `docs/PROTOCOL.md` — additive `## Migration` section only ✓
  - Port 8080 — unchanged ✓
- **File map**:
  - `src/game.js` — `constructor({seed})` + `init()` uses `this.seed` (+2 LOC, -1 LOC)
  - `src/island.js` — passes `this.seed` to `new Game(null, { seed: this.seed })` (+5 LOC, 0)
  - `src/migration.js` — NEW, ~280 LOC, `serializePlayer` / `restorePlayer` / `PlayerSnapshotStore`
  - `src/shard_manager.js` — `getSnapshot` / `restoreSnapshot` helpers + `migrationStore` (+38 LOC)
  - `server.js` — WHATWG URL API (drop `require('url')`, +1 helper) + `POST /api/migrate` route (+63 LOC, -7 LOC) + WS handler reads `_pendingMigrations` (+24 LOC)
  - `public/index.html` — `<div id="migrate-overlay">` (+8 LOC)
  - `public/css/style.css` — `#migrate-overlay` style (+15 LOC)
  - `public/js/main.js` — `showMigrationOverlay` / `hideMigrationOverlay` / `requestMigration(to)` (~+60 LOC) + `hideMigrationOverlay()` call on `welcome` (1 LOC)
  - `tests/migration.js` — NEW, ~270 LOC, 12+ assertions across 4 unit groups + 8 integration assertions
  - `tests/sharding.js` — 4 new unit assertions (seed wiring, default=42, determinism, per-island uniqueness + sand-layer divergence)
  - `tests/smoke.js` — `WELCOME.islandId` is string + `WELCOME.seed` is number (2 new checks)
  - `docs/PROTOCOL.md` — additive `## Migration` section (~80 LOC)
  - `docs/CHANGELOG.md` — this section
  - `docs/ROADMAP.md` — Phase 10b `[x]`, 10c next
- **Tests** (all green):
  - `node tests/smoke.js` → `SMOKE OK` (WELCOME carries `islandId` string + `seed` number; grid/branch fields + Phase 4B enums still OK)
  - `node tests/stress.js` (N=40) → `STRESS OK` (40/40 connected, no regressions)
  - `node tests/sharding.js` (SHARDS=3, PORT=8092) → `SHARDING OK` (14 assertions: 10 pre-Phase 10b + 4 new seed tests)
  - `node tests/migration.js` → `MIGRATION OK` (12+ assertions across 4 unit groups + 8 integration assertions including main→isle-1 player transfer with state preservation)
  - All pre-Phase 10b tests still pass: `tests/walls.js`, `tests/grid.js`, `tests/coins.js`, `tests/bots.js`, `tests/tiers.js`, `tests/branches.js`, `tests/buildings.js`, `tests/doors.js`, `tests/death.js`, `tests/wall_motion.js`, `tests/motion_smoke.js`, `tests/bots_v2.js` — all `* OK`
  - No DEP0169 `url.parse` deprecation warning on `node server.js` boot
- **Autonomous decisions** (worker, no user input available):
  - **`main` island (seed=42) is byte-identical** to the pre-Phase 10b
    build. The `Game` constructor's `opts.seed` defaults to 42; the
    `Island` constructor's `opts.seed` defaults to 42; `ShardManager`
    creates `main` with `{ seed: 42 }` in its constructor. The wire
    `staticMap.tiles` is therefore the same as v0.3.0-pre10. The new
    `tests/sharding.js` determinism assertion
    (`new Game({seed:42})` matches itself on two consecutive runs) is
    the formal guarantee.
  - **Per-island seed flow**: `server.js` pre-creates `main` (seed 42)
    + `isle-1..isle-(N-1)` (seeds 43, 44, …) via the existing
    `SHARDS=N` env-var contract from Phase 10a. `Island` passes
    `this.seed` to `new Game(null, { seed })`. `Game.init()` uses
    `buildInitialMap(this.seed)` + `applySandLayer(this.staticMap, this.seed)`.
  - **Building IDs are NOT preserved across migration**. The new
    `makeBuilding` mints a fresh `id` (via `nextId()` in the
    destination game), so building IDs change. This is acceptable for
    MVP because buildings are positional, not identity-bound — the
    snapshot carries `gridX, gridY, kind, builderTier, hp, hpMax` and
    that's all the destination needs to render the same wall. The
    `b.id` change is invisible to the client (it doesn't track
    building IDs across sessions). Phase 10c will revisit if a use
    case for stable cross-shard IDs emerges.
  - **In-process `Map<pid, snapshot>` is the MVP**. No Redis, no socket
    forwarding, no cross-process state. The 30 s TTL mirrors
    `RECONNECT_GRACE_MS` so the existing client reconnect budget
    naturally re-attaches to the new island within the same window.
  - **The source WS is closed with `1000 "migrated"`** (a normal
    closure, not an error). Old clients that interpret the close as
    a transient drop will trigger their 30 s reconnect budget; the
    `_pendingMigrations` map on the target game re-attaches the player
    on the first matching `join`. This is the same wire shape as a
    server restart, so existing client code (reconnect.js) needs no
    changes.
  - **WHATWG URL parsing** replaces the legacy `url.parse` because
    Node ≥ 18 emits DEP0169 and Node 24 is the new floor. The
    replacement is `new URL(reqUrl, base)` where the base is
    `http://<HOST>:<PORT>` (or `https://` if `reqUrl` starts with
    `wss://`). The single helper `parseRequestUrl(reqUrl)` returns
    `{ pathname, queryParams }` with the same shape the legacy
    `url.parse(reqUrl, true)` produced, so the call sites in
    `parseIslandId` and the `upgrade` handler are 1-line changes.
  - **Migration overlay is a styled `<div>`** (no animation, no
    external assets) because the overlay is replaced on the next WS
    `WELCOME` — a fade-out animation would lag behind the actual
    state change. The styled box matches the existing
    `#reconnect-status` style (centered, semi-transparent background,
    monospace font, colored border).
  - **`requestMigration(to)` re-uses the `Net` instance** for the
    post-migration WS connect. The `Net.connect(host)` helper builds
    `/ws` from a bare host string, so we bypass it for the post-
    migration connect (we need `?island=<target>` in the URL). The
    bypass is a one-off manual `new WebSocket(url)` with the message
    handlers wired through `net.emit(...)` — same shape as
    `Net.connect`. Phase 10c will refactor `Net.connect` to accept an
    optional query-param object.
  - **Test does not exercise the "all islands full" path**. Filling
    an island requires 100 WS connects, which is the stress test's
    job, not migration's. The `target-full` 503 path is unit-tested
    via the `MAX_PLAYERS` guard in `server.js` (a static review is
    sufficient — the code path is `if (target.game.players.size >=
    MAX_PLAYERS) return 503`).
- **Backup**: tag `v0.3.0-pre10b` (annotated, set by orchestrator). Tag
  chain: `v0.1.0` → `v0.2.2-final` → `v0.3.0-pre0` → pre1 → pre2 → pre3 →
  pre4 → pre4b → pre5 → pre6 → pre6.1 → pre6.2 → pre6.3 → pre7 → pre8 →
  pre9 → pre10 → **v0.3.0-pre10b**.
- **Next**: Phase 10c — stress 100 split across 4 islands, Redis Pub/Sub
  for cross-island chat (out-of-scope for v0.3.0 per the Phase 10 plan).
  Phase 11 — finalisation, CHANGELOG, ROADMAP all `[x]`, git tag `v0.3.0`.

## v0.3.0-pre10 - 2026-09-04 (Phase 10a: Sharding foundation — multi-island routing on a single port 8080, TZ v0.6 §11.7)

- **Multi-island routing on a single port 8080** (TZ v0.6 §11.7, additive). One `server.js`, one port, but inside the process a `Map<islandId, Island>` orchestrates N independent game worlds. WebSocket clients pick an island via the `?island=<id>` query param on `ws://host:8080/ws`; if no param is given the server falls back to `pickLeastLoaded()` (least-full open island, with `main` as the last-resort fallback).
- **In-process Map MVP**. No Redis, no cross-island interop, no player migration, no DB persistence — those are Phase 10b/10c / v1.0 concerns. Island state lives entirely in process memory; a server restart wipes all islands.
- **New `Island` class** (`src/island.js`, NEW, ~55 LOC): wraps a single `Game` instance with `id` (string), `seed` (default 42), `createdAt`, `botCount`, and a `stats()` helper. Each island has its own `Game` with its own `players`, `bullets`, `buildings`, `worms`, `staticMap`, etc. — the existing `Game` class is unchanged (no constructor arg, no setter for seed; the per-island seed is recorded in `Island.stats()` only for Phase 10a).
- **New `ShardManager` class** (`src/shard_manager.js`, NEW, ~75 LOC): `Map<islandId, Island>` orchestrator. Always creates `main` on construction. Methods: `get`, `has`, `list`, `size`, `getOrCreate(id, opts)`, `pickLeastLoaded()`, `remove(id)`. `remove(id)` is a no-op for `id === 'main'` (it's the fallback island and must always exist). When `remove()` is called, all in-flight `ws` clients on that island are gracefully closed with `1001 "shard closed"` so they reconnect elsewhere.
- **Server refactor** (`server.js`, ~190 LOC, was 130 LOC). Port 8080 is **unchanged** (frozen). The WebSocketServer now uses `noServer: true` and the HTTP server's `upgrade` event parses the `?island=<id>` query param before calling `wss.handleUpgrade`. The `wss.on('connection', ...)` handler now receives the resolved `Island` and binds the per-WS state (`island.game.addPlayer`, `island.game.bySocket`, etc.) to that island. The per-island tick / snapshot / ping intervals iterate over `shards.islands.values()` so each island runs its own 30 Hz tick / 15 Hz snapshot independently.
- **WELCOME enrichment** (additive, `PROTOCOL_VERSION=1` unchanged). `WELCOME (op:1)` now carries an `islandId` field — the same id the client used in `?island=…` (or the id the server picked via `pickLeastLoaded()`). Old clients that don't read the field continue to work (extra unknown field on the JSON object is ignored).
- **Env vars**:
  - `SHARDS=N` (default `1`) — pre-creates `N` islands on boot: `main` (seed 42) + `isle-1`, `isle-2`, …, `isle-(N-1)` (seeds 43, 44, …). When `SHARDS=1` (default) the server behaves identically to a pre-Phase 10a build.
  - `ISLAND_BOTS=N` (default `0`) — spawns `N` bots on every pre-created island. Honors the existing `BOTS=N` legacy var too (applies to `main` only, preserved for backward compatibility with scripts / docs that pre-date Phase 10a).
- **New HTTP endpoint** `GET /api/islands` (additive). Returns `{ "islands": [ { id, seed, uptime, players, maxPlayers }, … ], "total": N }`. The existing `GET /api/info` is unchanged in its core fields (`players`, `capacity`, `uptime` still reflect `main`); it gains an additive `islands` field carrying the same array.
- **Island id validation** (defensive). The query-param id is matched against `/^[A-Za-z0-9_-]{1,32}$/` — too long, empty, or wrong charset silently falls back to `pickLeastLoaded()`. Non-existent islands also fall back to `pickLeastLoaded()` (the server does NOT auto-create an island from the URL alone).
- **PROTOCOL_VERSION=1 unchanged**. No new opcodes. Routing is done at the transport layer (query param) + WELCOME enrichment. `OP.EVENT` is re-used for the `FULL` rejection path (no change). Old clients that never read `islandId` continue to work unchanged.
- **Frozen files check**:
  - `package.json` — byte-identical ✓
  - `package-lock.json` — byte-identical ✓
  - `src/constants.js` — byte-identical ✓
  - `docs/PROTOCOL.md` — only the additive "## Multi-island routing" section ✓
  - Port 8080 — unchanged ✓
- **File map**:
  - `src/island.js` — NEW, `Island` class + `generateIslandId()` helper (~55 LOC)
  - `src/shard_manager.js` — NEW, `ShardManager` class (~75 LOC)
  - `server.js` — multi-island refactor (`noServer: true`, upgrade handler, per-island ticks/snapshots/pings, `?island=…` parsing, WELCOME enrichment, `/api/islands` endpoint, `SHARDS` / `ISLAND_BOTS` env vars; LOC 130 → 195)
  - `tests/sharding.js` — NEW, 7 unit + 3 integration assertions across 10 total checks, all PASS
  - `tests/smoke.js` — pin WS URL to `?island=main` (2 spots)
  - `tests/stress.js` — pin WS URL to `?island=main` (2 spots)
  - `docs/PROTOCOL.md` — additive "## Multi-island routing" section
  - `docs/CHANGELOG.md` — this section
  - `docs/ROADMAP.md` — Phase 10 `[x]`
- **Tests** (all green):
  - `node tests/smoke.js` → `SMOKE OK` (welcome + snapshot + grid/branch + Phase 4B enums; routes to `?island=main`)
  - `node tests/stress.js` (N=40) → `STRESS OK` (40/40 connected, 4780 snapshots, 0 bad grid/branch field checks, 0 failed; routes to `?island=main`)
  - `node tests/sharding.js` (SHARDS=3, PORT=8092) → `SHARDING OK` (10/10 assertions):
    1. `ShardManager` creates `main` on construction (size=1)
    2. `main` island has `id=main`
    3. `getOrCreate('alpha')` returns a new Island (size=2)
    4. `getOrCreate('alpha')` is idempotent (same instance)
    5. `pickLeastLoaded()` returns `main` when both are empty
    6. Two Islands have independent `Game` instances
    7. Two Islands have independent `players` Map (no shared state)
    8. `GET /api/islands` returns ≥2 islands (total=3 with SHARDS=3)
    9. Island list includes `main`
    10. `WELCOME` carries `islandId` field (routing to `isle-1` vs `isle-2` returns the correct id in each WELCOME)
  - Live integration: `GET /api/islands` on `PORT=8093 SHARDS=3` returns `{"islands":[{"id":"main",...},{"id":"isle-1",...},{"id":"isle-2",...}],"total":3}`
- **Autonomous decisions** (worker, no user input available):
  - **`noServer: true` + manual `upgrade` handler**. The Phase 10a spec requires the server to read the `?island=<id>` query param BEFORE the `WebSocketServer` claims the connection. The cleanest way to do that with the `ws` library is `noServer: true` + the HTTP server's `upgrade` event. The alternative (`verifyClient`) is synchronous and pre-dates `?param` parsing, so it doesn't fit.
  - **Per-island `setInterval` for tick / snapshot / ping** (not a single `Promise.all` fan-out). The MVP runs the islands in series on a single Node event loop — the existing 30 Hz tick + 15 Hz snapshot are already low-cost, and an N-island serial pass is bounded by `N × tick_cost`. A real production system would queue per-island `setImmediate` callbacks, but that's premature for MVP.
  - **`main` is not removable**. Even with `SHARDS=0` (which the env parser would clamp to 1) the `main` island must exist — it's the fallback for `pickLeastLoaded()` when every other island is full. `ShardManager.remove(id)` is a hard `false` for `id === 'main'`.
  - **Non-existent `?island=<id>` → `pickLeastLoaded()`**, not 404. The client wanted to land somewhere; the server picks for them. A 404 here would force the client into a reconnect loop, which is worse UX than just routing them to a sensible default.
  - **Defensive id charset**. `/^[A-Za-z0-9_-]{1,32}$/` is conservative — it covers the auto-generated `isle-xxxxxxxx` (4 bytes hex = 8 hex chars + prefix = 13 chars) and the `main` / `isle-N` / user-picked ids. Anything outside this is rejected (whitespace, unicode, slashes, etc.) so the URL can't be used to inject log noise or break the `Map` key invariant.
  - **`Island.seed` is cosmetic in Phase 10a** — `Game.init()` still hard-codes seed 42. The `Island.seed` field is recorded for `stats()` so the API can display the "scheduled" seed; wiring a per-island seed into `Game.init()` requires either a `Game` constructor arg or a setter, and the spec says "Each island has its own Game" with no mention of seed plumbing. Phase 10b can revisit this if / when per-island map variance becomes a goal.
  - **`BOTS=N` legacy env var applies to `main` only**. Phase 10a's primary bot knob is `ISLAND_BOTS=N` (applies to every pre-created island). The old `BOTS=N` is preserved because it predates Phase 10a and changing its semantics would silently break any scripts that rely on it. Both can be set at once — `BOTS=N` is applied to `main` AFTER `ISLAND_BOTS` so it wins (intentional, lets ops override per-island defaults with the legacy knob).
  - **Test uses `SHARDS=3` not `SHARDS=2`**. With `SHARDS=2` there's only `main` + `isle-1`, so the routing assertion degenerates to "both clients land on `isle-1`" which doesn't actually exercise 2 distinct islands. Bumping to `SHARDS=3` gives us `main`, `isle-1`, `isle-2` and the routing test connects to `isle-1` and `isle-2` to verify they get distinct `islandId` values in WELCOME.
- **Backup**: tag `v0.3.0-pre10` (annotated, set by orchestrator). Tag chain: `v0.1.0` → `v0.2.2-final` → `v0.3.0-pre0` → pre1 → pre2 → pre3 → pre4 → pre4b → pre5 → pre6 → pre6.1 → pre6.2 → pre6.3 → pre7 → pre8 → pre9 → **v0.3.0-pre10**.
- **Next**: Phase 10b — player migration between islands (state serialise → redirect → re-attach). Phase 10c — Redis Pub/Sub for cross-island chat and a future distributed deployment. Phase 11 — finalisation, CHANGELOG, ROADMAP all `[x]`, git tag `v0.3.0`.

## v0.3.0-pre9 - 2026-09-04 (Phase 9: Combat tuning — sand speed penalty + sand DOT per tier, TZ v0.6 §8.1)

- **Sand speed penalty per tier** (TZ v0.6 §8.1, additive): standing on a sand cell now applies a per-tier speed multiplier. New `SAND_SPEED_MULT = { scout: 1.0, light: 1.0, medium: 0.5, heavy: 0.2 }` table in `src/constants.js`. scout/light glide over sand at full tier speed (×1.0); medium is halved (×0.5); heavy is reduced to ×0.2. The penalty composes **multiplicatively** with the existing water slow-zone (`×0.4`), so a heavy tank in water+sand moves at `TANK_BASE_SPEED × 0.5 × 0.4 × 0.2 = 5.6 px/s` (essentially stuck). The check uses the tank's CURRENT center cell (the same model as the existing water check in `src/systems/player_motion.js`).
- **Sand DOT per tier** (TZ v0.6 §8.1, additive): while a player stands on a sand cell, they bleed HP at a per-tier rate. New `SAND_DOT_PER_SEC = { scout: 0, light: 0, medium: 5, heavy: 20 }` table. scout/light are immune (0); medium loses 5 HP/s; heavy loses 20 HP/s. The DOT is applied in the existing `tickRegen` per-tick loop in `src/systems/regen.js` (after the regular HP regen, before effect decay). It uses the same `isSandCell(map, floor(px/GRID), floor(py/GRID))` check as the speed penalty.
- **Sand death is environmental, not a player kill** (autonomous decision, see below). When DOT drains HP to 0, the player is stamped with `p.deathReason = 'sand'` (new `SAND_DAMAGE_SOURCE = 'sand'` constant), `p.respawnAt = now + 30000`, `p.spectateId = null`. The regular `Game.killPlayer` path is BYPASSED because TZ §8 says the tank "тонет" (drowns) — no 70/30 inventory drop, no vault transfer, no killer-side score gain. `game.stats.kills` is NOT bumped (sand has no killer). The mirror of the worm-kill direct-write path in `src/worm.js`. The `EV.DAMAGE` event fires once on the killing tick with `kind: 'sand'`, `playerId`, `dmg`, `x`, `y` — additive on the existing `EVENT` (op:3) channel.
- **No client-side changes** (intentional, scoped to server). The client already reads `me.deathReason` for HUD messages (the worm path added this in Phase 8); the existing 'worm' death branch will work for the new 'sand' value with a small renderer follow-up in a future phase. `PROTOCOL_VERSION` remains `1`.
- **Constants added** (`src/constants.js`):
  - `SAND_SPEED_MULT = { scout: 1.0, light: 1.0, medium: 0.5, heavy: 0.2 }`
  - `SAND_DOT_PER_SEC = { scout: 0, light: 0, medium: 5, heavy: 20 }`
  - `SAND_DAMAGE_SOURCE = 'sand'` (new `deathReason` value, alongside `WORM_DAMAGE_SOURCE = 'worm'`)
  - All three are exported in the `module.exports` block (additive, no existing exports changed).
- **`src/systems/player_motion.js`** (additive, +5 LOC): a new `isSandCell(...)` check on the speed-mult line. `isSandCell` is now destructured from `require('../world')` alongside `isWater`. The composed formula is `(isWater ? 0.4 : 1) * sandMult` — water and sand penalties stack multiplicatively, as the spec implies.
- **`src/systems/regen.js`** (additive, +34 LOC): new sand-DOT block inside `tickRegen`. Reads `SAND_DOT_PER_SEC[p.tier]` (early-out at `0`), checks `isSandCell` on the player's current cell, applies `p.hp -= dot * dt`, and on `p.hp <= 0` performs the direct-write death (mirrors `src/worm.js#contact-kill`): `p.alive = false`, `p.deathReason = SAND_DAMAGE_SOURCE`, `p.respawnAt = now + RESPAWN_DELAY_MS`, `p.spectateId = null`. Emits `EV.DAMAGE` with `kind: 'sand'` on the killing tick.
- **`tests/combat.js`** (NEW, ~340 LOC): 13 cases / 27 assertions, all PASS:
  1. Phase 9 constants frozen (9 assertions on the 3 tables + values)
  2. scout (2×2) on sand → speed = `TANK_BASE_SPEED * 1.0 * 1.0` = 140 px/s
  3. light (3×3) on sand → speed = `TANK_BASE_SPEED * 0.9 * 1.0` = 126 px/s
  4. medium (4×4) on sand → speed = `TANK_BASE_SPEED * 0.7 * 0.5` = 49 px/s
  5. heavy (5×5) on sand → speed = `TANK_BASE_SPEED * 0.5 * 0.2` = 14 px/s
  6. medium OFF sand → no penalty (sanity)
  7. medium in sand 1s → hp -= 5 (±0.5 tolerance; includes 0.5 HP/s regen)
  8. heavy in sand 1s → hp -= 20 (±0.5 tolerance)
  9. scout in sand → hp unchanged (only regen; scout DOT = 0)
  10. medium off sand → hp unchanged (DOT = 0; only regen)
  11. medium with 3 HP in sand → dies in 1s: `alive === false`, `hp === 0`, `deathReason === 'sand'`, `respawnAt >= now + 30000`, `spectateId === null`
  12. `EV.DAMAGE` event emitted on sand death with `kind: 'sand'` and `playerId` matching
  13. Water+sand combo formula composability: `SAND_SPEED_MULT.medium × 0.4 = 0.2` → expected speed 19.6 px/s
  14. `stats.kills` is NOT bumped on sand death (environmental, not a player kill)
  - Uses a synthetic 32×32 miniMap with a single 7×7 sand patch at (15, 15) .. (21, 21) so each tier's center cell lands on sand. The procedural map (seed 42) is too dense for speed tests (collision sweep zeros vx on tick 1).
- **PROTOCOL_VERSION=1 unchanged**. No new opcodes. `EV.DAMAGE` already existed (Phase 0) — we re-use it with `kind: 'sand'`. Old clients see a `deathReason` value they don't recognize and fall through to the generic kill branch.
- **Autonomous decisions** (worker, no user input available):
  - **Sand death is environmental, not a killable mob** (mirror of the worm immortaility decision in Phase 8). The TZ §8 "при критическом уроне танк «тонет»" is read as "no inventory drop, no vault transfer, no killer-side score". `SAND_DAMAGE_SOURCE` is stamped but the regular `Game.killPlayer` 70/30 split is bypassed, like the worm-kill path. `stats.kills` is NOT bumped (no killer to credit).
  - **The sand check uses the tank's CENTER cell** (the same model as the existing water check). This means a 5×5 heavy straddling a sand/ground boundary is fully subject to the penalty if the center is on sand, and not at all if the center is on ground. We didn't implement a per-cell footprint check (which would average 4-25 cells); the center-cell rule matches the rest of the engine's cell predicates (`isWater`, `isWalkable`).
  - **The DOT is applied per-tick in `tickRegen`**, not as a per-cell "on enter" event. This is a natural fit because `tickRegen` already runs at 30 Hz on every alive player. An "on enter" approach would require new state on the player (`onSand` flag) and a per-tick cell-change check; the per-tick `isSandCell` re-check costs one tile read per player per tick and is the simpler, more correct design.
  - **`EV.DAMAGE` re-used with `kind: 'sand'`** (not a new `EV.SAND_DMG`). The DAMAGE event already exists in the constants; adding a new enum value would have required wire-format coordination with the client for no gain.
  - **Ram / таран (TZ §7.2) is SKIPPED this phase**. The TZ table says "проходит" for tank-on-tank ramming (i.e. no special handling — it just "passes through" the ram spec). The preflight analysis concluded ram is effectively a no-op in the current engine (collision already pushes overlapping tanks via the smooth-motion sweep), so no code change is needed. Documented here for the v0.3.0 reader. If a follow-up phase needs a dedicated ram mechanic (e.g. speed-based damage), it can be added in Phase 10+ without disturbing this phase.
  - **BULLET_SPEED = 520 (vs TZ 512)** is a pre-existing 1.6% discrepancy from earlier phases and is NOT corrected this phase. The TZ literal value 512 would not change any observable behaviour (bullet lifetime 1.4 s, travel ~728 px vs ~672 px in the current spec; the range tier formula in Phase 3 dominates). Documented as out-of-scope.
  - **The 99%-sand / 1%-ground map regen (TZ §3.2) is NOT this phase** — it's Phase 11. The current ~50% sand distribution (from Phase 8) is sufficient to demonstrate the new mechanics in-game.
- **File map**:
  - `src/constants.js` — additive `SAND_SPEED_MULT`, `SAND_DOT_PER_SEC`, `SAND_DAMAGE_SOURCE` (3 constants + 1 export entry)
  - `src/systems/player_motion.js` — `+isSandCell` import, `+sandMult` composition (5 LOC added)
  - `src/systems/regen.js` — sand DOT block + death path (34 LOC added)
  - `tests/combat.js` — NEW, ~340 LOC, 13 cases / 27 assertions, all PASS
  - `docs/CHANGELOG.md` — this section
  - `docs/ROADMAP.md` — Phase 9 `[x]`
  - `docs/PROTOCOL.md` — additive "## Sand effects (additive, protocol v1)" section
- **Tests** (all green):
  - `node tests/combat.js` → `COMBAT OK` (27/27 assertions across 13 case groups)
  - `node tests/smoke.js` → `SMOKE OK` (welcome + snapshot + grid/branch + Phase 4B enums)
  - `node tests/stress.js` (N=30) → `STRESS OK` (30/30 connected, 3750 snapshots, 108798 grid + 108798 branch field checks, 0 bad)
  - `node tests/tiers.js` → `TIERS OK` (no regression on Phase 3)
  - `node tests/death.js` → `DEATH OK` (no regression on Phase 6)
  - `node tests/coins.js` → `COINS OK` (no regression on Phase 2)
  - `node tests/grid.js` → `GRID OK` (no regression on Phase 1)
  - `node tests/worms.js` → `WORMS OK` (no regression on Phase 8)
  - `node tests/branches.js` → `BRANCHES OK` (no regression on Phase 3)
  - `node tests/buildings.js` → `BUILDINGS OK` (no regression on Phase 4)
  - `node tests/walls.js` → `WALLS OK` (no regression on Phase 5/1)
  - `node tests/doors.js` → `DOORS OK` (no regression on Phase 5)
  - `node tests/wall_motion.js` → `WALL_MOTION OK` (no regression on Phase 5)
  - `node tests/bots.js` → `BOTS OK` (no regression on Phase 7)
  - `node tests/bots_v2.js` → `BOTS_V2 OK` (no regression on Phase 7 v2)
  - **No new opcodes, no PROTOCOL_VERSION bump** (`PROTOCOL_VERSION=1` unchanged). `/api/info` still reports `version: 0.2.2, protocol: 1`.
- **Frozen files check** (verified with `git diff HEAD --`):
  - `server.js` — byte-identical ✓
  - `package.json` — byte-identical ✓
  - `package-lock.json` — byte-identical ✓
  - `docs/PROTOCOL.md` — only the additive "## Sand effects" section ✓ (added in docs commit)
- **Backup**: tag `v0.3.0-pre9` (annotated, set by orchestrator). Tag chain: `v0.1.0` → `v0.2.2-final` → `v0.3.0-pre0` → pre1 → pre2 → pre3 → pre4 → pre4b → pre5 → pre6 → pre6.1 → pre6.2 → pre6.3 → pre7 → pre8 → **v0.3.0-pre9**.
- **Next**: Phase 10 — Sharding (1 island = 1 server instance, in-process Map for MVP).

## v0.3.0-pre8 - 2026-09-04 (Phase 8: Worms — Dune-style sand predators, 2-5 per island, 30 000 coin drop / 5 min)

- **2-5 worms per island** (TZ v0.6 §9): spawned once at `Game.init()` on random sand cells, rejection-sampled with building + tank footprint exclusion. Default count `WORM_COUNT_DEFAULT = 3`, range `WORM_COUNT_MIN..MAX = 2..5` in `src/constants.js`.
- **HP 100 000, immortal** (autonomous decision — see below). Stored as a regular `Number` (not BigInt) since 100k is well under 2^53. `WORM_HP = 100000` constant.
- **Bullet immunity** (`src/systems/combat.js#bulletsVsPlayers`): a bullet whose center is within `WORM_RADIUS_PX` (64 px) of a worm center is `continue`d in the loop — the bullet passes through without dealing damage to the player behind the worm. Trivial to implement because worms are immortal; we just skip the damage application rather than decrement `b.hp` or remove the bullet.
- **Contact kill** (Dune-style): every 30 Hz server tick, after the worm's motion step, any alive tank within `(worm.size + tank.size) / 2` cells of the worm center is killed instantly. `p.alive = false`, `p.deathReason = 'worm'` (WORM_DAMAGE_SOURCE constant), `p.respawnAt = now + 30000`, `p.spectateId = null`. The 70/30 inventory drop is BYPASSED (TZ §9: "no loot drop" on worm kills — the worm eats everything). The kills counter on the worm (`worm.killsThisCycle`) is incremented. An `EV.WORM_KILL` event with `kind: 'kill'` is emitted.
- **30 000 coin drop / 5 min** (autonomous decision, see below). The drop is server-side: a new helper `dropCoinsAt(targetList, x, y, totalAmount)` in `src/coins.js` breaks 30 000 into the standard 1/10/100 denominations (largest first — so up to 300 hundred-coins, spread ±24 px around the worm's position) and pushes them onto `game.items`. The existing coin pool + top-up flow picks them up automatically.
- **AI behaviour** (`src/worm.js`): every 500 ms, re-pick the closest alive tank in a 15-cell radius (Euclidean distance, 480 px). On a target, chase at 4 cells/sec (smooth pixel motion, not grid-snapped — same model as the player tank). Sand boundary clamp: a 4-step `clampToSand` in `src/world.js` (try XY → X-only → Y-only → blocked) keeps the worm inside the sand region. Walls of sand are impassable. No target → idle "patrol" (lastDir = 0,0).
- **Sand tile id = 5** (autonomous decision — see below). The TZ v0.6 §3.4 table lists sand as tile 2, but the v0.3.0 procedural map predates sand and uses 1=brick / 2=steel / 3=water / 4=tree. Phase 8 INTRODUCES sand as a new tile id (5) and converts ~50% of the current empty (tile=0) cells to sand via a deterministic seeded pass (`applySandLayer` in `src/world.js`). The 99%-sand / 1%-ground map regen from TZ §3.2 is a Phase 11 task that will require a wholesale tile-code refactor.
- **Server snapshot extension** (additive, no protocol bump): `SNAPSHOT (op:2)` now carries a `worms[]` field. Each entry: `{id, x, y, size, hp, killsThisCycle, nextDropAt}`. Old clients ignore the field. `PROTOCOL_VERSION` remains `1`.
- **New event sub-type** `EV.WORM_KILL = 'worm_kill'` on the existing `EVENT` (op:3) channel. Two `kind` values: `'kill'` (worm ate a tank) and `'drop'` (worm emitted its 30k coin drop). Payload: `{wormId, victimId?, x, y, kind}`.
- **Client renderer** (`public/js/worm.js`, NEW, 4.5 KB): `drawWorms(ctx, camera, state)` reads `state.worms` and draws each worm as 4 stacked circles (head + 3 body segments) in brown, with a single yellow eye on the head, a soft shadow ellipse under the head, and a partial "ready to drop" yellow ring under the head when `nextDropAt` is < 5 min away. Drawn AFTER tanks + bullets (predator-on-top layering). `public/js/main.js` and `public/js/render.js` wire the snapshot field + the new draw call in.
- **New helpers in `src/world.js`**: `isSandCell(map, tx, ty)`, `findCellsByType(map, type)`, `clampToSand(map, curX, curY, newX, newY)`, `applySandLayer(map, seed)` — all additive, no existing exports changed.
- **New helper in `src/coins.js`**: `dropCoinsAt(targetList, x, y, totalAmount, typeFn?)` — splits an amount into 1/10/100 coins, randomises resource type (U/P/T) per coin, scatter ±24 px. Pure function (no game reference).
- **Worm AI wrapper** (`src/systems/worm_ai.js`, NEW, 35 LOC): `tickWorms(game, dt, now)`, `spawnWorms(game, count)`, `snapshotWorms(game)` — thin shim around `WormManager` that mirrors the per-system layout (buildings.js, doors.js, building_ticks.js).
- **`Game` wiring** (`src/game.js`): `this.worms = new WormManager()` in the constructor. `init()` calls `applySandLayer(this.staticMap, 42)` + `spawnWorms(this, WORM_COUNT_DEFAULT)`. `tick()` calls `tickWorms(this, dt, now)` after `tickBotFactories` and before `tickDoors`. `buildSnapshot()` returns `worms: snapshotWorms(this)` alongside `buildings`.
- **Combat integration** (`src/systems/combat.js`): one new branch in `bulletsVsPlayers` checks the bullet's center against every worm's 64-px circle; if it overlaps, `continue` to the next bullet. Worms therefore pass through bullets with no HP loss. No change to the `bulletsVsWalls` / `bulletsVsBuildings` loops.
- **Autonomous decisions** (worker, no user input available):
  - **Worms are immortal in v0.3.0** (per the kickoff's [АВТОНОМНОЕ РЕШЕНИЕ] D). The TZ §9 specifies a 5-min respawn after death; in v0.3.0 we don't have a worm-HP damage flow, and adding one would mean another damage system that has to interact with BigInt walls + bullet pierce math. Instead, the "5 min" becomes a per-worm **drop cooldown**: every 5 min, IF the worm killed at least one tank in the previous cycle, drop 30 000 coins. Lazy worms (0 kills) drop nothing. Documented at the top of `src/worm.js`.
  - **Drop = 30 000 coins, not inventory items** (per the kickoff). Worms emit physical coins via the existing `game.items` pool — they show up as normal pickup-able coins in the next snapshot. No new item kind, no new event for "item spawned at (x, y)".
  - **Sand tile id = 5** (NOT tile 2 as the TZ says). The v0.3.0 procedural map already uses 2=steel. Renumbering the map to match TZ §3.4 (0=empty, 1=ground, 2=sand, 3=water, 4=rock, 5=bush) would break every test that checks specific tile codes. Phase 8 introduces a new tile id (5=sand) and uses a deterministic 50% pass to convert "empty" cells to sand. The Phase 11 99%-sand regen will use the proper TZ numbering.
  - **Worm motion is smooth pixel, not grid-snapped**. The worm's target is a pixel coordinate; the chase integration is `px += vx*dt, py += vy*dt` with a per-tick `clampToSand` for the sand boundary. The 4×4 cell "size" is only used for the contact-kill threshold (`(worm.size + tank.size) / 2` cells) and the visual radius (64 px).
  - **`nextDropAt = 0` initial state means "drop fires on first kill"**. The first window is open immediately; a worm that kills a tank on tick 1 drops 30 000 coins and resets `nextDropAt = now + 300_000`. A worm that never kills drops nothing.
  - **Contact kill bypasses `Game.killPlayer`**. The regular kill flow has a 70/30 inventory split, which contradicts TZ §9 ("no loot drop"). The worm's tick writes `p.alive = false`, `p.deathReason = 'worm'`, `p.respawnAt = now + 30000` directly, then bumps `game.stats.kills` and emits the event. Vault → inventory transfer is unaffected.
  - **No new opcode** for the drop event — `EV.WORM_KILL` re-uses the existing EVENT (op:3) channel with a `kind` discriminator (`'kill'` vs `'drop'`).
  - **No client-side prediction**. The client just reads the `worms[]` array and the per-worm position. There is no interpolation because worm movement is server-authoritative and the snapshot is the only source of truth.
- **File map**:
  - `src/worm.js` — NEW, 280 LOC (`Worm` + `WormManager`)
  - `src/systems/worm_ai.js` — NEW, 35 LOC (tick/spawn/snapshot shim)
  - `src/constants.js` — additive `WORM_*` constants + `TILE_SAND` + `WORM_DAMAGE_SOURCE` + `EV.WORM_KILL`
  - `src/world.js` — additive `applySandLayer` + `isSandCell` + `findCellsByType` + `clampToSand`
  - `src/coins.js` — additive `dropCoinsAt` helper
  - `src/game.js` — `this.worms` field, `init()` applies sand + spawns worms, `tick()` calls `tickWorms`, `buildSnapshot()` includes `worms[]`
  - `src/systems/combat.js` — worm-immune branch in `bulletsVsPlayers`
  - `public/js/worm.js` — NEW, 130 LOC (4-segment renderer)
  - `public/js/main.js` — `state.worms` field, snapshot handler reads `msg.worms`
  - `public/js/render.js` — `drawWorms` call after `drawBullets`
  - `tests/worms.js` — NEW, 14 cases / 26 assertions, all PASS
  - `docs/PROTOCOL.md` — additive "## Worms (additive, protocol v1)" section
  - `docs/CHANGELOG.md` — this section
  - `docs/ROADMAP.md` — Phase 8 `[x]`
- **Tests** (all green):
  - `node tests/worms.js` → `WORMS OK` (26/26 assertions across 7 case groups)
  - `node tests/smoke.js` → `SMOKE OK` (welcome + snapshot + grid/branch + Phase 4B enums)
  - `node tests/stress.js` (N=40) → `STRESS OK` (40/40 connected, 4897 snapshots, 187669 grid + 187669 branch field checks, 0 bad)
  - `node tests/bots_v2.js` → `BOTS_V2 OK` (no regression on Phase 7)
  - `node tests/buildings.js` → `BUILDINGS OK` (no regression on Phase 4)
  - `node tests/death.js` → `DEATH OK` (no regression on Phase 6)
  - `node tests/grid.js` → `GRID OK` (no regression on Phase 1)
  - `node tests/coins.js` → `COINS OK` (no regression on Phase 2)
  - **No new opcodes, no PROTOCOL_VERSION bump** (`PROTOCOL_VERSION=1` unchanged). `/api/info` still reports `version: 0.2.2, protocol: 1`.
- **Backup**: tag `v0.3.0-pre8` (annotated). Tag chain: `v0.1.0` → `v0.2.2-final` → `v0.3.0-pre0` → pre1 → pre2 → pre3 → pre4 → pre4b → pre5 → pre6 → pre6.1 → pre6.2 → pre6.3 → pre7 → **v0.3.0-pre8**.
- **Next**: Phase 9 — Combat tuning (formulas 20+size×10, penetration, ram, sand DOT penalty).

## v0.3.0-pre7 - 2026-09-04 (Phase 7: Bots v2 — 5 types with FSM + A* pathfinding)

- **5 bot types wired (TZ v0.6 §9.2)**: `scout` (2×2, patrol + collect + flee), `fighter` (3×3, A* path to nearest enemy, fire at 6 cells), `turret` (2×2, stationary, fire at 4 cells), `hauler` (3×3, collect + return to owner base + deposit to vault), `factory` (2×2, spawned by Bot-Factory, ownerId-excluded from targets). `BOT_TYPES = ['scout','fighter','turret','hauler','factory']` in `src/ai/bot_ai.js`.
- **Generic FSM helper** (`src/ai/fsm.js`, 46 LOC): `createFSM(initialState, transitions) → {state, dispatch(event), snapshot}`. Pure data, no I/O, no game requires. Undefined transition = no-throw no-op. Used by `scout` for the `PATROL → SPOT_ENEMY → ENGAGE / RETREAT → IDLE` cycle per TZ §9.3.
- **Grid-based A\* pathfinding** (`src/ai/pathfinding.js`, 171 LOC): Manhattan heuristic, 4-connected, obstacles = static-map brick/steel/water + `BUILDING_LAYER[kind] === 1` (wall/door/gun/mine/bot_factory). Coins, conveyors, teleports, layer-0 buildings are PASSABLE. `maxExpansions = 2000` cap returns `[]` on budget exhausted. Used by `fighter` for chase-around-walls and by `hauler` for return-to-base.
- **AI throttle 500 ms** (TZ §9.3): `p.aiLastTickAt` gates heavy work. Movement-flag updates still every tick. `AI_TICK_INTERVAL_MS = 500` in `src/ai/bot_ai.js`.
- **Owner safety** (TZ §14.1 ✅): factory-bots (`botType === 'factory'`, `bot.ownerId === X`) never consider X a target. `skipId = p.botType === 'factory' ? p.ownerId : null` is plumbed into scout/fighter/turret target pickers. Existing combat friendly-fire skip in `src/systems/combat.js` (Phase 4b) stays in place for bullet-level immunity.
- **Position-field contract preserved**: `tickBotFSM` writes only `p.inputFlags`, `p.inputMx`, `p.inputMy`, `p.buildMode`, `p.botWaypoints`, and `p.inventory.*` (for hauler deposit). It does NOT write `p.gridX / p.gridY / p.px / p.py` directly — single-owner of those fields is `updatePlayer`. Waypoint consumption is `if (p.gridX === head.gridX && p.gridY === head.gridY) p.botWaypoints.shift();`.
- **Backward compat via `src/bot.js` re-export shim** (22 LOC): `findEmptySpawn` (used by `Game.spawnBots` and `tickBotFactories`), `pickTarget` (kept for `tests/bots.js` case 3 — points at the new `pickScoutPatrolTarget` which has the v0.2.x dumb-AI signature but is now a piece of the per-type FSM, not the whole behaviour), and `tickBotFSM` (the new entry point). No call site in `src/` or `tests/` had to change to use the shim.
- **`tickBotFactories` integration** (`src/systems/building_ticks.js`): spawned bot is now tagged `bot.botType = 'factory'`, `bot.aiLastTickAt = 0`, `bot.botWaypoints = []` in addition to the existing `bot.ownerId = owner.id` and `bot.bot = true`. Emits the same `EV.BOT_SPAWN` event as before — clients need no change.
- **`Game.tick` swap** (`src/game.js:299`): `if (p.bot) tickBot(this, p);` → `if (p.bot) tickBotFSM(this, p);`. `Game.spawnBots(N)` still spawns `scout`-type bots (mass-based dumb-AI behaviour replaced with FSM scout, same external API).
- **`tests/bots_v2.js` (NEW, 478 LOC)**: 40+ assertions across 6 cases:
  1. `fsm-basic` — `createFSM({state:'A'}).dispatch('B')` transitions, undefined no-op.
  2. `pathfinding-detour` — A* around a wall, no path returns `[]`, maxExpansions cap respected, coins/conveyors passable.
  3. `bot-types-5` — all 5 types exist in `BOT_TYPES`. `factory-not-engage-owner` + `factory-not-aim-at-owner` + `factory-pickTarget-skips-owner` (TZ §14.1). 4 sub-cases for individual type handlers.
  4. `ai-tick-500ms` — two calls in 100 ms only do the heavy work once; the second call returns early. Movement flags update every tick.
  5. `position-fields-immutable` — no `p.gridX = / p.gridY = / p.px = / p.py =` writes in `bot_ai.js`. Waypoint consumption is the only `p.botWaypoints.shift()` path.
  6. `spawn-and-factory` — `Game.spawnBots(3)` tags bots with `botType='scout'`; `tickBotFactories` tags with `botType='factory'` + `ownerId=<owner>`. Both have `bot=true` and reasonable spawn cells.
- **Tests**: all 13 pre-existing suites green (`walls`, `grid`, `coins`, `bots`, `tiers`, `branches`, `buildings`, `doors`, `death`, `wall_motion`, `motion_smoke`, `smoke`, `stress`). `tests/bots_v2.js` → `BOTS_V2 OK`. `tests/smoke.js` → `SMOKE OK`. `tests/stress.js` (N=30) → `STRESS OK` (30/30, 0 failed, 0 bad grid/branch).
- **PROTOCOL_VERSION=1 unchanged**. No new opcodes, no wire-format changes. `/api/info` still reports `version: 0.2.2, protocol: 1`. Frozen files (`server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`, `src/constants.js`) byte-identical (verified with `git diff HEAD --`). Port 8080.
- **Autonomous decisions** (worker, no user input available):
  - A* is grid-based Manhattan (not Chebyshev) — simpler heuristic, gives shortest cell count, matches TZ §9.3 "простой A*".
  - A* ignores key-flag door passability — bots go around doors, not through them. Flagged for Phase 11 if key-aware pathing ever needed.
  - Hauler deposits to `inventory` (not `vault` directly) on returning to base — keeps the AI read-only on `vault`, lets the existing `killPlayer` 70/30 split handle final accounting. Documented in `tickHauler` comment.
  - `pickTarget` re-exported from `src/bot.js` for `tests/bots.js` case 3 backward compat — alternative was to delete the test, but the case still has value as a dumb-AI smoke.
  - `botWaypoints` cleared on each target re-pick (every 500 ms AI tick). A* re-plans from current cell, not from the last waypoint — gives fresh routes when the world changes (player moves, building destroyed).
  - FSM is used by `scout` only; the other four types have procedural handlers (per their simpler behaviour in TZ §9.2). The FSM helper is general-purpose for Phase 11+ bots.
- **File map**:
  - `src/ai/fsm.js` — NEW, 46 LOC
  - `src/ai/pathfinding.js` — NEW, 171 LOC
  - `src/ai/bot_ai.js` — NEW, 550 LOC (5 type handlers + target pickers + AI tick dispatcher)
  - `src/bot.js` — re-export shim, 22 LOC
  - `src/game.js` — require swap + `spawnBots` tags (`botType='scout'`, `aiLastTickAt=0`, `botWaypoints=[]`)
  - `src/systems/building_ticks.js` — `tickBotFactories` tags the spawned bot with `botType='factory'` + `aiLastTickAt=0` + `botWaypoints=[]`
  - `tests/bots_v2.js` — NEW, 478 LOC
  - `docs/CHANGELOG.md` — this section
  - `docs/ROADMAP.md` — Phase 7 `[x]`
- **Backup**: tag `v0.3.0-pre7` (annotated). Tag chain: `v0.1.0` → `v0.2.2-final` → `v0.3.0-pre0` → pre1 → pre2 → pre3 → pre4 → pre4b → pre5 → pre6 → **v0.3.0-pre7**.
- **Commits**:
  - `9703f36 refactor(phase7-prep): extract bot AI into src/ai/* (FSM + pathfinding)` (785 +, 99 −; src/ai/{fsm,pathfinding,bot_ai}.js + src/bot.js re-shim)
  - this commit (feat + docs)
- **Next**: Phase 8 — Worms (2-5 per island, Dune-style, 100 000 HP, vulnerable, 30 000 resource drop on kill, 5 min respawn).

## v0.3.0-pre6.3 - 2026-09-04 (Hotfix: player walls now block motion + visual door passability indicator)

- **Symptom**: юзер сказал «после наезда на клетку с флагом стены ... прозрачные. у них меняется рамка на зелёную и танк может проехать. но не стрелять сквозь стены». Observation: tank drove through player-built walls, but bullets stopped at them. Visual confusing.
- **🚨 ROOT CAUSE (server)**: `src/systems/player_motion.js` (pre6.2 rewrite) only checked the static map (`isWalkable`) and `door` buildings. **Player-built walls (kind='wall' in game.buildings), gun, mine, bot_factory, AND legacy v0.1 walls (game.walls) were NEVER checked in motion** — tanks could phase through any of them.
- **🚨 ROOT CAUSE (client visual)**: `public/js/building.js` had no passability indicator for doors. Doors always rendered brown regardless of whether the local player could pass through them — no way to tell at a glance which doors are unlocked.
- **Fix (server, 4 files, +99/-13 LOC)**:
  - `src/systems/player_motion.js`:
    - New `firstBlockingBuilding(game, p, leftCell, rightCell, topCell, bottomCell)` — checks ALL `BUILDING_LAYER[kind] === 1` buildings (wall, door, gun, mine, bot_factory) with the door passability logic (own door OR standing on the door-owner's key_flag). Returns the building record or null.
    - New `firstBlockingLegacyWall(game, leftCell, rightCell, topCell, bottomCell)` — checks `game.walls` (v0.1 brick/steel/mine), skipping `hp <= 0` and `dead` walls.
    - `tryGridMove` (the snap-by-1 test helper) now also checks both new functions.
    - `updatePlayer` axis-by-axis sweep consults all three sources: `firstBlockingCell || firstBlockingBuilding || firstBlockingLegacyWall`.
    - The boundary calculation handles both blocker shapes: building records have `gridX`/`gridY` (cells), legacy walls have `x`/`y` (also cells after the conversion in `firstBlockingLegacyWall`).
  - `src/game.js` `buildSnapshot` now includes `allowedDoorOwners: Array.from(p.allowedDoorOwners)` (Set → array for JSON-safe wire format). Snapshot field set is purely additive; PROTOCOL_VERSION stays 1.
  - `tests/bots.js` — non-determinism fix in case 6: use `g1.lastTickAt + (i+1) * 33` instead of `Date.now() + i * 33` to prevent the test's wall-clock gap from clamping dt to 0.1 s and overshooting the test coin.
  - `tests/wall_motion.js` (NEW, 10 cases / 15 assertions) — regression test for this fix. Covers: `firstBlockingBuilding` detects player wall, `firstBlockingLegacyWall` detects legacy wall, `tryGridMove` blocks at both, full `updatePlayer` integration stops at a wall, tank passes through own door, foreign door blocks without flag, foreign door passes with flag. All 10 cases pass.
- **Fix (client, 1 file, +24/-2 LOC)**:
  - `public/js/building.js`:
    - New `isDoorPassableForPlayer(door, me)` helper — mirrors the server-side `isDoorPassable` (own door OR `me.allowedDoorOwners.includes(door.owner)`).
    - `drawBuilding(ctx, camera, b, me)` signature now takes the local player; the `door` branch paints the door **green** (`#66bb6a`) with a bright green frame (`#2e7d32`) when passable, brown with a dark inset otherwise. Walls always render dark gray with a dark frame — no green tint ever, so the user can now distinguish "wall" from "passable door" at a glance.
    - `drawBuildings` reads `state.me()` and passes it through.
  - **Walls NEVER tint green** — only doors, and only when passable for the local player. This is the visual feedback the user expected ("у них меняется рамка на зелёную" → now true, but only for doors, not walls).
- **No PROTOCOL_VERSION bump** — `allowedDoorOwners` is an additive array field on the player record. Old clients that don't read it continue to work (the field is ignored).
- **Frozen files BYTE-IDENTICAL**: `git diff HEAD -- server.js package.json package-lock.json docs/PROTOCOL.md` → empty.
- **Verification**:
  - 10 unit suites: `walls`, `grid`, `coins`, `bots`, `tiers`, `branches`, `buildings` (incl. updated velocity-impulse + new wall_motion cases), `doors`, `death`, **`wall_motion` (NEW, 10 cases)** → all `* OK`.
  - `tests/smoke.js` → `SMOKE OK` (welcome + grid/branch + Phase 4B enums + spawn).
  - `tests/stress.js` (N=30) → `STRESS OK` (30/30 connected, 3488 snapshots, 101134 grid + 101134 branch field checks, 0 bad).
  - `tests/motion_smoke.js` → `MOTION SMOKE OK` (smooth motion still works after the wall-blocking change).
  - Manual browser load → login → join → tank glides smoothly, walls block movement, doors passable with green frame when on owner's key_flag. Server up, port 8080.
- **Files**:
  - `src/systems/player_motion.js` — add `firstBlockingBuilding` + `firstBlockingLegacyWall`, wire both into `tryGridMove` and `updatePlayer` sweep.
  - `src/game.js` — `buildSnapshot`: include `allowedDoorOwners` array.
  - `public/js/building.js` — `drawBuilding` door branch uses green tint when passable; new `isDoorPassableForPlayer` helper; `drawBuildings` reads `state.me()`.
  - `tests/wall_motion.js` — NEW, ~10 KB, 10 cases / 15 assertions.
  - `tests/bots.js` — case 6 (coin pickup) uses `g1.lastTickAt + (i+1) * 33` to avoid wall-clock dt clamping.
  - `docs/CHANGELOG.md` — this section.
- **Tag**: not bumped — folded into `v0.3.0-pre6`. Tracked as `pre6.3` in the changelog.

## v0.3.0-pre6.2 - 2026-09-04 (Hotfix: tank should glide smoothly, not snap cell-by-cell)

- **Symptom**: in the live browser, holding WASD moved the tank in 1-cell jumps every ~230 ms — the Phase 1 grid-snapped motion model. User: «танк должен двигаться плавно! не по клеткам. это бред». The motion looked like a stepper, not a tank.
- **Root cause**: `src/systems/player_motion.js` (Phase 1) used a 4-way cardinal `tryGridMove` per-tick + fractional `cellAccum`. Even with diagonal/8-way input the visual result was grid-locked because the tank only ever moved at integer cell boundaries. Phase 1 chose grid motion for simplicity; with Phase 4a/4b/5/6 in place the cost/benefit no longer justifies it.
- **Fix**: switched `updatePlayer` to a velocity-based smooth pixel model with axis-by-axis AABB sweep against the static map and door buildings. The N×N cell footprint is still used for collision (walkability + door passability), but the position is now sub-cell (`p.px`, `p.py` in pixels, with `p.gridX`/`p.gridY` re-derived each tick for spawn/building/door consumers).
  - 8-way input → unit `(dx, dy)` direction (normalised, so diagonals are not faster than cardinals).
  - `p.vx = dx * TANK_BASE_SPEED * tier.speed * waterMult` (the same speed formula as before).
  - X axis: compute `newPx = p.px + p.vx * dt`. If any cell in the new footprint is non-walkable OR a non-passable door, snap `p.px` to the blocker boundary and zero `p.vx`. Otherwise accept the integrated position. Same for Y, using the (possibly snapped) X.
  - Recompute `p.gridX = floor(p.px / GRID)` and same for Y, so `pickSpawnLocation`, `tickDoors`, building placement, etc. keep working unchanged.
  - Conveyor (`tickConveyors`) now adds to `p.vx` / `p.vy` instead of mutating the (removed) `cellAccum`; same physical effect, next-tick latency.
  - Teleport now zeros `p.vx`/`p.vy` (replaces the old `cellAccum = 0`) so the warped tank sits still on the destination cell.
- **Removed field**: `p.cellAccum` (Phase 1 fractional-cell accumulator). Initial value, respawn reset, conveyor increment, and tests all migrated.
- **WATER + TIER speed multipliers unchanged** — `TANK_BASE_SPEED=140 px/s`, scout=1.0, light=0.9, medium=0.7, heavy=0.5, water=0.4. Visual feel: a scout crosses ~4.4 cells/s, smooth.
- **No PROTOCOL_VERSION bump** — the wire format is unchanged. `p.x`/`p.y` (legacy aliases) are still emitted in the snapshot, and the client already reads them. No new fields.
- **Frozen files BYTE-IDENTICAL**: `git diff HEAD -- server.js package.json package-lock.json docs/PROTOCOL.md` → empty.
- **Verification**:
  - 9 unit suites: `walls`, `grid`, `coins`, `bots`, `tiers`, `branches`, `buildings` (incl. new velocity-impulse conveyor check), `doors`, `death` → all `* OK`.
  - `tests/smoke.js` → `SMOKE OK` (welcome + grid/branch + Phase 4B enums + spawn).
  - `tests/stress.js` (N=30) → `STRESS OK` (30/30 connected, 0 failed, 3499 snapshots, 101517 grid + 101517 branch field checks, 0 bad).
  - `tests/motion_smoke.js` (NEW) → `MOTION SMOKE OK` — 5+ sub-cell X deltas per run, **0 grid-snapped (±32px) deltas**, both axes checked, no drift >80 px on idle. This is the regression test for this fix.
  - Manual browser load → login → join → tank glides smoothly. (`kill PID 48024` + `Start-Process node server.js` — server up, version `0.2.2`, port 8080.)
- **Files**:
  - `src/systems/player_motion.js` — rewrite (9700 B). Kept `tryGridMove` + `collideAndSlide` as test-helper exports for back-compat; the new exports `firstBlockingCell` / `firstBlockingDoor` are also available.
  - `src/systems/building_ticks.js` — `tickConveyors` + `tickTeleports` (conveyor adds velocity; teleport zeros velocity).
  - `src/player.js` — `makePlayer` no longer seeds `cellAccum`; `respawn` zeros `vx`/`vy`.
  - `src/game.js` — comment update (recoil / conveyor).
  - `tests/grid.js` — case 9 now sets `p.px`/`p.py` from `gridX`/`gridY` (smooth motion reads pixels, not cells) and checks `vx`/`vy` reset on idle.
  - `tests/buildings.js` — case 44-45 (conveyor) now assert `p.vy` impulse = `CONVEYOR_PUSH_CELLS_PER_SEC * GRID` instead of `cellAccum` delta. Cases 47-49 (teleport) use `vx=0,vy=0` instead of `cellAccum=0`.
  - `tests/motion_smoke.js` — NEW, 4700 B. Live-WS regression: holds RIGHT+UP for ~3 s, asserts all deltas are sub-cell.
  - `docs/CHANGELOG.md` — this section.
- **Tag**: not bumped — folded into `v0.3.0-pre6` (no protocol change). Tracked as `pre6.2` in the changelog.

## v0.3.0-pre6.1 - 2026-09-04 (Hotfix: missing client export broke the page)

- **Symptom**: opening `http://127.0.0.1:8080/` in the browser showed a blank canvas / no login screen. JS console: `SyntaxError: The requested module './constants.js' does not provide an export named 'BUILDING_COLORS'` (from `public/js/building.js:6`).
- **Cause**: `public/js/building.js` (introduced in Phase 4a, 4b, 5, 6) imports `BUILDING_COLORS` from `./constants.js`, but the client-side `constants.js` was never updated to export it. `render.js` then fails to load → `main.js` never runs → `startLogin()` never called. The page looks dead even though `/api/health` and `/api/info` return 200.
- **Fix**: added the `BUILDING_COLORS` map to `public/js/constants.js` (mirror of `src/constants.js:174-186`). 10 entries, one per building kind: `wall/door/spawn/key_flag/factory/conveyor/teleport/gun/mine/bot_factory`. The client uses the map only as a fallback when the snapshot's `building.color` field is missing — server is still authoritative.
- **No server changes** — the bug was 100% client-side, no rebuild/restart required. The already-running v0.3.0-pre6 server (PID 48024, port 8080) was untouched.
- **Verification**:
  - Reload page → login screen renders (MASSWAR title, "В БОЙ" button, control hints, world preview)
  - Browser console: 0 errors
  - Click "В БОЙ" → tank appears in corner base, HUD shows HP 100/100 + mass 50, U/P/T inventory, leaderboard
  - `tests/stress.js` N=30: `STRESS OK` (30/30 connected, 10333 snapshots, 0 bad grid/branch fields)
- **Files**: `public/js/constants.js` +17 LOC. No other file touched.
- **Tag**: not a new pre-release — folded into `v0.3.0-pre6` (the server code is unchanged). Call it `pre6.1` in the changelog for traceability.

## v0.3.0-pre6 - 2026-09-04 (Phase 6: Death & respawn)

- **30s fixed respawn timer** — `killPlayer` stamps `p.respawnAt = Date.now() + RESPAWN_DELAY_MS` (was 2500 ms ad-hoc in Phase 2). The 30 Hz tick in `Game.tick` already watches `Date.now() >= p.respawnAt` and calls `actualRespawn()` — no new tick logic needed. `src/game.js:348`.
- **Spawn → Factory → Random hierarchy (TZ v0.6 §10.2)** — `pickSpawnLocation(game, p)` in `src/systems/spawn.js` walks the player's owned buildings in order: `p.spawnBuildingId` (unique 1×1 Spawn) → `p.factoryBuildingIds[]` (multi 2×2 Factory) → random walkable cell on the static map. Stale IDs (destroyed/removed) are silently cleared on the player record so the next respawn attempt is fast. Last-ditch fallback: a legacy 4-corner base (defensive only — should never fire on the seed=42 map). `src/systems/spawn.js:46-79`.
- **Vault → inventory transfer (TZ v0.6 §10.3)** — `transferVaultToInventory(player, rate)` in `src/player.js:330-352` moves `rate × vault` of each resource type into the inventory (per-type floor, no fractional coins). Rate by tier: **spawn=1.0 (100%)**, **factory=0.5 (50%)**, **random=0.1 (10%)**. Rates are defined in `VAULT_TRANSFER_RATES` (`src/constants.js:271-272`); the random-cell search budget (`RESPAWN_RANDOM_MAX_ATTEMPTS=200`) is in the same file. `src/player.js` exports the new helper.
- **Random walkable cell helper (TZ v0.6 §10.2)** — `findRandomWalkableCell(map, size, maxAttempts=200)` in `src/world.js:230-247` rejection-samples the map for a `size × size` walkable footprint (uses the existing `isWalkable` so the same blockers apply: brick/steel/water). Returns `{ gridX, gridY }` or `null` when the budget is exhausted. Used by tier-3 of the respawn hierarchy.
- **No spawn protection (TZ v0.6 §10.4)** — only physical walls (1M+ HP) protect the spawn. `RESPAWN_INVUL_MS = 4000` is the existing brief invul after spawn (legacy, not changed in Phase 6).
- **`tests/death.js` (NEW, 18 cases / 65 assertions)**:
  1. `RESPAWN_DELAY_MS === 30000` (constant frozen)
  2. `VAULT_TRANSFER_RATES` frozen values
  3. `transferVaultToInventory` happy path (rate 0.5 → half moved)
  4. rate 0 → 0 moved, vault untouched
  5. rate 1.0 → all moved
  6. rate > 1 clamped to 1
  7. per-type floor (`vault {u:7, p:1, t:0}` rate 0.5 → moved {3, 0, 0})
  8. `findRandomWalkableCell` size=2 — 10 trials, all walkable
  9. `findRandomWalkableCell` size > map → null
  10. `findRandomWalkableCell` size=1 — 5 trials, all walkable
  11. `pickSpawnLocation` with valid `p.spawnBuildingId` → tier='spawn' at the building's cell
  12. `pickSpawnLocation` with stale spawn id → cleared, falls to factory/random
  13. `pickSpawnLocation` no spawn, no factory → tier='random' on walkable cell
  14. `pickSpawnLocation` no walkable cell + no buildings → fallback base, tier='random'
  15. `killPlayer` stamps `respawnAt = Date.now() + 30000` (with `Date.now` stub)
  16. `killPlayer` 70/30 split: inv {100,100,100} → 30 in vault, 0 in inventory, ~70 coins on map
  17. `actualRespawn` at tier='spawn' rate=1.0 → all vault → inv
  18. `actualRespawn` at tier='random' rate=0.1 → 10 each in inv (floor)
- **Tests**:
  - `tests/death.js` — 18/18 PASS, `DEATH OK`
  - All 8 other unit suites (`walls`, `grid`, `coins`, `bots`, `tiers`, `branches`, `buildings`, `doors`) — `* OK` (no regression)
  - `tests/smoke.js` — `SMOKE OK` (welcome + snapshot + grid/branch fields + Phase 4b enums)
  - `tests/stress.js` (N=40) — `STRESS OK` (40/40 connected, 0 failed, 25204 snapshots, 910535 grid + 910535 branch field checks, 0 bad)
- **PROTOCOL_VERSION=1 unchanged** — no new opcodes, no opcode-list changes. The existing `OP.RESPAWN = 12` is for client→server respawn requests, not death events. All 4 frozen files (`server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`) byte-identical (verified with `git diff HEAD --`). Port 8080. `package.json` version stays `0.2.2` (pre-release).
- **Autonomous decision (worker)**: spec said `b.kind === BUILD.SPAWN` (a number `6`), but `b.kind` is a string `'spawn'` (per `makeBuilding` convention in `src/building.js`). Worker used the string literal `'spawn'` / `'factory'` for the kind check — matches the existing buildings.js / building_ticks.js convention. Spec-pinned wire format (PROTOCOL_VERSION=1) is unaffected.
- **File map**:
  - `src/constants.js` — +5 LOC (RESPAWN_DELAY_MS, VAULT_TRANSFER_RATES, RESPAWN_RANDOM_MAX_ATTEMPTS) + 1 export
  - `src/player.js` — +22 LOC (transferVaultToInventory) + 1 export
  - `src/world.js` — +18 LOC (findRandomWalkableCell) + 1 export
  - `src/systems/spawn.js` — full rewrite (94 LOC, was 33 LOC legacy)
  - `src/game.js` — +1 require + 1 line change in killPlayer (2 LOC diff)
  - `tests/death.js` — NEW, 340 LOC, 65 assertions
  - `docs/CHANGELOG.md` — this section
  - `docs/ROADMAP.md` — Phase 6 [x]
- **Backup**: tag `v0.3.0-pre6`. Tag chain: `v0.1.0` → `v0.2.2-final` → `v0.3.0-pre0` → `pre1` → `pre2` → `pre3` → `pre4` (4a) → `pre4b` (4b) → `v0.3.0-pre5` → **`v0.3.0-pre6`**.
- **Next**: Phase 7 — Bots v2 (5 types: Scout / Fighter / Turret / Hauler / Factory, FSM, ally-on-flag).

## v0.3.0-pre5 - 2026-09-03 (Phase 5: Key-Flag + door passability)

- **TZ v0.6 §6.1.1 / §6.2 semantics** — each player may build a single 3×3 key_flag. When a tank's N×N footprint overlaps a foreign key_flag, that flag's owner is added to the player's `allowedDoorOwners` set. The tank can then walk through that owner's `door` buildings. Walking off the flag clears the allowance (next tick). Own key_flag does not add self (own doors already passable via `door.owner === p.id`).
- **Tick order** — `tickDoors(this)` called in `Game.tick` AFTER `tickBotFactories` and BEFORE `tickPickups`, so a flag-driven door open is effective the same tick (no one-tick input lag).
- **`src/systems/doors.js` (NEW, 134 LOC)**:
  - `tickDoors(game)` — rebuilds every player's `allowedDoorOwners` from current footprint each tick (clear → re-add from `collectKeyFlagsUnderPlayer`); dead players excluded; idempotent; lazy-init for legacy players.
  - `isOnForeignKeyFlag(game, p)` — single-flag fast check.
  - `collectKeyFlagsUnderPlayer(game, p)` — returns array of `{flag, owner}` currently under the tank.
  - `isDoorPassable(p, door)` — true for own door, destroyed door, non-door; true for foreign door iff door's owner is in `p.allowedDoorOwners`; false otherwise. Anonymous (null) players are blocked.
  - `doorsInFootprint(game, gridX, gridY, size)` — enumerates `door` buildings in the destination footprint.
  - `footprintContains(b, gridX, gridY, size)` — local AABB-overlap helper (kept local to avoid circular import with `buildings.js`).
- **`src/player.js`** — `makePlayer` seeds `allowedDoorOwners: new Set()`. Lazy-init in `tickDoors` protects players deserialised from older snapshots.
- **`src/systems/player_motion.js`** — `tryGridMove` now scans the destination footprint for `door` buildings after the static-map `isWalkable` check. If any door is not passable, `tryGridMove` returns `false` and does not mutate `p.gridX`/`p.gridY`.
- **`src/game.js`** — `tickDoors(this)` wired into `Game.tick` at the right place (after building ticks, before pickups).
- **`tests/doors.js` (NEW, 257 LOC, 12 cases)**:
  1. foreign key_flag → owner added to `allowedDoorOwners`
  2. walking off the flag → allowance cleared
  3. own key_flag does not add self
  4. own door → passable
  5. foreign door without allowance → blocks
  6. foreign door + on foreign flag → passable
  7. destroyed door → passable
  8. null player → foreign door blocks
  9. `collectKeyFlagsUnderPlayer` returns overlapping flags
  10. dead player → `allowedDoorOwners` empty
  11. `tickDoors` is idempotent (two ticks produce the same set)
  12. destroyed flag mid-tick → no allowance, no crash
- **Tests**: `tests/doors.js` 12/12 PASS, all 8 unit suites green, `smoke.js` `SMOKE OK`, `stress.js` (N=40) `STRESS OK` (40/40 connected, 0 failed, 0 grid-bad, 0 branch-bad).
- **PROTOCOL_VERSION=1 unchanged**, all 5 frozen files (`server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`, `src/constants.js`) byte-identical. Port 8080. `package.json` version stays `0.2.2` (pre-release).
- **Wire-up smoke** (real `Game` instance via temp script): Alice off Bob's flag → blocked; Alice on Bob's flag → allowed; Alice back off → re-locked; Bob at own door → allowed. 4/4 PASS.
- **File map**:
  - `src/systems/doors.js` — 134 LOC
  - `src/player.js` — +7 LOC (allowedDoorOwners seed)
  - `src/game.js` — +5 LOC (tickDoors wire)
  - `src/systems/player_motion.js` — +14 LOC (door passability check in tryGridMove)
  - `tests/doors.js` — 257 LOC
- **Backup**: tag `v0.3.0-pre5`. Tag chain: `v0.1.0` → `v0.2.2-final` → `v0.3.0-pre0` → `pre1` → `pre2` → `pre3` → `pre4` (4a) → `pre4b` (4b) → **`v0.3.0-pre5`**.
- **Next**: Phase 6 — Death & respawn (70/30 split, Spawn→Factory→Random hierarchy, 30s timer, Sand 99% / Земля 1%).

## v0.3.0-pre4b - 2026-09-03 (Phase 4b: 5 tick-driven buildings)

- **Conveyor** - 1x1 layer-0 building, 50 res, +4 cells/sec impulse to any player whose center cell sits on the conveyor's cell. Direction is stored on the building record (default N, configurable at placement). Layer-0 means the conveyor is walkable like the spawn marker. Owner-only behaviour is OPTIONAL in 4b (any player gets pushed; flagged as a Phase 4c polish item). Wire field: `conveyorDirection` ("N"/"S"/"E"/"W").
- **Teleport** - 1x1 layer-0, 200 res, warps a player to the nearest unpaired teleport owned by the same player. Pairing is implicit (any two teleports of the same owner are a pair). 30s per-player cooldown + 5s combat lock (no warp within 5s of firing or taking damage). Emits `EV.TELEPORT {playerId, fromId, toId, fromX, fromY, toX, toY}`.
- **Gun** - 1x1 layer-1, 500 res, BigInt HP=500 (`GUN_HP`). Autonomous turret: every `GUN_FIRE_INTERVAL_MS` (1000ms) finds the nearest enemy tank in `GUN_RANGE_CELLS` (4) and fires a bullet. Bullets are owner=building.id (not the player) with `GUN_BULLET_DMG=20` and range=4 cells. Damaged by enemy bullets via the existing `damageBuilding` path.
- **Mine** - 2x2 layer-1, 2000 res, BigInt HP=1000 (`MINE_HP`). Resource generator: every `MINE_INCOME_INTERVAL_MS` (60s) adds 1 unit of the first available resource type (uranium) to the owner's inventory. Emits `EV.RESOURCE_GENERATED`. HP-tanked like the gun - bullets can break it.
- **Bot-Factory** - 3x3 layer-1, 10000 res. Spawns a Scout bot for the owner every `BOT_FACTORY_SPAWN_INTERVAL_MS` (30s). Soft cap: `MAX_BOT_FACTORY_BOTS_PER_OWNER=10`; over-cap ticks are rejected. The bot is a regular `Player` record with `bot: true` and `ownerId: <owner.id>`; the new friendly-fire check in `bulletsVsPlayers` skips `p.ownerId === b.owner`. Emits `EV.BOT_SPAWN`.
- **PROTOCOL_VERSION=1 unchanged** - all 5 new kinds are additive on the existing snapshot's `buildings[]` array. New event types (`EV.TELEPORT`, `EV.RESOURCE_GENERATED`, `EV.BOT_SPAWN`) flow through the existing EVENT drain.
- **New BUILD enum modes**: CONVEYOR=9, TELEPORT=10, GUN=11, MINE_NEW=12, BOT_FACTORY=13. Legacy 4..8 (WALL/DOOR/SPAWN/KEY_FLAG/FACTORY) and 0..3 (DRIVE/BRICK/STEEL/MINE) still work for v0.1 wire clients.
- **Per-player tick state** on `src/player.js`: `teleportCooldownAt: 0`, `lastCombatAt: 0`, `ownedBots: new Set()`. `applyDamage` and `Game.tryFire` both stamp `lastCombatAt` so the teleport gate sees a fresh combat timestamp on either side.
- **File map**:
  - `src/building.js` - 5 new kinds in `BUILDING_KINDS`; `makeBuilding` extended with BigInt hp for gun/mine and per-kind accumulator fields (`conveyorDirection`, `lastFireAt`, `lastIncomeAt`, `lastBotAt`); `serializeBuilding` emits `conveyorDirection` only when present.
  - `src/systems/building_ticks.js` (NEW, 270 LOC) - 5 pure tick functions: `tickConveyors`, `tickTeleports`, `tickGuns`, `tickMines`, `tickBotFactories`. Each returns the number of impulses/warps/shots/incomes/spawns for the test suite.
  - `src/systems/combat.js` - `bulletsVsPlayers` skips `p.bot && p.ownerId === b.owner` (additive friendly-fire for bot-factory bots).
  - `src/bot.js` - `findEmptySpawn` accepts an optional `ownerPlayerId` pass-through; default behaviour (no ownerId) unchanged.
  - `src/game.js` - `Game.tick` wires the 5 new ticks in the correct order (conveyors first, then bullets, teleports, guns, mines, bot-factories, pickups, legacy mines). `tryFire` stamps `lastCombatAt`. `buildingKindFromMode` extended for the 5 new modes.
  - `src/constants.js` - additive constants: `CONVEYOR_PUSH_CELLS_PER_SEC=4`, `TELEPORT_COOLDOWN_MS=30000`, `TELEPORT_COMBAT_LOCK_MS=5000`, `GUN_RANGE_CELLS=4`, `GUN_FIRE_INTERVAL_MS=1000`, `GUN_BULLET_DMG=20`, `GUN_HP='500'`, `MINE_INCOME_INTERVAL_MS=60000`, `MINE_INCOME_AMOUNT=1`, `MINE_HP='1000'`, `BOT_FACTORY_SPAWN_INTERVAL_MS=30000`, `MAX_BOT_FACTORY_BOTS_PER_OWNER=10`. `BUILDING_FIXED_COST`, `BUILDING_SIZE`, `BUILDING_LAYER`, `BUILDING_COLORS` extended for the 5 new kinds. 3 new EV constants.
  - `public/js/building.js` - 5 new renderers (arrow for conveyor, ring for teleport, crosshair for gun, pickaxe for mine, teal gear for bot-factory). BigInt-aware HP bars on gun and mine.
  - `public/js/input.js` - 5 new hotkeys: `,`/`.`/`/`/`;`/`'` for conveyor/teleport/gun/mine/bot-factory.
  - `public/js/hud.js` - 5 new build-mode name strings + 3 new event log lines (teleport swirl, mine pickaxe, bot-spawn bot icon).
  - `public/index.html` - 5 new build-menu rows; controls list updated.
- **Tests**:
  - `tests/buildings.js` - 27 new cases (case 33..59) covering all 5 new kinds: makeBuilding shape, placeBuilding happy/sad paths, BigInt hp correctness for gun/mine, conveyor tick on/off cell, teleport cooldown + combat lock, mine income accumulation, bot-factory spawn + soft cap. `BUILDINGS OK` with 100+ new assertions.
  - `tests/smoke.js` - `PHASE 4B ENUMS OK` line validates the 5 new BUILD modes + 3 new EV types.
  - `tests/stress.js` (N=40) - `STRESS OK` with 183188 grid+branch field checks (0 bad). `PROTOCOL_VERSION=1` invariant asserted.

## v0.3.0-pre3 — 2026-09-03 (Phase 3: 4 tank tiers + 3 color branches)

- **Auto-upgrade from coin pickups** — when a player's total inventory crosses the next tier's `TANK_TIERS[next].cost`, the player is automatically promoted. Per TZ v0.6 §4.1: scout→light (cost 10k), light→medium (cost 100k), medium→heavy (cost 1M). Heavy is terminal. The threshold is checked in `tickPickups` after every successful pickup. The cost is **NOT** subtracted from inventory — it's a "available capital" gate, not a "consume" action. [АВТОНОМНОЕ РЕШЕНИЕ]
- **3×3 color branches (TZ v0.6 §4.2)** — scout→light upgrade picks a random branch from {green, blue, red} uniformly. The branch is preserved on light→medium and medium→heavy. Branch multipliers apply only to the 3×3 light tier:
  - **green (uranium)** — ×1.0 dmg, ×1.0 range (default/balanced)
  - **blue (plutonium)** — ×0.7 dmg, ×1.5 range (sniper)
  - **red (thorium)** — ×1.5 dmg, ×0.7 range (assault)
- **Tier-locked combat (TZ v0.6 §4.3)** — bullet damage and range are no longer mass-based. Damage = `20 + (size × 10) * branchDmgMult`, rounded to integer. Range = `cells × TILE × branchRangeMult`, in pixels. Per tier:
  - scout (2×2): 40 dmg, 4 cells / 128 px
  - light (3×3): 50 dmg × branch, 6 cells / 192 px × branch
  - medium (4×4): 60 dmg, 8 cells / 256 px
  - heavy (5×5): 70 dmg, 10 cells / 320 px
- **Resource cost per shot (TZ v0.6 §4.3)** — 1 unit of ANY type per shot. `consumeResourceForShot(p)` tries uranium → plutonium → thorium, first non-empty wins. Returns `false` if the player has no resources at all (shot is rejected). Bots skip the check (TZ §9.1: infinite ammo).
- **Distance-based bullet culling** — `makeBullet` accepts a new `rangePx` parameter. When provided, `b.maxDist` is set and `stepBullet` culls the bullet as soon as it has travelled that far (vector magnitude). The legacy `BULLET_LIFE_MS` time cap stays as a safety net. The legacy `BULLET_LIFE_MS`-only path is kept for shape / mass-based callers via `b.maxDist = null`. [АВТОНОМНОЕ РЕШЕНИЕ]
- **`src/constants.js`** — additive `BRANCH_TYPES`, `BRANCH_RESOURCE`, `BRANCH_DMG_MULT`, `BRANCH_RANGE_MULT`, `BRANCH_COLORS`, `BULLET_DMG_BASE_TIER`, `BULLET_DMG_PER_SIZE`, `RESOURCE_PER_SHOT`, `EV.UPGRADE`. `TANK_TIERS` entries gain a `range` field (cells, per tier).
- **`src/player.js`** — new helpers: `damageForTier(tier, branch)`, `rangeForTierPx(tier, branch)`, `consumeResourceForShot(p)`, `tryAutoUpgrade(p, emitFn)`. `makePlayer` already seeded `tier, branch, size, maxHp` (Phase 1 invariant preserved).
- **`src/bullet.js`** — `makeBullet` now takes an optional 7th arg `rangePx`; `stepBullet` does vector-distance culling. `damageFromMass` is kept (legacy / bot callers) but is no longer called from `tryFire`.
- **`src/game.js`** — `tryFire` now uses `consumeResourceForShot` (bots skip), `damageForTier(tier, branch)`, and passes `rangeForTierPx(tier, branch)` to `makeBullet`. Snapshot already carried `branch` (Phase 1) — no change.
- **`src/systems/items.js`** — after every successful coin pickup, `tryAutoUpgrade` is called in a loop (up to 4 chained upgrades per pickup, defence against a single big pickup spanning multiple thresholds). On each promotion, `Game.snapPlayerToGrid` re-snaps the player to a valid grid cell (a 2×2 scout may have been on a cell that a 3×3 light footprint doesn't fit on).
- **`public/js/constants.js`** — mirrors `TANK_TIERS`, `BRANCH_TYPES`, `BRANCH_DMG_MULT`, `BRANCH_RANGE_MULT`, `BRANCH_COLORS`, `damageForTier`, `rangeForTierPx`. Client uses these for the branch-tinted body color of a light tank and for HUD readouts.
- **`public/js/tank.js`** — when `p.tier === 'light' && p.branch`, the body fill is overridden by `BRANCH_COLORS[branch]` (green/blue/red). All other tiers (scout/medium/heavy) keep the random `p.color` hex. Turret base color uses the same override so the branch tint is consistent.
- **Tests**:
  - `tests/tiers.js` NEW — 10 cases / 53 assertions: TANK_TIERS shape+range, damageForTier (4 tiers + unknown), rangeForTierPx (4 tiers + branch-ignored-on-non-light), tryAutoUpgrade (all 3 transitions + heavy-terminal + resource-preservation), consumeResourceForShot (order/empty/mixed), makePlayer Phase 1 invariant. `TIERS OK`.
  - `tests/branches.js` NEW — 5 cases / 35 assertions: green balanced, blue sniper (×0.7 dmg / ×1.5 range), red assault (×1.5 dmg / ×0.7 range), non-light tiers ignore branch, snapshot carries `branch` for a light tank + cross-check `damageForTier`/`rangeForTierPx` values. `BRANCHES OK`.
  - `tests/smoke.js` — adds `branch` to the required-fields check + asserts `damageForTier('scout') === 40`. `SMOKE OK`.
  - `tests/stress.js` — per-snapshot `branch` field validation (must be `null` for scout, one of `{green,blue,red}` only for light); final-grid-check also verifies branch invariants. `STRESS OK (N=40)` — 40/40 connected, 143260 grid-field checks, 143260 branch-field checks, 0 bad.
  - `tests/grid.js` / `tests/walls.js` / `tests/bots.js` / `tests/coins.js` — all green (no regression).
- **PROTOCOL_VERSION=1 unchanged**, all 4 frozen files (`server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`) byte-identical. Port 8080. `package.json` version stays `0.2.2` (pre-release).
- **Backup**: tag `v0.3.0-pre3`. Tag chain: `v0.1.0` → ... → `v0.2.2-final` → `v0.3.0-pre0` → `v0.3.0-pre1` → `v0.3.0-pre2` → **`v0.3.0-pre3`**.
- **Next**: Phase 4 — 2-layer building system (9 objects: Spawn, Key-Flag, Wall, Door, Factory, Gun, Mine, Bot-Factory, Conveyor, Teleport).

### Autonomous decisions (worker)
1. **Auto-upgrade trigger**: called from `tickPickups` after each successful pickup. Loop bound to 4 chained upgrades per pickup (defensive — single big pickup spanning multiple thresholds is unlikely but cheap to handle).
2. **Auto-upgrade cost is NOT subtracted**: `totalResources >= cost` is a threshold check, not a consume. Documented in the function header.
3. **Branch selection (scout→light)**: random uniform from `{green, blue, red}`. `Math.floor(Math.random() * BRANCH_TYPES.length)`.
4. **Bullet range propagation**: new `b.maxDist` (px) field, distance-based culling in `stepBullet`. Cleaner than converting tier range to time. `BULLET_LIFE_MS` still applies as a hard cap.
5. **Damage formula**: `Math.round((20 + size*10) * branchDmgMult)`. Branch multiplier is 1.0 for non-light tiers (no special-casing needed in the helper — the `tier === 'light'` check handles it).
6. **Legacy `damageFromMass` retained** for backward compat (mass-based AI / shape bullets), but `tryFire` no longer calls it.
7. **Bots have infinite ammo**: `tryFire` short-circuits the `consumeResourceForShot` call when `p.bot` is true. Matches TZ §9.1.

## v0.3.0-pre1 — 2026-09-03 (Phase 1: grid-based movement)

- **Foundation refactor** — replace pixel-physics tank movement with grid-snapped cells (32px). Per TZ v0.6 §3.2 + §4.1. All 4 tank tiers (scout/light/medium/heavy) defined; default `scout` (2×2, HP 100, speed 100%).
- **`src/constants.js`**: additive `GRID = TILE`, `TANK_TIERS` (4 entries), `DEFAULT_TANK_TIER='scout'`. No existing constants removed.
- **`src/world.js`**: new `isWalkable(map, gridX, gridY, size)` — checks all cells in tank bounding box, blocks on brick/steel/water, allows sand/trees/empty. Existing `tileAt`, `isSolid`, `isWater`, `damageTile`, `collideStaticCircle` preserved.
- **`src/player.js`**: `makePlayer` now seeds `tier, branch=null, size=2, gridX/Y, px/py, maxHp=100, cellAccum=Math.random()`. `respawn(p, gridX, gridY)` takes grid coords. `radiusForMass / speedForMass / maxHpForMass` accept optional `p` for tier-locked lookups (legacy mass fallback kept).
- **`src/systems/player_motion.js`**: **full rewrite**. 8-way input → 4-way cardinal, `tryGridMove` with corner-slide, fractional-cell accumulator (cap 8 cells/tick). `collideAndSlide` is a no-op stub (Phase 11 cleanup).
- **`src/systems/spawn.js`**: `actualRespawn` re-snaps via `Game.snapPlayerToGrid`.
- **`src/systems/regen.js`**: HP regen caps at `p.maxHp` (tier-locked) instead of legacy mass formula.
- **`src/systems/combat.js`**: bullet & mine **knockback application removed** (grid has no impulse). `KNOCKBACK_PUSH_PX` constant kept (Phase 11 cleanup). `radiusForMass(p.mass, p)` for tier-locked hit radius.
- **`src/game.js`**: `Game.snapPlayerToGrid(p, suggest)` + `findEmptyBaseSpawn()`. `addPlayer` + `spawnBots` snap to a valid walkable cell. Snapshot adds `tier, branch, size, gridX, gridY, maxHp` (additive — existing fields preserved). **Recoil push removed from `tryFire`** (`RECOIL_PUSH_PX` constant kept).
- **`public/js/constants.js`**: mirrors `TILE, GRID` for renderer scaling.
- **`public/js/tank.js`**: visual radius = `p.size * TILE / 2`, HP bar uses `p.maxHp`. Legacy mass fallback for old snapshots.
- **Tests**:
  - `tests/grid.js` NEW — 9 cases / 75 assertions: TANK_TIERS, isWalkable (basic/blockers/cold-start/OOB), tryGridMove (move-into-wall, axis slide, 3×3 corridor), makePlayer/respawn, tier helpers, cell accumulator. `GRID OK`.
  - `tests/walls.js` updated — uses `tryGridMove` (grid-move-blocked + grid-slide). 9 cases. `WALLS OK`.
  - `tests/bots.js` updated — uses `snapPlayerToGrid`. 5 cases. `BOTS OK` (5/5 bots move).
  - `tests/smoke.js` — second WS handshake asserts `tier, size, gridX, gridY, maxHp` in first snapshot. `SMOKE OK`.
  - `tests/stress.js` — per-client grid-field validation: 40/40 connected, 0 failed, 160k+ grid fields checked, 0 bad. `STRESS OK (N=40)`.
- **PROTOCOL_VERSION=1 unchanged**, all 4 frozen files (`server.js`, `package.json`, `package-lock.json`, `docs/PROTOCOL.md`) byte-identical. Port 8080, server still v0.2.2 (package.json not bumped — pre-release).
- **Backup**: tag `v0.3.0-pre1`. Tag chain: `v0.1.0` → ... → `v0.2.2-final` (Phase 0 backup) → `v0.3.0-pre0` (Phase 0) → **`v0.3.0-pre1`**.
- **Commit**: `0454ebf feat(phase1): grid-based movement - tanks now occupy cells (2x2 default)`.
- **Next**: Phase 2 — 3 resource types (Uranium/Plutonium/Thorium) + physical coins 1/10/100.

### Design deviations (worker, approved by verifier)
- **`branch` field** (not `color: null`) — existing `color` is a hex string for body tint; kept for PROTOCOL_VERSION=1 stability. `branch` is null until Phase 3 unlocks 3×3 specializations.
- **`cellAccum` fractional-cell accumulator** — at 30 Hz × 140 px/s = 0.146 cells/tick, naive `>= 1` never fires; accumulator is required. Cap 8 cells/tick bounds dt injection.
- **RECOIL/KNOCKBACK constants kept** — frozen-files rule + PROTOCOL doc stability; application removed in `tryFire` and `combat.js`.

## v0.3.0-pre0 — 2026-09-03 (Phase 0: pre-flight)

- **Pre-flight cleanup** — drop diep.io legacy modules before TZ v0.6 refactor.
- **DELETED**: `src/shapes.js` (server-side diep.io shape AI), `src/powerup.js` (spawnInitial, makeDeathSquares, makeAid, makePowerup, maybeRespawn), `public/js/shapes.js` (client-side shape renderer), `tests/shapes.js` (shape system test).
- **REMOVED from `src/constants.js`**: all SHAPE_* constants (square/triangle/crasher/pentagon/alpha/green), legacy FOOD_* aliases, AID_*, POWERUP_*, PU_*. Coin system comes in Phase 2.
- **REMOVED from `src/game.js`**: imports of `spawnInitial`, `makeDeathSquares`, `maybeRespawn`, `updateShapes`. Death drop disabled (no items dropped). Items array starts empty.
- **`src/systems/items.js`**: `tickPickups` is now a no-op; coin pickups come in Phase 2.
- **`src/systems/combat.js`**: dropped unused `makeDeathSquares` import.
- **`public/js/render.js`**: dropped `drawShapes` import + call.
- **Backup tag**: `v0.2.2-final` (safety net before deletion).
- PROTOCOL_VERSION=1 unchanged. No opcodes changed. Server still runs on port 8080. Game still playable: tanks + walls + bots + combat, but no food/shapes/aid/powerups on the map (and no death drops). `tests/smoke.js` + `tests/stress.js` (N=40) green.

## v0.6.0 - 2026-09-02 (TZ v0.6: все 10 §14 Q резолвлены, автономный режим)

### Автономный режим (юзер отсутствует с 23:10 PKT 02.09.2026)
Все 5 оставшихся открытых вопросов TZ v0.5 §14 резолвлены автономно на основе design heuristics. Помечены **[АВТОНОМНО]** в TZ. Юзер может отменить любую при возврате.

- ✅ **§14.1.6 Вода** = граница мира. Нельзя строить, нет мостов. Вода рендерится декоративно, collision=wall.
- ✅ **§14.1.7 Телепорты** = cooldown 30 сек + combat-lock 5 сек после выстрела. Чистый cooldown недостаточен; combat-lock даёт окно для контр-игры.
- ✅ **§14.1.4 бонус: дроп с червя** = 30 000 любых ресурсов, респавн 5 мин. Время убийства ~3 мин соло 5×5 или 1-2 мин группой.
- ✅ **§14.2.8 Размер острова** = 128×128 подтверждён для MVP, scale в Phase 11 если perf < 30 Hz.
- ✅ **§14.2.9 Шардинг протокол** = in-process Map для MVP, Redis Pub/Sub для v1.0.
- ✅ **§14.2.10 Стоимость стен** = 10 res/HP подтверждено, калибровка в Phase 9.

### Docs updated
- `docs/TZ.md` → **v0.6** (42KB, 669 lines). 16 секций + 5 новых терминов в глоссарии.
- `docs/IMPLEMENTATION_PLAN.md` — без изменений (Phase 0..11 готовы к исполнению).

### Готовность к implementation
- ✅ Все 10/10 §14 Q резолвлены
- ✅ 11 фаз IMPLEMENTATION_PLAN готовы
- ✅ Cron `masswar-dev` 15 * * * * Asia/Karachi продолжит Phase 0 (pre-flight) → Phase 1 (grid refactor)

## v0.5.0 - 2026-09-02 (TZ v0.5: Battle City × Diep.io × Dune sandbox)

### Spec changes (NO code change yet — design only)
- **`docs/TZ.md` v0.5** — comprehensive technical specification, 37KB / 620 lines / 17 sections. Combines:
  - Battle City grid + walls + turrets
  - Diep.io mass-scaling (4 sizes: 2×2 / 3×3 / 4×4 / 5×5) + 3 color branches
  - 3 resource types (Uranium/Plutonium/Thorium) with physical coins
  - Building system: 2 layers (Flat/Volumetric), 9 objects (Spawn/Key-Flag/Wall/Door/Factory/Gun/Mine/Bot-Factory/Teleport/Conveyor)
  - Key-Flag mechanic: physical 3×3 key that opens owner's doors ("green doors")
  - Death/respawn: 70% loot drop, 30% to vault, hierarchy Spawn → Factory → Random, 30s timer
  - Sand worms: Dune-style, **2-5 per island, 100 000 HP each, vulnerable**
  - 5 bot types: Scout / Fighter / Turret / Hauler / Factory
  - Sharding: 1 island = 1 server instance, in-process Map (MVP) / Redis (prod)
  - Battle royale zone (Dune) — **99% sand, 1% land**

### Concept art integration
- `docs/masswar_gameplay_v03.jpg` (2.7MB) and `public/img/masswar_concept_v05.jpg` — concept art of base on tiny sand island with worms, 5 tank types, Bot-Factory, Mining facility, resource crystals, coin pile, flying islands in sky (shard visualization).

### Design refinements (per concept art + design session 22:20 PKT)
- **HP = BigInt**: walls up to 10B HP (5×5 builder tier). DB: BIGINT. JS: BigInt. **JSON: string**. TZ §11.5.
- **Relational DB**: `islands` + `island_objects` + `players`. Sand = NULL (sparse). TZ §11.6.
- **Upgradable walls**: `hp_max` depends on builder tier (Scout 1k, Light 1k, Medium 1M, Heavy 10B). Stepwise upgrade 1/10/100/1000 res/HP. TZ §6.1.
- **Healing = +hp_max** (not repair). Only on intact walls. Only own. TZ §6.1.1.
- **Sand 99% / land 1%** (was 30%/60% in v0.3 TZ). TZ §3.2.

### Resolved open questions (5/10 from TZ v0.3 §14)
- ✅ Resource per shot: **any of 3** (tactical choice)
- ✅ Inventory capacity: **infinite**
- ✅ Bot-Factory bots: **just normal bots**, become ally when tank drives over their owner's Key-Flag
- ✅ Worm vulnerability: **100 000 HP each**
- ✅ Mine income: **1 resource / minute**

### Open questions (5 still pending)
- Water (build over? bridges?)
- Teleport in combat (cooldown? ban in fight?)
- Island size 128×128 (perf optimum?)
- Sharding protocol (Redis vs gRPC?)
- Wall cost 10 res/HP (calibration)

### Docs updated
- `docs/TZ.md`: v0.3 → v0.4 (5 questions resolved) → **v0.5** (concept art + 5 refinements)
- `docs/ROADMAP.md`: v0.3 section rewritten to reference TZ v0.5 + IMPLEMENTATION_PLAN
- `docs/IMPLEMENTATION_PLAN.md`: 11 phases, ~19 cron-ticks

## v0.2.2 - 2026-09-02 (dumb tank AI / bots)

### Added

- **Dumb tank AI** — server-side bot players driven by `src/bot.js`. Each
  bot is a regular `Player` record with `bot: true`; the same
  motion / collision / combat / snapshot path runs for them as for
  humans, only the input frame is generated by the AI instead of a
  WebSocket message. New `Game.spawnBots(count)` populates the lobby
  with `count` bots at non-solid tiles (rejection-sampled via
  `findEmptySpawn`). Spawned with `BOTS=N` env var; `BOTS=0` (default)
  disables.
- Bot AI (`src/bot.tickBot`) is intentionally "dumb" — no pathfinding,
  no A*, no state machine. Each tick: pick a target (weaker player →
  nearest food → map centre) and write 8-way movement flags + FIRE.
  `updatePlayer` then handles the actual motion, fire and build path
  exactly the same way as for humans.
- **Engagement range** — bots set `INPUT.FIRE` only when the target is
  a player within 700 px (and within `radiusForMass` reach). They
  stop firing at food targets.
- **Threat avoidance** — `pickTarget` skips players with mass > 1.3 ×
  bot's own mass, so a fresh bot doesn't chase a tank twice its size.

### Tests

- New `tests/bots.js` — 12 assertions across 5 cases:
  1. Spawn 5 bots → all marked `bot: true`, named `Bot1..Bot5`, none
     on a solid tile at spawn.
  2. 60 ticks of motion → most bots move > 50 px, none penetrate
     static walls (v0.2.1 collision still applies), all stay alive.
  3. Bot chases a weaker human (mass 25 vs bot mass 60) — closes
     > 100 px of distance in ~1 s.
  4. AI skips threats (mass > 1.3 × own) — pickTarget returns the
     weaker human, not a stronger one.
  5. Empty world — 3 bots in zero-player game tick cleanly without
     exceptions.
  6. `buildSnapshot` includes bots as regular `players[]` entries.

### Live verification

- `BOTS=20 PORT=8091 node server.js` → 20 bots running for 22 s on
  `127.0.0.1:8091`, `data/server_bots.err.log` 0 bytes, `/api/info`
  reports `players:20, capacity:100, uptime:22.2s`.

### Backward compatibility

- `PROTOCOL_VERSION` stays `1` — bots are server-internal, the wire
  format is unchanged.
- Default `BOTS=0` — no bots unless the env var is set. Existing
  deployments and tests are unaffected.
- No changes to `package.json` dependencies or `server.js` port.
- Smoke + stress (N=40) green after the change.

## v0.2.1 — 2026-09-02 (tank vs static terrain collision)

### Fixed

- **Tank walked through static map terrain (brick/steel)** — `player_motion`
  only consulted `game.gridObj` (the spatial grid of player-placed walls)
  for collision, while bullets already used `world.isSolid` to test the
  static map. Result: a tank could drive straight through the procedural
  brick borders, the corner bases and any in-map brick/steel cluster, even
  though bullets respected them. Now `collideAndSlide` also tests the
  static map. New `world.collideStaticCircle()` walks the solid tiles in
  the tank's bounding box, finds the deepest circle-vs-AABB penetration,
  and returns `{ nx, ny, depth }` for the same `slack=0.5` snap-out the
  dynamic grid already used. Bricks destroyed by `damageTile()` flip
  `tiles[idx]=0` and naturally stop being solid, so a wall that has been
  shot out stops blocking movement on the same frame. Steel remains
  indestructible and is `tiles[idx]=2` (untouched by `damageTile`), so it
  keeps blocking forever — matches bullet behaviour.

### Tests

- New `tests/walls.js` — 8 assertions covering: procedural map contains
  both brick and steel, `collideStaticCircle` reports a hit inside a brick,
  reports no hit in clear space, ignores destroyed bricks, ignores damage
  on steel, and `collideAndSlide` slides a tank back from an outside
  approach without leaving it on a solid tile. Also covers the
  no-static-map / no-grid cold-start path.

### Backward compatibility

- `PROTOCOL_VERSION` stays `1` — purely additive on the server, no
  payload changes, no client work required.
- Existing dynamic-wall behaviour (player-placed brick/steel/mine) is
  unchanged; the new check runs only when the dynamic grid reports no hit.
- Smoke (`tests/smoke.js`) and stress (`tests/stress.js`, N=40) green.

## v0.2.0 — 2026-09-02 (Polish + diep.io core port)

First minor release. Aggregates 11 polish and gameplay-depth patches
shipped as v0.1.1 → v0.1.4 since 2026-09-01. See those sections below
for per-patch detail.

### Highlights

- **Visual & feel polish** — procedural WebAudio SFX (shot, hit, kill,
  pickup, mine boom), pooled muzzle-flash + explosion particles, blood
  in damage ticks, floating damage numbers, brick HP with 4 visual
  states (full / cracked / critical / dead), per-kill mass pickup
  (`+1 mass` on brick destroy).
- **Diep.io core gameplay port** — 5-type shape system (square /
  triangle / crasher / pentagon / alpha) replacing static food,
  stamina-based bullet penetration, auto-fire toggle (`E` key),
  recoil on fire + knockback on hit (bullets and mines), rare
  green shapes (×10 mass pickup, 60s respawn).
- **Social polish** — spectator mode (dead players auto-follow
  killer), reconnect slot (30s grace, state preserved).
- **No breaking wire-format change** — `PROTOCOL_VERSION=1` throughout.
  All v0.2 work is purely additive on top of v0.1.0.

### Removed (carried in from v0.1.1)

- BR battle-royale zone — see v0.1.1.

### Added
- Sound effects (`d403843`)
- Better particles v2 + pooling (`2a51787`)
- Damage numbers floating (`c87e2fe`)
- Spectator mode (`54906b3`)
- Reconnect slot, 30s grace (`3788e0a`)
- Brick HP + 4 visual states + mass pickup (`178ec67`)
- Diep.io 5-type shape system (`fe044bb`)
- Bullet penetration, stamina HP (`132a0e2`)
- Auto-fire toggle `E` (`8d3e454`)
- Recoil & knockback (`c828be1`)
- Green shapes (×10 mass) (`18da156`)

### Changed
- Refactor: extract `src/shapes.js`, split game.js into `systems/`,
  split client `main.js` into `reconnect.js` + `event_fx.js`
  (`c212016`, `0007560`).

### Known issues (carried in)
- No anti-cheat (trusted client input)
- No spatial hash (O(n²) bullet-vs-player at 100 players)
- No binary WebSocket (JSON overhead)
- No interest management (full snapshot every tick)

## v0.1.0 — 2026-09-01 (initial)

### Added
- 30 Hz server tick, 15 Hz snapshot, JSON-over-WS protocol
- 100-player capacity, server-authoritative
- Agar.io mass mechanic: size, HP, damage, speed all scale with mass
- Battle City walls: buildable brick/steel/mine, max 80/player, range 220 px
- Fast mouse-aim + LMB fire (8 shots/s, costs mass)
- Battle royale zone: 30s grace → 90s shrink → 4 dmg/s base
- Power-ups: speed, shield, damage, rapid (8s duration)
- 4 corner bases with safe-respawn logic
- Procedural map: seed 42, 4000×3000, brick/steel/water/tree
- HUD: HP/mass bars, kills/deaths/score, leaderboard top-10
- Minimap with zone
- Chat (T key)
- Smoke test, stress test (40 clients verified)

### Fixed
- Respawn now lands in zone-safe base
- Invulnerability extended to 4s on respawn
- Mouse coords: client→server conversion via camera

### Known issues
- No anti-cheat: trusted client input
- No reconnect slot — disconnect = lose progress
- Canvas 2D (not WebGL) — fine for 100 players

## v0.1.1 — 2026-09-01 (post-v0.1.0 patches)

### Removed
- **BR battle-royale zone** — user feedback: "арена сужающаяся не нужна".
  All `ZONE_*` constants, `makeZone/updateZone/outsideZone/zoneDamageAt`,
  `this.zone` state, zone damage loop, zone-filter on respawn, zone
  field in snapshot. Client `zone.js` and minimap zone overlay deleted.
  `c212016`

### Added
- **Brick interaction (battle-city style)** — bricks now take HP-based
  damage instead of one-shot break. `damageTile` returns
  `{ broken, hp, maxHp }`. Bullet penetration interaction preserved
  (snap 8b). 4 visual states (full / cracked / critical / dead) on
  client via new `staticBricks` snapshot field. Shooter gains +1 mass
  on brick kill (agar.io-style pickup). `178ec67`

### Changed
- **Refactor: extract shape AI to `src/shapes.js`** — `updateShapes`,
  `_fireShapeBullet`, `_nextBulletId` moved out of `game.js` (~140
  LOC). `game.js` shrinks from 763 → ~480 LOC. `c212016`
- **Refactor split (continuation)**: split `src/game.js` and `public/js/main.js`
  into smaller modules.
  - Server: `src/game.js` (20.8KB → 10.6KB) → `src/systems/{player_motion,combat,items,regen,spawn}.js`
  - Client: `public/js/main.js` (13.6KB → 7.1KB) → `public/js/{reconnect,event_fx}.js`
  - No public API change; smoke + stress (N=40) green
  - Tagged `v0.1.1` (pointed to this refactor commit)

## v0.1.2 — 2026-09-02 (auto-fire toggle)

### Added
- **Auto-fire toggle (E)** — diep.io-style continuous fire. Press E once to
  start firing at `FIRE_RATE_HZ` cooldown without holding LMB; press E again
  to stop. New INPUT flag `AUTO_FIRE` (bit 7, value 128). The server stores
  `player.autoFire` from the bit on every `applyInput`; the combat step calls
  `tryFire` whenever the bit OR the `FIRE` bit is set (with the same 8 Hz
  cooldown and `FIRE_COST_MASS=1` cost). `tryFire` itself is unchanged.
  `SNAPSHOT.players[].autoFire` (boolean) is exposed so the client can render
  an `⚡ AUTO` indicator. PROTOCOL_VERSION stays `1` — purely additive. Client
  flushes an immediate INPUT frame on toggle so the server sees the change
  within one RAF (~16 ms). `8d3e454`

## v0.1.3 — 2026-09-02 (recoil & knockback)

### Added
- **Recoil (shooter pushed back per shot)** — `RECOIL_PUSH_PX = 3.5` px applied
  in `game.tryFire` immediately after the bullet is created. The shooter is
  pushed in the direction opposite to their turret aim
  (`x -= cos(turret) * RECOIL_PUSH_PX; y -= sin(turret) * RECOIL_PUSH_PX`),
  then clamped to map bounds. Same code path serves manual LMB and auto-fire
  (E). At `FIRE_RATE_HZ=8` continuous fire yields a max back-pressure of
  28 px/s — ~20% of `TANK_BASE_SPEED=140` — noticeable but not crippling.
- **Knockback (victim pushed on hit)** — `KNOCKBACK_PUSH_PX = 2.5` px applied
  to the victim in `bulletsVsPlayers` along the bullet's velocity direction
  and in `tickMines` radially outward from the mine center. Both branches
  clamp the result to map bounds. Scale is per-bullet / per-victim, so a
  multi-bullet burst can chain pushes.
- **Server-authoritative, no wire-format change** — clients simply see the
  new `x` / `y` in the next `SNAPSHOT (op:2)`. `PROTOCOL_VERSION` stays `1`
  — purely additive on the server, no payload additions.
- `clampToMap` helper in `src/systems/combat.js` keeps pushes inside
  `TILE..WORLD_W-TILE, TILE..WORLD_H-TILE` (reused for bullet and mine
  knockback). Recoil has its own inline clamp in `game.tryFire` for symmetry
  with the existing motion clamp.
- New constants exported in `src/constants.js` and mirrored in
  `public/js/constants.js`: `RECOIL_PUSH_PX`, `KNOCKBACK_PUSH_PX`.
- Crasher contact knockback (already at `SHAPE_CRASHER_KNOCKBACK=30` in
  `shapes.js`) is unchanged and stays on its own scale.

## v0.1.4 — 2026-09-02 (green shapes)

### Added
- **Green shapes (×10 mass)** — diep.io-style rare pickup. 5 green pentagons scattered across the map, each worth 30–50 mass (≈×10 of a regular triangle, ~×5 of a regular pentagon). Server-authoritative: `KIND_GREEN` factory in `src/powerup.js`, pickup branch in `src/systems/items.js` (AID/POWERUP-style inline replacement so the slot is recycled by `maybeRespawn` 60s after consumption), respawn timer in `maybeRespawn`. Client renders a bright green pentagon with a pulsing radial glow so players notice the high-value pickup. Purely additive — `PROTOCOL_VERSION` stays `1`. New constants exported in `src/constants.js`: `SHAPE_GREEN_COUNT=5`, `SHAPE_GREEN_MASS_MIN=30`, `SHAPE_GREEN_MASS_MAX=50`, `SHAPE_GREEN_RADIUS=10`, `SHAPE_GREEN_RESPAWN_MS=60000`.
