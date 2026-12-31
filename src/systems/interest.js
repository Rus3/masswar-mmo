// MassWar — v0.6 "Interest management" subsystem.
//
// Goal: shrink the per-tick SNAPSHOT for each player to only the entities
// near that player (a single "view radius" expressed in grid cells, e.g.
// 20 cells = 640 px). The full entity wire shape is sent for entities
// inside the radius; far entities are replaced with a tiny stub
// `{id, x, y, size: null, minimal: true}` so the client still knows they
// exist (for deduplication, minimap dots, etc.) but doesn't pay the wire
// cost of every field.
//
// Rules (TZ v0.6 §Interest Management):
//   - The local player is always sent in full (the `me` record on the
//     client needs every field to drive HUD, ammo, chromodynamics, etc.).
//   - All other players, bullets, walls, buildings and worms are
//     filtered by Chebyshev / Euclidean distance to the local player.
//   - Dead / disconnected players are excluded from the snapshot
//     (matches the pre-existing `buildSnapshot` rule).
//   - Items (coins) are filtered too — they're small, but at N=40 a
//     few hundred items can still add a few KB of overhead.
//   - Static map data (staticBricks, brokenBricks, ghostWalls, stats)
//     is small (≤ a few KB total) and is sent in full. The interest
//     model is for fast-moving entities.
//
// Wire format: the field set is unchanged. A "partial" entity is
// just `{id, x, y, size: null, minimal: true}`. The client's renderer
// checks for `size === null` and skips the entity (or draws a dot on
// the minimap). No new field names are introduced — PROTOCOL_VERSION
// stays 1.
//
// Distance metric: hypot(dx, dy) / GRID, both in pixels. The radius
// argument is in grid cells. This matches the camera view model
// (camera follows the player in world units; the screen ratio is
// ~2× world scale at 0.5× zoom, so a 20-cell radius covers ~1.5
// screen-heights of map — plenty for a single tick's interpolation).
const { GRID, TILE, TILES_X, AMMO_DEFAULT_TYPE, BRICK_HP, EMPTY_INVENTORY } = require('../constants');
const { listPatches } = require('./chunk_patches');
const {
  snapshotBuildings, snapshotFlatBuildings, snapshotVolumetricBuildings,
} = require('./buildings');
const { snapshotWorms } = require('./worm_ai');

// Default view radius (grid cells). 20 cells × 32 px = 640 px, which
// at the default 0.5× world scale covers ~1.5 screen-heights of map
// around the player — enough for smooth interpolation between
// snapshots and a healthy culling margin. Tuned in
// `tests/interest.js#defaultRadius`.
const DEFAULT_VIEW_RADIUS_CELLS = 20;

// Build a partial (stub) entity for an entity outside the view radius.
// Kept tiny on purpose — the goal is a 2-3× snapshot size reduction
// for N=40 players. The client uses the id for dedup and the (x, y)
// for a minimap dot (or just to skip rendering entirely).
//
// `botType` is forwarded for player entities (null for humans, the
// bot's type string for bots) so the client's bot filter (e.g.
// `players.find(p => !p.botType)` in the smoke test) still works
// against stubs. Without it, every stub would look like a human
// (because `!undefined === true`), which would corrupt the
// leaderboard, the minimap and any "filter out bots" UI logic.
// The cost is one extra field (~12 bytes per stub) — well within
// the wire-size budget.
function partial(entity, x, y) {
  const stub = { id: entity.id, x, y, size: null, minimal: true };
  if (entity.bot != null) {
    stub.botType = entity.bot ? (entity.botType || 'scout') : null;
  }
  return stub;
}

// Squared distance in world px. Cheaper than hypot; we compare
// against (radius * GRID)^2 so the sign is preserved.
function dist2(ax, ay, bx, by) {
  const dx = ax - bx, dy = ay - by;
  return dx * dx + dy * dy;
}

// Pick a representative world-x/y for an entity, so we can compute
// a single distance-to-player. Falls back to (0,0) for entities with
// no position — those get treated as off-screen and stubbed.
function entityCenter(e) {
  if (e == null) return null;
  if (typeof e.x === 'number' && typeof e.y === 'number') return [e.x, e.y];
  if (typeof e.gridX === 'number' && typeof e.gridY === 'number') {
    return [e.gridX * GRID, e.gridY * GRID];
  }
  if (typeof e.px === 'number' && typeof e.py === 'number') return [e.px, e.py];
  return null;
}

// Decide whether an entity is within `radiusCells` of the player.
// Returns true for "send full data", false for "send partial stub".
// If the entity has no position info at all, we default to "send
// full" (the list is small — better to over-send than to lose
// critical state like a key_flag in the wrong cell).
function isInRadius(px, py, e, radius2) {
  const c = entityCenter(e);
  if (!c) return true;
  return dist2(px, py, c[0], c[1]) <= radius2;
}

// v0.3.0-pre26: per-player serialization of a player record. Mirrors
// the inline block in Game.buildSnapshot but lives here so the
// interest filter can call it for "in-radius" entities and
// `partial()` for "out-of-radius" ones. `full` selects which path
// to take. The `me` flag is informational — `buildSnapshotForPlayer`
// always sends the local player in full regardless of distance.
function serializePlayerRecord(p, isMe) {
  return {
    id: p.id, name: p.name, color: p.color,
    tier: p.tier,
    branch: p.branch || null,
    size: p.size,
    gridX: p.gridX, gridY: p.gridY,
    x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10,
    hp: Math.round(p.hp), maxHp: p.maxHp,
    mass: Math.round(p.mass),
    kills: p.kills, deaths: p.deaths, score: p.score,
    turret: p.turret, facing: p.facing, alive: p.alive,
    spectateId: p.spectateId || null,
    effects: { ...(p.effects || {}) },
    invul: p.invulUntil - Date.now(),
    respawnIn: p.alive ? 0 : Math.max(0, (p.respawnAt || 0) - Date.now()),
    buildMode: p.buildMode, buildSlots: p.buildSlots, maxWalls: p.maxWalls,
    autoFire: !!p.autoFire,
    inventory: { ...(p.inventory || EMPTY_INVENTORY) },
    vault:     { ...(p.vault     || EMPTY_INVENTORY) },
    allowedDoorOwners: p.allowedDoorOwners
      ? Array.from(p.allowedDoorOwners)
      : [],
    ammoType: p.ammoType || AMMO_DEFAULT_TYPE,
    botType: p.bot ? (p.botType || 'scout') : null,
    colorAngle: p.colorAngle,
    chosenCorner: p.chosenCorner,
    mTank: p.mTank,
    crystals: p.crystals ? { ...p.crystals } : null,
    colorTotalMass: p.colorTotalMass || 0,
    // v0.3.0-pre26: explicit marker so the client / a future
    // debugger can see "this is a real player record, not a stub"
    // without having to inspect field density. The client doesn't
    // rely on it — `size === null` is the canonical "partial" cue.
    _me: !!isMe,
  };
}

// Per-player build of a complete SNAPSHOT frame, with interest
// filtering. Falls back to the legacy "no filtering" behaviour when
// `player` is null (used by the smoke test path and by debug tools).
//
// `opts.viewRadiusCells` — grid cells, defaults to
// DEFAULT_VIEW_RADIUS_CELLS. Pass a huge number (e.g. 10_000) to
// disable filtering entirely.
//
// The output shape matches the legacy `buildSnapshot` output 1:1
// except that some entries in `players[]`, `bullets[]`, `walls[]`,
// `buildings[]`, `flatBuildings[]`, `volumetricBuildings[]`,
// `worms[]` and `items[]` may be partial stubs. The `staticBricks`,
// `brokenBricks`, `ghostWalls` and `stats` fields are sent in full
// regardless of the radius.
function buildSnapshotForPlayer(game, player, opts) {
  opts = opts || {};
  const radiusCells = Number.isFinite(opts.viewRadiusCells)
    ? opts.viewRadiusCells
    : DEFAULT_VIEW_RADIUS_CELLS;
  const radius2 = (radiusCells * GRID) * (radiusCells * GRID);
  // `filtering` is true iff we have a player AND a finite, non-
  // enormous radius. A radius of 0 still filters (just very
  // aggressively — only the local player passes the distance
  // check). The `radiusCells < 1e6` upper bound exists so the
  // legacy "no filtering" call site (e.g. `radiusCells=Infinity`
  // or `Number.MAX_SAFE_INTEGER` from the test) can disable the
  // filter by passing a huge number.
  const filtering = !!player && Number.isFinite(radiusCells) && radiusCells < 1e6;
  // The local player's centre in world pixels. When no player is
  // given (legacy call site) we still produce a "non-filtered"
  // snapshot, so leave px/py at 0 — `filtering` is false in that
  // path and the per-entity checks are skipped.
  const px = player ? player.x : 0;
  const py = player ? player.y : 0;

  // ─── players[] ────────────────────────────────────────────────────
  const players = [];
  for (const p of game.players.values()) {
    if (p.disconnected) continue;
    const isMe = player && p.id === player.id;
    if (!filtering || isMe) {
      // Local player is always sent in full. Non-filtered path
      // (player=null) sends every alive player in full too.
      players.push(serializePlayerRecord(p, !!isMe));
      continue;
    }
    // Filtered path: full for in-radius players, partial stub for
    // far ones. Dead players are still stubbed (so the client
    // knows they exist if it needs to animate a death), but with
    // alive=false they will be skipped by the renderer anyway.
    if (isInRadius(px, py, p, radius2)) {
      players.push(serializePlayerRecord(p, false));
    } else {
      players.push(partial(p, Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10));
    }
  }

  // ─── items[] (coins / crystals / ammo pickups) ──────────────────────
  const items = [];
  for (const it of game.items || []) {
    if (it.pickedUpAt) continue;
    // v0.3.1-pre3 GLOW (REQ-2026-09-06-01): ammo pickup wire shape.
    // Sends the full {type, ammoType, amount} so the client can colour
    // the box and show the refill count without a second roundtrip.
    if (it.type === 'ammo') {
      if (!filtering || !isInRadius(px, py, it, radius2)) {
        if (!filtering) {
          items.push({ id: it.id, type: 'ammo', ammoType: it.ammoType,
                       amount: it.amount, x: Math.round(it.x), y: Math.round(it.y) });
        } else {
          items.push(partial(it, Math.round(it.x), Math.round(it.y)));
        }
      } else {
        items.push({ id: it.id, type: 'ammo', ammoType: it.ammoType,
                     amount: it.amount, x: Math.round(it.x), y: Math.round(it.y) });
      }
      continue;
    }
    if (!filtering) {
      // Legacy non-filtered path: replicate the original block.
      if (it.type && it.denom) {
        items.push({ id: it.id, type: it.type, denom: it.denom,
                     x: Math.round(it.x), y: Math.round(it.y) });
      } else if (!(it.kind === 'alpha' && it.consumedAt)) {
        const out = { id: it.id, k: it.kind, x: Math.round(it.x), y: Math.round(it.y),
                      r: it.radius, m: it.mass || 0, hp: it.hp || 0, t: it.type };
        if (it.kind === 'crasher') out.a = it.angle;
        items.push(out);
      }
      continue;
    }
    // Filtered path.
    if (!isInRadius(px, py, it, radius2)) {
      items.push(partial(it, Math.round(it.x), Math.round(it.y)));
      continue;
    }
    if (it.type && it.denom) {
      items.push({ id: it.id, type: it.type, denom: it.denom,
                   x: Math.round(it.x), y: Math.round(it.y) });
    } else if (!(it.kind === 'alpha' && it.consumedAt)) {
      const out = { id: it.id, k: it.kind, x: Math.round(it.x), y: Math.round(it.y),
                    r: it.radius, m: it.mass || 0, hp: it.hp || 0, t: it.type };
      if (it.kind === 'crasher') out.a = it.angle;
      items.push(out);
    }
  }

  // ─── walls[] (legacy player-built walls) ──────────────────────────
  const walls = [];
  for (const w of game.walls || []) {
    if (!filtering) {
      walls.push({ id: w.id, type: w.type, x: w.x, y: w.y, hp: w.hp, maxHp: w.maxHp });
      continue;
    }
    if (!isInRadius(px, py, w, radius2)) {
      walls.push(partial(w, w.x, w.y));
      continue;
    }
    walls.push({ id: w.id, type: w.type, x: w.x, y: w.y, hp: w.hp, maxHp: w.maxHp });
  }

  // ─── bullets[] ────────────────────────────────────────────────────
  const bullets = [];
  for (const b of game.bullets || []) {
    if (!filtering) {
      bullets.push({
        id: b.id,
        x: Math.round(b.x * 10) / 10,
        y: Math.round(b.y * 10) / 10,
        owner: b.owner,
        color: b.color || b.ownerColor,
        radius: b.radius,
        ammoType: b.ammoType || null,
        hp: b.hp, maxHp: b.maxHp,
      });
      continue;
    }
    if (!isInRadius(px, py, b, radius2)) {
      bullets.push(partial(b, Math.round(b.x * 10) / 10, Math.round(b.y * 10) / 10));
      continue;
    }
    bullets.push({
      id: b.id,
      x: Math.round(b.x * 10) / 10,
      y: Math.round(b.y * 10) / 10,
      owner: b.owner,
      color: b.color || b.ownerColor,
      radius: b.radius,
      ammoType: b.ammoType || null,
      hp: b.hp, maxHp: b.maxHp,
    });
  }

  // ─── staticBricks[] — always full (small + per-cell UI state) ────
  const staticBricks = [];
  if (game.staticMap) {
    const tiles = game.staticMap.tiles;
    const bhp = game.staticMap.bhp;
    // v0.3.0-pre33: sparse Map iteration. Only non-zero (brick)
    // entries exist, so O(non_zero_cells) instead of O(N_total).
    for (const [idx] of tiles) {
      if (tiles.get(idx) !== 1) continue;
      const tx = idx % TILES_X;
      const ty = (idx - tx) / TILES_X;
      staticBricks.push({ tx, ty, hp: bhp.get(idx) || 0, maxHp: BRICK_HP });
    }
  }

  // ─── buildings (L0/L1/L2/L3) ─────────────────────────────────────
  // The three building arrays are produced by the existing
  // `snapshot*Buildings` helpers. We post-filter their output by
  // distance instead of re-implementing the loop — keeps the wire
  // format identical to the pre-interest buildSnapshot.
  function filterBuildings(arr) {
    if (!filtering) return arr;
    const out = [];
    for (const b of arr) {
      if (!isInRadius(px, py, b, radius2)) {
        // Use gridX/gridY for the stub (the canonical position
        // for a building). Client gets an id + position + a
        // size:null marker; the renderer skips it.
        out.push(partial(b, b.gridX * GRID, b.gridY * GRID));
        continue;
      }
      out.push(b);
    }
    return out;
  }
  const buildings = filterBuildings(snapshotBuildings(game));
  const flatBuildings = filterBuildings(snapshotFlatBuildings(game));
  const volumetricBuildings = filterBuildings(snapshotVolumetricBuildings(game));

  // ─── worms[] ──────────────────────────────────────────────────────
  const allWorms = snapshotWorms(game);
  const worms = filtering
    ? allWorms.filter(w => isInRadius(px, py, w, radius2))
    : allWorms;
  // Far worms are dropped entirely (no stub). The worm list is
  // usually small (a few dozen) and a partial stub for "a worm 3
  // screens away" is rarely useful — the player can't even see it
  // on the minimap at 0.5× zoom. Walls / players / buildings /
  // bullets all need to keep their ids for state sync (a far-away
  // wall coming into view needs its HP), so those get stubs;
  // worms are short-lived and pure UI, so dropping is fine.

  // ─── brokenBricks[] / ghostWalls[] / stats — always full ────────
  // These are server-internal utility data (builder bot memory,
  // ghost-wall restore targets, kill stats) that the client needs
  // regardless of camera position. They're small (≤ a few KB
  // total at the cap values), so we send them in full.
  // TZ v11 F4: lite snapshot for the layered WebGL2 client — the static
  // arrays are generated from seed / patched separately, so they are not
  // repeated in every 15 Hz snapshot. Additive `lite` flag on the wire.
  const lite = !!opts.lite;
  return {
    op: 2,            // OP.SNAPSHOT — keeps the wire op the same
    t: Date.now(),
    serverStart: game.startedAt,
    // Interest filter metadata — purely additive on the wire.
    // The client doesn't need to read this; it's for telemetry
    // and for the per-player smoke test assertions. A partial-
    // stub entity has `size: null`, which is the canonical cue.
    interest: {
      viewRadiusCells: radiusCells,
      me: player ? player.id : null,
    },
    players,
    items,
    walls,
    bullets,
    staticBricks: lite ? [] : staticBricks,
    buildings: lite ? [] : buildings,
    flatBuildings: lite ? [] : flatBuildings,
    volumetricBuildings: lite ? [] : volumetricBuildings,
    worms,
    brokenBricks: lite ? [] : (game.brokenBricks || []).slice(),
    ghostWalls: lite ? [] : (game.ghostWalls || []).slice(),
    stats: { ...(game.stats || {}) },
    lite: lite ? 1 : 0,
    patches: lite ? listPatches(game) : undefined,
  };
}

module.exports = {
  buildSnapshotForPlayer,
  DEFAULT_VIEW_RADIUS_CELLS,
  // Exported for the test suite — same distance helper the
  // per-player filter uses.
  isInRadius,
  partial,
  entityCenter,
  serializePlayerRecord,
};
