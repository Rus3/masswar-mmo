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
    }
  });

  ws.on('close', () => game.removePlayer(ws));
  ws.on('error', () => game.removePlayer(ws));
}

module.exports = { attach };
