// MassWar — server: coin pool + pickups (Phase 2: TZ v0.6 §5.2 +
// v0.3.0-pre25: chromodynamics + v0.3.1-pre3 GLOW ammo pickups).
//
// Three pickup paths share the same `game.items` pool and the same
// COIN_PICKUP_RADIUS_PX contact rule:
//   1. Legacy U/P/T coins (`type` in {uranium,plutonium,thorium},
//      `denom` in {1,10,100}) — these still add to
//      `player.inventory` (U/P/T counters). They exist for
//      backward compat with the ammo system and existing tests.
//   2. v0.3.0-pre25 crystal items (`type === 'crystal'`, `mass` in
//      crystals, `angle` in radians). On pickup, the chromodynamics
//      split-or-damage logic runs: |Δθ| ≤ 120° → split into 3
//      components and add to player.crystals; |Δθ| > 120° →
//      apply toxic damage to player.hp.
//   3. v0.3.1-pre3 ammo pickups (`type === 'ammo'`, `ammoType` in
//      {uranium,plutonium,thorium}, `amount` in AMMO_PICKUP_AMOUNT).
//      On pickup, `player.inventory[ammoType] += amount` and the
//      server emits an EV.PICKUP event. This is what makes red ammo
//      not a dead feature — the player can hunt for ammo boxes.
//
// v0.3.0-pre25: the top-up pool now uses crystals (not U/P/T
// coins) — the new chromodynamics is the canonical currency.
// Old U/P/T coins are still accepted on pickup for backward compat.
const {
  TILE, WORLD_W, WORLD_H,
  COIN_POOL_TARGET, COIN_RESPAWN_DELAY_MS, COIN_SPAWN_INTERVAL_MS,
  COIN_PICKUP_RADIUS_PX, EV, BOT_MAX_TIER,
  COLOR_THRESHOLD_DEG, NO_COLOR_MATCH_DAMAGE_PCT,
  AMMO_TYPES, AMMO_PICKUP_AMOUNT,
  AMMO_POOL_TARGET,
  AMMO_RESPAWN_DELAY_MS, AMMO_SPAWN_INTERVAL_MS,
  AMMO_POOL_WEIGHT_URANIUM, AMMO_POOL_WEIGHT_PLUTONIUM, AMMO_POOL_WEIGHT_THORIUM,
} = require('../constants');
const { isWalkable } = require('../world');
const { makeCoin, makeAmmoPickup, randomCoin, pickupCoin } = require('../coins');
const { tryAutoUpgrade } = require('../player');
// v0.3.0-pre25: chromodynamics crystal helpers (split / add /
// canCollectCrystal / crystalDamage).
const {
  canCollectCrystal, crystalDamage, splitCrystalByColor,
  addCrystalToInventory,
} = require('../player');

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

// ─── Ammo pickup pool (v0.3.1-pre3 GLOW, REQ-2026-09-06-01) ────────────────
// Mirrors the coin pool: keep AMMO_POOL_TARGET alive ammo boxes on the
// map, respawn at walkable cells after pickup, weighted random across
// the three ammo types. Thorium is intentionally the rarest (weight 1
// vs U=5 / P=3) — finding a red box should feel like a small win.
const _AMMO_WEIGHTED = [
  ['uranium',   AMMO_POOL_WEIGHT_URANIUM],
  ['plutonium', AMMO_POOL_WEIGHT_PLUTONIUM],
  ['thorium',   AMMO_POOL_WEIGHT_THORIUM],
];
const _AMMO_TOTAL_WEIGHT = _AMMO_WEIGHTED.reduce((s, [, w]) => s + w, 0);

function weightedAmmoType() {
  let r = Math.random() * _AMMO_TOTAL_WEIGHT;
  for (const [t, w] of _AMMO_WEIGHTED) {
    r -= w;
    if (r <= 0) return t;
  }
  return _AMMO_WEIGHTED[_AMMO_WEIGHTED.length - 1][0];
}

function liveAmmoCount(game) {
  if (!game || !game.items) return 0;
  let n = 0;
  for (const it of game.items) {
    if (it.type === 'ammo' && !it.pickedUpAt) n++;
  }
  return n;
}

function seedAmmoPool(game, target) {
  game.items = game.items || [];
  const n = target || AMMO_POOL_TARGET;
  for (let i = 0; i < n; i++) {
    const ammoType = weightedAmmoType();
    const { x, y } = randomWalkablePx(game.staticMap);
    game.items.push(makeAmmoPickup(ammoType, x, y));
  }
  game.lastAmmoSpawnAt = Date.now();
}

function maybeTopUpAmmoPool(game, now) {
  if (!game || !game.items) return;
  if (liveAmmoCount(game) >= AMMO_POOL_TARGET) return;
  if (!game.lastAmmoSpawnAt) game.lastAmmoSpawnAt = now;
  if (now - game.lastAmmoSpawnAt < AMMO_SPAWN_INTERVAL_MS) return;
  game.lastAmmoSpawnAt = now;
  const ammoType = weightedAmmoType();
  const { x, y } = randomWalkablePx(game.staticMap);
  game.items.push(makeAmmoPickup(ammoType, x, y));
}

// Per-tick coin step. Called from Game.tick() at the existing
// `tickPickups(this)` site. Four sub-steps:
//   1. respawn picked-up coins whose delay has elapsed (U/P/T coins
//      use COIN_RESPAWN_DELAY_MS, ammo pickups use AMMO_RESPAWN_DELAY_MS)
//   2. detect new pickups (item within COIN_PICKUP_RADIUS_PX of any
//      alive player) and emit an EV.PICKUP event per pickup. Three
//      branches: crystal (split-or-damage), ammo (refill), legacy U/P/T
//      coin (inventory top-up + tier promotion)
//   3. top up the live coin pool to COIN_POOL_TARGET
//   4. top up the live ammo pool to AMMO_POOL_TARGET
function tickPickups(game) {
  if (!game || !game.items) return;
  const now = Date.now();
  const r2 = COIN_PICKUP_RADIUS_PX * COIN_PICKUP_RADIUS_PX;

  // 1. respawn
  for (const coin of game.items) {
    if (!coin.pickedUpAt) continue;
    // v0.3.1-pre3 GLOW: per-type respawn delay. Ammo uses a longer
    // delay (8000 ms vs coin 5000 ms) so a picked-up red box doesn't
    // reappear instantly and break the "find" feel.
    const delay = (coin.type === 'ammo') ? AMMO_RESPAWN_DELAY_MS : COIN_RESPAWN_DELAY_MS;
    if (now - coin.pickedUpAt >= delay) {
      const { x, y } = randomWalkablePx(game.staticMap);
      coin.x = x; coin.y = y;
      coin.pickedUpAt = 0;
    }
  }

  // 2. pickups
  // TZ v11 perf: spatial hash of alive players (cell = pickup radius * 2)
  // instead of coins × players (230 × 2000 = 460k checks/tick).
  const CELL = COIN_PICKUP_RADIUS_PX * 2;
  const playerGrid = new Map();
  for (const player of game.players.values()) {
    if (!player || !player.alive) continue;
    const key = Math.floor(player.px / CELL) * 73856093 ^ Math.floor(player.py / CELL) * 19349663;
    let bucket = playerGrid.get(key);
    if (!bucket) { bucket = []; playerGrid.set(key, bucket); }
    bucket.push(player);
  }
  for (const coin of game.items) {
    if (coin.pickedUpAt) continue; // already picked up
    const cx = Math.floor(coin.x / CELL), cy = Math.floor(coin.y / CELL);
    let nearby = null;
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        const b = playerGrid.get(gx * 73856093 ^ gy * 19349663);
        if (b) { if (!nearby) nearby = b; else nearby = nearby.concat(b); }
      }
    }
    if (!nearby) continue;
    for (const player of nearby) {
      if (!player || !player.alive) continue;
      const dx = player.px - coin.x;
      const dy = player.py - coin.y;
      if (dx * dx + dy * dy < r2) {
        // v0.3.0-pre25: chromodynamics crystal pickup path. The
        // new item shape is `{type: 'crystal', mass, angle}` —
        // split-or-damage logic applies. Legacy U/P/T coins
        // still go through the old `pickupCoin` path.
        if (coin.type === 'crystal') {
          const crystalMass = (typeof coin.mass === 'number') ? coin.mass : (coin.denom || 0);
          const crystalAngle = (typeof coin.angle === 'number') ? coin.angle : 0;
          if (canCollectCrystal(player, crystalAngle)) {
            // Safe split (Variant A). First pickup sets colorAngle
            // (player has no chromodynamics yet — crystalAngle
            // becomes the initial θ_tank via splitCrystalByColor
            // which always returns 3 components).
            const safe = splitCrystalByColor(
              (player.colorAngle != null) ? player.colorAngle : crystalAngle,
              crystalAngle,
              crystalMass
            );
            if (safe) {
              for (const c of safe) {
                if (c.mass > 0) {
                  addCrystalToInventory(player, c.angle, c.mass);
                }
              }
              if (typeof game.emitEvent === 'function') {
                game.emitEvent({
                  t: EV.PICKUP,
                  id: coin.id,
                  type: 'crystal',
                  mass: crystalMass,
                  angle: crystalAngle,
                  by: player.id,
                });
              }
              coin.pickedUpAt = now;
            } else {
              // Defensive: splitCrystalByColor returned null
              // (Δθ > 120°). Apply damage.
              const dmg = crystalDamage(crystalMass) * NO_COLOR_MATCH_DAMAGE_PCT;
              if (typeof player.hp === 'number') player.hp = Math.max(0, player.hp - dmg);
              coin.pickedUpAt = now;
              if (player.hp <= 0) {
                if (typeof game.killPlayer === 'function') {
                  game.killPlayer(player, null, null);
                }
              }
            }
          } else {
            // Toxic (Variant B). Damage = full mass.
            const dmg = crystalDamage(crystalMass) * NO_COLOR_MATCH_DAMAGE_PCT;
            if (typeof player.hp === 'number') player.hp = Math.max(0, player.hp - dmg);
            coin.pickedUpAt = now;
            if (typeof game.emitEvent === 'function') {
              game.emitEvent({
                t: EV.PICKUP,
                id: coin.id,
                type: 'crystal',
                mass: crystalMass,
                angle: crystalAngle,
                by: player.id,
                toxic: true,
                dmg,
              });
            }
            if (player.hp <= 0) {
              if (typeof game.killPlayer === 'function') {
                game.killPlayer(player, null, null);
              }
            }
          }
        } else if (coin.type === 'ammo') {
          // v0.3.1-pre3 GLOW (REQ-2026-09-06-01): ammo pickup. Add the
          // pickup amount to the matching inventory counter. The
          // inventory IS the ammo source (v0.3.0-pre17), so this
          // directly refills the gun. Defensive: validate ammoType
          // and ensure inventory exists.
          const ammoType = coin.ammoType;
          if (!ammoType || !AMMO_TYPES.includes(ammoType)) {
            // Malformed item — drop it silently (mark picked-up so
            // it respawns elsewhere on next tick).
            coin.pickedUpAt = now;
            break;
          }
          if (!player.inventory) {
            // Shouldn't happen — makePlayer initialises it — but
            // defensive against bot/legacy records.
            player.inventory = { uranium: 0, plutonium: 0, thorium: 0 };
          }
          const add = (typeof coin.amount === 'number' && coin.amount > 0)
            ? coin.amount
            : (AMMO_PICKUP_AMOUNT[ammoType] || 1);
          player.inventory[ammoType] = (player.inventory[ammoType] || 0) + add;
          coin.pickedUpAt = now;
          if (typeof game.emitEvent === 'function') {
            game.emitEvent({
              t: EV.PICKUP,
              id: coin.id,
              type: 'ammo',
              ammoType,
              amount: add,
              by: player.id,
            });
          }
          // No tier promotion on ammo pickup — only resource coins
          // (which add to a `denom` field) drive auto-upgrade.
        } else {
          // Legacy U/P/T coin path.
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
          // to a valid grid cell before the next motion step.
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
        }
        break; // one pickup per coin per tick
      }
    }
  }

  // 3. top-up
  maybeTopUpPool(game, now);

  // 4. ammo top-up
  maybeTopUpAmmoPool(game, now);
}

module.exports = {
  tickPickups, seedCoinPool, liveCoinCount, randomWalkablePx,
  // v0.3.1-pre3 GLOW: ammo pool helpers.
  seedAmmoPool, maybeTopUpAmmoPool, liveAmmoCount, weightedAmmoType,
};
