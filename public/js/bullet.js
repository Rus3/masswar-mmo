// MassWar — render bullets
export function drawBullets(ctx, camera, state) {
  for (const b of state.bullets) {
    const sx = b.x - camera.x, sy = b.y - camera.y;
    if (sx < -10 || sy < -10 || sx > camera.viewW + 10 || sy > camera.viewH + 10) continue;
    // stamina-based fade: bullet on its last hit glows warm
    const hasHp = (b.hp !== undefined && b.maxHp !== undefined && b.maxHp > 0);
    const ratio = hasHp ? (b.hp / b.maxHp) : 1;
    const fade = hasHp ? Math.max(0.3, ratio) : 0.5;
    const lowStamina = hasHp && ratio < 0.5;
    // trail
    ctx.fillStyle = lowStamina ? '#ff8800' : (b.color || '#fff');
    ctx.globalAlpha = fade;
    ctx.beginPath();
    ctx.arc(sx, sy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = lowStamina ? '#ffcc88' : '#fff';
    ctx.beginPath();
    ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}
