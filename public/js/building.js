// MassWar — client renderer for the Phase 4a building system.
// Draws walls/doors/spawn/key-flag/factory on top of the legacy wall
// renderer. BigInt-aware: hp / hpMax arrive as JSON strings (TZ §11.5),
// we parse with BigInt() for arithmetic, and convert to Number only
// for the HP-bar fill ratio (which is displayed as a percentage).
import { GRID, BUILDING_COLORS } from './constants.js';

// Convert a BigInt-string HP / HPmax to a 0..1 fill ratio. Returns 0
// for an empty / destroyed building. Defensive against malformed input
// (NaN-safe) — a missing field is treated as full HP (1.0).
export function buildingHpRatio(b) {
  if (!b || !b.hpMax) return 0;
  let hp, hpMax;
  try {
    hp = BigInt(b.hp || '0');
    hpMax = BigInt(b.hpMax);
  } catch {
    return 0;
  }
  if (hpMax === 0n) return 0;
  if (hp <= 0n) return 0;
  // Use BigInt division to avoid precision loss on 10B-scale values;
  // for the visual fill we just need an integer percentage.
  const ratio = Number((hp * 100n) / hpMax);
  return Math.max(0, Math.min(100, ratio)) / 100;
}

// Draw a single building. Mirrors the wire-format produced by
// `serializeBuilding` in src/building.js. Layer 0 (spawn, key_flag,
// factory) is rendered as a coloured shape with a label; layer 1
// (wall, door) is a filled rect with a coloured HP bar.
function drawBuilding(ctx, camera, b) {
  if (!b || b.destroyedAt) return;
  const sx = b.px - camera.x;
  const sy = b.py - camera.y;
  const sz = b.size * GRID;
  if (sx + sz < 0 || sy + sz < 0 || sx > camera.viewW || sy > camera.viewH) return;
  const color = b.color || BUILDING_COLORS[b.kind] || '#888';
  if (b.kind === 'wall') {
    // Dark gray rectangle with HP bar.
    ctx.fillStyle = color;
    ctx.fillRect(sx, sy, sz, sz);
    ctx.strokeStyle = '#1a1a1a';
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 0.5, sy + 0.5, sz - 1, sz - 1);
    drawHpBar(ctx, sx, sy + sz - 4, sz, 3, buildingHpRatio(b), b);
  } else if (b.kind === 'door') {
    // Brown rectangle (Phase 5 will paint green for unlocked). HP bar on top.
    ctx.fillStyle = color;
    ctx.fillRect(sx, sy, sz, sz);
    // Door "frame" — a darker inset to suggest a door panel.
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(sx + 2, sy + 2, sz - 4, sz - 4);
    drawHpBar(ctx, sx, sy - 4, sz, 3, buildingHpRatio(b), b);
  } else if (b.kind === 'spawn') {
    // Cyan X with thin border.
    ctx.fillStyle = 'rgba(38, 198, 218, 0.18)';
    ctx.fillRect(sx, sy, sz, sz);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx + 4, sy + 4); ctx.lineTo(sx + sz - 4, sy + sz - 4);
    ctx.moveTo(sx + sz - 4, sy + 4); ctx.lineTo(sx + 4, sy + sz - 4);
    ctx.stroke();
  } else if (b.kind === 'key_flag') {
    // 3×3 green flag. Draw a centred "flag" with pole.
    ctx.fillStyle = 'rgba(102, 187, 106, 0.12)';
    ctx.fillRect(sx, sy, sz, sz);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 0.5, sy + 0.5, sz - 1, sz - 1);
    // Pole
    ctx.fillStyle = '#5d4037';
    ctx.fillRect(sx + sz / 2 - 2, sy + sz / 2 - 12, 4, 24);
    // Flag triangle
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(sx + sz / 2 + 2, sy + sz / 2 - 12);
    ctx.lineTo(sx + sz / 2 + 18, sy + sz / 2 - 6);
    ctx.lineTo(sx + sz / 2 + 2, sy + sz / 2);
    ctx.closePath();
    ctx.fill();
  } else if (b.kind === 'factory') {
    // 2×2 amber gear (a circle with a darker inner disc + 4 spokes).
    const cx = sx + sz / 2, cy = sy + sz / 2;
    const r = sz / 2 - 4;
    ctx.fillStyle = 'rgba(255, 179, 0, 0.15)';
    ctx.fillRect(sx, sy, sz, sz);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    // Spokes
    ctx.strokeStyle = '#b28704';
    ctx.lineWidth = 3;
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 4, cy + Math.sin(a) * 4);
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }
    // Inner hub
    ctx.fillStyle = '#5d4037';
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Top-edge HP bar (3 px tall, full width). Drawn only for layer-1
// buildings with a non-zero HP deficit; layer-0 buildings don't have
// meaningful HP so the bar would be noise.
function drawHpBar(ctx, x, y, w, h, ratio, b) {
  if (ratio >= 0.999) return;  // full HP — no bar
  ctx.fillStyle = '#000';
  ctx.fillRect(x, y, w, h);
  // Green→yellow→red gradient by ratio (cheap linear map).
  const r = ratio < 0.3 ? '#ff5252' : ratio < 0.6 ? '#ffb300' : '#66bb6a';
  ctx.fillStyle = r;
  ctx.fillRect(x, y, Math.max(1, Math.floor(w * ratio)), h);
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

// Public entry point: draw all buildings in the snapshot. Called from
// `public/js/render.js` between the legacy `drawWalls` and `drawTanks`
// so walls render under tanks but the new buildings (which include
// layer-0 markers like the spawn) sit on top of the map.
export function drawBuildings(ctx, camera, state) {
  const buildings = (state && state.buildings) || [];
  for (const b of buildings) drawBuilding(ctx, camera, b);
}
