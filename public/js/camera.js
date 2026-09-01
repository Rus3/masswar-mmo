// MassWar — camera (follows player, smooth lerp)
export class Camera {
  constructor() {
    this.x = 0; this.y = 0;
    this.viewW = 0; this.viewH = 0;
    this.targetX = 0; this.targetY = 0;
    this.shake = 0;
  }
  resize(w, h) { this.viewW = w; this.viewH = h; }
  follow(x, y, vw, vh) {
    this.targetX = x - vw / 2;
    this.targetY = y - vh / 2;
    const k = 0.15;
    this.x += (this.targetX - this.x) * k;
    this.y += (this.targetY - this.y) * k;
    if (this.shake > 0.01) {
      this.x += (Math.random() - 0.5) * this.shake;
      this.y += (Math.random() - 0.5) * this.shake;
      this.shake *= 0.85;
    } else {
      this.shake = 0;
    }
  }
  worldToScreen(wx, wy) {
    return { x: wx - this.x, y: wy - this.y };
  }
  inView(wx, wy, pad = 100) {
    return wx > this.x - pad && wx < this.x + this.viewW + pad &&
           wy > this.y - pad && wy < this.y + this.viewH + pad;
  }
}
