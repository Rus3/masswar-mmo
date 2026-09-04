# MassWar — WebSocket Protocol (v1)

Transport: `ws://host/ws`, JSON frames, **server-authoritative**.

## Lifecycle

```
client                                 server
  │  ───── { op: 'join', name } ────►  │  (first msg only)
  │  ◄──── { op: 1, WELCOME } ──────  │
  │  ───── { op: 10, INPUT, ... } ──►  │  (10–30 Hz)
  │  ◄──── { op: 2, SNAPSHOT } ──────  │  (15 Hz)
  │  ◄──── { op: 3, EVENT } ─────────  │  (instant)
  │  ◄──── { op: 4, PING } ──────────  │  (5 s)
  │  ───── { op: 13, PONG, st } ────►  │
  │  ───── { op: 11, CHAT, text } ──►  │
  │  ───── { op: 12, RESPAWN } ─────►  │
  │  ◄──── close ───────────────────  │
```

## Opcodes

| Code | Direction | Name | Notes |
|---|---|---|---|
| 1   | S→C | WELCOME | first frame after join |
| 2   | S→C | SNAPSHOT | 15 Hz, full state |
| 3   | S→C | EVENT | drain of recent events |
| 4   | S→C | PING | server time echo |
| 10  | C→S | INPUT | move/aim/fire/build |
| 11  | C→S | CHAT | text ≤120 chars |
| 12  | C→S | RESPAWN | skip respawn timer |
| 13  | C→S | PONG | reply to PING |
| 6   | S→C | FULL | server full (close after) |

## Input (op 10)

```json
{
  "op": 10,
  "f": 25,           // bitmask of INPUT flags  (bit 7 = AUTO_FIRE toggle, diep.io style)
  "mx": 1234.5,      // world mouse X
  "my": 567.8,       // world mouse Y
  "b": 1             // build mode (0=drive,1=brick,2=steel,3=mine)
}
```

### Input flags (bitmask)

| Bit | Value | Name |
|---|---|---|
| 0 | 1   | UP |
| 1 | 2   | DOWN |
| 2 | 4   | LEFT |
| 3 | 8   | RIGHT |
| 4 | 16  | FIRE |
| 5 | 32  | BUILD (mouse held in build mode) |
| 6 | 64  | PLACE_MINE |
| 7 | 128 | AUTO_FIRE (diep.io-style continuous fire toggle; see "Auto-fire (E)") |

## Snapshot (op 2)

```json
{
  "op": 2,
  "t": 1788250069915,
  "serverStart": 1788250000000,
  "zone":   { "enabled": true, "cx": 2000, "cy": 1500, "r": 2500 },
  "stats":  { "tickCount": 1234, "kills": 5 },
  "players": [
    { "id": 1, "name": "Foo", "color": "#66bb6a", "x": 250, "y": 250,
      "hp": 100, "mass": 60, "kills": 0, "deaths": 1, "score": 50,
      "turret": 0, "facing": 0, "alive": true,
      "effects": { "speed": 1788250078000 },
      "invul": 1500, "buildMode": 0, "buildSlots": 0, "maxWalls": 80 }
  ],
  "items":   [
    { "id": 1, "k": "square",   "x": 300, "y": 280, "r": 5,  "m": 2,  "hp": 0,   "t": null },
    { "id": 2, "k": "triangle", "x": 400, "y": 380, "r": 7,  "m": 4,  "hp": 0,   "t": null },
    { "id": 3, "k": "crasher",  "x": 500, "y": 480, "r": 8,  "m": 5,  "hp": 0,   "t": null, "a": 1.57 },
    { "id": 4, "k": "pentagon", "x": 600, "y": 580, "r": 12, "m": 10, "hp": 0,   "t": null },
    { "id": 5, "k": "alpha",    "x": 2000,"y": 1500,"r": 25, "m": 70, "hp": 200, "t": null }
  ],
  "walls":   [ { "id": 1, "type": 0, "x": 320, "y": 320, "hp": 25, "maxHp": 25 } ],
  "bullets": [ { "id": 1, "x": 251, "y": 251, "owner": 2, "color": "#ff5252" } ]
}
```

## Event (op 3)

```json
{ "op": 3, "t": 1788250069915, "ev": [
  { "t": "kill",   "by": 5, "on": 3, "mass": 80 },
  { "t": "hit",    "x": 250, "y": 260, "by": 5, "on": 3, "dmg": 18 },
  { "t": "pickup", "id": 5, "kind": "food", "mass": 3, "x": 250, "y": 260 },
  { "t": "powerup", "id": 5, "type": "speed", "x": 200, "y": 200 },
  { "t": "place",  "id": 5, "kind": 1, "x": 320, "y": 320 },
  { "t": "damage", "x": 320, "y": 320, "kind": "wall" },
  { "t": "chat",   "id": 5, "name": "Foo", "text": "GG", "color": "#66bb6a" }
]}
```

## Wall types

| type | name | hp | cost | breakable |
|---|---|---|---|---|
| 0 | brick | 25 | 3 mass | yes (1-2 hits) |
| 1 | steel | 9999 | 20 mass | no |
| 2 | mine  | 1   | 12 mass | explodes on contact (after 0.8s arm) |

## Build modes

| b | name | cost |
|---|---|---|
| 0 | DRIVE | 0 |
| 1 | BRICK | 3 mass |
| 2 | STEEL | 20 mass |
| 3 | MINE  | 12 mass |

## Errors / limits

- Server full (100 players): receives `op:6 FULL`, then close
- Invalid op / bad JSON: silently dropped
- Build cap: 80 walls per player
- Wall place range: 220 px from player center
- Respawn delay: 2.5 s; invul: 4 s after respawn

## Versioning

- Bump `PROTOCOL_VERSION` in `src/constants.js` on any breaking change.
- Client logs `protocol` from `/api/info`.

## Spectator mode

When a player is killed by another player, the victim becomes a spectator and the
server records the killer's id as `spectateId` on the victim. The client reads
`me.spectateId` from the snapshot and switches its camera target to that player
until the victim respawns. Suicide and zone deaths leave `spectateId` as `null`
(no target → free-look). The `spectateId` field on a player object is:

- `spectateId` (string | null) — id of the player this dead player is spectating (only meaningful when `alive: false`)

This is an additive, non-breaking change; `PROTOCOL_VERSION` stays `1`.

## Reconnect slot

A client may attach a `pid` (persistent id, string 1–32 chars, ASCII letters /
digits / dash) to its `join` message. The server stores the pid on the player
entity. When the WebSocket closes the player is **not** dropped immediately —
it is kept in `game.players` with `disconnected=true` for `RECONNECT_GRACE_MS`
(30 s by default). If a new WebSocket arrives within the grace window sending
a `join` with the same `pid`, the server **re-attaches** that existing player:
HP / mass / kills / score / position / owned-walls are preserved, the new
socket takes over input, and the same `id` is delivered in the next `WELCOME`.
After the grace window expires the slot is freed and a new player is allocated
on the next matching `pid`.

### `join` (client → server, additive)

```json
{
  "op": "join",
  "name": "Foo",
  "pid": "pid-3f2c1ab9-…"    // OPTIONAL — 1..32 chars, [A-Za-z0-9-]
}
```

`pid` is validated server-side. An invalid value (wrong length, illegal
character, wrong type) is treated as "no pid" — the client gets a fresh
player just like before. A missing `pid` is filled in by the server with a
generated `srv-<16 hex>` value; the client receives that value back in the
`WELCOME` packet and should persist it (typically in `localStorage`).

### `WELCOME` (server → client, additive)

```json
{
  "op": 1,
  "id": 7,
  "name": "Foo",
  "color": "#66bb6a",
  "pid": "pid-3f2c1ab9-…",     // NEW — either the client-provided pid (validated)
                                // or the server-generated one
  "t": 1788250069915,
  "serverStart": 1788250000000,
  "seed": 42
}
```

### Server-side fields

The `pid` and `_disconnectTimer` fields on a player are **server-internal**
and are not included in `SNAPSHOT` (`op:2`) — clients see them only via
`WELCOME`. The cap `MAX_PLAYERS = 100` is enforced only for **new** players;
a re-attach within the grace window is always allowed because the slot is
already counted.

### Backward compatibility

- Clients that never send `pid` get a server-generated one and behave as
  before (one transient player per connection).
- Clients that do send `pid` get reconnection on the next `join` with the
  same pid, within 30 s of the disconnect.
- `PROTOCOL_VERSION` remains `1` — this is an additive change.

## Auto-fire (E)

Pressing **E** toggles continuous fire. While enabled, the client sets the
`AUTO_FIRE` bit in every INPUT frame (`op:10`, bit 7 = 128); the server
stores the flag on the player object and fires on its own cooldown
(`FIRE_RATE_HZ = 8` shots/s) without requiring the `FIRE` bit. Auto-fire is
purely additive — `PROTOCOL_VERSION` stays `1`. The client renders an
`⚡ AUTO` indicator in the HUD whenever `me.autoFire` is true.

### Server semantics

- `player.autoFire` is a boolean initialized to `false` in `makePlayer`
  and updated each `applyInput` from the bit (server is authoritative).
- The combat step calls `tryFire` whenever `flags & FIRE` **or**
  `player.autoFire` is set; `tryFire` enforces its own cooldown
  (`1000 / FIRE_RATE_HZ = 125 ms`) and mass cost (`FIRE_COST_MASS = 1`
  per shot, with the same `mass >= 30 + cost` guard as the FIRE bit).
- Toggling off (`AUTO_FIRE` bit cleared in the next INPUT frame) is
  observed by the server on the next applied input — typically within
  one tick (~33 ms) or one client RAF frame (~16 ms) if the client
  flushes an immediate frame on the keypress.

### Snapshot field

Each entry in `SNAPSHOT.players` now carries:

| field | type | notes |
|---|---|---|
| `autoFire` | boolean | mirrors `player.autoFire` — true while the player's auto-fire toggle is engaged |

### Backward compatibility

- Old clients that never set bit 7 send `AUTO_FIRE = 0`; the server
  behaves exactly as before — `autoFire` stays `false`, fire is gated
  solely on the `FIRE` bit.
- Old clients reading snapshots simply ignore the new `autoFire`
  field (extra unknown field on a JSON object).
- `PROTOCOL_VERSION` remains `1` — this is an additive change.

## Recoil & Knockback

Two server-authoritative positional impulses give the game physical feel:

- **Recoil** — when a player successfully fires a bullet (after the
  `FIRE_RATE_HZ` cooldown + `FIRE_COST_MASS + 30` mass gate, in
  `game.tryFire`), the server pushes the shooter
  `RECOIL_PUSH_PX = 3.5` px in the direction **opposite** to the
  turret aim: `x -= cos(turret) * RECOIL_PUSH_PX; y -= sin(turret) * RECOIL_PUSH_PX`.
  Applies to both manual LMB and auto-fire (E) — same code path.
- **Knockback** — when a player takes damage from a bullet
  (`bulletsVsPlayers`) or from a mine (`tickMines`), the server pushes
  the victim `KNOCKBACK_PUSH_PX = 2.5` px along the impact direction:
  - **Bullet**: along bullet velocity (`vx, vy`).
  - **Mine**: radially outward from the mine center.
  After every push the position is clamped to the map bounds
  (`TILE..WORLD_W-TILE`, `TILE..WORLD_H-TILE`).

### Constants

| name | value | where |
|---|---|---|
| `RECOIL_PUSH_PX`    | 3.5 | `src/constants.js` |
| `KNOCKBACK_PUSH_PX` | 2.5 | `src/constants.js` |

### Wire format

- **No new opcode or field** — clients just observe the new `x/y` in the
  next `SNAPSHOT (op:2)`. The existing interpolation in
  `public/js/main.js` smooths the visual transition automatically.
- `PROTOCOL_VERSION` remains `1` — this is purely additive on the
  server; no payload changes.

### Backward compatibility

- Old clients see no new fields; the new positional deltas arrive as
  the regular `players[].x` / `players[].y` update in the next snapshot.
- Crashing or paused clients just rejoin to the corrected position
  (server is authoritative on `x/y`).
- `PROTOCOL_VERSION` remains `1`.

## Worms (additive, protocol v1)

Phase 8 (TZ v0.6 §9): 2-5 sand worms per island. Spawn only on sand
cells (tile id is `TILE_SAND` = 5 in the current procedural map — see
autonomous decision note in `src/worm.js` and `docs/CHANGELOG.md` v0.3.0-pre8).
HP 100 000, immune to player bullets, contact = instant tank death. Worms
are **immortal** in v0.3.0 (autonomous decision — see CHANGELOG); the TZ's
"5 min respawn" is reinterpreted as a per-worm drop cooldown. Drop happens
every `WORM_DROP_COOLDOWN_MS = 5 min` IF the worm killed at least one
tank in the previous cycle; a worm that wanders without biting anyone
drops nothing (punishment for lazy worms). Each drop spawns 30 000
resource coins (mixed U/P/T, denominations 1/10/100) on the worm's cell.

### Event sub-type

`EV.WORM_KILL = 'worm_kill'` (additive on the existing `EVENT` opcode 3).
Carries one of two `kind` values:

| `kind` | meaning | payload |
|---|---|---|
| `'kill'` | A worm ate a tank (no inventory drop — the worm eats everything per TZ §9). | `{ wormId, victimId, x, y, kind: 'kill' }` |
| `'drop'` | A worm emitted its 30k coin drop (5-min cooldown elapsed AND ≥1 kill in cycle). | `{ wormId, x, y, kind: 'drop' }` |

The dropped coins themselves are visible as items in the regular
`items[]` snapshot array — the event is purely a notification so the
client doesn't have to diff the items array to render a "worm dropped
loot" particle or HUD log line.

### Snapshot extension

`SNAPSHOT (op:2)` now carries an additive `worms[]` field:

```json
{
  "op": 2,
  "worms": [
    {
      "id": 17,
      "x": 720.5,
      "y": 480.0,
      "size": 4,            // 4×4 cell footprint
      "hp": 100000,         // never decremented (immortal)
      "killsThisCycle": 1,  // reset on drop; 0 on spawn
      "nextDropAt": 1788500000000  // ms timestamp
    }
  ]
}
```

Old clients simply ignore the `worms` field. `PROTOCOL_VERSION` remains `1`.

### Backward compatibility

- `WORM_DAMAGE_SOURCE = 'worm'` is the new `deathReason` value stamped
  on a player record when a worm eats them. Old clients that don't read
  this field continue to work (it's additive on the player record).
- The 70/30 death drop is BYPASSED for worm-killed tanks (TZ §9: "no
  loot drop"). The regular inventory → coins flow in `Game.killPlayer`
  is short-circuited by the worm's direct kill path. Old clients that
  only see the `kill` event won't notice the difference.
- No new opcodes, no wire-format changes, no `PROTOCOL_VERSION` bump.

## Sand effects (additive, protocol v1)

Phase 9 (TZ v0.6 §8.1): while a tank is standing on a sand cell, two
per-tier modifiers apply. The penalty reads the tank's CURRENT center
cell (`floor(px/GRID), floor(py/GRID)`) — the same model as the
existing water slow-zone in `src/systems/player_motion.js`.

| Tier  | Size | Sand speed mult | Sand DOT (HP/s) |
|-------|------|-----------------|------------------|
| scout | 2×2  | ×1.0 (no penalty) | 0 (immune)      |
| light | 3×3  | ×1.0 (no penalty) | 0 (immune)      |
| medium| 4×4  | ×0.5              | 5               |
| heavy | 5×5  | ×0.2              | 20              |

The speed penalty composes multiplicatively with the water slow-zone
(×0.4): a heavy in water+sand is `TANK_BASE_SPEED × 0.5 × 0.4 × 0.2 =
5.6 px/s` (essentially stuck). The DOT is applied per-tick in the
existing `tickRegen` loop in `src/systems/regen.js`.

### Constants

| name                | value                       | where |
|---------------------|-----------------------------|-------|
| `SAND_SPEED_MULT`   | `{scout:1.0, light:1.0, medium:0.5, heavy:0.2}` | `src/constants.js` |
| `SAND_DOT_PER_SEC`  | `{scout:0, light:0, medium:5, heavy:20}`        | `src/constants.js` |
| `SAND_DAMAGE_SOURCE`| `'sand'` (new `deathReason` value)              | `src/constants.js` |

### Death semantics (environmental, NOT a player kill)

When sand DOT drains a player's HP to 0:

- `p.alive = false`, `p.deathReason = 'sand'`, `p.respawnAt = now + 30000`,
  `p.spectateId = null` (free-look on respawn, no killer to spectate).
- The regular `Game.killPlayer` 70/30 inventory split is BYPASSED
  (TZ §8 "при критическом уроне танк «тонет»" — no loot drops).
- `game.stats.kills` is NOT bumped (no killer; sand is environmental).
- The same direct-write death path as the worm-kill branch in
  `src/worm.js#contact-kill`.

### Event sub-type

`EV.DAMAGE = 'damage'` (re-used — already exists in the constants
since Phase 0) with a new `kind` discriminator `'sand'`. Fires once
on the killing tick only (not per-tick while bleeding). Payload:

```json
{
  "t": "damage",
  "kind": "sand",
  "playerId": 5,
  "dmg": 0.5,
  "x": 720, "y": 480
}
```

Old clients that don't recognize `kind: 'sand'` fall through to the
generic damage branch (or ignore the event if they don't render it).

### Snapshot fields (additive)

The `deathReason` field on a player record in `SNAPSHOT (op:2)` now
takes the value `'sand'` in addition to the existing `'worm'`,
`'player'`, and `null`. No new snapshot fields. `PROTOCOL_VERSION`
remains `1`.

### Backward compatibility

- `SAND_DAMAGE_SOURCE = 'sand'` is the new `deathReason` value stamped
  on a player record when sand DOT kills them. Old clients that don't
  read this field continue to work (additive on the player record).
- The 70/30 death drop is BYPASSED for sand-killed tanks (TZ §8: "no
  loot drop"). The regular inventory → coins flow in `Game.killPlayer`
  is short-circuited by `src/systems/regen.js#tickRegen`'s direct
  write. Old clients that only see the `damage` event won't notice
  the difference.
- No new opcodes, no wire-format changes, no `PROTOCOL_VERSION` bump.

## Shapes (diep.io port)

Static food (600 green dots) was replaced by five server-driven shape kinds.
All AI is server-authoritative; the client only renders `k` + position +
radius + mass + (HP for alpha) + (angle `a` for crasher).

### Kinds

| `k`        | count | mass   | radius | behavior |
|------------|-------|--------|--------|----------|
| `square`   | 300   | 1–2    | 5 px   | static, eat-on-touch (gray block) |
| `triangle` | 100   | 3–5    | 7 px   | static, eat-on-touch (yellow) |
| `crasher`  | 70    | 4–6    | 8 px   | **AI**: homing toward nearest player in `SHAPE_CRASHER_VIEW=350px`, turns at `SHAPE_CRASHER_TURN=1.5 rad/s`, moves at `SHAPE_CRASHER_SPEED=80 px/s`. Contact deals `SHAPE_CRASHER_DMG=10` and knocks the crasher back 30 px. Field `a` (radians) is sent for client rotation. |
| `pentagon` | 25    | 8–12   | 12 px  | stationary, fires a single bullet at the nearest player in `SHAPE_PENTAGON_RANGE=200px` at `SHAPE_PENTAGON_FIRE_HZ=0.7 shots/s`. Bullet damage `SHAPE_PENTAGON_DMG=15`. Bullet owner = `-1`. |
| `alpha`    | 1     | 60–80  | 25 px  | **boss** spawned at map center `(2000, 1500)`. HP = `SHAPE_ALPHA_HP=200`. Fires a 3-bullet spread (±`SHAPE_ALPHA_SPREAD=0.18 rad`) at the nearest player in `SHAPE_ALPHA_RANGE=600px` at `SHAPE_ALPHA_FIRE_HZ=0.4 shots/s`. Bullet damage `SHAPE_ALPHA_DMG=30`. Field `hp` decreases as it's shot. On `hp ≤ 0` the server emits a `KILL` event (`by=<shooterId>`, `on=-1`, `kind: "alpha"`, `mass: <alphaMass>`) and respawns a fresh alpha at the center after `SHAPE_ALPHA_RESPAWN_MS=300000` (5 min). |
| `green`    | 5     | 30–50  | 10 px  | static, eat-on-touch, ×10 mass of a regular triangle. Bright green pentagon with pulsing radial glow. Respawns 60s after pickup at a fresh location. |

### Death drops

When a player dies (`killPlayer`), `KILL_MASS_FRACTION * mass` is scattered as
**squares only** (`KIND_SQUARE`) within a 60 px radius of the corpse (max 10
pieces). Other shape kinds (crashers, pentagons, alpha) are never dropped on
death.

> **Removed in v0.3.0-pre0 (Phase 0)**: Death drops are disabled. Coin drops
> (Uranium / Plutonium / Thorium) come in Phase 2 — see `docs/TZ.md` §5.2.

### Wire-format additions

The `items` array in `SNAPSHOT (op:2)` carries shape entries with these
fields:

| field | type | notes |
|---|---|---|
| `k` | string | one of `square`, `triangle`, `crasher`, `pentagon`, `alpha` |
| `x`, `y` | int | world coords (px) |
| `r` | int | shape radius (px) |
| `m` | int | mass reward on eat (random within per-kind range) |
| `hp` | int | `0` for square/triangle/crasher/pentagon; current HP for `alpha` |
| `a` | number | radians — **only on `crasher`**, current rotation |
| `t` | string \| null | `type` field — null for shapes, powerup type for powerups |

When an alpha is killed but before respawn, it is **omitted from the snapshot**
(`consumedAt` set, hidden client-side). The respawn timer lives entirely on
the server.

### Events

Alpha-kill is announced through the existing `KILL` event with `on: -1` and
`kind: "alpha"` — same opcode, additive payload. Clients that don't recognize
`kind: "alpha"` simply fall through to the generic kill branch.

### Backward compatibility

- `PROTOCOL_VERSION` remains `1`.
- ~~`FOOD_COUNT` / `FOOD_MASS_MIN/MAX` / `FOOD_RADIUS` are kept as legacy
  aliases in `src/constants.js` (pointing at the new square shape), so any
  external script that imported them still works.~~ **Removed in v0.3.0-pre0
  (Phase 0)**: legacy `FOOD_*` aliases are gone along with the rest of the
  diep.io shape system.
- **Removed in v0.3.0-pre0 (Phase 0)**: `src/powerup.js` is deleted.
  `KIND_FOOD` / `KIND_SQUARE` / `KIND_TRIANGLE` / `KIND_CRASHER` /
  `KIND_PENTAGON` / `KIND_ALPHA` / `KIND_GREEN` / `KIND_AID` / `KIND_POWERUP`
  no longer exist. `makeFood` / `makeSquare` / `makeDeathSquares` etc. are
  gone. The coin system (U / P / T, denominations 1 / 10 / 100) is
  introduced in Phase 2 — see `docs/TZ.md` §5.2.
- New kinds are purely additive on the wire — old clients see `k: "square"`
  etc. and (if they have a generic renderer) draw nothing; new clients draw
  them via `public/js/shapes.js`. **(Phase 0: `public/js/shapes.js` is also
  deleted — the entire shape section is gone until Phase 2.)**

## Multi-island routing (additive, protocol v1)

Phase 10a (TZ v0.6 §11.7): a single port 8080 server can host multiple
**islands** (independent game worlds). Routing is done at the transport
layer via a `?island=<id>` query param on the WebSocket URL; no new
opcodes, no protocol version bump.

### Connection URL

```
ws://host:8080/ws                       # default → pickLeastLoaded()
ws://host:8080/ws?island=main           # pin to the canonical 'main' island
ws://host:8080/ws?island=isle-1         # pin to a specific pre-created island
ws://host:8080/ws?island=isle-abc12345  # pin to an auto-generated id
```

`island` must match `/^[A-Za-z0-9_-]{1,32}$/`. An invalid value (wrong
charset, too long, empty) is silently treated as "no param" and the
server falls back to `pickLeastLoaded()`. An island that doesn't yet
exist is also routed via `pickLeastLoaded()` — the server does NOT
auto-create an island from the URL alone (Phase 10b may revisit this).

### Server boot

The server reads these env vars on boot:

| var | default | meaning |
|---|---|---|
| `SHARDS` | `1` | total number of pre-created islands (`main` + `SHARDS-1` auto-named `isle-1`, `isle-2`, …) |
| `ISLAND_BOTS` | `0` | number of bots to spawn on each pre-created island |

When `SHARDS=1` (default), the server behaves identically to a
pre-Phase 10a build: one `main` island, no auto-routing logic in
`/api/info`. When `SHARDS > 1`, the server pre-creates `main` plus
`isle-1..isle-(N-1)`, with seeds `42, 43, 44, …` respectively.

### WELCOME enrichment

`WELCOME (op:1)` now carries an additive `islandId` field. Old
clients that don't read it continue to work (extra unknown field on
the JSON object is ignored).

```json
{
  "op": 1,
  "id": 7,
  "name": "Foo",
  "color": "#66bb6a",
  "pid": "pid-3f2c1ab9-…",
  "t": 1788250069915,
  "serverStart": 1788250000000,
  "seed": 42,
  "islandId": "main"            // NEW — additive
}
```

`islandId` is the same value the client used in `?island=…` (if
present) or the id of the island the server picked via
`pickLeastLoaded()`. The id is stable for the lifetime of the server
process (reboots reset the shard roster).

### HTTP endpoints

Two endpoints are available:

| endpoint | response |
|---|---|
| `GET /api/info` | unchanged shape + additive `islands[]` field (same payload as `/api/islands.islands`) |
| `GET /api/islands` | NEW — `{ "islands": [ { id, seed, uptime, players, maxPlayers }, … ], "total": N }` |

Example:

```json
{
  "islands": [
    { "id": "main",   "seed": 42, "uptime": 12.4, "players": 0, "maxPlayers": 100 },
    { "id": "isle-1", "seed": 43, "uptime": 12.4, "players": 0, "maxPlayers": 100 },
    { "id": "isle-2", "seed": 44, "uptime": 12.4, "players": 0, "maxPlayers": 100 }
  ],
  "total": 3
}
```

### Backward compatibility

- `PROTOCOL_VERSION` remains `1` — this is purely additive on the wire.
- Old clients that don't send `?island=…` are routed via
  `pickLeastLoaded()` and behave exactly as before (one big shared
  world per process).
- Old clients reading WELCOME simply ignore the new `islandId` field.
- Old clients reading `/api/info` simply ignore the new `islands`
  field; the original `players` / `capacity` / `uptime` fields still
  reflect the `main` island.

### Limits (Phase 10a MVP)

- `MAX_PLAYERS = 100` per island; `pickLeastLoaded()` skips full
  islands and falls back to `main` if every island is full (the next
  `addPlayer` will return `null` and the client gets `op:6 FULL`).
- No cross-island interop (no chat relay, no PvP, no shared state).
- No player migration (a player can only exist on the island they
  joined — a Phase 10b/10c concern).
- No persistence (island state lives only in process memory; restart
  wipes all islands and players).
- In-process `Map<islandId, Island>` only; no Redis Pub/Sub (that's
  Phase 10c / v1.0).

## Migration (additive, HTTP only, protocol v1)

Phase 10b (TZ v0.6 §11.7): a player can be moved between islands
in-process via a single HTTP round-trip. The transfer is **server-
authoritative** — the client may request a target island, but the
server validates that the island exists and has room. The migration
is additive: no new opcodes, no PROTOCOL_VERSION bump.

### `POST /api/migrate`

Request body (JSON):

```json
{
  "pid": "pid-3f2c1ab9-…",      // required: player's persistent id
  "to":  "isle-1",              // optional: requested target island
                                 // (must match /^[A-Za-z0-9_-]{1,32}$/)
  "from": "main"                // optional: source island (informational)
}
```

Response (200 OK):

```json
{
  "ok":     true,
  "target": "isle-1",           // island the server actually chose
  "seed":   43,                 // target island's seed (Number)
  "from":   "main",             // source island id (or null if player wasn't on any)
  "pid":    "pid-3f2c1ab9-…"    // echoed back
}
```

Error responses:

| Status | `reason`                | When |
|--------|-------------------------|------|
| 400    | `no-pid`                | `pid` missing or invalid |
| 404    | `no-such-island`        | `to` was specified but doesn't exist (or bad id format) |
| 503    | `no-islands`            | `pickLeastLoaded()` returned null (no islands at all) |
| 503    | `target-full`           | The chosen target has `players.size >= MAX_PLAYERS (100)` |

The server ALWAYS honours an explicit `to` when the island exists and
has room. If `to` is missing, the server falls back to
`pickLeastLoaded()`. If the chosen target is full and the request was
implicit, the server tries the next-least-loaded island; if ALL islands
are full the server returns 503 with `reason: 'target-full'` on the
last-fallback target.

### Server-side flow (in-process, MVP)

1. The server locates the player record by `pid` on any island
   (`ShardManager.getSnapshot`).
2. It serialises the player into a `PlayerSnapshot` (inventory, vault,
   buildings, allowedDoorOwners as Array, position, hp, etc.) via
   `serializePlayer` in `src/migration.js`.
3. It drops the player from the source island (closes the WS with
   `1000 "migrated"`, removes from `game.players`, clears the
   `player.buildings` map).
4. It pushes the snapshot into `PlayerSnapshotStore` (in-process
   `Map<pid, {snapshot, expiresAt}>`) with a 30 s TTL.
5. The HTTP response is sent.
6. The client opens a fresh WebSocket to `?island=<target>` and sends
   `join` with the same `pid`.
7. The target island's WS handler checks
   `game._pendingMigrations.get(pid)`, finds the restored player
   record (already rebuilt by `restorePlayer`), and attaches it to
   the new socket. The next `SNAPSHOT` carries the player's
   existing state.

### Snapshot shape (`PlayerSnapshot`)

```json
{
  "pid": "pid-3f2c1ab9-…",
  "name": "Foo",
  "color": "#66bb6a",
  "branch": null,
  "tier": "scout",
  "size": 2,
  "maxHp": 100,
  "gridX": 10, "gridY": 12,
  "hp": 100, "mass": 50,
  "kills": 0, "deaths": 0, "score": 0,
  "inventory":   { "uranium": 50, "plutonium": 25, "thorium": 5 },
  "vault":       { "uranium": 100, "plutonium": 200, "thorium": 7 },
  "buildings":   [ { "id": 1, "kind": "wall", "gridX": 5, "gridY": 5, "hp": "1000", "hpMax": "1000", … } ],
  "allowedDoorOwners": [ "pid-abc", "pid-def" ],
  "fromIslandId": "main",
  "seed": 42,
  "snapshotAt": 1788500000000
}
```

`hp` / `hpMax` on buildings are JSON strings (BigInt-safe per
`docs/TZ.md` §11.5). The `allowedDoorOwners` Set is serialised as an
Array; the destination game converts it back to a Set inside
`restorePlayer`.

### Client UI

`public/js/main.js` exposes a `requestMigration(to)` helper that:

1. Shows the `#migrate-overlay` div ("МИГРАЦИЯ — Переезд на шард …").
2. POSTs `/api/migrate` with the player's `pid`.
3. On 200, closes the current WebSocket and opens a fresh one to
   `?island=<target>` with the same `pid`.
4. Hides the overlay when the next `WELCOME` arrives (the new island
   has re-attached the player record).

The helper is also exposed as `window.__migrate(to)` for ad-hoc use
from the dev console.

### Backward compatibility

- `PROTOCOL_VERSION` remains `1` — this is purely additive on the
  wire (HTTP, not WebSocket; no new opcodes).
- Old clients that never call `/api/migrate` are unaffected — they
  continue to play on the island they joined.
- The `?island=…` query param routing introduced in Phase 10a is
  unchanged; the migration endpoint is a separate additive surface.
- No cross-process state — the snapshot store is in-process. A
  multi-process deployment (Phase 10c) will need Redis Pub/Sub or a
  shared database; the wire format above is designed to be forward-
  compatible with that.
- The source island's WebSocket is closed with `1000 "migrated"` (a
  normal closure, not an error). Old clients that interpret the close
  as a transient drop will trigger their existing 30 s reconnect
  budget; the new island's `_pendingMigrations` map will re-attach
  the player on the first matching `join`.
- `MAX_PLAYERS = 100` per island is unchanged; the `target-full`
  503 response mirrors the existing `op:6 FULL` rejection path.
