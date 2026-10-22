import { Rng } from './rng.js';

// Seeded 2D value noise with fractal sum. Output is roughly in [-0.6, 0.6].
export function makeNoise(seed) {
  const rng = new Rng(seed);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  const perm = new Uint16Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const val = new Float32Array(256);
  for (let i = 0; i < 256; i++) val[i] = rng.next() * 2 - 1;

  const fade = (t) => t * t * (3 - 2 * t);

  function value(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const u = fade(x - xi);
    const v = fade(y - yi);
    const X = xi & 255;
    const Y = yi & 255;
    const v00 = val[perm[X + perm[Y]]];
    const v10 = val[perm[X + 1 + perm[Y]]];
    const v01 = val[perm[X + perm[Y + 1]]];
    const v11 = val[perm[X + 1 + perm[Y + 1]]];
    return (v00 * (1 - u) + v10 * u) * (1 - v) + (v01 * (1 - u) + v11 * u) * v;
  }

  return function fbm(x, y, octaves = 4) {
    let amp = 0.5;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * value(x * freq + o * 17.3, y * freq - o * 9.1);
      norm += amp;
      amp *= 0.5;
      freq *= 2.03;
    }
    return sum / norm;
  };
}
