// A scalar grid of ground wear. Walkers write into it and are drawn toward it,
// which is what makes paths, then roads, emerge on their own.
export class Field {
  constructor(w, h, cell) {
    this.w = w;
    this.h = h;
    this.cell = cell;
    this.v = new Float32Array(w * h);
  }

  sample(x, y) {
    const fx = x / this.cell - 0.5;
    const fy = y / this.cell - 0.5;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    if (ix < 0 || iy < 0 || ix >= this.w - 1 || iy >= this.h - 1) return 0;
    const tx = fx - ix;
    const ty = fy - iy;
    const v = this.v;
    const i = iy * this.w + ix;
    return (v[i] * (1 - tx) + v[i + 1] * tx) * (1 - ty) + (v[i + this.w] * (1 - tx) + v[i + this.w + 1] * tx) * ty;
  }

  deposit(x, y, amt) {
    const fx = x / this.cell - 0.5;
    const fy = y / this.cell - 0.5;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    if (ix < 0 || iy < 0 || ix >= this.w - 1 || iy >= this.h - 1) return;
    const tx = fx - ix;
    const ty = fy - iy;
    const v = this.v;
    const i = iy * this.w + ix;
    v[i] = Math.min(8, v[i] + amt * (1 - tx) * (1 - ty));
    v[i + 1] = Math.min(8, v[i + 1] + amt * tx * (1 - ty));
    v[i + this.w] = Math.min(8, v[i + this.w] + amt * (1 - tx) * ty);
    v[i + this.w + 1] = Math.min(8, v[i + this.w + 1] + amt * tx * ty);
  }

  decay(f) {
    const v = this.v;
    for (let i = 0; i < v.length; i++) v[i] *= f;
  }

  // Quantized to one byte per cell on a saturating curve: fine detail where paths are faint.
  encode() {
    const q = new Uint8Array(this.v.length);
    for (let i = 0; i < q.length; i++) q[i] = Math.round(255 * (1 - Math.exp(-this.v[i] / 2)));
    let s = '';
    for (let i = 0; i < q.length; i += 0x8000) s += String.fromCharCode.apply(null, q.subarray(i, i + 0x8000));
    return btoa(s);
  }

  decode(str, width = this.w) {
    const s = atob(str);
    const n = Math.min(s.length, this.v.length);
    for (let i = 0; i < n; i++) {
      const q = s.charCodeAt(i);
      const k = Math.floor(i / width) * this.w + i % width;
      this.v[k] = q >= 255 ? 8 : -2 * Math.log(1 - q / 255);
    }
  }
}
