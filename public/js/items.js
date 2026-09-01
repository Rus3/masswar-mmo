// MassWar — render food / aid / powerups
const POWERUP_COLORS = {
  speed: '#42a5f5',
  shield: '#26c6da',
  damage: '#ef5350',
  rapid: '#ab47bc',
};

export function drawItems(ctx, camera, state) {
  const t = Date.now();
  for (const it of state.items) {
    const sx = it.x - camera.x, sy = it.y - camera.y;
    if (sx < -20 || sy < -20 || sx > camera.viewW + 20 || sy > camera.viewH + 20) continue;
    if (it.k === 'food') {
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
