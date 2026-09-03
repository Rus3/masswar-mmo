// MassWar — coin items (Phase 2: TZ v0.6 §5.2).
// A coin is a physical pickup on the map: { type, denom, x, y } where
// (x, y) is the pixel centre. `pickedUpAt` is 0 while live; otherwise it
// holds the Date.now() timestamp of the pickup so the items step can
// respawn the coin at a new walkable cell after COIN_RESPAWN_DELAY_MS.
const {
  RESOURCE_TYPES, COIN_DENOMS, COIN_DENOM_WEIGHTS,
  TILE, WORLD_W, WORLD_H,
} = require('./constants');
const { isWalkable } = require('./world');

let _id = 0;
const nextId = () => ++_id;

function makeCoin(type, denom, x, y) {
  return {
    id: nextId(),
    type,
    denom,
    x,
    y,
    pickedUpAt: 0,
  };
}

// Weighted random pick of a denomination. Returns an integer ∈ COIN_DENOMS.
function weightedDenom() {
  const r = Math.random();
  let acc = 0;
  for (const d of COIN_DENOMS) {
    acc += COIN_DENOM_WEIGHTS[d] || 0;
    if (r < acc) return d;
  }
  return COIN_DENOMS[COIN_DENOMS.length - 1];
}

// Pick a random (type, denom) for new coin spawns. Type is uniform over
// RESOURCE_TYPES, denom is weighted by COIN_DENOM_WEIGHTS.
function randomCoin() {
  const type = RESOURCE_TYPES[Math.floor(Math.random() * RESOURCE_TYPES.length)];
  const denom = weightedDenom();
  return { type, denom };
}

// Transfer a coin into a player's inventory. Caller has already verified
// the distance check. Sets `coin.pickedUpAt` so the items step knows to
// re-spawn the coin at a new cell after the respawn delay. Inventory is
// infinite (no cap).
function pickupCoin(coin, player, now) {
  if (!coin || !player) return;
  if (!RESOURCE_TYPES.includes(coin.type)) return;
  if (!COIN_DENOMS.includes(coin.denom)) return;
  if (!player.inventory) {
    player.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
  }
  player.inventory[coin.type] = (player.inventory[coin.type] || 0) + coin.denom;
  coin.pickedUpAt = now || Date.now();
}

// Phase 2: greedy breakdown of an integer `amount` into the available
// coin denominations (largest first). Returns an object
// `{ 1: q1, 10: q10, 100: q100 }` so callers can iterate without
// worrying about the denomination set. Amount < 0 is treated as 0.
function breakIntoDenoms(amount) {
  const result = { 1: 0, 10: 0, 100: 0 };
  let n = Math.max(0, Math.floor(amount || 0));
  for (const d of [100, 10, 1]) {
    result[d] = Math.floor(n / d);
    n -= result[d] * d;
  }
  return result;
}

// Pick a random walkable pixel position within `radius` cells of the
// given grid cell. The 2-cell size is the standard tank footprint used
// by isWalkable; for a coin we only need a 1×1 clear cell, so the size=2
// argument is conservative (will reject positions that are inside a
// wall corner). Tries up to 8 neighbours + the centre, then falls back
// to the centre cell even if it isn't walkable (don't drop the loot).
function randomCellNear(staticMap, gx, gy, radius) {
  // Build a candidate list of (tx, ty) cells: centre + 8 neighbours + a
  // ring of (2*radius+1)^2 cells inside the square.
  const candidates = [{ tx: gx, ty: gy }];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx === 0 && dy === 0) continue;
      candidates.push({ tx: gx + dx, ty: gy + dy });
    }
  }
  // Shuffle (Fisher-Yates) for uniform selection without bias.
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = candidates[i];
    candidates[i] = candidates[j];
    candidates[j] = tmp;
  }
  for (const c of candidates) {
    const tx = Math.max(0, Math.min(Math.floor(WORLD_W / TILE) - 1, c.tx));
    const ty = Math.max(0, Math.min(Math.floor(WORLD_H / TILE) - 1, c.ty));
    if (isWalkable(staticMap, tx, ty, 1)) {
      return { x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 };
    }
  }
  // Last-ditch: drop at the death cell, even if it's not walkable. The
  // coin will sit on the wall/brick briefly; the next items step will
  // re-roll if it stays picked up.
  return {
    x: Math.max(0, Math.min(WORLD_W - 1, gx * TILE + TILE / 2)),
    y: Math.max(0, Math.min(WORLD_H - 1, gy * TILE + TILE / 2)),
  };
}

module.exports = {
  makeCoin, randomCoin, pickupCoin,
  breakIntoDenoms, randomCellNear,
  weightedDenom,
};
