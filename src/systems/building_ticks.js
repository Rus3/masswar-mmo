// MassWar — server: tick-driven Phase 4b buildings (TZ v0.6 §6.1).
//
// Five new building kinds, all powered by per-tick loops:
//
//   conveyor     — pushes any player standing on the cell in the
//                  conveyor's stored direction (N/S/E/W).
//   teleport     — warps a player who steps onto the cell to the
//                  nearest other teleport owned by the same player.
//                  Per-player cooldown + 5 s combat lock.
//   gun          — every GUN_FIRE_INTERVAL_MS finds the nearest enemy
//                  tank in GUN_RANGE_CELLS and fires a bullet from
//                  the building. BigInt hp=500 (GUN_HP).
//   mine         — every MINE_INCOME_INTERVAL_MS adds 1 res to the
//                  owner's inventory. BigInt hp=1000 (MINE_HP).
//   bot_factory  — every BOT_FACTORY_SPAWN_INTERVAL_MS spawns a Scout
//                  bot for the owner (soft cap MAX_BOT_FACTORY_BOTS_PER_OWNER).
//
// All ticks are pure mutations on `game` — no networking. Events are
// emitted via `game.emitEvent({ t, ... })` and reach the client through
// the normal EVENT drain.
const {
  GRID, TILES_X, TILES_Y,
  BUILDING_LAYER, CONVEYOR_PUSH_CELLS_PER_SEC, CONVEYOR_DIRECTIONS,
  TELEPORT_COOLDOWN_MS, TELEPORT_COMBAT_LOCK_MS,
  GUN_RANGE_CELLS, GUN_FIRE_INTERVAL_MS, GUN_BULLET_DMG,
  MINE_INCOME_INTERVAL_MS, MINE_INCOME_AMOUNT,
  // v0.3.0-pre25: chromodynamics — mine escalating. MINE_DROP_INTERVAL_MS
  // is the per-tick throttle for the new crystal-drop logic (replaces
  // the legacy MINE_INCOME_INTERVAL_MS path; the legacy constant is
  // still imported for backward compat but unused).
  MINE_DROP_INTERVAL_MS, BOT_STARTING_CRYSTALS,
  BOT_FACTORY_SPAWN_INTERVAL_MS, MAX_BOT_FACTORY_BOTS_PER_OWNER,
  EV, RESOURCE_TYPES, TANK_TIERS,
} = require('../constants');
const { isWalkable, canBuildOnCell } = require('../world');
const { makeBullet, damageFromMass } = require('../bullet');
const { makePlayer, addOwnedBot, playerOwnsBuilding } = require('../player');
const { findEmptySpawn } = require('../bot');

// Resolve a conveyor direction string ('N' / 'S' / 'E' / 'W') to a
// (dx, dy) tuple in cells. Unknown strings fall back to (0, -1) (north).
function conveyorDirVec(dir) {
  switch (dir) {
    case 'N': return { dx: 0,  dy: -1 };
    case 'S': return { dx: 0,  dy: 1 };
    case 'E': return { dx: 1,  dy: 0 };
    case 'W': return { dx: -1, dy: 0 };
    default:  return { dx: 0,  dy: -1 };
  }
}

// ─── Conveyor tick ───────────────────────────────────────────────────
// For every conveyor building, find any player whose N×N footprint
// overlaps the conveyor's cell and add a per-tick velocity impulse in
// the conveyor's direction. The impulse is added to p.vx / p.vy; the
// next motion step (next tick) consumes it through the smooth-movement
// AABB sweep, so a tank landing on a conveyor cell this tick gets
// pushed the following tick — same one-frame latency as the previous
// cellAccum model and visually imperceptible at 30 Hz / 15 Hz snapshot.
//
// "Footprint overlap" matches the original semantic: a 2×2 tank at
// gridX=30, gridY=30 covers cells (30,30), (30,31), (31,30), (31,31);
// any conveyor in that rectangle pushes it. We use the player's
// `gridX`/`gridY` (leftmost cell) plus `size` to scan the rectangle.
//
// Returns the number of impulses applied (mostly for tests).
// v0.3.0-pre22: iterate `game.flatBuildings` (L2 array) — conveyor
// is an L2 (flat/walkable) kind. The legacy `game.buildings` mirror
// would also work, but using the layer array makes the L2-only
// semantics explicit.
function tickConveyors(game, dt) {
  if (!game || !game.flatBuildings || !game.players) return 0;
  let applied = 0;
  for (const b of game.flatBuildings) {
    if (b.destroyedAt) continue;
    if (b.kind !== 'conveyor') continue;
    const v = conveyorDirVec(b.conveyorDirection);
    // CONVEYOR_PUSH_CELLS_PER_SEC * GRID px/sec = velocity impulse.
    // 4 cells/sec * 32 px/cell = 128 px/sec — pushes at almost the
    // scout's full speed, the player still has to steer against it
    // (or ride it if aligned).
    const pushPxPerSec = CONVEYOR_PUSH_CELLS_PER_SEC * GRID;
    for (const p of game.players.values()) {
      if (!p.alive) continue;
      const size = p.size || 2;
      const leftCell = p.gridX;
      const rightCell = p.gridX + size - 1;
      const topCell = p.gridY;
      const bottomCell = p.gridY + size - 1;
      if (b.gridX < leftCell || b.gridX > rightCell) continue;
      if (b.gridY < topCell || b.gridY > bottomCell) continue;
      p.vx = (p.vx || 0) + v.dx * pushPxPerSec;
      p.vy = (p.vy || 0) + v.dy * pushPxPerSec;
      applied++;
    }
  }
  return applied;
}

// ─── Teleport tick ───────────────────────────────────────────────────
// For every player who is currently on a teleport cell, attempt to
// warp them. Pairing is "nearest other teleport of the same owner" —
// if there's no other teleport, the warp is a no-op (the player
// simply sits on the teleport cell, and a 2nd teleport placement will
// immediately enable the pair). Cooldown + combat-lock gate the warp.
//
// Returns the number of successful warps.
// v0.3.0-pre22: iterate `game.flatBuildings` (L2 array) — teleport
// is an L2 (flat) kind.
function tickTeleports(game) {
  if (!game || !game.flatBuildings || !game.players) return 0;
  const now = Date.now();
  // Pre-index teleports by owner for the "find nearest" lookup.
  const teleports = game.flatBuildings.filter(b => !b.destroyedAt && b.kind === 'teleport');
  if (teleports.length < 2) return 0;  // need at least 2 to warp
  let warped = 0;
  for (const p of game.players.values()) {
    if (!p.alive) continue;
    // 1. cooldown: must have waited TELEPORT_COOLDOWN_MS since the
    //    previous warp (the cooldown is per-player).
    if (now < (p.teleportCooldownAt || 0)) continue;
    // 2. combat lock: must not have fired / taken damage in the
    //    last TELEPORT_COMBAT_LOCK_MS.
    if (now - (p.lastCombatAt || 0) < TELEPORT_COMBAT_LOCK_MS) continue;
    // 3. find a teleport on the player's center cell
    const here = teleports.find(t => t.gridX === p.gridX && t.gridY === p.gridY && t.owner === p.id);
    if (!here) continue;
    // 4. find the nearest other teleport owned by the same player
    let best = null, bestD = Infinity;
    for (const t of teleports) {
      if (t.id === here.id) continue;
      if (t.owner !== p.id) continue;
      const dx = t.gridX - here.gridX, dy = t.gridY - here.gridY;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD) { bestD = d2; best = t; }
    }
    if (!best) continue;
    // 5. warp — also re-derive pixel position + legacy aliases
    const fromId = here.id, toId = best.id;
    const fromX = p.gridX, fromY = p.gridY;
    const size = p.size || 2;
    // Snap the destination to a walkable cell. If the destination cell
    // is blocked (a wall landed on it), we skip the warp.
    if (!isWalkable(game.staticMap, best.gridX, best.gridY, size)) continue;
    p.gridX = best.gridX;
    p.gridY = best.gridY;
    p.px = p.gridX * GRID + (size * GRID) / 2;
    p.py = p.gridY * GRID + (size * GRID) / 2;
    p.x = p.px; p.y = p.py;
    // Drop any pending conveyor / input velocity so the warped tank
    // sits still on the destination cell (it'll re-accelerate from the
    // player's WASD on the next motion step).
    p.vx = 0;
    p.vy = 0;
    p.teleportCooldownAt = now + TELEPORT_COOLDOWN_MS;
    if (typeof game.emitEvent === 'function') {
      game.emitEvent({
        t: EV.TELEPORT,
        playerId: p.id,
        fromId, toId,
        fromX, fromY,
        toX: p.gridX, toY: p.gridY,
      });
    }
    warped++;
  }
  return warped;
}

// ─── Gun tick ────────────────────────────────────────────────────────
// For every gun building, see if the cooldown has elapsed; if so,
// find the nearest enemy tank in GUN_RANGE_CELLS and fire a bullet.
// The bullet is owner = the building.id (NOT the player who built it
// — the gun is autonomous). Damage = GUN_BULLET_DMG, range = the
// tier-1 scout range (4 cells = 128 px) so the bullet pierces
// through the gun's 4-cell scan radius and lands a hit.
//
// Returns the number of shots fired.
// v0.3.0-pre22: iterate `game.volumetricBuildings` (L3 array) — gun
// is an L3 (volumetric) kind.
function tickGuns(game) {
  if (!game || !game.volumetricBuildings || !game.players || !game.bullets) return 0;
  const now = Date.now();
  let fired = 0;
  const rangePx = GUN_RANGE_CELLS * GRID;
  for (const b of game.volumetricBuildings) {
    if (b.destroyedAt) continue;
    if (b.kind !== 'gun') continue;
    if (now - (b.lastFireAt || 0) < GUN_FIRE_INTERVAL_MS) continue;
    // Build a fake "shooter" record for makeBullet. The owner.id on
    // the bullet becomes the building's id; the ownerColor mirrors
    // the building's color (the gun's red). Bullets fired by a gun
    // do not get a `player owner` — they have a building id, which
    // means combat's `p.id === b.owner` check rejects them, so the
    // owner can't take self-damage. Players (other than the owner)
    // CAN take damage from gun bullets — that's the whole point.
    const cx = b.px + b.size * GRID / 2;
    const cy = b.py + b.size * GRID / 2;
    // Find nearest enemy (any player, including bots) inside the range.
    // A "fake owner" record is required by makeBullet for the color.
    const fakeOwner = {
      id: b.id,           // building id — combat treats as non-player
      color: b.color || '#ef5350',
    };
    let target = null, bestD2 = Infinity;
    for (const p of game.players.values()) {
      if (!p.alive) continue;
      // Skip the owner. b.owner is the player's id (the builder).
      if (p.id === b.owner) continue;
      const dx = p.x - cx, dy = p.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; target = p; }
    }
    if (!target) continue;
    if (bestD2 > rangePx * rangePx) continue;
    // Aim + fire. The bullet carries owner=building.id, dmg=GUN_BULLET_DMG,
    // and range=GUN_RANGE_CELLS px so it expires after the scan radius.
    const angle = Math.atan2(target.y - cy, target.x - cx);
    // v0.3.0-pre25: chromodynamics — turret fires bullets in its
    // OWN color (b.angle), not the target's. This is the
    // "color resonance" mechanic: a Red turret fires Red bullets
    // that REPAIR Red walls and DAMAGE non-Red walls. Pass
    // `turretAngle` through makeBullet's ammoType slot so the
    // bullet's `angle` field is set (the bullet / buildings
    // collision reads `bul.angle` for the own-color check).
    const bul = makeBullet(fakeOwner, cx, cy, angle, GUN_BULLET_DMG, 1, rangePx);
    // v0.3.0-pre25: tag bullet with turret's color so the
    // chromodynamics wall-repair path picks it up. The field
    // is additive on the wire (pre25 clients ignore).
    if (typeof b.angle === 'number') bul.angle = b.angle;
    game.bullets.push(bul);
    b.lastFireAt = now;
    fired++;
  }
  return fired;
}

// ─── Mine tick ───────────────────────────────────────────────────────
// For every mine building, see if MINE_DROP_INTERVAL_MS has elapsed
// since `lastSpawnAt`. If so:
//   1. Try to spawn 1 crystal of mass=100 at the mine's color
//      (angle = b.angle) in a random adjacent cell (N/E/S/W).
//      If a cell is occupied, skip (no accumulation).
//   2. Check escalation thresholds (10k/100k/1M/10M). When
//      accumMass crosses a threshold, spawn the escalated
//      drop and decrement accumMass.
// v0.3.0-pre25: chromodynamics — mine drops are now crystals
// (angle = b.angle, color = mine color), and they escalate into
// ingot/diamond/sphere/glowing_cube based on accumMass. Old
// "U → P → T income" is replaced.
function tickMines(game) {
  if (!game || !game.volumetricBuildings || !game.players) return 0;
  const now = Date.now();
  let generated = 0;
  // Lazy import of MINE_ESCALATION_THRESHOLDS so this file
  // remains a single import group.
  let thresholds;
  try {
    thresholds = require('../constants').MINE_ESCALATION_THRESHOLDS;
  } catch (e) {
    thresholds = [];
  }
  for (const b of game.volumetricBuildings) {
    if (b.destroyedAt) continue;
    if (b.kind !== 'mine') continue;
    if (typeof b.accumMass !== 'number') b.accumMass = 0;
    if (typeof b.lastSpawnAt !== 'number') b.lastSpawnAt = 0;
    if (now - b.lastSpawnAt < MINE_DROP_INTERVAL_MS) continue;
    b.lastSpawnAt = now;
    // 1. Spawn 1 crystal of mass=100 in an adjacent cell.
    const dir = Math.floor(Math.random() * 4);
    const dx = (dir === 2) ? 1 : (dir === 3) ? -1 : 0;
    const dy = (dir === 0) ? -1 : (dir === 1) ? 1 : 0;
    const cellX = b.gridX + dx;
    const cellY = b.gridY + dy;
    // Check if the cell is occupied (by a player or another building).
    // The cell is "occupied" if there's a non-destroyed building on it.
    let occupied = false;
    if (game.volumetricBuildings) {
      for (const other of game.volumetricBuildings) {
        if (other === b || other.destroyedAt) continue;
        if (other.gridX === cellX && other.gridY === cellY) { occupied = true; break; }
      }
    }
    if (!occupied && game.flatBuildings) {
      for (const other of game.flatBuildings) {
        if (other.destroyedAt) continue;
        if (other.gridX === cellX && other.gridY === cellY) { occupied = true; break; }
      }
    }
    if (!occupied) {
      b.accumMass += 100;
      // Drop a crystal item at the cell center.
      if (game.items) {
        const px = cellX * GRID + GRID / 2;
        const py = cellY * GRID + GRID / 2;
        game.items.push({
          id: (game._itemIdCounter = (game._itemIdCounter || 0) + 1),
          type: 'crystal',
          mass: 100,
          angle: (typeof b.angle === 'number') ? b.angle : 0,
          x: px, y: py,
          pickedUpAt: 0,
        });
      }
    }
    // 2. Check escalation thresholds. Loop in descending mass order
    //    so the highest threshold wins.
    for (const t of thresholds) {
      if (b.accumMass >= t.mass) {
        const cell2 = findFreeAdjacentCell(game, b, cellX, cellY);
        if (cell2) {
          b.accumMass -= t.mass;
          if (game.items) {
            game.items.push({
              id: (game._itemIdCounter = (game._itemIdCounter || 0) + 1),
              type: 'crystal',
              mass: t.mass,
              angle: (typeof b.angle === 'number') ? b.angle : 0,
              kind: t.kind,  // 'ingot' | 'diamond' | 'sphere' | 'glowing_cube'
              x: cell2.x * GRID + GRID / 2,
              y: cell2.y * GRID + GRID / 2,
              pickedUpAt: 0,
            });
          }
        }
        break;  // one escalation per tick
      }
    }
    if (typeof game.emitEvent === 'function') {
      game.emitEvent({
        t: EV.RESOURCE_GENERATED,
        buildingId: b.id,
        ownerId: b.owner,
        amount: 100,
      });
    }
    generated++;
  }
  return generated;
}

// Find a free adjacent cell to a mine for escalation drops. Prefers
// the cell used for the small drop; falls back to N/E/S/W.
function findFreeAdjacentCell(game, mine, prefX, prefY) {
  const candidates = [
    { x: prefX, y: prefY },
    { x: mine.gridX,     y: mine.gridY - 1 },
    { x: mine.gridX,     y: mine.gridY + 1 },
    { x: mine.gridX + 1, y: mine.gridY },
    { x: mine.gridX - 1, y: mine.gridY },
  ];
  for (const c of candidates) {
    if (c.x < 0 || c.y < 0) continue;
    let occupied = false;
    if (game.volumetricBuildings) {
      for (const other of game.volumetricBuildings) {
        if (other === mine || other.destroyedAt) continue;
        if (other.gridX === c.x && other.gridY === c.y) { occupied = true; break; }
      }
    }
    if (occupied) continue;
    if (game.flatBuildings) {
      for (const other of game.flatBuildings) {
        if (other.destroyedAt) continue;
        if (other.gridX === c.x && other.gridY === c.y) { occupied = true; break; }
      }
    }
    if (!occupied) return c;
  }
  return null;
}

// ─── Bot-factory tick ────────────────────────────────────────────────
// For every bot_factory building, see if BOT_FACTORY_SPAWN_INTERVAL_MS
// has elapsed. If so, and the owner is below the soft cap, spawn a
// Scout bot for the owner. The bot is a regular player record with
// bot=true and ownerId=building.owner — combat's friendly-fire check
// uses ownerId to skip self-hits.
//
// v0.3.0-pre22: iterate `game.volumetricBuildings` (L3 array) —
// bot_factory is an L3 (volumetric) kind.
function tickBotFactories(game) {
  if (!game || !game.volumetricBuildings || !game.players) return 0;
  const now = Date.now();
  let spawned = 0;
  for (const b of game.volumetricBuildings) {
    if (b.destroyedAt) continue;
    if (b.kind !== 'bot_factory') continue;
    if (now - (b.lastBotAt || 0) < BOT_FACTORY_SPAWN_INTERVAL_MS) continue;
    const owner = game.players.get(b.owner);
    if (!owner) { b.lastBotAt = now; continue; }
    // Soft cap: count the owner's existing live bots (anything in
    // ownedBots that is still in game.players).
    let live = 0;
    if (owner.ownedBots) {
      for (const id of owner.ownedBots) {
        if (game.players.has(id)) live++;
      }
    }
    if (live >= MAX_BOT_FACTORY_BOTS_PER_OWNER) {
      // Over cap — skip this tick but DO NOT reset the timer, so
      // we don't busy-loop trying again every tick.
      b.lastBotAt = now;
      continue;
    }
    // Spawn a new bot.
    const bot = makePlayer(`Scout${b.id}`, null);
    bot.bot = true;
    bot.ownerId = owner.id;   // Phase 4b: marks the bot as owner-allied
    // Phase 7: tag the bot as a 'factory' type so the AI excludes the
    // owner from the target list and the combat-side friendly-fire
    // skip (which uses `ownerId`) is supplemented by the aim-side
    // guard. Also seed the AI tick accumulator so the first AI pass
    // runs immediately, and clear the waypoint buffer.
    bot.botType = 'factory';
    bot.aiLastTickAt = 0;
    bot.botWaypoints = [];
    // v0.3.0-pre21: factory-spawned bots INHERIT the owner's tier
    // and (if light) branch. A heavy player's bot-factory now
    // spawns 5×5 heavy bots, not scouts. The size / maxHp / hp
    // fields are re-derived from TANK_TIERS so the snapshot's
    // tier-locked combat math works the same way as for any other
    // player. For non-light owners, the `branch` stays null (the
    // existing BRANCH_TYPES applies only to 3×3 light tanks).
    bot.tier = owner.tier || 'scout';
    if (TANK_TIERS[bot.tier]) {
      bot.size = TANK_TIERS[bot.tier].size;
      bot.maxHp = TANK_TIERS[bot.tier].hp;
      bot.hp = bot.maxHp;
    }
    if (bot.tier === 'light' && owner.branch) {
      bot.branch = owner.branch;
    }
    // v0.3.0-pre25: chromodynamics — factory-spawned bots INHERIT
    // the owner's color at spawn time (TZ §4.9). The bot copies
    // owner.colorAngle, seeds its crystal bag with
    // BOT_STARTING_CRYSTALS (10 000) of that color, and gets
    // mTank = tier's inertia threshold. Subsequent color shifts
    // by the owner do NOT propagate to existing bots — the bot
    // is "frozen" at its initial color (the user spec: «if the
    // owner shifts color later, existing bots keep their
    // initial color»).
    const { addCrystalToInventory, initChromodynamics } = require('../player');
    if (typeof owner.colorAngle === 'number') {
      initChromodynamics(bot, /* cornerId */ 0, /* startingCrystals */ 0);
      bot.colorAngle = owner.colorAngle;
      bot.chosenCorner = owner.chosenCorner;
      bot.mTank = (TANK_TIERS[bot.tier] && (TANK_TIERS[bot.tier].mTank || 0)) || 0;
      addCrystalToInventory(bot, owner.colorAngle, BOT_STARTING_CRYSTALS);
    }
    const spot = findEmptySpawn(game.staticMap, owner.id);
    // spot may be {x,y} or {x,y,ownerPlayerId} — we don't need the
    // ownerPlayerId here because we already set bot.ownerId.
    // Snap to grid. `snapPlayerToGrid` is a method on the real Game;
    // for tests that pass a minimal fake game, fall back to a direct
    // grid assignment + pixel-center derivation.
    const gx = Math.floor(spot.x / GRID);
    const gy = Math.floor(spot.y / GRID);
    if (typeof game.snapPlayerToGrid === 'function') {
      game.snapPlayerToGrid(bot, { gridX: gx, gridY: gy });
    } else {
      const size = bot.size || 2;
      bot.gridX = gx; bot.gridY = gy;
      bot.px = gx * GRID + (size * GRID) / 2;
      bot.py = gy * GRID + (size * GRID) / 2;
      bot.x = bot.px; bot.y = bot.py;
    }
    game.players.set(bot.id, bot);
    addOwnedBot(owner, bot.id);
    b.lastBotAt = now;
    spawned++;
    if (typeof game.emitEvent === 'function') {
      game.emitEvent({
        t: EV.BOT_SPAWN,
        buildingId: b.id,
        ownerId: owner.id,
        botId: bot.id,
      });
    }
  }
  return spawned;
}

module.exports = {
  conveyorDirVec,
  tickConveyors,
  tickTeleports,
  tickGuns,
  tickMines,
  tickBotFactories,
};
