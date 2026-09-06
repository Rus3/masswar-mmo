# MassWar — Roadmap

> **Последняя ревизия**: 2026-09-06 07:55 PKT. **v0.3.0 released** (tag `v0.3.0`). Все 11 фаз Implementation Plan закрыты, 21/21 тест зелёный.

## v0.3.0 — Battle City × Diep.io × Dune sandbox (RELEASED 2026-09-06, tag `v0.3.0`)

**Тег**: `v0.3.0`. HEAD = `8c03984` + Phase 11 финализация.
**Pre-релизы**: `v0.3.0-pre0` … `v0.3.0-pre16` (16 итераций, см. CHANGELOG).
**Acceptance**:
- [x] **Phase 11 (финализация)**: smoke + stress 60 — зелёные. Все 9 unit-сюитов + motion_smoke + ammo_smoke + sharding + reconnect + stress — 21/21 OK.
- [x] ROADMAP обновлён (этот блок).
- [x] CHANGELOG запись v0.3.0 добавлена.
- [x] git tag `v0.3.0` (аннотированный).

**Состав релиза** (11 фаз, 16 pre-релизов):
- Phase 0: preflight (drop diep.io legacy)
- Phase 1: grid 32×32
- Phase 2: 3 ресурса (U/P/T) + физические монеты + 70/30 death drop
- Phase 3: 4 tier'а танков + 3 цветовые ветки 3×3
- Phase 4: 10 построек (Spawn/Key-Flag/Wall/Door/Factory + Conveyor/Teleport/Gun/Mine/Bot-Factory)
- Phase 5: Key-Flag + двери
- Phase 6: Смерть и респавн
- Phase 7: Боты v2 (5 типов, FSM)
- Phase 8: Черви (Dune-стиль)
- Phase 9: Sand speed penalty + DOT по tier'у
- Phase 10: Шардинг (1 остров = 1 Game, multi-island routing на 8080, `/api/migrate`, multi-shard stress 100 сплит 50+50, 0 desyncs)
- Phase 10a/10b/10c дополнительно: per-island seed, migration overlay, multi-shard stress
- Phase 11: Финализация ← **этот релиз**

## v0.2.2 - Patches (post v0.2.1)

- [x] **Dumb tank AI (bots)** - server-side AI players driven by
      `src/bot.js`. Each bot is a regular `Player` record with
      `bot: true`; the same motion / collision / combat / snapshot
      path runs for them as for humans. `BOTS=N` env var spawns N bots
      at non-solid tiles via `Game.spawnBots()`. AI is intentionally
      simple: pick target (weaker player → food → centre), write
      8-way move + FIRE flags, `updatePlayer` does the rest. Skips
      threats (mass > 1.3 × own). `tests/bots.js` covers 12 assertions
      across 5 cases (spawn, motion, target selection, empty world,
      snapshot integration).

## v0.2.1 - Patches (post v0.2.0)

- [x] **Tank collides with static map terrain (brick/steel)** - pre-fix tanks
      walked through the procedural map borders and corner bases; bullets
      already respected them via `world.isSolid`. New
      `world.collideStaticCircle()` + extended `player_motion.collideAndSlide`
      to also test the static map. `tests/walls.js` covers 8 assertions
      (brick/steel detection, in-tile hit, outside miss, destroyed-brick
      clears, steel stays solid, slide response, cold-start no-op).

## v0.1 - MVP (done 2026-09-01)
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

## v0.3 - Battle City × Diep.io × Dune sandbox (TZ v0.5 target)

> **Supersedes** старую v0.3 (class tree 1→15→30→45). Полная спецификация: `docs/TZ.md` v0.5 (37KB, 16 разделов). Implementation plan: `docs/IMPLEMENTATION_PLAN.md` (11 фаз, ~19 cron-tick'ов).

- [x] **Phase 0**: Pre-flight — удалить diep.io legacy (`shapes.js`, `powerup.js`) — `v0.3.0-pre0` (commit `86b7d3c`)
- [x] **Phase 1**: **Grid-based движение** (32×32 клетки) — фундамент, заменяет pixel-physics — `v0.3.0-pre1` (commit `0454ebf`)
- [x] **Phase 2**: **3 типа ресурсов** (Uranium/Plutonium/Thorium) + физические монеты 1/10/100 + 70/30 death drop — `v0.3.0-pre2` (commit `99cf579`)
- [x] **Phase 3**: **4 размера танков** (2×2/3×3/4×4/5×5) + 3 цветовые ветки 3×3 (U/P/T) + tier-locked combat (damage = 20+size×10, range per tier) — `v0.3.0-pre3` (commit `971be88`)
- [x] **Phase 4**: **�������������: 2 ����**, 10 �������� (Spawn/Key-Flag/Wall/Door/Factory + Conveyor/Teleport/Gun/Mine/Bot-Factory) � pre4 (4a, commit e21f6e7) + pre4b (4b, 5 tick-driven kinds)
- [x] **Phase 5**: **Key-Flag + двери** (зелёные двери при наезде на чужой флаг) — `v0.3.0-pre5` (commit `7386c7a`)
- [x] **Phase 6**: **Смерть и респавн** — 70/30 split, иерархия Spawn→Factory→Random, 30 сек таймер — `v0.3.0-pre6` (см. CHANGELOG)
- [x] **Phase 7**: **Боты v2** — 5 типов (Scout/Fighter/Turret/Hauler/Factory), FSM, ally-on-flag — `v0.3.0-pre7` (commits `9703f36` + this)
- [x] **Phase 8**: **Черви** (Dune-стиль, 100k HP, immortal в v0.3.0, 2-5 на остров, 30k coin drop / 5 min) — `v0.3.0-pre8` (см. CHANGELOG)
- [x] **Phase 9**: **Combat tuning** — sand speed penalty per tier (scout/light 100%, medium 50%, heavy 20%) + sand DOT (medium 5 HP/s, heavy 20 HP/s); ram/таран SKIPPED per TZ §7.2 "проходит"; damage formula 20+size×10 + range per tier + bullet HP=2 уже сделано в Phase 3 — `v0.3.0-pre9` (см. CHANGELOG)
- [x] **Phase 10**: **Шардинг фундамент** (1 остров = 1 Game, `Map<islandId, Island>` in-process, multi-island routing на одном порту 8080 via `?island=<id>`, `ShardManager.pickLeastLoaded()`, `/api/islands` endpoint, WELCOME `islandId` enrichment) — `v0.3.0-pre10` (см. CHANGELOG). 10a done. 10b done — per-island seed wiring + `POST /api/migrate` (in-process Map<pid, snapshot>, 30s TTL) + WHATWG URL API (drop `url.parse`, fix DEP0169) + client migration overlay — `v0.3.0-pre10b` (см. CHANGELOG). **10c: multi-shard stress test 100 split (50+50), 0 desyncs; default stress N=60 — `v0.3.0-pre10c`. 10d (Redis Pub/Sub) — v1.0, out of scope.**
- [x] **Phase 11**: Финализация — все 21 тест зелёные (smoke + motion_smoke + ammo_smoke + 9 unit + reconnect + sharding + stress 60), CHANGELOG/ROADMAP обновлены, git tag `v0.3.0` (аннотированный) — **РЕЛИЗ v0.3.0 2026-09-06**

**Реляционная БД** (Phase 10+): `islands` + `island_objects` + `players`, песок = NULL. См. `docs/TZ.md` §11.6.

**HP = BigInt** (Phase 1+): стены 5×5 до 10B HP. JSON-строка на проводе. См. TZ §11.5.

**Sand 99% / Земля 1%** (Phase 1+): маленький остров в бесконечных песках. См. TZ §3.2.

**Стены прокачиваемые** (Phase 4): hp_max по builder-tier, ступенчатая прокачка 1/10/100/1000 res/HP. См. TZ §6.1.

**Лечилки = +hp_max** (Phase 4+): не ремонт, только на целых, только свои. См. TZ §6.1.1.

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
