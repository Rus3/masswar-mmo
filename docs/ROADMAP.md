# MassWar — Roadmap

## v0.1 — MVP (done 2026-09-01)
- 30 Hz tick, 15 Hz snapshot
- 100 players
- Agar.io mass + Battle City walls
- Battle royale zone
- HUD, leaderboard, chat

## v0.2 — Polish (next)
- Sound effects (WebAudio: shots, hits, kills, pickup)
- Better particles (explosions, muzzle flash)
- Tank skins (3 archetypes: scout, heavy, artillery)
- Zone red overlay: only show when player is in danger
- Respawn UI: cleaner countdown
- Show damage numbers on hit
- Spectator mode for dead players (camera follows killer)
- Reconnect slot (30s grace, keep progress)

## v0.3 — Social
- Clans / teams (2v2 / 4v4 modes)
- Friends list, party
- Per-server leaderboard (daily/weekly)
- Achievements
- Rank system (Elo-like from kills/deaths)

## v0.4 — Content
- More power-ups (invisible, ghost, magnet)
- More wall types (laser, electric, glass)
- Turrets (buildable auto-defense)
- Capture-the-flag mode
- Multiple maps (desert, ice, urban)
- Boss enemies (NPC tanks worth 5x mass)

## v0.5 — Performance
- Spatial hash for collision (currently O(n²) bullets vs players)
- Interest management: only send nearby players in snapshot
- WebSocket binary protocol (instead of JSON)
- Web Worker for client prediction

## v1.0 — Production
- Auth (Steam / Discord)
- Anti-cheat (server-side prediction vs client, rate-limit input)
- Match history
- Replay system
- Mobile support (touch controls)
- i18n (EN/RU/CN)
