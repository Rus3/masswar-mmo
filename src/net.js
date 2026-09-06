// MassWar — WebSocket protocol handler
const { OP, EV, INPUT, BUILD } = require('./constants');

function attach(game, ws) {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const player = game.players.get(game.bySocket.get(ws));
    switch (msg.op) {
      case OP.INPUT: {
        if (!player) return;
        game.applyInput(player, {
          flags: msg.f | 0,
          mx: msg.mx, my: msg.my,
          buildMode: msg.b ?? player.buildMode ?? BUILD.DRIVE,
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
          player.respawnAt = 0; // force immediate
        }
        break;
      }
      case OP.PONG: {
        // optional latency tracking
        if (player) player.ping = (Date.now() - msg.st) | 0;
        break;
      }
      case OP.UPGRADE: {
        // v0.3.0-pre21: manual tank upgrade. Two modes:
        //   { op: 14, kind: 'tier',   to?: 'light' | 'medium' | 'heavy' }
        //   { op: 14, kind: 'branch', to: 'green' | 'blue' | 'red' }
        // tier promotes one step up (server picks `to` if missing).
        // branch swaps the 3×3 light branch in place. Both delegate
        // to Game.tryManualUpgrade, which applies the bot cap and
        // re-snaps the player to a valid grid cell on success.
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
        // v0.3.0-pre22: building repair. Wire shape:
        //   { op: 15, buildingId: <string|number>, hpDelta: <positive-int> }
        // Only the owner can repair; L2 (flat) buildings are rejected
        // with `{ok: false, reason: 'flat-building'}`. Cost is 1 res
        // per 1 hp (U → P → T cascade), paid from the player's
        // inventory. Success emits `EV.BUILDING_REPAIR` with the
        // breakdown of resources actually paid.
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
        // v0.3.0-pre26: explicit corner selection. Wire shape:
        //   { op: 16, corner: 0..3 }
        // The server delegates to Game.setPlayerCorner which
        // (re-)initialises the player's chromodynamics fields and
        // snaps them to the chosen corner's spawn cell. The opcode
        // is additive on the wire; PROTOCOL_VERSION stays 1. See
        // Game.setPlayerCorner for the full contract.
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

module.exports = { attach };
