# MassWar — Roadmap

## v0.2.2 — Patches (post v0.2.1)

- [x] **Dumb tank AI (bots)** — server-side AI players driven by
      `src/bot.js`. Each bot is a regular `Player` record with
      `bot: true`; the same motion / collision / combat / snapshot
      path runs for them as for humans. `BOTS=N` env var spawns N bots
      at non-solid tiles via `Game.spawnBots()`. AI is intentionally
      simple: pick target (weaker player → food → centre), write
      8-way move + FIRE flags, `updatePlayer` does the rest. Skips
      threats (mass > 1.3 × own). `tests/bots.js` covers 12 assertions
      across 5 cases (spawn, motion, target selection, empty world,
      snapshot integration).

## v0.2.1 — Patches (post v0.2.0)

- [x] **Tank collides with static map terrain (brick/steel)** — pre-fix tanks
      walked through the procedural map borders and corner bases; bullets
      already respected them via `world.isSolid`. New
      `world.collideStaticCircle()` + extended `player_motion.collideAndSlide`
      to also test the static map. `tests/walls.js` covers 8 assertions
      (brick/steel detection, in-tile hit, outside miss, destroyed-brick
      clears, steel stays solid, slide response, cold-start no-op).

## v0.1 — MVP (done 2026-09-01)
- 30 Hz tick, 15 Hz snapshot
- 100 players
- Agar.io mass + Battle City walls
- Battle royale zone
- HUD, leaderboard, chat

## v0.2 — Polish + diep.io inspiration (DONE 2026-09-02, tag v0.2.0)

**Polish (visual/feel):**
- [x] **Sound effects** (WebAudio procedural: shot, hit, kill, pickup, mine boom) — `d403843`
- [x] **Better particles** (muzzle flash, explosion sparks, blood in red zone) — `2a51787` (v2 kinds+pooling)
- [x] Damage numbers floating up on hit — `c87e2fe`
- [x] Spectator mode for dead players (camera follows killer) — `54906b3`
- [x] Reconnect slot (30s grace, keep state) — `3788e0a`
- [x] **Brick interaction (battle-city style)** — HP-based damage (BRICK_HP=25), 4 visual states (full / cracked / critical / dead), shooter +1 mass on brick kill — `178ec67`

**Diep.io core port (gameplay depth):**
- [x] **Shapes вместо food** — квадраты (1-2 mass), треугольники (3-5 mass), crashers (агрессивные, 4-6 mass, гонятся за игроком), пентагоны (8-12 mass, центр карты, стационарные, агрессивные в радиусе 200px), alpha pentagon (босс, 60-80 mass, респаун 5 мин) — `fe044bb`
- [x] **Bullet penetration** — пуля имеет `hp` (stamina), уменьшается при коллизии с танком/стеной/alpha; `BULLET_HP_DEFAULT=2` для player, `BULLET_HP_SHAPE=1` для pentagon/alpha — `132a0e2`
- [x] **Auto-fire toggle (E)** — INPUT bit 7, server `player.autoFire`, `⚡ AUTO` indicator — `8d3e454`
- [x] **Recoil & Knockback** — RECOIL_PUSH_PX=3.5 per shot (shooter pushed opposite turret), KNOCKBACK_PUSH_PX=2.5 per hit (victim pushed along bullet/mine direction) — `c828be1`
- [x] **Green shapes (×10)** — редкие, ярко-зелёные, дают ×10 массы — `18da156`

**Acceptance**: smoke + stress (N=40) green, manual browser check, conventional commit

## v0.3 — Tank class tree + level system

- **Level 1→15→30→45** через XP (kills + shapes)
- **Class tree**:
  - LV15: Twin (2 ствола) / Sniper (быстрые пули, дальнобой) / Machine Gun (быстрая стрельба) / Flank Guard (1 спереди + 1 сзади)
  - LV30: Destroyer (тяжёлые пули, AoE) / Gunner (быстрый MG) / Trapper (мины-ловушки) / Smasher (без стволов, урон корпусом)
  - LV45: Annihilator (огромные пули) / Overseer (дроны) / ...
- **8 stat upgrades** (макс 7 очков каждый): HP, HP Regen, Body Damage, Bullet Speed, Bullet Penetration, Bullet Damage, Reload, Movement Speed
- **Auto-spin C** — турель крутится сама
- **Boss Pentagon** в центре (5000 HP, 200 mass reward)

**Game modes:**
- **FFA** (default)
- **2 Teams** (red vs blue, ×3 XP за kills)
- **4 Teams**
- **Domination** (4 захватываемые точки)

## v0.4 — Social
- Clans / persistent teams
- Friends list, party
- Per-server leaderboard (daily/weekly)
- Achievements (10 kill streak, destroy 5 walls, etc.)
- Rank system (Elo-like from kills/deaths)

## v0.5 — Content
- More power-ups (invisible, ghost, magnet)
- More wall types (laser, electric, glass)
- Turrets (buildable auto-defense)
- Capture-the-flag mode
- Multiple maps (desert, ice, urban)
- Maze mode

## v0.6 — Performance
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
