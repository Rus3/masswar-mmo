// MassWar — render bullets
export function drawBullets(ctx, camera, state) {
  for (const b of state.bullets) {
    const sx = b.x - camera.x, sy = b.y - camera.y;
    if (sx < -10 || sy < -10 || sx > camera.viewW + 10 || sy > camera.viewH + 10) continue;
    // trail
    ctx.fillStyle = b.color || '#fff';
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.arc(sx, sy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}
