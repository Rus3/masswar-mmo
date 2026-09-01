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
  "f": 25,           // bitmask of INPUT flags
  "mx": 1234.5,      // world mouse X
  "my": 567.8,       // world mouse Y
  "b": 1             // build mode (0=drive,1=brick,2=steel,3=mine)
}
```

### Input flags (bitmask)

| Bit | Value | Name |
|---|---|---|
| 0 | 1  | UP |
| 1 | 2  | DOWN |
| 2 | 4  | LEFT |
| 3 | 8  | RIGHT |
| 4 | 16 | FIRE |
| 5 | 32 | BUILD (mouse held in build mode) |
| 6 | 64 | PLACE_MINE |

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
  "items":   [ { "id": 1, "k": "food", "x": 300, "y": 280, "r": 4, "m": 2, "hp": 0, "t": null } ],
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
