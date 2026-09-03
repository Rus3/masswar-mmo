// MassWar — dumb tank AI
// Picks a target (weakest visible player → nearest food → map centre) and
// drives toward it by writing the same input fields a client would send
// (inputFlags / inputMx / inputMy / buildMode). The regular updatePlayer
// then handles the actual motion + firing path — bots share the same
// physics, collision and combat as human players.
//
// This is intentionally "dumb" — no path-finding, no A*, no state machine.
// Each tick: pick a target, set 8-way move flags toward it, set FIRE when
// the target is a player in range. If a bot gets stuck on a wall (after
// the v0.2.1 terrain collision fix) it just sits there until the target
// moves out of its chosen direction — that's the cost of being dumb.
const { INPUT, TILE, WORLD_W, WORLD_H, BUILD } = require('./constants');
const { isSolid } = require('./world');

// Pick what this bot is currently chasing. Returns a target object with
// { x, y, isPlayer } so the caller can branch on it.
//
//   1. Nearest ALIVE player with mass ≤ 1.3 × bot mass (skip bigger threats)
//   2. Nearest collectable (square / triangle / green pentagon)
//   3. Map centre (2000, 1500) — wander toward the action
function pickTarget(game, p) {
  let bestPlayer = null, bestPDist = Infinity;
  for (const other of game.players.values()) {
    if (other.id === p.id) continue;
    if (!other.alive) continue;
    if (other.mass > p.mass * 1.3) continue;       // skip threats
    const dx = other.x - p.x, dy = other.y - p.y;
    const d2 = dx*dx + dy*dy;
    if (d2 < bestPDist) { bestPDist = d2; bestPlayer = other; }
  }
  if (bestPlayer) return { x: bestPlayer.x, y: bestPlayer.y, isPlayer: true, mass: bestPlayer.mass };

  let bestItem = null, bestIDist = Infinity;
  for (const it of game.items) {
    if (it.kind === 'crasher' || it.kind === 'pentagon' || it.kind === 'alpha') continue;
    const dx = it.x - p.x, dy = it.y - p.y;
    const d2 = dx*dx + dy*dy;
    if (d2 < bestIDist) { bestIDist = d2; bestItem = it; }
  }
  if (bestItem) return { x: bestItem.x, y: bestItem.y, isPlayer: false };

  return { x: WORLD_W / 2, y: WORLD_H / 2, isPlayer: false };
}

// Drive `p` toward the chosen target. Pure function on p (writes
// inputFlags / inputMx / inputMy / buildMode). Called once per server
// tick, BEFORE updatePlayer — so the regular motion code picks up the
// input exactly as if it had come over the wire.
function tickBot(game, p) {
  const target = pickTarget(game, p);
  const dx = target.x - p.x;
  const dy = target.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d < 8) {
    // Close enough — stop moving, keep firing if it's a player.
    p.inputFlags = target.isPlayer ? INPUT.FIRE : 0;
    p.inputMx = p.x + 200;
    p.inputMy = p.y;
    p.buildMode = BUILD.DRIVE;
    return;
  }
  const ux = dx / d, uy = dy / d;
  // 8-way move: pick the dominant axis and the side band.
  let flags = 0;
  if (uy < -0.3) flags |= INPUT.UP;
  if (uy > 0.3)  flags |= INPUT.DOWN;
  if (ux < -0.3) flags |= INPUT.LEFT;
  if (ux > 0.3)  flags |= INPUT.RIGHT;
  // Fire when chasing a player and within a generous engagement range.
  if (target.isPlayer && d < 700) flags |= INPUT.FIRE;
  p.inputFlags = flags;
  // Aim turret slightly past the target so the bullet leads the motion.
  p.inputMx = p.x + ux * 300;
  p.inputMy = p.y + uy * 300;
  p.buildMode = BUILD.DRIVE;
}

// Pick a non-solid spawn tile (rejection-sample the static map). Used by
// Game.spawnBots so bots don't start inside a wall.
//
// Phase 4b: when `ownerPlayerId` is provided, the returned spawn object
// also carries `ownerPlayerId` (the building-system pass-through), so
// `makePlayer` can attach it as `bot.ownerId`. Default behaviour for
// the legacy `spawnBots` path is unchanged (no ownerId on the record).
function findEmptySpawn(staticMap, ownerPlayerId) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const tx = 2 + Math.floor(Math.random() * (Math.floor(WORLD_W / TILE) - 4));
    const ty = 2 + Math.floor(Math.random() * (Math.floor(WORLD_H / TILE) - 4));
    const x = tx * TILE + TILE / 2;
    const y = ty * TILE + TILE / 2;
    if (!isSolid(staticMap, x, y)) {
      return ownerPlayerId != null
        ? { x, y, ownerPlayerId }
        : { x, y };
    }
  }
  return ownerPlayerId != null
    ? { x: 200, y: 200, ownerPlayerId }
    : { x: 200, y: 200 };
}

module.exports = { tickBot, pickTarget, findEmptySpawn };
