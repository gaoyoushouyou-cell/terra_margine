// Marching squares over a scalar grid. Corners: tl=8, tr=4, br=2, bl=1. Edges: T, R, B, L.
const CASES = [
  null, [['L', 'B']], [['B', 'R']], [['L', 'R']], [['T', 'R']], [['L', 'T'], ['B', 'R']], [['T', 'B']], [['L', 'T']],
  [['L', 'T']], [['T', 'B']], [['T', 'R'], ['L', 'B']], [['T', 'R']], [['L', 'R']], [['B', 'R']], [['L', 'B']], null,
];

// Appends [x1, y1, x2, y2] segments of the iso-line at `lv` to `out`.
// Grid node (i, j) sits at (ox + i * step, oy + j * step).
export function isoSegments(h, nx, ny, lv, ox, oy, step, out) {
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = h[j * nx + i];
      const b = h[j * nx + i + 1];
      const c = h[(j + 1) * nx + i + 1];
      const d = h[(j + 1) * nx + i];
      const idx = (a > lv ? 8 : 0) | (b > lv ? 4 : 0) | (c > lv ? 2 : 0) | (d > lv ? 1 : 0);
      const segs = CASES[idx];
      if (!segs) continue;
      const X = ox + i * step;
      const Y = oy + j * step;
      for (const pair of segs) {
        for (const e of pair) {
          if (e === 'T') out.push(X + (step * (lv - a)) / (b - a), Y);
          else if (e === 'R') out.push(X + step, Y + (step * (lv - b)) / (c - b));
          else if (e === 'B') out.push(X + (step * (lv - d)) / (c - d), Y + step);
          else out.push(X, Y + (step * (lv - a)) / (d - a));
        }
      }
    }
  }
  return out;
}
