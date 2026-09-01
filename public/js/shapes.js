// MassWar — diep.io-shape renderer (v1)
//
// Renders 5 server-driven shape kinds. Server is authoritative for all
// state (position, angle, HP, AI) — the client only draws what the snapshot
// gives it. Each shape's `k` field is the dispatcher key.
//
// Public API:
//   drawShapes(ctx, camera, state, now)  — render all shape items

const SHAPE_COLORS = {
  square:   { fill: '#bdbdbd', stroke: '#888' },
  triangle: { fill: '#fc6',   stroke: '#c80' },
  crasher:  { fill: '#f44',   stroke: '#800' },
  pentagon: { fill: '#fbb',   stroke: '#c33' },
  alpha:    { fill: '#c33',   stroke: '#fff' },
  green:    { fill: '#00ff00', stroke: '#00aa00' },
};

export function drawShapes(ctx, camera, state, now) {
  const items = state.items;
  if (!items) return;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const k = it.k;
    if (k !== 'square' && k !== 'triangle' && k !== 'crasher' && k !== 'pentagon' && k !== 'alpha' && k !== 'green') continue;
    const sx = it.x - camera.x;
    const sy = it.y - camera.y;
    // Cheap AABB reject (camera viewport + small pad).
    if (sx < -40 || sy < -40 || sx > camera.viewW + 40 || sy > camera.viewH + 40) continue;
    if (k === 'square') {
      _drawSquare(ctx, sx, sy, it.r, now, it);
    } else if (k === 'triangle') {
      _drawTriangle(ctx, sx, sy, it.r, 0, SHAPE_COLORS.triangle, now);
    } else if (k === 'crasher') {
      // Slight pulsing to telegraph aggression.
      const pulse = it.r + Math.sin(now / 200) * 0.6;
      _drawTriangle(ctx, sx, sy, pulse, it.a || 0, SHAPE_COLORS.crasher, now);
    } else if (k === 'pentagon') {
      _drawPoly(ctx, sx, sy, it.r, 5, -Math.PI / 2, 1.5, SHAPE_COLORS.pentagon, now);
    } else if (k === 'alpha') {
      _drawPoly(ctx, sx, sy, it.r, 5, -Math.PI / 2, 2.5, SHAPE_COLORS.alpha, now);
      // HP bar above alpha (only when damaged)
      const maxHp = state._alphaMaxHp || 200;
      const ratio = Math.max(0, Math.min(1, (it.hp || 0) / maxHp));
      if (ratio < 0.999) {
        const w = it.r * 2;
        const h = 4;
        const bx = sx - w / 2;
        const by = sy - it.r - 10;
        ctx.fillStyle = '#000';
        ctx.fillRect(bx - 1, by - 1, w + 2, h + 2);
        ctx.fillStyle = '#444';
        ctx.fillRect(bx, by, w, h);
        // Green→red gradient by HP ratio
        const r = Math.round(255 * (1 - ratio));
        const g = Math.round(200 * ratio);
        ctx.fillStyle = `rgb(${r},${g},40)`;
        ctx.fillRect(bx, by, w * ratio, h);
      }
    } else if (k === 'green') {
      // Pulsing radial glow + 5-sided pentagon body so the rare pickup
      // is visually obvious.
      const pulse = 0.5 + 0.5 * Math.sin(now / 200);
      const glowR = it.r * (1.6 + 0.4 * pulse);
      const grad = ctx.createRadialGradient(sx, sy, it.r * 0.3, sx, sy, glowR);
      grad.addColorStop(0, `rgba(0, 255, 0, ${0.35 + 0.25 * pulse})`);
      grad.addColorStop(1, 'rgba(0, 255, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(sx, sy, glowR, 0, Math.PI * 2);
      ctx.fill();
      _drawPoly(ctx, sx, sy, it.r, 5, -Math.PI / 2, 2.0, SHAPE_COLORS.green, now);
    }
  }
  // Reset ctx to safe defaults after we used translate/rotate
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
}

function _drawSquare(ctx, sx, sy, r, now, it) {
  const c = SHAPE_COLORS.square;
  const sz = r * 2;
  ctx.fillStyle = c.fill;
  ctx.fillRect(sx - r, sy - r, sz, sz);
  ctx.strokeStyle = c.stroke;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(sx - r, sy - r, sz, sz);
}

// Equilateral triangle, apex up (default), rotatable. r is the bounding radius.
function _drawTriangle(ctx, sx, sy, r, angle, c, now) {
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(angle);
  const h = r;              // height from center to apex
  const wHalf = r * 0.866;  // half-width at base (cos 30°)
  ctx.beginPath();
  ctx.moveTo(0, -h);
  ctx.lineTo(-wHalf, h * 0.5);
  ctx.lineTo(wHalf, h * 0.5);
  ctx.closePath();
  ctx.fillStyle = c.fill;
  ctx.fill();
  ctx.strokeStyle = c.stroke;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

// Regular polygon (n-gon), apex pointing up (first vertex at -PI/2).
function _drawPoly(ctx, sx, sy, r, n, startAngle, lineW, c, now) {
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = startAngle + (i / n) * Math.PI * 2;
    const x = sx + Math.cos(a) * r;
    const y = sy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = c.fill;
  ctx.fill();
  ctx.strokeStyle = c.stroke;
  ctx.lineWidth = lineW;
  ctx.stroke();
}
