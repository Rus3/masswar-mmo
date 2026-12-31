// MassWar — camera (follows player, smooth lerp, clamped to world bounds)
//
// v0.6: clamp the camera so the world always fills the viewport. When
// the player is near a corner, the camera used to pan past the world
// edge and the player saw a half-screen of empty sand. With clamping:
//   - if the world is wider than the viewport, the camera stops at
//     the world edge (you can't scroll past the map)
//   - if the world is smaller than the viewport (e.g. tiny screen,
//     big zoom-out), the camera centers on the world
export class Camera {
  constructor() {
    this.x = 0; this.y = 0;
    this.viewW = 0; this.viewH = 0;
    this.targetX = 0; this.targetY = 0;
    this.shake = 0;
    // v0.6: world bounds in pixels. Set by the renderer once the
    // world size is known (or stays at 0 = no clamping).
    this.worldW = 0;
    this.worldH = 0;
  }
  resize(w, h) { this.viewW = w; this.viewH = h; }
  setWorldBounds(w, h) { this.worldW = w; this.worldH = h; }
  follow(x, y, vw, vh) {
    let tx = x - vw / 2;
    let ty = y - vh / 2;
    // v0.6: clamp the camera so the world fills the viewport. When
    // vw >= worldW the camera is pinned to (0, 0) and shakes inside
    // the world. When vw < worldW the camera follows but stops at
    // the edges so the world never falls off the side of the screen.
    //
    // v0.3.1-pre3: skip the clamp when the player is outside the
    // world (the OOB "desert" — the infinite-sand plane beyond
    // [0, worldW] x [0, worldH]). isWalkable lets the tank drive out
    // there (its footprint has no overlap with the hard-ground zone),
    // so without this guard the camera would pin to the world edge
    // and the tank would walk off-screen. The desert is unbounded,
    // so free-follow is the right behaviour there.
    if (this.worldW > 0) {
      if (vw <= this.worldW && x >= 0 && x <= this.worldW) {
        tx = Math.max(0, Math.min(this.worldW - vw, tx));
      } else if (vw > this.worldW) {
        // viewport bigger than the world — center the world
        tx = -(vw - this.worldW) / 2;
      }
    }
    if (this.worldH > 0) {
      if (vh <= this.worldH && y >= 0 && y <= this.worldH) {
        ty = Math.max(0, Math.min(this.worldH - vh, ty));
      } else if (vh > this.worldH) {
        ty = -(vh - this.worldH) / 2;
      }
    }
    this.targetX = tx;
    this.targetY = ty;
    const k = 0.3; // TZ v11 F5b: snappier follow (was 0.15 — camera lag ~23px at 210px/s)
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
