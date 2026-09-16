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
//
// `me` is the local player object (state.me()). For doors, we check
// the player's `allowedDoorOwners` set: if the door is owned by `me`
// OR the door's owner is in `me.allowedDoorOwners` (i.e. me is
// currently standing on that owner's key_flag), the door is rendered
// in green with a bright green frame — visual feedback for "you can
// walk through this door". A passable door is still solid to bullets
// (server is authoritative); the visual is just an unlock indicator.
function drawBuilding(ctx, camera, b, me) {
  if (!b || b.destroyedAt) return;
  const sx = b.px - camera.x;
  const sy = b.py - camera.y;
  const sz = b.size * GRID;
  if (sx + sz < 0 || sy + sz < 0 || sx > camera.viewW || sy > camera.viewH) return;
  const color = b.color || BUILDING_COLORS[b.kind] || '#888';
  if (b.kind === 'wall') {
    // Dark gray rectangle with HP bar. Walls are NEVER passable (no
    // green tint) — only doors can be unlocked by the key_flag.
    // Phase 5 UX (snap 40): progressive damage cracks overlaid on top
    // of the fill. More cracks + darker fill as HP drops. Pure visual
    // cue — collision logic is unchanged.
    const hpRatio = buildingHpRatio(b);
    // Wall "blink" on hit — transient field set by event_fx.js when a
    // BUILDING_DAMAGE event lands. Brighten the wall for ~180ms so the
    // impact is visible on the wall itself (not just the spark at the
    // hit point). Linear decay back to base color.
    const hitAge = b.lastHitAt ? (performance.now() - b.lastHitAt) : Infinity;
    const blink = hitAge < 180 ? (1 - hitAge / 180) : 0;   // 0..1, 1 = just hit
    // v0.3.0-pre26: chromodynamics — system walls (corner-spawn
    // + central outposts) carry `b.systemWall === true` and a
    // `b.angle` (radians). They render in a saturated, bright
    // version of the corner's hue so the player can identify
    // the corner they belong to at a glance. We use the HSL
    // formula from angleToColor (kept in sync with the tank
    // renderer — see public/js/tank.js). For non-system walls
    // (player-built), keep the pre26 dark gray + damage lerp
    // path.
    const isSystem = b.systemWall === true;
    let fillR, fillG, fillB;
    if (isSystem && typeof b.angle === 'number') {
      // Convert radians → HSL hue. Use a brighter, more
      // saturated version (60% lightness) than the tank
      // renderer (55% lightness) so the wall stands out
      // as a map feature.
      let deg = (b.angle * 180 / Math.PI) % 360;
      if (deg < 0) deg += 360;
      // Parse hsl(deg, 90%, 60%) → rgb via a tiny inline
      // helper. The chromaticity matches the tank body
      // color but is 5% brighter for the "landmark" cue.
      const rgb = hslToRgb(deg / 360, 0.9, 0.6);
      fillR = rgb[0]; fillG = rgb[1]; fillB = rgb[2];
    } else {
      // Base fill: full HP = #3a3a3a (BUILDING_COLORS.wall). Darken with
      // damage (linear lerp toward #1a1a1a).
      const darken = (1 - hpRatio) * 0.55;
      const baseR = 0x3a, baseG = 0x3a, baseB = 0x3a;
      fillR = Math.max(0, Math.floor(baseR * (1 - darken)));
      fillG = Math.max(0, Math.floor(baseG * (1 - darken)));
      fillB = Math.max(0, Math.floor(baseB * (1 - darken)));
    }
    // Blink override: lerp fill toward yellow (#ffeb3b = 255,235,59)
    // proportional to `blink`. A value of 1 makes the wall fully yellow
    // for a single frame; 0.5 mixes halfway.
    const br = Math.min(255, Math.floor(fillR + (255 - fillR) * blink));
    const bg = Math.min(255, Math.floor(fillG + (235 - fillG) * blink));
    const bb = Math.min(255, Math.floor(fillB + (59 - fillB) * blink));
    ctx.fillStyle = b.color && b.color !== color ? b.color : `rgb(${br},${bg},${bb})`;
    ctx.fillRect(sx, sy, sz, sz);
    // v0.3.0-pre26: system walls get a bright frame (the
    // angle's hue at lower saturation) so the perimeter reads
    // as a "landmark" not just a brick. Player walls keep the
    // pre26 dark frame.
    if (isSystem) {
      let deg = (b.angle * 180 / Math.PI) % 360;
      if (deg < 0) deg += 360;
      const frameRgb = hslToRgb(deg / 360, 0.95, 0.4);
      ctx.strokeStyle = `rgb(${frameRgb[0]},${frameRgb[1]},${frameRgb[2]})`;
      ctx.lineWidth = 2;
    } else {
      ctx.strokeStyle = blink > 0.3 ? `rgba(255,235,59,${0.4 + blink * 0.6})` : '#1a1a1a';
      ctx.lineWidth = blink > 0.5 ? 2 : 1;
    }
    ctx.strokeRect(sx + 0.5, sy + 0.5, sz - 1, sz - 1);
    // v0.3.0-pre26: small system badge in the top-left corner
    // (a 4×4 px bright square in the wall's hue). Helps the
    // player spot system walls at a glance when zoomed out.
    // Only drawn for system walls.
    if (isSystem) {
      let deg = (b.angle * 180 / Math.PI) % 360;
      if (deg < 0) deg += 360;
      const badgeRgb = hslToRgb(deg / 360, 1.0, 0.7);
      ctx.fillStyle = `rgb(${badgeRgb[0]},${badgeRgb[1]},${badgeRgb[2]})`;
      ctx.fillRect(sx + 1, sy + 1, 4, 4);
    }
    // Damage cracks: 1..4 black lines drawn over the wall based on
    // (1 - hpRatio). Deterministic per (id, gridX, gridY) so they
    // don't shimmer between frames. Lines cover ≤ 75% damage; < 25%
    // shows 1 crack, > 50% adds a second, > 75% a third+fourth.
    if (hpRatio < 1) {
      const seed = ((b.id || 0) * 73 + b.gridX * 11 + b.gridY * 17) | 0;
      const r1 = ((seed * 1103515245 + 12345) >>> 0) / 0xFFFFFFFF;
      const r2 = ((seed * 22695477 + 1) >>> 0) / 0xFFFFFFFF;
      const r3 = ((seed * 1664525 + 1013904223) >>> 0) / 0xFFFFFFFF;
      const r4 = ((seed * 2147483647) >>> 0) / 0xFFFFFFFF;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (hpRatio < 0.95) {
        // small chip
        ctx.moveTo(sx + sz * 0.2, sy + sz * 0.15);
        ctx.lineTo(sx + sz * (0.2 + r1 * 0.2), sy + sz * (0.15 + r1 * 0.25));
      }
      if (hpRatio < 0.75) {
        // diagonal crack
        ctx.moveTo(sx + sz * 0.7, sy + sz * 0.1);
        ctx.lineTo(sx + sz * (0.7 - r2 * 0.3), sy + sz * (0.1 + r2 * 0.4));
      }
      if (hpRatio < 0.5) {
        // vertical fissure
        ctx.moveTo(sx + sz * (0.3 + r3 * 0.2), sy);
        ctx.lineTo(sx + sz * (0.3 + r3 * 0.2), sy + sz * 0.6);
      }
      if (hpRatio < 0.25) {
        // horizontal split
        ctx.moveTo(sx, sy + sz * (0.6 + r4 * 0.25));
        ctx.lineTo(sx + sz * 0.85, sy + sz * (0.6 + r4 * 0.25));
      }
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    drawHpBar(ctx, sx, sy + sz - 4, sz, 3, hpRatio, b);
  } else if (b.kind === 'door') {
    // Phase 5: brown by default; green when passable for the local
    // player (own door OR standing on the door-owner's key_flag).
    // v0.3.0-pre14: foreign doors get a SOLID red frame (#e53935) so
    // they read as "hostile, not passable for you" at a glance — even
    // at the pre14 0.5× zoom. Own / passable doors keep the existing
    // green frame; the body fill stays the default brown so the door
    // shape remains consistent.
    const passable = isDoorPassableForPlayer(b, me);
    const fillColor = passable ? '#66bb6a' : color;   // green when passable
    const frameColor = passable ? '#2e7d32' : '#e53935';  // green own / red foreign
    ctx.fillStyle = fillColor;
    ctx.fillRect(sx, sy, sz, sz);
    // Door "frame" — a darker inset to suggest a door panel; bright
    // green inset when passable for the local player, red otherwise.
    ctx.fillStyle = frameColor;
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
  } else if (b.kind === 'conveyor') {
    // 1×1 gray box with a direction arrow (N/S/E/W) inside. Arrow
    // colour comes from the building's color field; direction is
    // stored as `conveyorDirection` on the wire record (default N).
    const dir = b.conveyorDirection || 'N';
    ctx.fillStyle = 'rgba(158, 158, 158, 0.20)';
    ctx.fillRect(sx, sy, sz, sz);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(sx + 1, sy + 1, sz - 2, sz - 2);
    // Arrow body + head.
    const cx = sx + sz / 2, cy = sy + sz / 2;
    let dx = 0, dy = 0;
    if (dir === 'N') dy = -1;
    if (dir === 'S') dy = 1;
    if (dir === 'E') dx = 1;
    if (dir === 'W') dx = -1;
    const len = sz / 2 - 6;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - dx * len, cy - dy * len);
    ctx.lineTo(cx + dx * len, cy + dy * len);
    ctx.stroke();
    // Arrow head.
    const head = 6;
    ctx.beginPath();
    if (dx !== 0) {
      // horizontal arrow
      ctx.moveTo(cx + dx * len, cy);
      ctx.lineTo(cx + dx * (len - head), cy - head);
      ctx.lineTo(cx + dx * (len - head), cy + head);
    } else {
      // vertical arrow
      ctx.moveTo(cx, cy + dy * len);
      ctx.lineTo(cx - head, cy + dy * (len - head));
      ctx.lineTo(cx + head, cy + dy * (len - head));
    }
    ctx.closePath();
    ctx.fill();
  } else if (b.kind === 'teleport') {
    // 1×1 purple ring with two opposing arrowheads (entry/exit).
    const cx = sx + sz / 2, cy = sy + sz / 2;
    const r = sz / 2 - 4;
    ctx.fillStyle = 'rgba(126, 87, 194, 0.18)';
    ctx.fillRect(sx, sy, sz, sz);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    // Inner dot
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();
  } else if (b.kind === 'gun') {
    // 1×1 red crosshair. HP bar on top (BigInt-aware).
    const cx = sx + sz / 2, cy = sy + sz / 2;
    const r = sz / 2 - 3;
    ctx.fillStyle = 'rgba(239, 83, 80, 0.18)';
    ctx.fillRect(sx, sy, sz, sz);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(sx + 1, sy + 1, sz - 2, sz - 2);
    // Outer circle (crosshair ring)
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    // Crosshair lines
    ctx.beginPath();
    ctx.moveTo(sx + 4, cy); ctx.lineTo(sx + sz - 4, cy);
    ctx.moveTo(cx, sy + 4); ctx.lineTo(cx, sy + sz - 4);
    ctx.stroke();
    // Centre dot
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();
    drawHpBar(ctx, sx, sy - 4, sz, 3, buildingHpRatio(b), b);
  } else if (b.kind === 'mine') {
    // 2×2 orange pickaxe (a vertical handle + a perpendicular head).
    const cx = sx + sz / 2, cy = sy + sz / 2;
    ctx.fillStyle = 'rgba(255, 167, 38, 0.15)';
    ctx.fillRect(sx, sy, sz, sz);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(sx + 1, sy + 1, sz - 2, sz - 2);
    // Handle (vertical)
    ctx.strokeStyle = '#5d4037';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx, sy + sz - 6);
    ctx.lineTo(cx, cy - 2);
    ctx.stroke();
    // Pickaxe head (horizontal, at the top of the handle)
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx - sz * 0.25, cy - 4);
    ctx.lineTo(cx + sz * 0.25, cy - 4);
    ctx.stroke();
    // Tips
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx - sz * 0.25, cy - 4);
    ctx.lineTo(cx - sz * 0.25 - 4, cy - 4 - 4);
    ctx.lineTo(cx - sz * 0.25 - 4, cy - 4);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx + sz * 0.25, cy - 4);
    ctx.lineTo(cx + sz * 0.25 + 4, cy - 4 - 4);
    ctx.lineTo(cx + sz * 0.25 + 4, cy - 4);
    ctx.closePath();
    ctx.fill();
    drawHpBar(ctx, sx, sy - 4, sz, 3, buildingHpRatio(b), b);
  } else if (b.kind === 'bot_factory') {
    // 3×3 teal gear + small bot icon. Indestructible in 4b (no HP bar).
    const cx = sx + sz / 2, cy = sy + sz / 2;
    const r = sz / 2 - 4;
    ctx.fillStyle = 'rgba(38, 166, 154, 0.15)';
    ctx.fillRect(sx, sy, sz, sz);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(sx + 1, sy + 1, sz - 2, sz - 2);
    // Big gear
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    // Spokes
    ctx.strokeStyle = '#00695c';
    ctx.lineWidth = 3;
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 4, cy + Math.sin(a) * 4);
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }
    // Inner hub (a tiny "bot" — small white square with a turret line)
    ctx.fillStyle = '#fff';
    ctx.fillRect(cx - 6, cy - 6, 12, 12);
    ctx.strokeStyle = '#00695c';
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - 6, cy - 6, 12, 12);
    // Turret line
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + 6, cy);
    ctx.stroke();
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

// True iff the local player `me` can pass through this `door`. Mirrors
// the server-side `isDoorPassable` in src/systems/doors.js — used only
// for the green-frame visual indicator. Server is still authoritative
// for actual passability; bullets always stop at doors regardless of
// the green tint.
function isDoorPassableForPlayer(door, me) {
  if (!door || !me) return false;
  if (door.destroyedAt) return true;
  if (door.kind !== 'door') return true;
  if (door.owner === me.id) return true;
  if (!me.allowedDoorOwners) return false;
  // allowedDoorOwners arrives as an array (Set serialised over JSON).
  return me.allowedDoorOwners.includes(door.owner);
}

// Public entry point: draw all buildings in the snapshot. Called from
// `public/js/render.js` between the legacy `drawWalls` and `drawTanks`
// so walls render under tanks but the new buildings (which include
// layer-0 markers like the spawn) sit on top of the map.
//
// v0.3.0-pre22: iterate the new layer-split arrays in addition to
// the legacy `state.buildings`. The legacy field is the union of
// the two new arrays, so iterating it would also work, but using
// the layer arrays keeps the L2 / L3 separation explicit. Each
// drawBuilding call already handles the kind-specific shape, so
// the order (flat first, volumetric on top) matches the pre22
// z-order: flat markers (spawn/key_flag/conveyor/teleport) are
// drawn on the ground; volumetric obstacles (wall/door/gun/mine/
// bot_factory/factory) sit on top.
export function drawBuildings(ctx, camera, state) {
  const me = state && state.me ? state.me() : null;
  // v0.3.0-pre22: track which L3 building the mouse is currently
  // hovering so the R hotkey can send an `OP.REPAIR` for it. The
  // hover state is computed against the camera/world coord of the
  // mouse (in screen space, the renderer writes it to
  // `state.lastMouseX/Y` or we read from the Input module). The
  // simpler approach: just clear the hover on every frame; main.js
  // writes the current hover id from its input loop. We do the
  // simple thing here — just expose `state.hoveredRepairBuildingId`
  // to the renderer and let the input loop populate it.
  const flats = (state && state.flatBuildings) || [];
  const vols = (state && state.volumetricBuildings) || [];
  // L2 first (markers on the ground), L3 on top (volumetric).
  // v0.6 "Interest management": partial-entity stubs (size: null)
  // are skipped — they have no `kind`, `hp`, `px` / `py` and the
  // drawBuilding call would crash.
  for (const b of flats) if (b.size != null) drawBuilding(ctx, camera, b, me);
  for (const b of vols)  if (b.size != null) drawBuilding(ctx, camera, b, me);
  // Also iterate the legacy `state.buildings` for any record that
  // didn't make it into one of the new arrays (defensive — the
  // server should keep all three in sync). Skip duplicates by
  // tracking ids.
  const seen = new Set();
  for (const b of flats) seen.add(b.id);
  for (const b of vols) seen.add(b.id);
  const legacy = (state && state.buildings) || [];
  for (const b of legacy) {
    if (b.size == null) continue;   // v0.6 partial-entity stub
    if (seen.has(b.id)) continue;
    drawBuilding(ctx, camera, b, me);
  }
}

// v0.3.0-pre26: HSL → RGB conversion. Used by the system-wall
// renderer to produce a saturated, bright color from the wall's
// `b.angle` (radians). `h` ∈ [0, 1), `s` ∈ [0, 1], `l` ∈ [0, 1].
// Returns [r, g, b] each in [0, 255] rounded to the nearest
// integer.
export function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const r = hue2rgb(p, q, h + 1 / 3);
  const g = hue2rgb(p, q, h);
  const b = hue2rgb(p, q, h - 1 / 3);
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}
function hue2rgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

