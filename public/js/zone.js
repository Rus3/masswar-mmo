// MassWar — battle royale zone
export function drawZone(ctx, camera, state) {
  const z = state.zone;
  if (!z || !z.enabled) return;
  const sx = z.cx - camera.x, sy = z.cy - camera.y;
  if (sx + z.r < 0 || sy + z.r < 0 || sx - z.r > camera.viewW || sy - z.r > camera.viewH) {
    // even if out of view, draw warning edge
  }
  // danger zone overlay (outside the safe area)
  ctx.save();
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
  ctx.restore();
}
