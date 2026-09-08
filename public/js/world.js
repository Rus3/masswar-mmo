// MassWar — render map tiles
// We get tiles from server snapshot (or we compute on first welcome from a generated seed).
// For simplicity: build tiles locally on welcome with same seed.

import { SAND_FRACTION } from './constants.js';

const TILE = 32;

// Deterministic tile generator (mirrors server world.js)
function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) / 0xffffffff);
  };
}

export function buildLocalMap(seed = 42) {
  const r = rng(seed);
  // server world is 4000x3000 / 32 = 125 x 93
  const tilesX = 125, tilesY = 93;
  const tiles = new Uint8Array(tilesX * tilesY);
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < tilesX && y < tilesY) tiles[y * tilesX + x] = v; };
  for (let x = 0; x < tilesX; x++) { set(x, 0, 1); set(x, tilesY - 1, 1); }
  for (let y = 0; y < tilesY; y++) { set(0, y, 1); set(tilesX - 1, y, 1); }
  for (let c = 0; c < 80; c++) {
    const cx = 2 + Math.floor(r() * (tilesX - 4));
    const cy = 2 + Math.floor(r() * (tilesY - 4));
    const len = 3 + Math.floor(r() * 4);
    const dir = r() < 0.5 ? 0 : 1;
    for (let i = 0; i < len; i++) {
      if (dir === 0) set(cx + i, cy, 1); else set(cx, cy + i, 1);
    }
  }
  for (let c = 0; c < 12; c++) {
    const cx = 3 + Math.floor(r() * (tilesX - 6));
    const cy = 3 + Math.floor(r() * (tilesY - 6));
    set(cx, cy, 2);
  }
  for (let c = 0; c < 10; c++) {
    const cx = 3 + Math.floor(r() * (tilesX - 6));
    const cy = 3 + Math.floor(r() * (tilesY - 6));
    set(cx, cy, 3); set(cx+1, cy, 3); set(cx, cy+1, 3); set(cx+1, cy+1, 3);
  }
  for (let c = 0; c < 60; c++) {
    const cx = 2 + Math.floor(r() * (tilesX - 4));
    const cy = 2 + Math.floor(r() * (tilesY - 4));
    if (tiles[cy * tilesX + cx] === 0) set(cx, cy, 4);
  }
  const bases = [
    { x: 2 * TILE,                y: 2 * TILE,                w: 12 * TILE, h: 12 * TILE, owner: -1, cornerId: 0, color: '#ff3d3d' },
    { x: (tilesX - 14) * TILE,    y: 2 * TILE,                w: 12 * TILE, h: 12 * TILE, owner: -1, cornerId: 1, color: '#3dd13d' },
    { x: 2 * TILE,                y: (tilesY - 14) * TILE,    w: 12 * TILE, h: 12 * TILE, owner: -1, cornerId: 2, color: '#3d7dff' },
    { x: (tilesX - 14) * TILE,    y: (tilesY - 14) * TILE,    w: 12 * TILE, h: 12 * TILE, owner: -1, cornerId: 3, color: '#3dd1d1' },
  ];
  // bases borders = brick
  for (const b of bases) {
    const bx = b.x / TILE, by = b.y / TILE;
    for (let y = by; y < by + 12; y++)
      for (let x = bx; x < bx + 12; x++)
        if (x === bx || x === bx + 11 || y === by || y === by + 11) set(x, y, 1);
  }
  // v0.3.0-pre23: mirror the server's applySandLayer (src/world.js:121-127)
  // so the client renders the same desert distribution. The server's
  // sand pass uses an independent RNG stream seeded with
  // `(seed * 7919) | 0` — a fresh stream from the procedural map's
  // `r` so the two distributions are independent. We replicate that
  // LCG byte-for-byte (1664525 / 1013904223 are the canonical
  // Numerical-Recipes constants). Cells that are still tile=0 after
  // the procedural map (i.e. not border, brick cluster, steel, water
  // or tree) get converted to sand with `SAND_FRACTION` probability
  // (default 0.0 — v0.3.0-pre27; the user request was «стартовая
  // локация — от 0 0 до 10000 10000 там должна быть твердая земля
  // на уровне 0, а не песок», so the visible map (4000×3000 px,
  // fully inside the requested 0..10000 box) carries NO sand pass
  // at all — the base interior is one solid hard-ground region, no
  // checkerboard). Worms still spawn in the OOB desert (the
  // infinite-sand model: isSandCell OOB = true).
  const sandRng = (function() {
    let s = ((seed * 7919) | 0) | 0;
    return () => {
      s = (s * 1664525 + 1013904223) | 0;
      return ((s >>> 0) / 0xffffffff);
    };
  })();
  const TILE_SAND_LOCAL = 5;  // mirrors src/constants.js#TILE_SAND
  if (SAND_FRACTION > 0) {
    for (let i = 0; i < tiles.length; i++) {
      if (tiles[i] === 0 && sandRng() < SAND_FRACTION) tiles[i] = TILE_SAND_LOCAL;
    }
  }

  // v0.3.0-pre23: carve 2-3 small "hard ground islands" out of the
  // desert so the player can see distant landmarks. Each island is
  // 3-5 cells per side of tile=0 (hard ground), placed in a cell
  // that is currently sand so the island is visible against the
  // sand-tan background. Uses a fresh RNG stream (seed*31+17) so
  // the sand distribution above is unaffected. If 40 attempts at
  // finding a sand cell fail (degenerate seed), the island is
  // silently skipped — better 2 islands than a hang.
  const islandRng = (function() {
    let s = ((seed * 31 + 17) | 0) | 0;
    return () => {
      s = (s * 1664525 + 1013904223) | 0;
      return ((s >>> 0) / 0xffffffff);
    };
  })();
  const NUM_ISLANDS = 3;
  for (let k = 0; k < NUM_ISLANDS; k++) {
    const size = 3 + Math.floor(islandRng() * 3);  // 3, 4, or 5
    for (let tries = 0; tries < 40; tries++) {
      const cx = 6 + Math.floor(islandRng() * (tilesX - 12));
      const cy = 6 + Math.floor(islandRng() * (tilesY - 12));
      if (tiles[cy * tilesX + cx] !== TILE_SAND_LOCAL) continue;
      // Carve the island centred on (cx, cy). The loop is
      // `for (let dy = -Math.floor(size/2); dy <= Math.floor(size/2); dy++)`
      // so size=3 yields a 3×3 (9 cells), size=4 yields a 5×5
      // (25 cells, since floor(4/2)=2 and the inclusive range is
      // 5 values), size=5 also yields 5×5. A 3×3 / 5×5 island mix
      // matches the spec: small landmarks in the desert.
      for (let dy = -Math.floor(size / 2); dy <= Math.floor(size / 2); dy++) {
        for (let dx = -Math.floor(size / 2); dx <= Math.floor(size / 2); dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= tilesX || y >= tilesY) continue;
          tiles[y * tilesX + x] = 0;  // hard ground
        }
      }
      break;  // island placed, move to next k
    }
  }

  // v0.3.0-pre26: corner solid-ground carve. After the sand layer
  // + islands, force the 4 corner zones (12×12 each) to be solid
  // hard ground (tile=0). The user feedback was "Start zone
  // background is broken — checkerboard pattern of sand + hard
  // ground" — the base perimeter is brick (tile=1) but the 10×10
  // interior was ~50% sand, which looked wrong. The carve
  // converts any sand cell in the 4 corners back to tile=0.
  // Mirrors src/world.js#carveCornerSolidGround. Inclusive end
  // coords (0..12 = 13 cells per side) so the full 12×12 base
  // area is covered — the base perimeter is at the zone's
  // outer edge and is already brick, the interior sand is
  // carved to tile=0.
  const cornerMax = 12;
  const corners = [
    { x0: 0,                       y0: 0,                       x1: cornerMax,             y1: cornerMax },
    { x0: tilesX - 1 - cornerMax,  y0: 0,                       x1: tilesX - 1,            y1: cornerMax },
    { x0: 0,                       y0: tilesY - 1 - cornerMax,   x1: cornerMax,             y1: tilesY - 1 },
    { x0: tilesX - 1 - cornerMax,  y0: tilesY - 1 - cornerMax,   x1: tilesX - 1,            y1: tilesY - 1 },
  ];
  for (const c of corners) {
    for (let y = c.y0; y <= c.y1; y++) {
      for (let x = c.x0; x <= c.x1; x++) {
        if (x < 0 || y < 0 || x >= tilesX || y >= tilesY) continue;
        if (tiles[y * tilesX + x] === TILE_SAND_LOCAL) {
          tiles[y * tilesX + x] = 0;
        }
      }
    }
  }

  // v0.6: same as src/world.js — force the base interior to be one
  // solid hard-ground region. The carve above only handles sand; trees
  // and water (placed earlier in this function) can still be in the
  // base. Override them with hard ground.
  solidifyBaseInteriors(tiles, tilesX, tilesY, bases);

  return { tiles, tilesX, tilesY, bases };
}

// v0.6: see comment in src/world.js#solidifyBaseInteriors. The base
// interior (10×10 "floor" of the 12×12 base) must be one solid hard-
// ground region — no sand, no trees, no water. The carve above only
// converts sand, so we additionally force-set any non-brick cell in
// the base interior to tile=0 here too (client must produce the same
// map as the server, otherwise `aliveBricks` filters in drawWorld
// would skip server-authoritative bricks that the client thinks are
// sand/trees).
function solidifyBaseInteriors(tiles, tilesX, tilesY, bases) {
  for (const base of bases) {
    const bx = base.x / TILE;
    const by = base.y / TILE;
    for (let y = by + 1; y < by + 11; y++) {
      if (y < 0 || y >= tilesY) continue;
      for (let x = bx + 1; x < bx + 11; x++) {
        if (x < 0 || x >= tilesX) continue;
        const idx = y * tilesX + x;
        if (tiles[idx] !== 1) tiles[idx] = 0;
      }
    }
  }
}

let _map = null;
export function getMap(seed) {
  if (!_map || _map.seed !== seed) _map = { ...buildLocalMap(seed), seed };
  return _map;
}

const TILE_COLORS = {
  0: '#8B4513',      // v0.3.0-pre14: hard ground (saddle brown — was null)
  1: '#a0522d',      // brick
  2: '#5a5a5a',      // steel
  3: '#1976d2',      // water
  4: '#2e7d32',      // tree (visual cover)
  5: '#d2b48c',      // v0.3.0-pre14: sand (in-map cells converted to sand by the seed-42 layer)
};

export function drawWorld(ctx, camera, state) {
  const m = getMap(state.worldSeed || 42);
  const minTx = Math.max(0, Math.floor(camera.x / TILE) - 1);
  const maxTx = Math.min(m.tilesX - 1, Math.ceil((camera.x + camera.viewW) / TILE) + 1);
  const minTy = Math.max(0, Math.floor(camera.y / TILE) - 1);
  const maxTy = Math.min(m.tilesY - 1, Math.ceil((camera.y + camera.viewH) / TILE) + 1);
  // v0.3.0-pre19: sand-tan background fill BEFORE the main tile loop.
  // Covers the OOB region (anywhere outside the hard-ground zone) with
  // the same sand tan as the in-map tile-5 cells, so the entire viewport
  // is a single seamless sand colour underneath the overdraw of bricks /
  // steel / water / trees / hard ground. The main renderer ALSO pre-
  // fills the screen with this same hex in public/js/render.js#draw
  // (outside the worldScale block, so it covers the full screen even
  // at 0.5× zoom); the fill here is a defense-in-depth that keeps
  // drawWorld consistent when called standalone (no pre-fill).
  ctx.fillStyle = '#d2b48c';
  ctx.fillRect(0, 0, camera.viewW, camera.viewH);
  // v0.3.0-pre13 user-feedback: «взаимодействие стен и пуль поправь.
  // стены должны повреждаться и разрушаться визуально. пули сквозь
  // стены пролетать не должны». The local map is built from seed and
  // doesn't know about server-side tile destruction. Build a Set of
  // server-authoritative alive-brick keys from state.staticBricks and
  // SKIP the local-map draw for any brick that's not in the set
  // (i.e. was destroyed by the server). Pre-snapshot fallback: if
  // state.staticBricks hasn't arrived yet, draw everything (initial
  // render is OK to be "pre-destruction" — the first snapshot will
  // reconcile).
  const aliveBricks = state.staticBricks && state.staticBricks.length > 0
    ? new Set(state.staticBricks.map(b => b.tx + ',' + b.ty))
    : null;
  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const t = m.tiles[ty * m.tilesX + tx];
      // v0.3.0-pre14: tile 0 is now drawn as hard-ground texture
      // (was skipped — dark gray background showed through). The
      // explicit `if (!t) continue;` is gone; we let the colour map
      // decide (TILE_COLORS[0] = '#8B4513').
      // Skip destroyed static bricks — they were tile=1 in the local
      // map (built from seed) but the server has marked them tile=0
      // (no longer in state.staticBricks). Without this skip, the
      // client keeps showing the wall even after it's been shot away.
      // v0.3.0-pre27: render the destroyed cell as HARD GROUND
      // (TILE_COLORS[0] = saddle brown), not as the pre-fill sand-tan
      // background. The user request «при уничтожении стены под ней
      // не может оказаться песок никак» — a wall, once destroyed,
      // reveals the floor underneath; the floor is hard ground (tile=0),
      // never sand. A naïve `continue` would let the OOB sand-tan
      // pre-fill show through, which is exactly the "песок под
      // уничтоженной стеной" the user complained about.
      if (t === 1 && aliveBricks && !aliveBricks.has(tx + ',' + ty)) {
        const sx2 = tx * TILE - camera.x;
        const sy2 = ty * TILE - camera.y;
        ctx.fillStyle = TILE_COLORS[0];  // hard-ground saddle brown
        ctx.fillRect(sx2, sy2, TILE, TILE);
        continue;
      }
      const color = TILE_COLORS[t];
      if (!color) continue;
      const sx = tx * TILE - camera.x;
      const sy = ty * TILE - camera.y;
      ctx.fillStyle = color;
      ctx.fillRect(sx, sy, TILE, TILE);
      // tile-specific detail
      if (t === 0) {
        // v0.3.0-pre14: hard-ground solid saddle brown. The previous
        // diagonal hatch was removed because at 0.5x world scale the
        // 1px lines became sub-pixel-width and anti-aliased differently
        // every frame as the camera lerped — producing visible strobing
        // (photosensitive-epilepsy hazard). A solid fill is faster AND
        // safer; the visual difference between tile 0 and sand 5 is
        // still clear (dark brown vs tan).
      } else if (t === 1) {
        // brick detail
        ctx.strokeStyle = '#6b3a1f';
        ctx.lineWidth = 1;
        ctx.strokeRect(sx + 0.5, sy + 0.5, TILE - 1, TILE - 1);
        ctx.beginPath();
        ctx.moveTo(sx, sy + TILE / 2); ctx.lineTo(sx + TILE, sy + TILE / 2);
        ctx.moveTo(sx + TILE / 2, sy); ctx.lineTo(sx + TILE / 2, sy + TILE / 2);
        ctx.stroke();
      } else if (t === 2) {
        // steel cross
        ctx.strokeStyle = '#888';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sx + 4, sy + 4); ctx.lineTo(sx + TILE - 4, sy + TILE - 4);
        ctx.moveTo(sx + TILE - 4, sy + 4); ctx.lineTo(sx + 4, sy + TILE - 4);
        ctx.stroke();
      } else if (t === 3) {
        // water ripple
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(sx, sy, TILE, 4);
      } else if (t === 4) {
        // tree: bush cluster
        ctx.fillStyle = '#388e3c';
        ctx.beginPath();
        ctx.arc(sx + 8, sy + 12, 7, 0, Math.PI * 2);
        ctx.arc(sx + 22, sy + 14, 8, 0, Math.PI * 2);
        ctx.arc(sx + 16, sy + 22, 7, 0, Math.PI * 2);
        ctx.fill();
      } else if (t === 5) {
        // v0.3.0-pre19: sand dunes. Diagonal ripple lines + sand-grain
        // dots, tied to WORLD coordinates (tx, ty) — not the camera-
        // shifted (sx, sy) — so when the camera lerps, the lines stay
        // glued to the world and the tank's motion reads as the tank
        // travelling over the dunes (instead of the pattern sliding
        // under a static tank). The deterministic per-tile seed
        // (tx * 31 + ty * 17) keeps the pattern stable across redraws.
        const seed = (tx * 31 + ty * 17) & 0xff;
        // 3 diagonal ripple lines.
        ctx.strokeStyle = 'rgba(150, 100, 50, 0.18)';
        ctx.lineWidth = 1;
        for (let i = 0; i < 3; i++) {
          const yOff = ((i * 10 + (seed & 0x7)) % TILE) | 0;
          const xOff = (((seed >> i) & 0x3)) | 0;
          const x0 = tx * TILE + xOff - camera.x;
          const y0 = ty * TILE + yOff - camera.y;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x0 + 12, y0 - 4);
          ctx.stroke();
        }
        // 3 sand-grain dots at deterministic offsets.
        ctx.fillStyle = 'rgba(120, 80, 40, 0.30)';
        for (let i = 0; i < 3; i++) {
          const px = tx * TILE + ((seed >> (i * 3)) & 0x1f) - camera.x;
          const py = ty * TILE + ((seed >> (i * 3 + 5)) & 0x1f) - camera.y;
          ctx.fillRect(px, py, 1, 1);
        }
      }
    }
  }
  // bases
  // v0.6: colour the base perimeter bricks in the corner's colour so
  // the player can tell which corner is theirs at a glance. The base
  // footprint is 12×12 tiles; only the 12×4 border cells (perimeter)
  // are brick — those get overdrawn in the corner's colour. The
  // interior (10×10) was forced to tile=0 in buildLocalMap, so
  // drawing the corner colour over the perimeter is purely additive.
  for (const b of m.bases) {
    const sx = b.x - camera.x;
    const sy = b.y - camera.y;
    if (sx + b.w < 0 || sy + b.h < 0 || sx > camera.viewW || sy > camera.viewH) continue;
    if (b.color) {
      ctx.fillStyle = b.color;
      // top row + bottom row (full width)
      ctx.fillRect(sx, sy, b.w, TILE);
      ctx.fillRect(sx, sy + b.h - TILE, b.w, TILE);
      // left col + right col (between the top/bottom rows)
      ctx.fillRect(sx, sy + TILE, TILE, b.h - 2 * TILE);
      ctx.fillRect(sx + b.w - TILE, sy + TILE, TILE, b.h - 2 * TILE);
    }
    // base outline
    ctx.strokeStyle = '#ffeb3b';
    ctx.lineWidth = 2;
    ctx.strokeRect(sx, sy, b.w, b.h);
    // flag
    ctx.fillStyle = b.color || '#ff5252';
    ctx.beginPath();
    ctx.moveTo(sx + b.w/2, sy + b.h/2 - 12);
    ctx.lineTo(sx + b.w/2 + 14, sy + b.h/2 - 6);
    ctx.lineTo(sx + b.w/2, sy + b.h/2);
    ctx.fill();
    ctx.fillStyle = '#5d4037';
    ctx.fillRect(sx + b.w/2 - 1, sy + b.h/2 - 12, 2, 24);
  }
  // v0.3.0-pre20: broken-brick X markers. Each entry in
  // `state.brokenBricks` is `{tx, ty, x, y, brokenAt}` — a static-
  // map cell that was destroyed. We draw a small red X at the cell
  // center so the player can see where the builder bots are
  // headed. Cheap: 1 ctx.fillRect per cell + 1 stroke per cell,
  // culled to the visible viewport. The marker is intentionally
  // subtle (4 px arms) so a full map of broken cells doesn't
  // visually overwhelm the brick layout.
  if (state.brokenBricks && state.brokenBricks.length > 0) {
    ctx.strokeStyle = 'rgba(255, 82, 82, 0.85)';
    ctx.lineWidth = 2;
    for (const b of state.brokenBricks) {
      const sx = b.tx * TILE - camera.x;
      const sy = b.ty * TILE - camera.y;
      if (sx + TILE < 0 || sy + TILE < 0 || sx > camera.viewW || sy > camera.viewH) continue;
      const cx = sx + TILE / 2;
      const cy = sy + TILE / 2;
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy - 6); ctx.lineTo(cx + 6, cy + 6);
      ctx.moveTo(cx + 6, cy - 6); ctx.lineTo(cx - 6, cy + 6);
      ctx.stroke();
    }
  }
  // v0.3.0-pre24: ghost-wall markers. Each entry in
  // `state.ghostWalls` is `{tx, ty, hp, hpMax, owner, builderTier,
  // buildAt}` for a cell that USED to have a wall (the wall may
  // or may not still be there). We draw a small red 4x4 px square
  // at the cell centre so the player can see "there used to be a
  // wall here, builder can restore it". The marker is intentionally
  // subtle (one tiny square per cell) so a full map of ghosts
  // doesn't visually overwhelm the brick layout — the broken-brick
  // X marker above is the more "active" cue.
  if (state.ghostWalls && state.ghostWalls.length > 0) {
    ctx.fillStyle = 'rgba(255, 82, 82, 0.55)';
    for (const g of state.ghostWalls) {
      const sx = g.tx * TILE - camera.x;
      const sy = g.ty * TILE - camera.y;
      if (sx + TILE < 0 || sy + TILE < 0 || sx > camera.viewW || sy > camera.viewH) continue;
      const cx = sx + TILE / 2;
      const cy = sy + TILE / 2;
      // 4x4 px dot. Drawn with a single fillRect — no path overhead.
      ctx.fillRect(cx - 2, cy - 2, 4, 4);
    }
  }
}

// Overlay server-authoritative brick HP/visual states on top of the local map.
// Called AFTER drawWorld. v0.3.0-pre14 optimisation: SKIP undamaged
// bricks entirely — the local map (drawWorld) already paints them in
// the normal brick color with the standard outline. Only damaged
// bricks (HP < maxHp) need a redraw to show the damage cracks. This
// is a massive perf win: with ~1000 alive bricks in the visible
// region, only the ~10..50 damaged ones get touched per frame.
// At 0.5x world scale the previous full-redraw was visible as a
// stutter on weak GPUs; this brings the per-frame brick work to
// near-zero in the common case.
export function drawStaticBricks(ctx, camera, state) {
  const bricks = state.staticBricks;
  if (!bricks || !bricks.length) return;
  for (const b of bricks) {
    // v0.3.0-pre14 perf: skip undamaged bricks (local map already
    // shows them as full HP). This is the single biggest win.
    if (typeof b.hp === 'number' && typeof b.maxHp === 'number' && b.hp >= b.maxHp) continue;
    const sx = b.tx * TILE - camera.x;
    const sy = b.ty * TILE - camera.y;
    if (sx + TILE < 0 || sy + TILE < 0 || sx > camera.viewW || sy > camera.viewH) continue;
    const ratio = (typeof b.hp === 'number' && b.maxHp > 0) ? b.hp / b.maxHp : 1;
    // base fill: brightness falls with damage
    let fill;
    if (ratio >= 0.66) fill = '#a0522d';      // normal brick
    else if (ratio >= 0.33) fill = '#8b4513'; // cracked
    else fill = '#5a2e0c';                     // critical
    ctx.fillStyle = fill;
    ctx.fillRect(sx, sy, TILE, TILE);
    // always draw the brick outline + center split
    ctx.strokeStyle = '#6b3a1f';
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 0.5, sy + 0.5, TILE - 1, TILE - 1);
    ctx.beginPath();
    ctx.moveTo(sx, sy + TILE / 2); ctx.lineTo(sx + TILE, sy + TILE / 2);
    ctx.moveTo(sx + TILE / 2, sy); ctx.lineTo(sx + TILE / 2, sy + TILE / 2);
    ctx.stroke();
    // damage cracks: more / darker as HP drops
    if (ratio < 1) {
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      if (ratio >= 0.66) {
        // hairline crack
        ctx.moveTo(sx + 4, sy + 4); ctx.lineTo(sx + 10, sy + 12);
        ctx.moveTo(sx + 18, sy + 22); ctx.lineTo(sx + 28, sy + 28);
      } else if (ratio >= 0.33) {
        // medium crack network
        ctx.moveTo(sx + 3, sy + 5); ctx.lineTo(sx + 14, sy + 14); ctx.lineTo(sx + 10, sy + 26);
        ctx.moveTo(sx + 22, sy + 6); ctx.lineTo(sx + 28, sy + 18);
        ctx.moveTo(sx + 18, sy + 16); ctx.lineTo(sx + 26, sy + 28);
      } else {
        // critical — full fracture
        ctx.moveTo(sx + 2, sy + 4); ctx.lineTo(sx + 12, sy + 12); ctx.lineTo(sx + 6, sy + 22); ctx.lineTo(sx + 14, sy + 30);
        ctx.moveTo(sx + 24, sy + 2); ctx.lineTo(sx + 16, sy + 12); ctx.lineTo(sx + 28, sy + 16);
        ctx.moveTo(sx + 16, sy + 12); ctx.lineTo(sx + 18, sy + 28);
        ctx.moveTo(sx + 4, sy + 18); ctx.lineTo(sx + 30, sy + 22);
      }
      ctx.stroke();
    }
  }
}
