// MassWar — battle royale zone
export function drawZone(ctx, camera, state) {
  const z = state.zone;
  if (!z || !z.enabled) return;
  const sx = z.cx - camera.x, sy = z.cy - camera.y;
  if (sx + z.r < 0 || sy + z.r < 0 || sx - z.r > camera.viewW || sy - z.r > camera.viewH) {
    // even if out of view, draw warning edge
  }
  // Decide whether the local player is currently inside the safe circle.
  // When me is null (not yet joined / no local player) we fall back to the
  // old behaviour: always show the full danger overlay.
  const me = state.me();
  let inDanger = true;
  if (me) {
    const dx = me.x - z.cx, dy = me.y - z.cy;
    inDanger = (dx * dx + dy * dy) > z.r * z.r;
  }
  ctx.save();
  if (inDanger) {
    // Player is OUTSIDE the safe circle — full red overlay (taking damage).
    ctx.beginPath();
    ctx.rect(0, 0, camera.viewW, camera.viewH);
    ctx.arc(sx, sy, z.r, 0, Math.PI * 2, true);
    ctx.fillStyle = 'rgba(255, 60, 60, 0.18)';
    ctx.fill();
    // edge
    ctx.strokeStyle = 'rgba(255, 80, 80, 0.7)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(sx, sy, z.r, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // Player is INSIDE the safe circle — no overlay, just a dim reference
    // edge so the player can still see where the safe boundary lies.
    ctx.strokeStyle = 'rgba(255, 80, 80, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(sx, sy, z.r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
