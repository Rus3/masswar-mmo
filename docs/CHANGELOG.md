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
