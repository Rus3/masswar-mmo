// MassWar — render food / aid / powerups / coins / ammo pickups
// Phase 2: coin items are { type, denom, x, y } from the server snapshot.
// The renderer draws a filled circle of radius (denomSize/2) using the
// per-type colour. Picked-up coins never reach the renderer — the server
// filters them out in buildSnapshot().
//
// v0.3.1-pre3 GLOW (REQ-2026-09-06-01): ammo pickups are drawn as a
// 14×14 coloured square with a one-letter type badge (U/P/T) inside.
// Square (vs coin's circle) so the two item categories don't get
// visually confused at a glance — coins = money, ammo boxes = ammo.
// Colour matches RESOURCE_COLORS so the player learns "red box = red
// ammo" instantly. A subtle rotation gives the boxes a "container"
// feel rather than a flat disc.
import { RESOURCE_COLORS, COIN_DENOM_SIZES_PX } from './constants.js';

const POWERUP_COLORS = {
  speed: '#42a5f5',
  shield: '#26c6da',
  damage: '#ef5350',
  rapid: '#ab47bc',
};
const AMMO_BADGE = { uranium: 'U', plutonium: 'P', thorium: 'T' };

export function drawItems(ctx, camera, state) {
  const t = Date.now();
  for (const it of state.items) {
    // v0.6 "Interest management": partial-entity stub. A far
    // coin comes in as `{id, x, y, size: null, minimal: true}` —
    // no `type` / `denom` / `k` / `r`. The renderer can't draw
    // a coin without those, so skip until the coin comes back
    // into range.
    if (it.size == null) continue;
    const sx = it.x - camera.x, sy = it.y - camera.y;
    if (sx < -20 || sy < -20 || sx > camera.viewW + 20 || sy > camera.viewH + 20) continue;
    if (it.type === 'ammo') {
      // v0.3.1-pre3 GLOW: ammo box. 14×14 square, gentle rotation,
      // coloured by ammoType, one-letter badge inside. Drop shadow
      // gives it depth so it doesn't blend into the dark map.
      const sz = 14;
      const c = RESOURCE_COLORS[it.ammoType] || '#fff';
      const rot = (t * 0.0006 + it.id) % (Math.PI * 2);
      const pulse = 0.85 + 0.15 * Math.sin(t * 0.005 + it.id * 1.3);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(rot);
      ctx.globalAlpha = pulse;
      // Drop shadow.
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(-sz / 2 + 1, -sz / 2 + 2, sz, sz);
      // Box.
      ctx.fillStyle = c;
      ctx.fillRect(-sz / 2, -sz / 2, sz, sz);
      // Dark inner border so the box reads as a container.
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-sz / 2, -sz / 2, sz, sz);
      ctx.globalAlpha = 1;
      // Letter badge.
      ctx.fillStyle = '#000';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const letter = AMMO_BADGE[it.ammoType] || '?';
      ctx.fillText(letter, 0, 1);
      // Restore rotation so future draws aren't affected.
      ctx.restore();
      continue;
    }
    if (it.type && it.denom) {
      // Phase 2: coin. Denom → radius (1→2, 10→3, 100→4 px).
      const size = COIN_DENOM_SIZES_PX[it.denom] || 4;
      const r = size / 2;
      const c = RESOURCE_COLORS[it.type] || '#fff';
      const pulse = 0.85 + 0.15 * Math.sin(t * 0.006 + it.id);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      // Thin dark outline so coins are visible on the dark map background.
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    } else if (it.k === 'food') {
      const pulse = 0.85 + 0.15 * Math.sin(t * 0.005 + it.x);
      ctx.fillStyle = '#66bb6a';
      ctx.globalAlpha = pulse;
      ctx.beginPath();
      ctx.arc(sx, sy, it.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#2e7d32';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (it.k === 'aid') {
      ctx.fillStyle = '#ff5252';
      ctx.fillRect(sx - 6, sy - 2, 12, 4);
      ctx.fillRect(sx - 2, sy - 6, 4, 12);
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 0.5;
      ctx.strokeRect(sx - 6, sy - 2, 12, 4);
      ctx.strokeRect(sx - 2, sy - 6, 4, 12);
    } else if (it.k === 'powerup') {
      const c = POWERUP_COLORS[it.t] || '#fff';
      ctx.fillStyle = c;
      ctx.beginPath();
      const ang = t * 0.002 + it.id;
      for (let i = 0; i < 6; i++) {
        const a = ang + (i / 6) * Math.PI * 2;
        const x = sx + Math.cos(a) * 8;
        const y = sy + Math.sin(a) * 8;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(it.t[0].toUpperCase(), sx, sy + 3);
    }
  }
}
