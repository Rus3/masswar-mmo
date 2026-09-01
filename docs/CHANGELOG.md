# Changelog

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
