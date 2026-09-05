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
    // v0.3.0-pre14: ammo-aware radius. Server sets b.radius by ammo
    // kind (green/blue=3, red=4, black=2). Fall back to 3 for
    // legacy/unknown. Per-tier color comes from b.color (set by
    // server from AMMO_BULLET_COLORS or owner.color).
    const r = (typeof b.radius === 'number' && b.radius > 0) ? b.radius : 3;
    const rInner = Math.max(1.5, r * 0.6);
    // Outer halo (ammo colour or warm stamina).
    ctx.fillStyle = lowStamina ? '#ff8800' : (b.color || '#fff');
    ctx.globalAlpha = fade;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    // Inner core — lighter shade for legibility. For red/blue/green
    // ammo we lighten via the colour name; for the warm stamina case
    // we use '#ffcc88'. For the default white case, white inner.
    let innerColor = '#fff';
    if (lowStamina) innerColor = '#ffcc88';
    else if (b.ammoType === 'red')   innerColor = '#ff8a80';
    else if (b.ammoType === 'blue')  innerColor = '#bbdefb';
    else if (b.ammoType === 'green') innerColor = '#c8e6c9';
    else if (b.ammoType === 'black') innerColor = '#bdbdbd';
    ctx.fillStyle = innerColor;
    ctx.beginPath();
    ctx.arc(sx, sy, rInner, 0, Math.PI * 2);
    ctx.fill();
  }
}
