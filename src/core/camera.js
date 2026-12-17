// Looking only: zoom and pan over the sheet. Targets are eased toward so motion feels weighted.
export class Camera {
  constructor(W, H) {
    this.W = W;
    this.H = H;
    this.x = this.tx = W / 2;
    this.y = this.ty = H / 2;
    this.z = this.tz = 1;
    this.fitZ = 1;
    this.view = { x: 0, y: 0, w: 1, h: 1 };
    this.inited = false;
    this.moving = false;
  }

  setView(v) {
    const rel = this.tz / this.fitZ;
    this.view = v;
    // on tall, narrow screens the whole sheet would be a thin strip; start closer and let people pan
    this.sheetZ = Math.min(v.w / this.W, v.h / this.H) * 0.95;
    this.fitZ = Math.max(this.sheetZ, (v.h / this.H) * 0.55);
    this.z = this.tz = Math.max(this.sheetZ, this.fitZ * (this.inited ? rel : 1));
    this.inited = true;
    this.clamp();
    this.x = this.tx;
    this.y = this.ty;
  }

  get cx() {
    return this.view.x + this.view.w / 2;
  }

  get cy() {
    return this.view.y + this.view.h / 2;
  }

  toScreen(x, y) {
    return [this.cx + (x - this.x) * this.z, this.cy + (y - this.y) * this.z];
  }

  zoomAt(sx, sy, factor) {
    const wx = this.tx + (sx - this.cx) / this.tz;
    const wy = this.ty + (sy - this.cy) / this.tz;
    this.tz = Math.max(this.sheetZ, Math.min(this.fitZ * 11, this.tz * factor));
    this.tx = wx - (sx - this.cx) / this.tz;
    this.ty = wy - (sy - this.cy) / this.tz;
    this.clamp();
  }

  pan(dx, dy) {
    this.tx -= dx / this.z;
    this.ty -= dy / this.z;
    this.clamp();
    this.x = this.tx;
    this.y = this.ty;
  }

  // Glide to a point, closing in to at least `zoom` times the whole-sheet view.
  focus(x, y, zoom = 1.8) {
    this.tz = Math.max(this.tz, this.fitZ * zoom);
    this.tx = x;
    this.ty = y;
    this.clamp();
  }

  reset() {
    this.tx = this.W / 2;
    this.ty = this.H / 2;
    this.tz = this.sheetZ ?? this.fitZ;
  }

  clamp() {
    const hw = this.view.w / 2 / this.tz;
    const hh = this.view.h / 2 / this.tz;
    const slack = 60;
    this.tx = hw * 2 >= this.W + slack * 2 ? this.W / 2 : Math.max(hw - slack, Math.min(this.W - hw + slack, this.tx));
    this.ty = hh * 2 >= this.H + slack * 2 ? this.H / 2 : Math.max(hh - slack, Math.min(this.H - hh + slack, this.ty));
  }

  update(dt) {
    const k = 1 - Math.exp(-dt * 9);
    const dz = this.tz - this.z;
    const dx = this.tx - this.x;
    const dy = this.ty - this.y;
    this.moving = Math.abs(dz) / this.z > 0.0004 || Math.abs(dx * this.z) > 0.05 || Math.abs(dy * this.z) > 0.05;
    if (!this.moving) {
      this.z = this.tz;
      this.x = this.tx;
      this.y = this.ty;
      return;
    }
    this.z += dz * k;
    this.x += dx * k;
    this.y += dy * k;
  }

  apply(ctx, dpr) {
    const z = this.z;
    ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * (this.cx - this.x * z), dpr * (this.cy - this.y * z));
  }
}
