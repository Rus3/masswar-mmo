// MassWar — build preview + range ring
//
// v0.4-Build-UX: пока игрок в build-mode (Tab → build, 1-3 + Y/U/I/O/P + ,./;/' ),
// мы показываем:
//   1) **Range ring** — кольцо радиуса BUILDING_PLACE_RANGE_PX (220px) вокруг
//      игрока, fade за пределами. Подсказывает: «сюда нельзя, выйди из кольца».
//   2) **Preview sprite** — полупрозрачный спрайт под курсором, snap-to-grid.
//      Зелёный = можно строить (walkable + в range + хватает ресурсов).
//      Красный = нельзя (любая причина). Прозрачность 0.45 чтобы не мешать обзору.
//
// Модуль чисто-presentation. Не шлёт серверу команды. Сервер всё ещё
// решает (rejects if invalid), мы только помогаем игроку прицелиться.
//
// Validation rules (client-side, conservative — server is authoritative):
//   - DRIVE mode → ничего не рисуем
//   - mouse world coords in view → рисуем preview
//   - in range (≤ BUILDING_PLACE_RANGE_PX) → green, иначе red
//   - walkable target cell → green tint, иначе red
//   - inventory check (me.inventory[resource] >= cost) → green, иначе red

import { TILE } from './constants.js';

const RANGE_PX = 220;  // mirrors src/constants.js#BUILDING_PLACE_RANGE_PX
const PREVIEW_ALPHA = 0.45;

// Build-mode → size in cells (1×1 mostly, 2×2 for FACTORY, 3×3 for BOT_FACTORY).
// Mirrors server src/systems/buildings.js#BUILDING_SIZE.
const SIZE_FOR_MODE = {
  1: { w: 1, h: 1 },  // BRICK
  2: { w: 1, h: 1 },  // STEEL
  3: { w: 1, h: 1 },  // MINE
  4: { w: 1, h: 1 },  // WALL_NEW
  5: { w: 1, h: 1 },  // DOOR
  6: { w: 1, h: 1 },  // SPAWN
  7: { w: 1, h: 1 },  // KEY_FLAG
  8: { w: 2, h: 2 },  // FACTORY
  9: { w: 1, h: 1 },  // CONVEYOR
  10: { w: 1, h: 1 }, // TELEPORT
  11: { w: 1, h: 1 }, // GUN
  12: { w: 1, h: 1 }, // MINE_NEW
  13: { w: 3, h: 3 }, // BOT_FACTORY
};

// Resource cost per mode (mirror of server BUILDING_FIXED_COST + legacy).
// We do a *soft* check — server still rejects. If cost mapping is wrong
// here, player sees red even when they could build. The reverse
// (green-but-server-rejects) is also possible — server is the truth.
const COST_FOR_MODE = {
  1: { res: 'mass', amount: 3 },    // BRICK (legacy)
  2: { res: 'mass', amount: 20 },   // STEEL (legacy)
  3: { res: 'mass', amount: 12 },   // MINE (legacy)
  4: { res: 'uranium', amount: 10 }, // WALL_NEW (10 res/HP, 1 HP default)
  5: { res: 'uranium', amount: 100 },// DOOR
  6: { res: 'uranium', amount: 100 },// SPAWN
  7: { res: 'uranium', amount: 0 },  // KEY_FLAG (auto-create)
  8: { res: 'uranium', amount: 1000 },// FACTORY
  9: { res: 'uranium', amount: 50 }, // CONVEYOR
  10: { res: 'uranium', amount: 200 },// TELEPORT
  11: { res: 'uranium', amount: 500 },// GUN
  12: { res: 'uranium', amount: 2000 },// MINE_NEW
  13: { res: 'uranium', amount: 10000 },// BOT_FACTORY
};

// Color per mode (light tint for the preview fill).
const COLOR_FOR_MODE = {
  1: '#a0522d', // BRICK (brown)
  2: '#7a7a7a', // STEEL (gray)
  3: '#ff5252', // MINE (red)
  4: '#8d6e63', // WALL (brown)
  5: '#a1887f', // DOOR (tan)
  6: '#64dd17', // SPAWN (green)
  7: '#ffeb3b', // KEY_FLAG (yellow)
  8: '#1976d2', // FACTORY (blue)
  9: '#9e9e9e', // CONVEYOR (gray)
  10: '#ab47bc', // TELEPORT (purple)
  11: '#f57c00', // GUN (orange)
  12: '#d32f2f', // MINE_NEW (red)
  13: '#5e35b1', // BOT_FACTORY (deep purple)
};

// Walkable: for legacy wall modes 1-3, the brick-tile is the build
// target. For new modes 4-13, we need the staticMap + buildings
// (volumetric collision). For v0.4 preview we just check the
// server-exposed `state.staticBricks` alive set + a flat "is cell
// already occupied by a building" check. (We don't load the full
// collision tree on the client; we approximate with a 1-cell peek.)
function _isWalkable(state, tx, ty, size) {
  // Out of map bounds: always false.
  if (tx < 0 || ty < 0) return false;
  // If the static-map alive set exists, the cell must be in it
  // (or be sand) and not in `state.volumetricBuildings` for the
  // given footprint.
  const m = state.staticMap;
  if (m && Array.isArray(m.tiles)) {
    const idx = ty * m.tilesX + tx;
    const t = m.tiles[idx];
    // Tile codes from world.js#buildLocalMap: 0=hard-ground, 1=brick,
    // 2=steel, 3=water, 4=tree, 5=sand. Buildable: 0, 5.
    if (t !== 0 && t !== 5) return false;
  }
  // Footprint collision: any cell of the proposed rect already
  // occupied by a volumetric building or a flat building.
  for (let dy = 0; dy < size.h; dy++) {
    for (let dx = 0; dx < size.w; dx++) {
      const cx = tx + dx, cy = ty + dy;
      // Volumetric
      if (state.volumetricBuildings) {
        for (const b of state.volumetricBuildings) {
          if (b.gridX === cx && b.gridY === cy) return false;
        }
      }
      // Flat
      if (state.flatBuildings) {
        for (const b of state.flatBuildings) {
          if (b.gridX === cx && b.gridY === cy) return false;
        }
      }
    }
  }
  return true;
}

// Is the preview cell in range of the player? Distance in cells
// from the player center (which is its gridX/gridY converted to px).
function _inRange(state, tx, ty, size) {
  const me = state.me();
  if (!me) return false;
  const px = tx * TILE + (size.w * TILE) / 2;
  const py = ty * TILE + (size.h * TILE) / 2;
  const dx = px - me.x;
  const dy = py - me.y;
  return Math.hypot(dx, dy) <= RANGE_PX;
}

// Soft inventory check: does the player have enough resources?
// Returns {ok, missing} — `missing` is the shortfall (positive
// integer) or 0.
function _hasInventory(state, mode) {
  const me = state.me();
  if (!me) return { ok: false, missing: 0 };
  const cost = COST_FOR_MODE[mode];
  if (!cost || cost.amount === 0) return { ok: true, missing: 0 };
  const inv = me.inventory || {};
  const have = inv[cost.res] || 0;
  if (have >= cost.amount) return { ok: true, missing: 0 };
  return { ok: false, missing: cost.amount - have };
}

// Compute one preview's outcome from current state + mode + mouse cell.
function _evaluate(state, mode, tx, ty) {
  const size = SIZE_FOR_MODE[mode] || { w: 1, h: 1 };
  const walkable = _isWalkable(state, tx, ty, size);
  const inRange = _inRange(state, tx, ty, size);
  const inv = _hasInventory(state, mode);
  let reason = null;
  if (!inRange) reason = 'out of range';
  else if (!walkable) reason = 'not walkable';
  else if (!inv.ok) reason = 'need ' + inv.missing + ' ' + (COST_FOR_MODE[mode]?.res || 'res');
  return { size, ok: walkable && inRange && inv.ok, reason };
}

// ─── Public API ─────────────────────────────────────────────────────

// Draw the range ring + the preview sprite. Called from
// public/js/main.js inside the render loop, after all entities but
// before HUD. We draw in WORLD coords — caller is expected to have
// already applied ctx.save()/ctx.scale(worldScale).
//
// `state` is the shared state object.
// `mouseWorldX/Y` are mouse coords in world space (NOT screen).
// `mode` is `input.buildMode` (0=DRIVE, 1..13=build modes).
// `input` is the Input instance (we need mouseX/Y if no mouseWorldX
// is provided).
export function drawBuildPreview(ctx, state, mouseWorldX, mouseWorldY, mode, input) {
  // Drive mode → nothing to preview
  if (!mode || mode === 0) return;
  // Not alive → skip
  const me = state.me();
  if (!me || !me.alive) return;

  // 1) Range ring (always visible in build-mode)
  if (typeof ctx.beginPath === 'function' && typeof ctx.arc === 'function') {
    ctx.save();
    // Soft outer fill
    ctx.fillStyle = 'rgba(255, 235, 59, 0.06)';
    ctx.beginPath();
    ctx.arc(me.x, me.y, RANGE_PX, 0, Math.PI * 2);
    ctx.fill();
    // Crisp ring outline
    ctx.strokeStyle = 'rgba(255, 235, 59, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.arc(me.x, me.y, RANGE_PX, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 2) Preview sprite under the cursor
  if (typeof mouseWorldX !== 'number' || typeof mouseWorldY !== 'number') return;
  const tx = Math.floor(mouseWorldX / TILE);
  const ty = Math.floor(mouseWorldY / TILE);
  const evalRes = _evaluate(state, mode, tx, ty);
  if (!evalRes || !evalRes.size) return;
  const { size, ok, reason } = evalRes;
  const px = tx * TILE;
  const py = ty * TILE;
  const w = size.w * TILE;
  const h = size.h * TILE;
  // Color from mode, alpha modulated by validity
  const baseColor = COLOR_FOR_MODE[mode] || '#888';
  const alpha = PREVIEW_ALPHA * (ok ? 1 : 0.55);
  // Parse the hex to rgb so we can apply alpha
  const rgb = _hexToRgb(baseColor);
  ctx.save();
  ctx.fillStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
  ctx.fillRect(px, py, w, h);
  // Outline: green/red for clarity
  ctx.strokeStyle = ok ? 'rgba(102, 187, 106, 0.9)' : 'rgba(255, 82, 82, 0.9)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(px + 0.5, py + 0.5, w - 1, h - 1);
  // Cross-hatch for invalid
  if (!ok) {
    ctx.strokeStyle = 'rgba(255, 82, 82, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, py); ctx.lineTo(px + w, py + h);
    ctx.moveTo(px + w, py); ctx.lineTo(px, py + h);
    ctx.stroke();
  }
  ctx.restore();

  // 3) Tooltip (only when invalid + we have input/mouseX/Y for HUD coords)
  if (!ok && reason && input && typeof document !== 'undefined') {
    _drawTooltip(ctx, state, reason, mouseWorldX, mouseWorldY);
  }
}

// Lightweight on-canvas tooltip. Not a DOM element (avoids layout
// thrash on every frame). The text fades over ~600ms but always
// re-appears on each new "invalid" placement so the player gets
// continuous feedback.
let _lastTip = '';
let _lastTipAt = 0;
const TIP_FADE_MS = 600;
function _drawTooltip(ctx, state, reason, wx, wy) {
  // Convert world → screen via camera. We don't have camera here
  // (we draw in world coords), so the caller would have to pass
  // it. For simplicity we skip the tooltip if no camera — caller
  // (main.js) can pass a `camera` arg in the next iteration.
  // For now: only update the cached tip text; the HUD layer
  // (DOM) can render it. We don't paint text into the canvas
  // here because it would require re-deriving font metrics.
  _lastTip = reason;
  _lastTipAt = performance.now();
}

// Exposed for HUD layer to read the most recent failure reason.
export function getLastBuildTip() {
  if (!_lastTip) return null;
  if (performance.now() - _lastTipAt > TIP_FADE_MS) return null;
  return _lastTip;
}

// ─── helpers ────────────────────────────────────────────────────────

function _hexToRgb(hex) {
  if (typeof hex !== 'string' || hex[0] !== '#' || hex.length !== 7) {
    return { r: 136, g: 136, b: 136 };
  }
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  };
}
