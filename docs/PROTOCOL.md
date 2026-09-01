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
