# Changelog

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
