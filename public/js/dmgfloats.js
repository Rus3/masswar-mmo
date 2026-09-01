// MassWar — floating damage numbers (v1)
//
// Public API:
//   spawnDmgFloat(x, y, text, color, opts?)  — add a floating number at (x,y)
//   drawDmgFloats(ctx, camera, dt)           — advance + draw all live floats
//
// World coords only — camera.x/y handled inside draw (same pattern as
// drawWorld / drawWalls). Pooled: when a float dies its object is moved to
// _pool and reused for the next spawn — no GC pressure in hit spam.
// Total live cap: MAX_DMG_FLOATS (oldest evicted when full).
//
// A float:
//   kind  : 'dmg'  (placeholder for future: 'crit', 'heal', etc.)
//   x, y  : world position
//   text  : pre-stringified damage value (e.g. "42")
//   color : fill color
//   life  : total lifetime in seconds
//   age   : seconds since spawn
//   rise  : total upward distance in world pixels over life
//   size  : font size in pixels (screen-space; camera-scaled text would
//           over-react on zoom — the game has no zoom, plain px is fine)
//   jitterX: tiny initial horizontal offset (px) to keep near-simultaneous
//            hits from stacking into an unreadable blob.

const MAX_DMG_FLOATS = 80;
const _live = [];
const _pool = [];

function acquire() {
  return _pool.length > 0 ? _pool.pop() : {};
}
function release(f) {
  if (_pool.length < 200) _pool.push(f);
}
function evictOldest() {
  while (_live.length > MAX_DMG_FLOATS) {
    release(_live.shift());
  }
}

// ─── Spawn ────────────────────────────────────────────────────────────
// opts: { life, rise, size, jitterX }
export function spawnDmgFloat(x, y, text, color, opts = {}) {
  const life = opts.life != null ? opts.life : 0.7;
  const rise = opts.rise != null ? opts.rise : 60;
  const size = opts.size != null ? opts.size : 16;
  const f = acquire();
  f.kind = 'dmg';
  f.x = x;
  f.y = y;
  f.text = text;
  f.color = color || '#cccccc';
  f.life = life;
  f.age = 0;
  f.rise = rise;
  f.size = size;
  f.jitterX = opts.jitterX != null ? opts.jitterX : (Math.random() - 0.5) * 8;
  _live.push(f);
  evictOldest();
}

// ─── Draw + advance ──────────────────────────────────────────────────
// Iterates live list in reverse so we can splice dead floats in place.
// Uses camera.x/y to project world → screen (mirrors drawWorld / drawWalls).
// Alpha follows an ease-out curve:  a = (1 - t)^2
//   so the number holds visibility early, then fades quickly near the end.
export function drawDmgFloats(ctx, camera, dt) {
  for (let i = _live.length - 1; i >= 0; i--) {
    const f = _live[i];
    f.age += dt;
    if (f.age >= f.life) {
      release(f);
      _live.splice(i, 1);
      continue;
    }
    const t = f.age / f.life;            // 0..1
    // Position: rise upward in world coords; small lateral drift for
    // readability of clustered hits. screen X = (world X + jitter drift).
    const worldX = f.x + f.jitterX;
    const worldY = f.y - f.rise * t;
    const sx = worldX - camera.x;
    const sy = worldY - camera.y;
    // Skip if well off-screen (cheap AABB reject — no per-float
    // measurement needed since text width is bounded).
    if (sx < -64 || sy < -32 || sx > camera.viewW + 64 || sy > camera.viewH + 32) {
      continue;
    }
    const a = (1 - t) * (1 - t);          // ease-out alpha
    ctx.globalAlpha = a;
    ctx.fillStyle = f.color;
    ctx.font = `bold ${f.size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Subtle dark drop-shadow for legibility on any background.
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 4;
    ctx.fillText(f.text, sx, sy);
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  // Reset font to a sensible default to avoid leaking our bold face
  // into other renderers that read ctx.font later.
  ctx.font = '10px system-ui, sans-serif';
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}
