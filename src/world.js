// MassWar — map / zone / world state
const {
  WORLD_W, WORLD_H, TILE, TILES_X, TILES_Y,
  ZONE_ENABLED, ZONE_START_DELAY_MS, ZONE_SHRINK_DURATION_MS,
  ZONE_SHRINK_TICK_MS, ZONE_DMG_PER_SEC, ZONE_MIN_RADIUS_FACTOR,
} = require('./constants');

// Pre-baked map: brick border + scattered brick/steel/water/tree.
// The map is procedural: deterministic seeded random.

function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) / 0xffffffff);
  };
}

function buildInitialMap(seed = 42) {
  const r = rng(seed);
  const tiles = new Array(TILES_X * TILES_Y).fill(0);
  // 0=empty, 1=brick, 2=steel, 3=water, 4=tree
  function set(x, y, v) {
    if (x < 0 || y < 0 || x >= TILES_X || y >= TILES_Y) return;
    tiles[y * TILES_X + x] = v;
  }

  // Borders: 1-tile brick
  for (let x = 0; x < TILES_X; x++) {
    set(x, 0, 1); set(x, TILES_Y - 1, 1);
  }
  for (let y = 0; y < TILES_Y; y++) {
    set(0, y, 1); set(TILES_X - 1, y, 1);
  }

  // Scattered brick clusters (3-5 bricks per cluster)
  for (let c = 0; c < 80; c++) {
    const cx = 2 + Math.floor(r() * (TILES_X - 4));
    const cy = 2 + Math.floor(r() * (TILES_Y - 4));
    const len = 3 + Math.floor(r() * 4);
    const dir = r() < 0.5 ? 0 : 1;
    for (let i = 0; i < len; i++) {
      if (dir === 0) set(cx + i, cy, 1);
      else set(cx, cy + i, 1);
    }
  }

  // Scattered steel outcrops (rare)
  for (let c = 0; c < 12; c++) {
    const cx = 3 + Math.floor(r() * (TILES_X - 6));
    const cy = 3 + Math.floor(r() * (TILES_Y - 6));
    set(cx, cy, 2);
  }

  // Water ponds (2x2)
  for (let c = 0; c < 10; c++) {
    const cx = 3 + Math.floor(r() * (TILES_X - 6));
    const cy = 3 + Math.floor(r() * (TILES_Y - 6));
    set(cx, cy, 3); set(cx+1, cy, 3); set(cx, cy+1, 3); set(cx+1, cy+1, 3);
  }

  // Trees (visual cover, no collision)
  for (let c = 0; c < 60; c++) {
    const cx = 2 + Math.floor(r() * (TILES_X - 4));
    const cy = 2 + Math.floor(r() * (TILES_Y - 4));
    if (tiles[cy * TILES_X + cx] === 0) set(cx, cy, 4);
  }

  // 4 corner bases (12x12 with eagle in center)
  const bases = [];
  const corners = [
    [2, 2], [TILES_X - 14, 2], [2, TILES_Y - 14], [TILES_X - 14, TILES_Y - 14],
  ];
  for (const [bx, by] of corners) {
    for (let y = by; y < by + 12; y++) {
      for (let x = bx; x < bx + 12; x++) {
        if (x === bx || x === bx + 11 || y === by || y === by + 11) set(x, y, 1);
      }
    }
    bases.push({
      x: bx * TILE,
      y: by * TILE,
      w: 12 * TILE,
      h: 12 * TILE,
      cx: (bx + 6) * TILE,
      cy: (by + 6) * TILE,
      owner: -1,
      flagAlive: true,
    });
  }

  return { tiles, bases };
}

function tileAt(map, x, y) {
  if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return 1;
  const tx = Math.floor(x / TILE);
  const ty = Math.floor(y / TILE);
  return map.tiles[ty * TILES_X + tx] || 0;
}

function isSolid(map, x, y) {
  const t = tileAt(map, x, y);
  return t === 1 || t === 2; // brick + steel block movement
}

function isWater(map, x, y) {
  return tileAt(map, x, y) === 3;
}

function damageTile(map, x, y, dmg) {
  if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return false;
  const tx = Math.floor(x / TILE);
  const ty = Math.floor(y / TILE);
  const t = map.tiles[ty * TILES_X + tx];
  if (t === 1) {
    // brick takes damage, dies in ~2 hits
    map.tiles[ty * TILES_X + tx] = 0;
    return true;
  }
  // steel indestructible
  return false;
}

// Battle royale zone
function makeZone() {
  return {
    enabled: ZONE_ENABLED,
    startedAt: 0,
    shrinkStartAt: 0,
    // current center & radius
    cx: WORLD_W / 2,
    cy: WORLD_H / 2,
    r: Math.hypot(WORLD_W, WORLD_H) / 2, // initial = full diagonal
    targetR: Math.hypot(WORLD_W, WORLD_H) / 2,
    minR: Math.hypot(WORLD_W, WORLD_H) / 2 * ZONE_MIN_RADIUS_FACTOR,
  };
}

function updateZone(zone, now) {
  if (!zone.enabled) return;
  if (!zone.startedAt) zone.startedAt = now + ZONE_START_DELAY_MS;
  if (now < zone.startedAt) return;
  if (!zone.shrinkStartAt) {
    zone.shrinkStartAt = now;
    // pick random target center (biased to map center)
    zone.cx = WORLD_W * (0.35 + Math.random() * 0.3);
    zone.cy = WORLD_H * (0.35 + Math.random() * 0.3);
    zone.targetR = Math.max(zone.minR, zone.r * 0.5);
  }
  const elapsed = now - zone.shrinkStartAt;
  const t = Math.min(1, elapsed / ZONE_SHRINK_DURATION_MS);
  const targetR = zone.targetR * (1 - t) + zone.minR * t;
  // shrink current r toward targetR
  zone.r += (targetR - zone.r) * 0.005;
  // recenter
  zone.cx += (WORLD_W / 2 - zone.cx) * 0.001;
  zone.cy += (WORLD_H / 2 - zone.cy) * 0.001;
}

function outsideZone(zone, x, y) {
  if (!zone.enabled) return false;
  const dx = x - zone.cx;
  const dy = y - zone.cy;
  return dx*dx + dy*dy > zone.r * zone.r;
}

function zoneDamageAt(zone, x, y) {
  if (!outsideZone(zone, x, y)) return 0;
  const dx = x - zone.cx;
  const dy = y - zone.cy;
  const d = Math.sqrt(dx*dx + dy*dy);
  if (d <= zone.r) return 0;
  const over = Math.min(1, (d - zone.r) / (zone.r * 0.5 + 1));
  return ZONE_DMG_PER_SEC * (1 + over);
}

module.exports = {
  buildInitialMap, tileAt, isSolid, isWater, damageTile,
  makeZone, updateZone, outsideZone, zoneDamageAt,
};
