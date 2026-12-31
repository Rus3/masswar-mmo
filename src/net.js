// MassWar — WebSocket protocol handler (v1 JSON + v2 binary)
//
// Two protocol modes are supported on the same server:
//
//   v1 (legacy) — text frames containing JSON. Identical to pre-v2
//                 behavior. Triggered by clients that connect without
//                 the `?v=2` query param. Used by the existing smoke
//                 test and any client built before this version.
//
//   v2 (new)    — binary frames using `src/protocol/binary.js`.
//                 Triggered by `?v=2` in the WS URL. Server marks the
//                 socket with `ws.binaryMode = true` at upgrade time
//                 and routes all subsequent reads/writes through the
//                 binary codec. The wire format for op codes and field
//                 names is identical to v1; only the encoding changes.
//
// Routing: detection of v1 vs v2 happens once at the WS upgrade
// (`server.js`), and the resulting mode is stashed on the socket as
// `ws.binaryMode` (boolean). This module then branches on that flag
// in two places — message receive (parse) and message send
// (serialize). Per-socket state lives entirely on `ws`, so the rest
// of the game loop (`buildSnapshot` / `drainEvents` / `applyInput`)
// is untouched.
//
// The WELCOME message is sent from `server.js` directly (not from
// here) because it needs `OP.WELCOME` + island metadata, and that
// caller is the place where we know `ws.binaryMode` already. Use
// `sendWs(ws, op, obj)` to push a message down either path.
const { OP, EV, INPUT, BUILD } = require('./constants');
const bin = require('./protocol/binary');
const { actualRespawn } = require('./systems/spawn');

// Send a v1/v2 message on the given socket. Picks Buffer vs string
// based on the per-socket `ws.binaryMode` flag set at upgrade time.
function sendWs(ws, op, obj) {
  if (ws.readyState !== ws.OPEN) return;
  if (ws.binaryMode) {
    ws.send(bin.encodeFrame(op, obj));
  } else {
    ws.send(JSON.stringify({ op, ...obj }));
  }
}

function attach(game, ws) {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw, isBinary) => {
    // Branch on the socket's negotiated mode. `ws.binaryMode` is
    // set by `server.js` from the `?v=` query at upgrade time; if
    // unset (legacy behaviour), fall back to JSON.
    const binary = !!ws.binaryMode;
    let msg;
    try {
      if (binary) {
        // The ws library gives us a Buffer; ensure the codec sees one.
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        const f = bin.decodeFrame(buf);
        msg = f.payload;
        // Stash op on the message for switch dispatch (mirrors the
        // v1 JSON shape where the caller spreads `{op, ...}`).
        if (msg && typeof msg === 'object' && !Array.isArray(msg)) {
          msg.op = f.op;
        } else {
          msg = { op: f.op, _raw: msg };
        }
      } else {
        msg = JSON.parse(raw.toString('utf8'));
      }
    } catch (e) {
      return; // ignore malformed frames
    }
    if (!msg || typeof msg !== 'object') return;
    const player = game.players.get(game.bySocket.get(ws));
    switch (msg.op) {
      case OP.INPUT: {
        if (!player) return;
        game.applyInput(player, {
          flags: msg.f | 0,
          mx: msg.mx, my: msg.my,
          buildMode: msg.b ?? player.buildMode ?? BUILD.DRIVE,
          seq: msg.seq,
        });
        break;
      }
      case OP.CHAT: {
        if (!player) return;
        const text = String(msg.text || '').slice(0, 120);
        if (!text) return;
        game.emitEvent({ t: EV.CHAT, id: player.id, name: player.name, text, color: player.color });
        break;
      }
      case OP.RESPAWN: {
        if (player && !player.alive) {
          const ok = actualRespawn(game, player);
          if (!ok) {
            player.respawnAt = Date.now() + 1000;
          }
        }
        break;
      }
      case OP.PONG: {
        if (player) player.ping = (Date.now() - msg.st) | 0;
        break;
      }
      case OP.UPGRADE: {
        if (!player) return;
        const kind = msg && msg.kind;
        const to = msg && msg.to;
        if (kind === 'tier' || kind === 'branch') {
          if (typeof game.tryManualUpgrade === 'function') {
            game.tryManualUpgrade(player, kind, to);
          }
        }
        break;
      }
      case OP.REPAIR: {
        if (!player) return;
        const buildingId = msg && msg.buildingId;
        const hpDelta = msg && Number(msg.hpDelta);
        if (typeof buildingId === 'string' || Number.isInteger(buildingId)) {
          if (Number.isFinite(hpDelta) && hpDelta > 0) {
            if (typeof game.repairBuilding === 'function') {
              game.repairBuilding(player, buildingId, hpDelta);
            }
          }
        }
        break;
      }
      case OP.JOIN_CORNER: {
        if (!player) return;
        const corner = msg && msg.corner;
        if (Number.isInteger(corner) && corner >= 0 && corner <= 3) {
          if (typeof game.setPlayerCorner === 'function') {
            game.setPlayerCorner(player, corner);
          }
        }
        break;
      }
    }
  });

  ws.on('close', () => game.removePlayer(ws));
  ws.on('error', () => game.removePlayer(ws));
}

module.exports = { attach, sendWs };
