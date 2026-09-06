// MassWar — server: coin pool + pickups (Phase 2: TZ v0.6 §5.2).
// Three resource types × three denominations = 9 coin variants. The
// pool manager keeps `COIN_POOL_TARGET` live coins on the map at all
// times. Picked-up coins are hidden and respawn at a new walkable cell
// after `COIN_RESPAWN_DELAY_MS`. If the live count falls below target,
// the manager spawns 1 fresh coin every `COIN_SPAWN_INTERVAL_MS`.
//
// Phase 3: after each successful pickup we also call `tryAutoUpgrade`
// (src/player.js) so a player who crosses the next tier's resource
// threshold gets promoted on the same tick. The promotion re-snaps the
// player to a valid grid cell via `Game.snapPlayerToGrid` (a 2×2 scout
// might be on a cell that a 3×3 light footprint doesn't fit on).
const {
  TILE, WORLD_W, WORLD_H,
  COIN_POOL_TARGET, COIN_RESPAWN_DELAY_MS, COIN_SPAWN_INTERVAL_MS,
  COIN_PICKUP_RADIUS_PX, EV, BOT_MAX_TIER,
} = require('../constants');
const { isWalkable } = require('../world');
const { makeCoin, randomCoin, pickupCoin } = require('../coins');
const { tryAutoUpgrade } = require('../player');

// Pick a random walkable pixel coordinate, with up to 50 retries. The
// tank-footprint argument to isWalkable is 2 (standard scout size) so
// a coin never lands on a wall corner that a 2×2 tank would be inside.
function randomWalkablePx(staticMap) {
  const TILES_X = Math.floor(WORLD_W / TILE);
  const TILES_Y = Math.floor(WORLD_H / TILE);
  for (let i = 0; i < 50; i++) {
    const tx = Math.floor(Math.random() * TILES_X);
    const ty = Math.floor(Math.random() * TILES_Y);
    if (isWalkable(staticMap, tx, ty, 2)) {
      return { x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 };
    }
  }
  // Last-ditch: just any in-bounds cell.
  const tx = Math.floor(Math.random() * TILES_X);
  const ty = Math.floor(Math.random() * TILES_Y);
  return { x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 };
}

// Seed the coin pool with `target` coins spread across walkable cells.
// Called once from Game.init() after the static map is built.
function seedCoinPool(game, target) {
  game.items = game.items || [];
  const n = target || COIN_POOL_TARGET;
  for (let i = 0; i < n; i++) {
    const { type, denom } = randomCoin();
    const { x, y } = randomWalkablePx(game.staticMap);
    game.items.push(makeCoin(type, denom, x, y));
  }
  game.lastCoinSpawnAt = Date.now();
}

// Live coins: not currently hidden by a pickup.
function liveCoinCount(game) {
  if (!game || !game.items) return 0;
  let n = 0;
  for (const it of game.items) if (!it.pickedUpAt) n++;
  return n;
}

// Top-up: if the live count is below the target, spawn 1 coin every
// COIN_SPAWN_INTERVAL_MS. Uses `game.lastCoinSpawnAt` as a one-shot
// timer — silently no-ops when there's nothing to top up.
function maybeTopUpPool(game, now) {
  if (!game || !game.items) return;
  if (liveCoinCount(game) >= COIN_POOL_TARGET) return;
  if (!game.lastCoinSpawnAt) game.lastCoinSpawnAt = now;
  if (now - game.lastCoinSpawnAt < COIN_SPAWN_INTERVAL_MS) return;
  game.lastCoinSpawnAt = now;
  const { type, denom } = randomCoin();
  const { x, y } = randomWalkablePx(game.staticMap);
  game.items.push(makeCoin(type, denom, x, y));
}

// Per-tick coin step. Called from Game.tick() at the existing
// `tickPickups(this)` site. Three sub-steps:
//   1. respawn picked-up coins whose delay has elapsed
//   2. detect new pickups (coin within COIN_PICKUP_RADIUS_PX of any
//      alive player) and emit an EV.PICKUP event per pickup
//   3. top up the live pool to COIN_POOL_TARGET
function tickPickups(game) {
  if (!game || !game.items) return;
  const now = Date.now();
  const r2 = COIN_PICKUP_RADIUS_PX * COIN_PICKUP_RADIUS_PX;

  // 1. respawn
  for (const coin of game.items) {
    if (coin.pickedUpAt && now - coin.pickedUpAt >= COIN_RESPAWN_DELAY_MS) {
      const { x, y } = randomWalkablePx(game.staticMap);
      coin.x = x; coin.y = y;
      coin.pickedUpAt = 0;
    }
  }

  // 2. pickups
  for (const coin of game.items) {
    if (coin.pickedUpAt) continue; // already picked up
    for (const player of game.players.values()) {
      if (!player || !player.alive) continue;
      const dx = player.px - coin.x;
      const dy = player.py - coin.y;
      if (dx * dx + dy * dy < r2) {
        pickupCoin(coin, player, now);
        game.emitEvent({
          t: EV.PICKUP,
          id: coin.id,
          type: coin.type,
          denom: coin.denom,
          by: player.id,
        });
        // Phase 3: after each pickup, check if the player has crossed
        // the next tier's resource threshold and promote them. The
        // upgrade may change `player.size` (footprint) so we re-snap
        // to a valid grid cell before the next motion step. We loop
        // in case a single pickup bumps the player across more than
        // one threshold (e.g. +50k from a 100-coin, scout→light AND
        // light→medium in one go — unlikely but cheap to handle).
        // v0.3.0-pre21: pass `botCap: BOT_MAX_TIER` for bots so the
        // auto-upgrade stops at 3×3 (TZ §5.2). Humans pass no cap.
        const botCap = player.bot ? BOT_MAX_TIER : null;
        let promoted = null;
        let safety = 4;
        while (safety-- > 0) {
          const next = tryAutoUpgrade(player, (ev) => game.emitEvent(ev), { botCap });
          if (!next) break;
          promoted = next;
          game.snapPlayerToGrid(player, { gridX: player.gridX, gridY: player.gridY });
        }
        break; // one pickup per coin per tick
      }
    }
  }

  // 3. top-up
  maybeTopUpPool(game, now);
}

module.exports = { tickPickups, seedCoinPool, liveCoinCount, randomWalkablePx };
