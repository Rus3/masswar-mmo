// MassWar — server-authoritative game loop (orchestrator).
// Heavy lifting lives in src/systems/*; this class wires them up.
const {
  TICK_HZ, TICK_MS, MAX_PLAYERS,
  WORLD_W, WORLD_H, TILE, TILES_X,
  FIRE_RATE_HZ, FIRE_COST_MASS,
  WALL_PLACE_RANGE, BUILD_COST_BRICK, BUILD_COST_STEEL, BUILD_COST_MINE,
  KILL_MASS_FRACTION, DEATH_FOOD_SCATTER,
  BRICK_HP,
  RECONNECT_GRACE_MS,
  RECOIL_PUSH_PX,
  INPUT, BUILD, EV, OP,
} = require('./constants');
const { makePlayer, radiusForMass, addMass } = require('./player');
const { makeWall, buildGrid, damageWall, pruneDeadWalls, TYPE_BRICK, TYPE_STEEL, TYPE_MINE } = require('./wall');
const { makeBullet, damageFromMass } = require('./bullet');
const { spawnInitial, makeDeathSquares, maybeRespawn } = require('./powerup');
const { buildInitialMap, isSolid } = require('./world');
const { updateShapes } = require('./shapes');

const { updatePlayer } = require('./systems/player_motion');
const { stepBullets, bulletsVsWalls, bulletsVsPlayers, tickMines } = require('./systems/combat');
const { tickPickups } = require('./systems/items');
const { tickRegen } = require('./systems/regen');
const { actualRespawn } = require('./systems/spawn');

class Game {
  constructor(io) {
    this.io = io;
    this.players = new Map();   // id -> player
    this.bySocket = new Map();  // ws -> playerId
    this.bullets = [];
    this.walls = [];            // dynamic player-built walls
    this.staticMap = null;      // tiles
    this.items = [];            // shapes + aid + powerups
    this.gridObj = null;
    this.tmpEvents = [];        // server → client events between snapshots
    this.lastTickAt = Date.now();
    this.startedAt = Date.now();
    this.stats = { tickCount: 0, bulletHits: 0, kills: 0, builds: 0 };
  }

  // ─── Setup ──────────────────────────────────────────────────────────
  init() {
    this.staticMap = buildInitialMap(42);
    this.items = spawnInitial();
  }
  rebuildGrid() { this.gridObj = buildGrid(this.walls); }

  // ─── Player lifecycle (with reconnect slot) ─────────────────────────
  addPlayer(ws, name, pid) {
    // Re-attach path: matching pid inside grace window.
    if (pid && typeof pid === 'string') {
      for (const p of this.players.values()) {
        if (p.pid === pid && p.disconnected === true) {
          if (p._disconnectTimer) { clearTimeout(p._disconnectTimer); p._disconnectTimer = null; }
          p.disconnected = false;
          p.lastInputAt = Date.now();
          this.bySocket.set(ws, p.id);
          return p;
        }
      }
    }
    if (this.players.size >= MAX_PLAYERS) return null;
    const base = this.staticMap.bases[Math.floor(Math.random() * this.staticMap.bases.length)];
    const p = makePlayer(name, pid);
    p.x = base.cx + (Math.random() - 0.5) * 40;
    p.y = base.cy + (Math.random() - 0.5) * 40;
    p.base = base;
    p.base.owner = p.id;
    this.players.set(p.id, p);
    this.bySocket.set(ws, p.id);
    this.rebuildGrid();
    return p;
  }

  removePlayer(ws) {
    const id = this.bySocket.get(ws);
    if (id == null) return;
    const p = this.players.get(id);
    if (p) {
      p.disconnected = true;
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

  // ─── Input ──────────────────────────────────────────────────────────
  applyInput(player, input) {
    if (!player || !player.alive) return;
    player.lastInputAt = Date.now();
    player.inputFlags = input.flags || 0;
    player.inputMx = input.mx;
    player.inputMy = input.my;
    player.buildMode = input.buildMode ?? player.buildMode ?? BUILD.DRIVE;
    // diep.io-style auto-fire toggle (bit 7 of INPUT). Server is authoritative:
    // we store the latest bit from the client and use it in combat step.
    player.autoFire = !!(input.flags & INPUT.AUTO_FIRE);
  }

  // ─── Build / fire ───────────────────────────────────────────────────
  placeWall(player, kind, wx, wy) {
    if (!player || !player.alive) return false;
    if (player.buildSlots >= player.maxWalls) return false;
    const dx = wx - player.x, dy = wy - player.y;
    if (dx*dx + dy*dy > WALL_PLACE_RANGE * WALL_PLACE_RANGE) return false;
    const tx = Math.floor(wx / TILE);
    const ty = Math.floor(wy / TILE);
    if (tx < 0 || ty < 0 || tx * TILE >= WORLD_W || ty * TILE >= WORLD_H) return false;
    if (isSolid(this.staticMap, tx * TILE, ty * TILE)) return false;
    for (const w of this.walls) {
      if (w.x === tx * TILE && w.y === ty * TILE) return false;
    }
    let cost = 0, type = TYPE_BRICK;
    if (kind === BUILD.WALL_BRICK)      { cost = BUILD_COST_BRICK; type = TYPE_BRICK; }
    else if (kind === BUILD.WALL_STEEL) { cost = BUILD_COST_STEEL; type = TYPE_STEEL; }
    else if (kind === BUILD.MINE)       { cost = BUILD_COST_MINE;  type = TYPE_MINE; }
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

  tryFire(player, now) {
    if (!player || !player.alive) return false;
    if (now - player.lastShotAt < 1000 / FIRE_RATE_HZ) return false;
    if (player.mass < FIRE_COST_MASS + 30) return false;
    addMass(player, -FIRE_COST_MASS);
    player.lastShotAt = now;
    const r = radiusForMass(player.mass);
    const mx = player.x + Math.cos(player.turret) * (r + 4);
    const my = player.y + Math.sin(player.turret) * (r + 4);
    this.bullets.push(makeBullet(player, mx, my, player.turret, damageFromMass(player.mass)));
    // Recoil: push shooter opposite to turret aim. Server-authoritative
    // positional impulse; both manual LMB and auto-fire (E) share this path
    // because tryFire doesn't care which INPUT bit triggered it.
    if (player.turret !== undefined) {
      player.x -= Math.cos(player.turret) * RECOIL_PUSH_PX;
      player.y -= Math.sin(player.turret) * RECOIL_PUSH_PX;
      // Clamp to map bounds (TILE..WORLD_W-TILE, TILE..WORLD_H-TILE)
      if (player.x < TILE) player.x = TILE;
      else if (player.x > WORLD_W - TILE) player.x = WORLD_W - TILE;
      if (player.y < TILE) player.y = TILE;
      else if (player.y > WORLD_H - TILE) player.y = WORLD_H - TILE;
    }
    return true;
  }

  // ─── Tick (orchestrator) ────────────────────────────────────────────
  tick(now) {
    const dt = Math.min(0.1, (now - this.lastTickAt) / 1000);
    this.lastTickAt = now;

    // 1. Player motion (input → physics → fire/build triggers)
    for (const p of this.players.values()) {
      if (!p.disconnected) updatePlayer(this, p, dt, now);
    }
    // 2. Shape AI (crashers chase, pentagons/alpha fire)
    updateShapes(this, this.items, this.players, this.bullets, dt, now);
    // 3. Bullets
    stepBullets(this, dt);
    bulletsVsWalls(this);
    bulletsVsPlayers(this);
    // 4. Item pickups
    tickPickups(this);
    // 5. Mines
    tickMines(this);
    // 6. Respawn dead
    for (const p of this.players.values()) {
      if (!p.alive && p.respawnAt && Date.now() >= p.respawnAt) actualRespawn(this, p);
    }
    // 7. Regen + effect decay
    tickRegen(this, dt);
    // 8. Item / wall respawn / cleanup
    maybeRespawn(this.items, Date.now());
    pruneDeadWalls(this.walls, this.gridObj);
    this.stats.tickCount++;
  }

  // ─── Death / kill ──────────────────────────────────────────────────
  killPlayer(p, killer, bullet) {
    if (!p.alive) return;
    p.alive = false;
    p.deaths++;
    p.respawnAt = Date.now() + 2500;
    p.spectateId = (killer && killer.id !== p.id) ? killer.id : null;
    if (killer && killer.id !== p.id) {
      killer.kills++;
      killer.score += 50 + Math.floor(p.mass * 0.5);
      addMass(killer, p.mass * KILL_MASS_FRACTION);
      this.emitEvent({ t: EV.KILL, by: killer.id, on: p.id, mass: Math.round(p.mass) });
    } else {
      this.emitEvent({ t: EV.KILL, on: p.id, mass: Math.round(p.mass) });
    }
    this.stats.kills++;
    // Drop mass as squares (diep.io style death drop).
    const drop = p.mass * DEATH_FOOD_SCATTER;
    for (const s of makeDeathSquares(p.x, p.y, drop, 10)) this.items.push(s);
  }

  // ─── Snapshot (state serialization for client) ────────────────────
  buildSnapshot() {
    const players = [];
    for (const p of this.players.values()) {
      if (p.disconnected) continue;
      players.push({
        id: p.id, name: p.name, color: p.color,
        x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10,
        hp: Math.round(p.hp), mass: Math.round(p.mass),
        kills: p.kills, deaths: p.deaths, score: p.score,
        turret: p.turret, facing: p.facing, alive: p.alive,
        spectateId: p.spectateId || null,
        effects: { ...p.effects },
        invul: p.invulUntil - Date.now(),
        buildMode: p.buildMode, buildSlots: p.buildSlots, maxWalls: p.maxWalls,
        autoFire: !!p.autoFire,    // NEW — diep.io-style continuous fire toggle
      });
    }
    const items = this.items.map(it => {
      if (it.kind === 'alpha' && it.consumedAt) return null; // hide dead alpha
      if (it.kind === 'green' && it.consumedAt) return null; // hide consumed green (respawns 60s later via maybeRespawn)
      const out = { id: it.id, k: it.kind, x: Math.round(it.x), y: Math.round(it.y), r: it.radius, m: it.mass || 0, hp: it.hp || 0, t: it.type };
      if (it.kind === 'crasher') out.a = it.angle;
      return out;
    }).filter(Boolean);
    const walls = this.walls.map(w => ({ id: w.id, type: w.type, x: w.x, y: w.y, hp: w.hp, maxHp: w.maxHp }));
    const bullets = this.bullets.map(b => ({ id: b.id, x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, owner: b.owner, color: b.ownerColor, hp: b.hp, maxHp: b.maxHp }));
    // Static (map) bricks — needed by client to draw damage cracks.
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
    return { op: OP.SNAPSHOT, t: Date.now(), serverStart: this.startedAt, players, items, walls, bullets, staticBricks, stats: { ...this.stats } };
  }

  // ─── Event log (drained per snapshot) ──────────────────────────────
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

module.exports = { Game };
