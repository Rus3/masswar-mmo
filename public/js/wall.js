// MassWar — render player-built walls and mines
import { getMap } from './world.js';

const TILE = 32;

export function drawWalls(ctx, camera, state) {
  for (const w of state.walls) {
    // v0.6 "Interest management": partial-entity stub. A far wall
    // comes in as `{id, x, y, size: null, minimal: true}` — no
    // `type` or `hp`. The renderer can't draw a wall without
    // those. Skip; the next full snapshot re-fills the fields.
    if (w.size == null) continue;
    if (w.type === 2) continue; // mine drawn elsewhere
    const sx = w.x - camera.x, sy = w.y - camera.y;
    if (sx + TILE < 0 || sy + TILE < 0 || sx > camera.viewW || sy > camera.viewH) continue;
    if (w.type === 0) {
      // brick
      const ratio = w.hp / w.maxHp;
      ctx.fillStyle = ratio > 0.5 ? '#a0522d' : '#8b4513';
      ctx.fillRect(sx, sy, TILE, TILE);
      ctx.strokeStyle = '#6b3a1f';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, sy + TILE/2); ctx.lineTo(sx + TILE, sy + TILE/2);
      ctx.moveTo(sx + TILE/2, sy); ctx.lineTo(sx + TILE/2, sy + TILE/2);
      ctx.stroke();
      // damage cracks
      if (ratio < 1) {
        ctx.strokeStyle = '#000';
        ctx.beginPath();
        ctx.moveTo(sx + 4, sy + 4); ctx.lineTo(sx + 10, sy + 12);
        ctx.moveTo(sx + 18, sy + 22); ctx.lineTo(sx + 28, sy + 28);
        ctx.stroke();
      }
    } else if (w.type === 1) {
      // steel
      ctx.fillStyle = '#5a5a5a';
      ctx.fillRect(sx, sy, TILE, TILE);
      ctx.fillStyle = '#7a7a7a';
      ctx.fillRect(sx + 2, sy + 2, TILE - 4, TILE - 4);
      ctx.strokeStyle = '#888';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx + 4, sy + 4); ctx.lineTo(sx + TILE - 4, sy + TILE - 4);
      ctx.moveTo(sx + TILE - 4, sy + 4); ctx.lineTo(sx + 4, sy + TILE - 4);
      ctx.stroke();
    }
  }
}

export function drawMines(ctx, camera, state) {
  const t = Date.now();
  for (const w of state.walls) {
    // v0.6 "Interest management": partial-entity stub. A far
    // mine also has no `type`, so the `w.type !== 2` check below
    // would misfire. Skip the stub outright.
    if (w.size == null) continue;
    if (w.type !== 2) continue;
    const sx = w.x - camera.x + TILE/2, sy = w.y - camera.y + TILE/2;
    if (sx < -20 || sy < -20 || sx > camera.viewW + 20 || sy > camera.viewH + 20) continue;
    // mine: pulsing red ball
    const pulse = 0.6 + 0.4 * Math.sin(t * 0.01 + w.x);
    ctx.fillStyle = `rgba(255, 82, 82, ${pulse})`;
    ctx.beginPath();
    ctx.arc(sx, sy, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b71c1c';
    ctx.beginPath();
    ctx.arc(sx, sy, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}
