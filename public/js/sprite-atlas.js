// MassWar — Sprite Atlas
// v0.3.0-pre30: one large offscreen <canvas> with all entity sprites
// packed in a grid. Each sprite is 32×32 px (TILE) and indexed by
// `(tier-2)*8 + branchIdx + facing*4` or similar. Pixi loads the
// canvas as a Texture; Sprite instances reference sub-rects via
// `Texture.frame`.
//
// Why a grid atlas instead of separate canvases:
//   - 1 GL texture upload vs N → faster init, fewer state changes.
//   - Pixi batcher can render N sprites from the same texture in 1
//     draw call.
//   - One cache eviction policy (LRU) for the whole atlas.
//
// Why 32×32: matches TILE so the same atlas can also tile the world
// (static map) — pre-rendered tiles go straight in the same canvas
// at a different row.

const ATLAS_W = 1024;
const ATLAS_H = 1024;
const CELL = 32;
const COLS = ATLAS_W / CELL;  // 32

// Atlas cell layout (row, col) by sprite id.
// Add new sprites here as we extend the renderer.
export const SPRITE = Object.freeze({
  // Tanks: 4 tiers × 3 branches × 8 facings (rotated on the fly
  // by Pixi, not pre-baked) = 12 entries. Each tier-2 / 3 / 4 / 5.
  TANK_TIER_2:    { row: 0, col: 0 },
  TANK_TIER_3:    { row: 0, col: 1 },
  TANK_TIER_4:    { row: 0, col: 2 },
  TANK_TIER_5:    { row: 0, col: 3 },
  TANK_BRANCH_G:  { row: 1, col: 0 },
  TANK_BRANCH_B:  { row: 1, col: 1 },
  TANK_BRANCH_R:  { row: 1, col: 2 },
  // Walls.
  WALL_BRICK:     { row: 2, col: 0 },
  WALL_STEEL:     { row: 2, col: 1 },
  WALL_DOOR:      { row: 2, col: 2 },
  // Bullets (4 ammo types).
  BULLET_URANIUM:   { row: 3, col: 0 },
  BULLET_PLUTONIUM: { row: 3, col: 1 },
  BULLET_THORIUM:   { row: 3, col: 2 },
  BULLET_BLACK:     { row: 3, col: 3 },
  // Items.
  ITEM_COIN:      { row: 4, col: 0 },
  ITEM_AMMO_U:    { row: 4, col: 1 },
  ITEM_AMMO_P:    { row: 4, col: 2 },
  ITEM_AMMO_T:    { row: 4, col: 3 },
});

// Build the atlas offscreen canvas. Returns a Canvas2D; the caller
// wraps it as a Pixi Texture. Idempotent — only builds once per
// import; subsequent calls return the cached canvas.
let atlasCv = null;
export function buildAtlas() {
  if (atlasCv) return atlasCv;
  const cv = document.createElement('canvas');
  cv.width = ATLAS_W;
  cv.height = ATLAS_H;
  const ctx = cv.getContext('2d');
  // Pre-fill: transparent (no need to paint background; sprites
  // are drawn on top of the static map).
  ctx.clearRect(0, 0, ATLAS_W, ATLAS_H);

  // ─── Tanks: rounded square hull + outline + center cross ────
  // Drawn procedurally; matches tank.js#drawTanks. Each tier has
  // a different size but we pack them at 32 px and let the Sprite
  // scale to its tier-r at render time (tier 2 = 32 px, tier 5 = 80 px).
  drawTank(ctx, SPRITE.TANK_TIER_2.row, SPRITE.TANK_TIER_2.col, 8,  '#66bb6a');
  drawTank(ctx, SPRITE.TANK_TIER_3.row, SPRITE.TANK_TIER_3.col, 10, '#42a5f5');
  drawTank(ctx, SPRITE.TANK_TIER_4.row, SPRITE.TANK_TIER_4.col, 12, '#ffa726');
  drawTank(ctx, SPRITE.TANK_TIER_5.row, SPRITE.TANK_TIER_5.col, 14, '#ab47bc');
  drawBranch(ctx, SPRITE.TANK_BRANCH_G.row, SPRITE.TANK_BRANCH_G.col, '#66bb6a');
  drawBranch(ctx, SPRITE.TANK_BRANCH_B.row, SPRITE.TANK_BRANCH_B.col, '#42a5f5');
  drawBranch(ctx, SPRITE.TANK_BRANCH_R.row, SPRITE.TANK_BRANCH_R.col, '#ef5350');

  // ─── Walls ───────────────────────────────────────────────
  drawWall(ctx, SPRITE.WALL_BRICK.row, SPRITE.WALL_BRICK.col, '#a0522d', '#6b3a1f');
  drawWall(ctx, SPRITE.WALL_STEEL.row, SPRITE.WALL_STEEL.col, '#9e9e9e', '#5e5e5e');
  drawWall(ctx, SPRITE.WALL_DOOR.row,  SPRITE.WALL_DOOR.col,  '#8d6e63', '#5d4037');

  // ─── Bullets: bright circles with ammo tint ──────────────
  drawBullet(ctx, SPRITE.BULLET_URANIUM.row,   SPRITE.BULLET_URANIUM.col,   '#66bb6a', '#c8e6c9');
  drawBullet(ctx, SPRITE.BULLET_PLUTONIUM.row, SPRITE.BULLET_PLUTONIUM.col, '#42a5f5', '#bbdefb');
  drawBullet(ctx, SPRITE.BULLET_THORIUM.row,   SPRITE.BULLET_THORIUM.col,   '#ef5350', '#ff8a80');
  drawBullet(ctx, SPRITE.BULLET_BLACK.row,     SPRITE.BULLET_BLACK.col,     '#9e9e9e', '#e0e0e0');

  // ─── Items: coins (gold circle) + ammo pickups (tinted square) ──
  drawCoin(ctx,   SPRITE.ITEM_COIN.row,   SPRITE.ITEM_COIN.col);
  drawAmmoPickup(ctx, SPRITE.ITEM_AMMO_U.row, SPRITE.ITEM_AMMO_U.col, '#66bb6a');
  drawAmmoPickup(ctx, SPRITE.ITEM_AMMO_P.row, SPRITE.ITEM_AMMO_P.col, '#42a5f5');
  drawAmmoPickup(ctx, SPRITE.ITEM_AMMO_T.row, SPRITE.ITEM_AMMO_T.col, '#ef5350');

  atlasCv = cv;
  return cv;
}

// Get a sub-rect for a sprite id as { x, y, w, h } in atlas pixel
// space. Use with `Texture.frame` to slice a region of the atlas
// into a per-sprite Texture (one-time setup, then Pixi caches).
export function getSpriteRect(id) {
  const c = SPRITE[id];
  if (!c) throw new Error('sprite-atlas: unknown sprite ' + id);
  return { x: c.col * CELL, y: c.row * CELL, w: CELL, h: CELL };
}

// ─── Drawing helpers ──────────────────────────────────────────────

function drawTank(ctx, row, col, halfW, bodyColor) {
  const x = col * CELL, y = row * CELL;
  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  roundedRect(ctx, x + 4, y + 4, CELL - 8, CELL - 8, 4);
  ctx.fill();
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Center cross.
  ctx.beginPath();
  ctx.moveTo(x + CELL/2, y + 4);
  ctx.lineTo(x + CELL/2, y + CELL - 4);
  ctx.stroke();
}

function drawBranch(ctx, row, col, color) {
  // Branch ring: a thin outer ring in the branch colour so the
  // light-tank branch reads at a glance. Pre-baked into the atlas.
  const x = col * CELL, y = row * CELL;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x + CELL/2, y + CELL/2, CELL/2 - 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 1;
  ctx.stroke();
  // Inner hull.
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(x + CELL/2, y + CELL/2, CELL/4, 0, Math.PI * 2);
  ctx.fill();
}

function drawWall(ctx, row, col, fill, stroke) {
  const x = col * CELL, y = row * CELL;
  ctx.fillStyle = fill;
  ctx.fillRect(x + 2, y + 2, CELL - 4, CELL - 4);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 2.5, y + 2.5, CELL - 5, CELL - 5);
  // Center cross.
  ctx.beginPath();
  ctx.moveTo(x + 4, y + 4);
  ctx.lineTo(x + CELL - 4, y + CELL - 4);
  ctx.moveTo(x + CELL - 4, y + 4);
  ctx.lineTo(x + 4, y + CELL - 4);
  ctx.stroke();
}

function drawBullet(ctx, row, col, haloColor, coreColor) {
  const x = col * CELL, y = row * CELL;
  ctx.fillStyle = haloColor;
  ctx.beginPath();
  ctx.arc(x + CELL/2, y + CELL/2, CELL/2 - 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = coreColor;
  ctx.beginPath();
  ctx.arc(x + CELL/2, y + CELL/2, CELL/3 - 2, 0, Math.PI * 2);
  ctx.fill();
}

function drawCoin(ctx, row, col) {
  const x = col * CELL, y = row * CELL;
  ctx.fillStyle = '#ffd54f';
  ctx.beginPath();
  ctx.arc(x + CELL/2, y + CELL/2, CELL/2 - 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f57f17';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#fff59d';
  ctx.fillRect(x + CELL/2 - 1, y + CELL/2 - 4, 2, 8);
}

function drawAmmoPickup(ctx, row, col, color) {
  const x = col * CELL, y = row * CELL;
  ctx.fillStyle = color;
  ctx.fillRect(x + 4, y + 4, CELL - 8, CELL - 8);
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 4.5, y + 4.5, CELL - 9, CELL - 9);
}

function roundedRect(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
}
