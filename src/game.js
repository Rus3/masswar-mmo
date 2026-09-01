// MassWar — server-authoritative game loop
const {
  TICK_MS, TICK_HZ, SNAPSHOT_HZ, SNAPSHOT_MS, MAX_PLAYERS,
  WORLD_W, WORLD_H, TILE, TILES_X,
  TURRET_TURN_RATE,
  HP_REGEN_PER_SEC,
  FIRE_RATE_HZ, FIRE_COST_MASS,
  BRICK_HP, STEEL_HP, WALL_PLACE_RANGE,
  BUILD_COST_BRICK, BUILD_COST_STEEL, BUILD_COST_MINE,
  MINE_ARM_MS, MINE_RADIUS_DMG, MINE_DMG,
  KILL_MASS_FRACTION, DEATH_FOOD_SCATTER,
  INPUT, BUILD, EV, OP,
  START_HP, RESPAWN_MASS,
  RECONNECT_GRACE_MS,
} = require('./constants');
const { makePlayer, radiusForMass, maxHpForMass, effectiveSpeed, applyDamage, addMass, respawn } = require('./player');
const { makeWall, buildGrid, collideCircleWalls, damageWall, pruneDeadWalls, TYPE_BRICK, TYPE_STEEL, TYPE_MINE } = require('./wall');
const { makeBullet, stepBullet, damageFromMass } = require('./bullet');
const {
  makeSquare, makeTriangle, makeCrasher, makePentagon, makeAlpha,
  makeAid, makePowerup, makeDeathSquares, maybeRespawn,
  KIND_SQUARE, KIND_TRIANGLE, KIND_CRASHER, KIND_PENTAGON, KIND_ALPHA,
  KIND_AID, KIND_POWERUP, applyPowerup,
} = require('./powerup');
const { buildInitialMap, isSolid, isWater, damageTile } = require('./world');
const { updateShapes } = require('./shapes');

class Game {
  constructor(io) {
    this.io = io;
    this.players = new Map();   // id -> player
    this.bySocket = new Map();  // ws -> playerId
    this.bullets = [];
    this.walls = [];            // dynamic player-built walls + initial-mapped-from-base
    this.staticMap = null;      // tiles
    this.items = [];            // food + aid + powerups
    this.gridObj = null;
    this.tmpEvents = [];        // server → client events between snapshots
    this.lastTickAt = Date.now();
    this.lastSnapshotAt = 0;
    this.startedAt = Date.now();
    this.stats = {
      tickCount: 0,
      bulletHits: 0,
      kills: 0,
      builds: 0,
    };
  }

  // Init static world once.
  init() {
    this.staticMap = buildInitialMap(42);
    this.items = (require('./powerup')).spawnInitial();
  }

  rebuildGrid() {
    this.gridObj = buildGrid(this.walls);
  }

  // Add a fresh player for a socket, or re-attach an existing disconnected slot.
  // `pid` (optional) is a persistent client id; if it matches a player that is
  // currently in the disconnect-grace window, that player is re-attached
  // (HP / mass / kills / score / position / owned-walls are preserved) instead
  // of allocating a new slot.
  addPlayer(ws, name, pid) {
    // Re-attach path: pid must be a non-empty string; the matching player must
    // exist and still be inside the grace window (disconnected === true).
    if (pid && typeof pid === 'string') {
      for (const p of this.players.values()) {
        if (p.pid === pid && p.disconnected === true) {
          // Cancel the grace timer so the slot is not freed.
          if (p._disconnectTimer) {
            clearTimeout(p._disconnectTimer);
            p._disconnectTimer = null;
          }
          p.disconnected = false;
          p.lastInputAt = Date.now();
          this.bySocket.set(ws, p.id);
          return p;
        }
      }
    }
    // New player path — capacity check applies.
    if (this.players.size >= MAX_PLAYERS) return null;
    // spawn at a random base corner
    const base = this.staticMap.bases[Math.floor(Math.random() * this.staticMap.bases.length)];
    const p = makePlayer(name, pid);
    p.x = base.cx + (Math.random() - 0.5) * 40;
    p.y = base.cy + (Math.random() - 0.5) * 40;
    p.base = base;
    p.base.owner = p.id;
    this.players.set(p.id, p);
    this.bySocket.set(ws, p.id);
    // small initial walls around base
    this.seedBaseWalls(base);
    this.rebuildGrid();
    return p;
  }

  seedBaseWalls(base) {
    // already drawn into staticMap; dynamic walls are added by players only
  }

  removePlayer(ws) {
    const id = this.bySocket.get(ws);
    if (id == null) return;
    const p = this.players.get(id);
    if (p) {
      p.disconnected = true;
      // Grace window: keep the slot alive so a matching pid can re-attach.
      // Timer handle is stored on the player so a re-attach can clearTimeout.
      p._disconnectTimer = setTimeout(() => {
        if (this.players.get(id) && this.players.get(id).disconnected) {
          this.players.delete(id);
          p._disconnectTimer = null;
          this.rebuildGrid();
        }
      }, RECONNECT_GRACE_MS);
    }
    this.bySocket.delete(ws);
  }

  // Apply incoming input.
  applyInput(player, input) {
    if (!player || !player.alive) return;
    player.lastInputAt = Date.now();
    player.inputFlags = input.flags || 0;
    player.inputMx = input.mx;
    player.inputMy = input.my;
    player.buildMode = input.buildMode ?? player.buildMode ?? BUILD.DRIVE;
  }

  // Place a wall (brick/steel/mine) at world coords if allowed.
  placeWall(player, kind, wx, wy) {
    if (!player || !player.alive) return false;
    if (player.buildSlots >= player.maxWalls) return false;
    const dx = wx - player.x, dy = wy - player.y;
    if (dx*dx + dy*dy > WALL_PLACE_RANGE * WALL_PLACE_RANGE) return false;
    // snap to tile
    const tx = Math.floor(wx / TILE);
    const ty = Math.floor(wy / TILE);
    if (tx < 0 || ty < 0 || tx * TILE >= WORLD_W || ty * TILE >= WORLD_H) return false;
    // can't place on existing solid
    if (isSolid(this.staticMap, tx * TILE, ty * TILE)) return false;
    // can't overlap dynamic wall
    for (const w of this.walls) {
      if (w.x === tx * TILE && w.y === ty * TILE) return false;
    }
    let cost = 0, type = TYPE_BRICK;
    if (kind === BUILD.WALL_BRICK) { cost = BUILD_COST_BRICK; type = TYPE_BRICK; }
    else if (kind === BUILD.WALL_STEEL) { cost = BUILD_COST_STEEL; type = TYPE_STEEL; }
    else if (kind === BUILD.MINE) { cost = BUILD_COST_MINE; type = TYPE_MINE; }
    else return false;
    if (player.mass < cost + 30) return false; // never spend more than (mass-30) to avoid suicide
    addMass(player, -cost);
    const w = makeWall(type, tx * TILE, ty * TILE);
    w.owner = player.id;
    this.walls.push(w);
    player.buildSlots++;
    this.stats.builds++;
    this.rebuildGrid();
    this.emitEvent({ t: EV.PLACE, id: player.id, kind, x: w.x, y: w.y });
    return true;
  }

  // Try to fire a bullet.
  tryFire(player, now) {
    if (!player || !player.alive) return false;
    if (now - player.lastShotAt < 1000 / FIRE_RATE_HZ) return false;
    if (player.mass < FIRE_COST_MASS + 30) return false;
    addMass(player, -FIRE_COST_MASS);
    player.lastShotAt = now;
    const r = radiusForMass(player.mass);
    const muzzleX = player.x + Math.cos(player.turret) * (r + 4);
    const muzzleY = player.y + Math.sin(player.turret) * (r + 4);
    const b = makeBullet(player, muzzleX, muzzleY, player.turret, damageFromMass(player.mass));
    this.bullets.push(b);
    return true;
  }

  // One server tick.
  tick(now) {
    const dt = Math.min(0.1, (now - this.lastTickAt) / 1000);
    this.lastTickAt = now;

    // Update players
    for (const p of this.players.values()) {
      if (p.disconnected) continue;
      this.updatePlayer(p, dt, now);
    }

    // Update shape AI (crashers chase, pentagons/alpha fire).
    updateShapes(this, this.items, this.players, this.bullets, dt, now);

    // Update bullets
    for (const b of this.bullets) stepBullet(b, dt);
    // Cull out-of-bounds bullets
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      if (b.dead || b.x < 0 || b.y < 0 || b.x > WORLD_W || b.y > WORLD_H) {
        this.bullets.splice(i, 1);
      }
    }

    // Bullet vs walls (stamina-based pierce: bullet survives if hp > 0)
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      // static map (brick/steel)
      if (isSolid(this.staticMap, b.x, b.y)) {
        const result = damageTile(this.staticMap, b.x, b.y, b.dmg);
        b.hp--;
        if (b.hp <= 0) this.bullets.splice(i, 1);
        if (result) {
          // Brick kill rewards the shooter with +1 mass (agar.io-style
          // resource pickup). Shape-fired bullets (owner === -1) and the
          // mass-spent-on-fire case are excluded: only a real player
          // collecting the brick mass counts.
          if (result.hp <= 0 && b.owner && b.owner !== -1) {
            const shooter = this.players.get(b.owner);
            if (shooter) addMass(shooter, 1);
          }
          this.emitEvent({ t: EV.DAMAGE, x: b.x, y: b.y, kind: 'tile' });
        }
        continue;
      }
      // dynamic walls
      let hit = null;
      for (const w of this.walls) {
        if (w.type === TYPE_MINE) continue;
        if (b.x >= w.x && b.x <= w.x + w.w && b.y >= w.y && b.y <= w.y + w.h) {
          hit = w; break;
        }
      }
      if (hit) {
        const dead = damageWall(hit, b.dmg);
        b.hp--;
        if (b.hp <= 0) this.bullets.splice(i, 1);
        if (dead) {
          this.emitEvent({ t: EV.DAMAGE, x: hit.x + hit.w/2, y: hit.y + hit.h/2, kind: 'wall' });
        }
        continue;
      }
    }

    // Bullet vs player (stamina-based pierce: bullet keeps flying on hp > 0)
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      let hit = null;
      for (const p of this.players.values()) {
        if (!p.alive || p.id === b.owner) continue;
        const r = radiusForMass(p.mass);
        const dx = p.x - b.x, dy = p.y - b.y;
        if (dx*dx + dy*dy < r*r) { hit = p; break; }
      }
      if (hit) {
        const taken = applyDamage(hit, b.dmg);
        this.stats.bulletHits++;
        if (b.owner) {
          const shooter = this.players.get(b.owner);
          if (shooter) shooter.damageDealt += taken;
        }
        b.hp--;
        if (b.hp <= 0) this.bullets.splice(i, 1);
        this.emitEvent({ t: EV.HIT, x: b.x, y: b.y, by: b.owner, on: hit.id, dmg: Math.round(taken) });
        if (hit.hp <= 0) {
          this.killPlayer(hit, this.players.get(b.owner), b);
        }
        continue;
      }
    }

    // Item pickups
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const r = radiusForMass(p.mass) + 4;
      for (let i = this.items.length - 1; i >= 0; i--) {
        const it = this.items[i];
        const dx = p.x - it.x, dy = p.y - it.y;
        if (dx*dx + dy*dy < (r + it.radius) * (r + it.radius)) {
          if (it.kind === KIND_SQUARE || it.kind === KIND_TRIANGLE || it.kind === KIND_CRASHER || it.kind === KIND_PENTAGON) {
            addMass(p, it.mass);
            // Crasher/pentagon have AI state — mark consumed but don't repopulate
            // (crashers aren't in maybeRespawn; pentagons are static, eat = gone).
            if (it.kind === KIND_CRASHER || it.kind === KIND_PENTAGON) {
              it.consumedAt = Date.now();
            }
            this.emitEvent({ t: EV.PICKUP, id: p.id, kind: it.kind, mass: Math.round(it.mass), x: it.x, y: it.y });
            this.items.splice(i, 1);
            continue;
          }
          if (it.kind === KIND_ALPHA) {
            // Alpha is normally killed by bullets; this is the "tank bumps alpha"
            // edge case — eating it alive isn't intended, but if a player
            // happens to overlap, treat it as a kill for the scoreboard and
            // dump the full mass on the eater.
            addMass(p, it.mass);
            this.emitEvent({ t: EV.KILL, by: p.id, on: -1, mass: Math.round(it.mass) });
            p.kills += 0; // don't count alpha as a kill
            it.consumedAt = Date.now();
            this.items.splice(i, 1);
            continue;
          }
          if (it.kind === KIND_AID) {
            p.hp = Math.min(maxHpForMass(p.mass), p.hp + it.hp);
            it.consumedAt = Date.now();
            // re-place
            this.items[i] = makeAid(...randomSpot());
            this.emitEvent({ t: EV.PICKUP, id: p.id, kind: 'aid', hp: it.hp, x: it.x, y: it.y });
          } else if (it.kind === KIND_POWERUP) {
            applyPowerup(p, it.type, Date.now());
            it.consumedAt = Date.now();
            this.items[i] = makePowerup(...randomSpot());
            this.emitEvent({ t: EV.POWERUP, id: p.id, type: it.type, x: it.x, y: it.y });
          }
        }
      }
    }

    // Mines: arm + explode on tank contact
    for (let i = this.walls.length - 1; i >= 0; i--) {
      const w = this.walls[i];
      if (w.type !== TYPE_MINE) continue;
      if (Date.now() < w.armedAt) continue;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const r = radiusForMass(p.mass);
        const dx = p.x - (w.x + w.w/2), dy = p.y - (w.y + w.h/2);
        if (dx*dx + dy*dy < (r + w.w/2) * (r + w.h/2)) {
          // boom
          this.walls.splice(i, 1);
          this.rebuildGrid();
          this.emitEvent({ t: EV.DAMAGE, x: w.x + w.w/2, y: w.y + w.h/2, kind: 'mine' });
          for (const victim of this.players.values()) {
            if (!victim.alive) continue;
            const dx2 = victim.x - (w.x + w.w/2), dy2 = victim.y - (w.y + w.h/2);
            if (dx2*dx2 + dy2*dy2 < MINE_RADIUS_DMG * MINE_RADIUS_DMG) {
              applyDamage(victim, MINE_DMG);
              if (victim.hp <= 0) this.killPlayer(victim, null, null);
            }
          }
          break;
        }
      }
    }

    // Respawn dead
    for (const p of this.players.values()) {
      if (!p.alive && p.respawnAt && Date.now() >= p.respawnAt) {
        this.actualRespawn(p);
      }
    }

    // Regen + decay effects
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      p.hp = Math.min(maxHpForMass(p.mass), p.hp + HP_REGEN_PER_SEC * dt);
      const nowT = Date.now();
      for (const k of Object.keys(p.effects)) {
        if (p.effects[k] <= nowT) delete p.effects[k];
      }
    }

    maybeRespawn(this.items, Date.now());
    pruneDeadWalls(this.walls, this.gridObj);
    this.stats.tickCount++;
  }

  updatePlayer(p, dt, now) {
    if (!p.alive) return;
    const flags = p.inputFlags || 0;
    // Body movement
    let ax = 0, ay = 0;
    if (flags & INPUT.UP) ay -= 1;
    if (flags & INPUT.DOWN) ay += 1;
    if (flags & INPUT.LEFT) ax -= 1;
    if (flags & INPUT.RIGHT) ax += 1;
    if (ax !== 0 || ay !== 0) {
      const mag = Math.hypot(ax, ay);
      ax /= mag; ay /= mag;
      p.facing = Math.atan2(ay, ax);
    }
    const sp = effectiveSpeed(p);
    // water slows 40%
    let water = false;
    if (isWater(this.staticMap, p.x, p.y)) { water = true; }
    const speedMult = water ? 0.4 : 1;
    let nx = p.x + ax * sp * speedMult * dt;
    let ny = p.y + ay * sp * speedMult * dt;

    // collide with walls: separate X then Y
    if (this.collideAndSlide(p, nx, p.y, dt)) nx = p.x;
    if (this.collideAndSlide(p, nx, ny, dt)) ny = p.y;
    p.x = nx; p.y = ny;

    // Clamp
    p.x = Math.max(TILE, Math.min(WORLD_W - TILE, p.x));
    p.y = Math.max(TILE, Math.min(WORLD_H - TILE, p.y));

    // Turret aim: lerp turret toward mouse angle
    if (typeof p.inputMx === 'number' && typeof p.inputMy === 'number') {
      const target = Math.atan2(p.inputMy - p.y, p.inputMx - p.x);
      let cur = p.turret;
      let diff = target - cur;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const step = TURRET_TURN_RATE * dt;
      if (Math.abs(diff) <= step) cur = target;
      else cur += Math.sign(diff) * step;
      p.turret = cur;
    }

    // Fire
    if (flags & INPUT.FIRE) {
      this.tryFire(p, now);
    }

    // Build: place wall continuously while held
    if ((flags & INPUT.BUILD) && typeof p.inputMx === 'number') {
      const nowT = now;
      // throttle: place at most every 90ms
      if (nowT - (p.lastBuildAt || 0) > 90) {
        p.lastBuildAt = nowT;
        this.placeWall(p, p.buildMode, p.inputMx, p.inputMy);
      }
    }
  }

  collideAndSlide(p, nx, ny, dt) {
    if (!this.gridObj) return false;
    const r = radiusForMass(p.mass);
    const hit = collideCircleWalls(this.gridObj, nx, ny, r);
    if (!hit) return false;
    // resolve
    const slack = 0.5;
    p.x = nx + hit.nx * (hit.depth + slack);
    p.y = ny + hit.ny * (hit.depth + slack);
    return true;
  }

  // Shape AI lives in src/shapes.js — see updateShapes().

  killPlayer(p, killer, bullet) {
    if (!p.alive) return;
    p.alive = false;
    p.deaths++;
    p.respawnAt = Date.now() + 2500;
    p.spectateId = (killer && killer.id !== p.id) ? killer.id : null;
    if (killer && killer.id !== p.id) {
      killer.kills++;
      killer.score += 50 + Math.floor(p.mass * 0.5);
      const gain = p.mass * KILL_MASS_FRACTION;
      addMass(killer, gain);
      this.emitEvent({ t: EV.KILL, by: killer.id, on: p.id, mass: Math.round(p.mass) });
    } else {
      this.emitEvent({ t: EV.KILL, on: p.id, mass: Math.round(p.mass) });
    }
    this.stats.kills++;
    // Scatter mass as squares (diep.io style death drop). Squares are the
    // simplest shape — they don't crash, shoot, or have HP — and they can be
    // safely dropped on top of alpha without affecting its HP.
    const drop = p.mass * DEATH_FOOD_SCATTER;
    const squares = makeDeathSquares(p.x, p.y, drop, 10);
    for (const s of squares) this.items.push(s);
    // remove all walls owned by this player? keep them (they become neutral)
  }

  actualRespawn(p) {
    // Pick the player's last base if known, otherwise any base. The safe-zone
    // filter that used to be here was removed when the BR zone was deleted
    // (no more shrinking safe circle to dodge).
    const base = p.base || this.staticMap.bases[Math.floor(Math.random() * this.staticMap.bases.length)];
    respawn(p, base.cx, base.cy);
    p.base = base;
    p.spectateId = null;
  }

  // Build a snapshot for client.
  buildSnapshot() {
    const players = [];
    for (const p of this.players.values()) {
      if (p.disconnected) continue;
      players.push({
        id: p.id,
        name: p.name,
        color: p.color,
        x: Math.round(p.x * 10) / 10,
        y: Math.round(p.y * 10) / 10,
        hp: Math.round(p.hp),
        mass: Math.round(p.mass),
        kills: p.kills,
        deaths: p.deaths,
        score: p.score,
        turret: p.turret,
        facing: p.facing,
        alive: p.alive,
        spectateId: p.spectateId || null,
        effects: { ...p.effects },
        invul: p.invulUntil - Date.now(),
        buildMode: p.buildMode,
        buildSlots: p.buildSlots,
        maxWalls: p.maxWalls,
      });
    }
    // Don't send every food: send only visible-to-camera (skip — let client filter by camera)
    const items = this.items.map(it => {
      // Hide dead alpha (consumedAt set, waiting for respawn)
      if (it.kind === KIND_ALPHA && it.consumedAt) return null;
      const out = {
        id: it.id,
        k: it.kind,
        x: Math.round(it.x),
        y: Math.round(it.y),
        r: it.radius,
        m: it.mass || 0,
        hp: it.hp || 0,
        t: it.type,
      };
      if (it.kind === KIND_CRASHER) out.a = it.angle;
      return out;
    }).filter(Boolean);
    const walls = this.walls.map(w => ({
      id: w.id,
      type: w.type,
      x: w.x,
      y: w.y,
      hp: w.hp,
      maxHp: w.maxHp,
    }));
    const bullets = this.bullets.map(b => ({
      id: b.id,
      x: Math.round(b.x * 10) / 10,
      y: Math.round(b.y * 10) / 10,
      owner: b.owner,
      color: b.ownerColor,
      hp: b.hp,
      maxHp: b.maxHp,
    }));
    // Static (map) bricks — needed by the client to draw damage cracks on the
    // local map. Only bricks (tile value 1) are listed; once a brick is
    // destroyed it disappears from this list and the client simply renders
    // an empty tile at that position. Sent as a flat array of {tx, ty, hp, maxHp}
    // — we don't ship x/y because tx/ty * TILE is the same on both ends.
    const staticBricks = [];
    if (this.staticMap) {
      const tiles = this.staticMap.tiles;
      const bhp = this.staticMap.bhp;
      for (let i = 0; i < tiles.length; i++) {
        if (tiles[i] !== 1) continue;
        const tx = i % TILES_X;
        const ty = (i / TILES_X) | 0;
        staticBricks.push({ tx, ty, hp: bhp[i], maxHp: BRICK_HP });
      }
    }
    return {
      op: OP.SNAPSHOT,
      t: Date.now(),
      serverStart: this.startedAt,
      players,
      items,
      walls,
      bullets,
      staticBricks,
      stats: { ...this.stats },
    };
  }

  emitEvent(ev) {
    this.tmpEvents.push({ ...ev, t: Date.now() });
    if (this.tmpEvents.length > 200) this.tmpEvents.shift();
  }

  drainEvents() {
    const e = this.tmpEvents;
    this.tmpEvents = [];
    return e;
  }
}

function randomSpot() {
  return [
    TILE + Math.random() * (WORLD_W - 2 * TILE),
    TILE + Math.random() * (WORLD_H - 2 * TILE),
  ];
}

module.exports = { Game };
