// MassWar — client: Phase 8 worm renderer.
//
// Pure-presentation module. Reads the `worms[]` array from the
// snapshot and draws each worm as 4-5 stacked circles (head +
// 3 body segments) on the world canvas. The segment positions
// trail behind the head by interpolating against the lastDir
// vector that the server emits on every snapshot.
//
// Why segments (vs a single big circle): a "snake" silhouette
// reads as a worm at a glance, and the trail naturally orients
// itself to the direction of travel. Idle worms (lastDir.x=y=0)
// collapse to a stationary circle cluster — same shape, just
// no tail extension.
//
// v0.3.0-pre19: added a thin HP bar above the head. Worms are now
// hittable (WORM_HP = 500), so the bar tells the player how much
// damage they've done. Colour-coded: green ≥ 0.5, yellow ≥ 0.25,
// red < 0.25. At full HP only the dark frame shows (no fill — the
// green would be redundant with the brown body).

import { TILE, WORM_HP } from './constants.js';

const HEAD_FILL = '#7a4a1a';    // brown
const HEAD_RIM = '#3e2410';      // dark brown outline
const BODY_FILL = '#9c5e22';     // lighter brown for body
const EYE_FILL = '#ffeb3b';      // yellow eye
const SHADOW_FILL = 'rgba(0,0,0,0.35)';

// Draw all worms in the snapshot. `camera` is the standard
// {x, y, viewW, viewH} and `ctx` is the 2D canvas context.
// Worms are drawn AFTER tanks/buildings so they layer on top of
// the ground texture (their bobbing motion sells the predator feel).
export function drawWorms(ctx, camera, state) {
  const worms = state.worms;
  if (!worms || worms.length === 0) return;
  for (const w of worms) {
    drawOneWorm(ctx, camera, w);
  }
}

function drawOneWorm(ctx, camera, w) {
  // head center is the worm's pixel position; body trails backwards
  // by a fraction of the size per segment, in the direction OPPOSITE
  // to the server-emitted `lastDir` (we don't have lastDir in the
  // snapshot's wire shape, so default to a vertical "S-curve" tail).
  const sx = w.x - camera.x;
  const sy = w.y - camera.y;
  if (sx + 100 < 0 || sy + 100 < 0 || sx - 100 > camera.viewW || sy - 100 > camera.viewH) {
    return;  // off-screen, skip
  }
  // size is in cells; convert to px.
  const sizePx = (w.size || 4) * TILE;
  const headR = sizePx * 0.55;
  // body segments: 3 trailing circles of decreasing size, offset
  // south-west of the head by a fixed delta (the "default" tail).
  // The tail is purely visual — game state lives on the server.
  const segDeltas = [
    { dx:  0,        dy:  0,        r: headR },                          // head
    { dx: -headR*0.9, dy: headR*0.4, r: headR * 0.80 },
    { dx: -headR*1.4, dy: headR*0.9, r: headR * 0.62 },
    { dx: -headR*1.5, dy: headR*1.5, r: headR * 0.45 },
  ];
  // Shadow first (under the head only — segments don't need their
  // own shadow).
  ctx.fillStyle = SHADOW_FILL;
  ctx.beginPath();
  ctx.ellipse(sx, sy + headR * 0.7, headR * 1.1, headR * 0.4, 0, 0, Math.PI * 2);
  ctx.fill();
  // Body segments back-to-front (smallest first so head paints on top).
  for (let i = segDeltas.length - 1; i >= 0; i--) {
    const s = segDeltas[i];
    const px = sx + s.dx;
    const py = sy + s.dy;
    if (i === 0) {
      // Head: filled brown + dark rim.
      ctx.fillStyle = HEAD_FILL;
      ctx.beginPath();
      ctx.arc(px, py, s.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = HEAD_RIM;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // Eye: single yellow dot on the head's leading edge (we use
      // the +x side as the default "forward" since lastDir isn't
      // on the wire shape).
      ctx.fillStyle = EYE_FILL;
      ctx.beginPath();
      ctx.arc(px + s.r * 0.5, py - s.r * 0.2, s.r * 0.15, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Body segment: lighter brown, no rim.
      ctx.fillStyle = BODY_FILL;
      ctx.beginPath();
      ctx.arc(px, py, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Optional: tiny "cooldown" ring under the head when nextDropAt
  // is more than 30 s away (a "ready to drop" hint). We use the
  // ratio of (nextDropAt - now) / 300_000 to drive the ring's
  // stroke. Skip if no `now` is provided; for a visual hint we
  // assume the snapshot was just received so the timer is "fresh".
  if (typeof w.nextDropAt === 'number') {
    const now = Date.now();
    const remaining = Math.max(0, w.nextDropAt - now);
    const cdTotal = 5 * 60 * 1000;  // 5 min, mirror of WORM_DROP_COOLDOWN_MS
    if (remaining > 0 && remaining < cdTotal) {
      const start = -Math.PI / 2;
      const end = start + (1 - remaining / cdTotal) * Math.PI * 2;
      ctx.strokeStyle = 'rgba(255, 235, 59, 0.6)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, headR * 1.2, start, end);
      ctx.stroke();
    }
  }
  // v0.3.0-pre19: HP bar above the head. A bit wider than the head
  // (2.4× headR) so the bar reads at a glance. Background is a
  // semi-transparent black; the fill is colour-coded by ratio:
  //   green  (#66bb6a) ratio >= 0.5
  //   yellow (#fdd835) ratio >= 0.25
  //   red    (#ef5350) ratio <  0.25
  // At full HP (ratio === 1) we draw the frame only — the green
  // fill would just hide the brown head, so the player can tell a
  // fresh worm apart from a damaged one. The bar is drawn LAST so
  // it sits on top of the body / head / cooldown ring.
  const barW = headR * 2.4;
  const barH = 4;
  const barX = sx - barW / 2;
  const barY = sy - headR * 1.6;
  // Background frame.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.fillRect(barX, barY, barW, barH);
  // Fill. Server always emits `hp` (regular Number).
  const curHp = (typeof w.hp === 'number') ? w.hp : WORM_HP;
  const ratio = Math.max(0, Math.min(1, curHp / WORM_HP));
  if (ratio < 1) {
    let barColor;
    if (ratio >= 0.5) barColor = '#66bb6a';
    else if (ratio >= 0.25) barColor = '#fdd835';
    else barColor = '#ef5350';
    ctx.fillStyle = barColor;
    ctx.fillRect(barX, barY, barW * ratio, barH);
  }
}
