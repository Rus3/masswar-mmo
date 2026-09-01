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
- Zone red overlay can be visually misleading when zone is huge
- No anti-cheat: trusted client input
- No reconnect slot — disconnect = lose progress
- Canvas 2D (not WebGL) — fine for 100 players
