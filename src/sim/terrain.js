import { makeNoise } from '../core/noise.js';
import { Rng } from '../core/rng.js';
import { isoSegments } from '../core/iso.js';
import { WORLD } from './config.js';

// Elevation in the map's own units, as printed beside survey marks.
export const elevOf = (h) => 140 + h * 620;

// Lowlands are kept gentle and anything above them rises steeply, so there are
// easy plains to farm and settle and real mountains to walk around.
const shape = (e) => 0.4 * e + 1.5 * Math.pow(Math.max(0, e - 0.02), 1.7);

// Terrain is derived entirely from the seed, so it is rebuilt on load rather than saved.
export function buildTerrain(seed) {
  const { W, H, CELL, PAD } = WORLD;
  const fbm = makeNoise(seed ^ 0x5bd1e995);
  const height = (x, y) => shape(fbm(x / 470 + 3.1, y / 470 - 1.7, 5));
  const river = makeRiver(new Rng(seed ^ 0x27d4eb2d), fbm, height);

  const gw = W / CELL;
  const gh = H / CELL;
  // 0 = land, 1 = water, 2 = water spanned by a bridge
  const water = new Uint8Array(gw * gh);
  rasterize(river, water, gw, gh, CELL);

  const wetAt = (x, y) => {
    const i = Math.floor(x / CELL);
    const j = Math.floor(y / CELL);
    if (i < 0 || j < 0 || i >= gw || j >= gh) return false;
    return water[j * gw + i] === 1;
  };

  // Elevation and grade (rise per 歩) sampled at cell centres, for cheap lookups while walking.
  const elev = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) elev[j * gw + i] = elevOf(height((i + 0.5) * CELL, (j + 0.5) * CELL));
  const grade = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const l = elev[j * gw + Math.max(0, i - 1)];
      const r = elev[j * gw + Math.min(gw - 1, i + 1)];
      const u = elev[Math.max(0, j - 1) * gw + i];
      const d = elev[Math.min(gh - 1, j + 1) * gw + i];
      grade[j * gw + i] = Math.hypot(r - l, d - u) / (2 * CELL);
    }
  }
  const elevAt = (x, y) => {
    const fx = Math.max(0, Math.min(gw - 1.001, x / CELL - 0.5));
    const fy = Math.max(0, Math.min(gh - 1.001, y / CELL - 0.5));
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const tx = fx - i;
    const ty = fy - j;
    const k = j * gw + i;
    const i1 = Math.min(gw - 1, i + 1);
    const k2 = Math.min(gh - 1, j + 1) * gw;
    return (elev[k] * (1 - tx) + elev[j * gw + i1] * tx) * (1 - ty) + (elev[k2 + i] * (1 - tx) + elev[k2 + i1] * tx) * ty;
  };
  const gradeAt = (x, y) => {
    const i = Math.max(0, Math.min(gw - 1, Math.floor(x / CELL)));
    const j = Math.max(0, Math.min(gh - 1, Math.floor(y / CELL)));
    return grade[j * gw + i];
  };

  return {
    height,
    river,
    water,
    gw,
    gh,
    wetAt,
    elev,
    grade,
    elevAt,
    gradeAt,
    contours: traceContours(height, -PAD, -PAD, W + PAD, H + PAD, 8),
    hachures: traceHachures(height, -PAD, -PAD, W + PAD, H + PAD),
    peaks: findPeaks(height, W, H),
  };
}

function makeRiver(rng, fbm, height) {
  const { W, H, PAD } = WORLD;
  const vertical = rng.chance(0.5);
  const base = vertical ? Math.PI / 2 : 0;
  // Preserve the headwaters of existing countries and continue the same course farther.
  let x = vertical ? WORLD.oldW * rng.range(0.3, 0.7) : -PAD;
  let y = vertical ? -PAD : WORLD.oldH * rng.range(0.3, 0.7);
  const off = rng.range(0, 200);
  let pts = [[x, y]];
  let heading = base;
  for (let i = 0; i < 800; i++) {
    let a = base + fbm(off + i * 0.03, off * 0.37, 3) * 2.6;
    // water leans downhill, so the river settles into valleys rather than climbing ridges
    const gx = height(x + 8, y) - height(x - 8, y);
    const gy = height(x, y + 8) - height(x, y - 8);
    const g = Math.hypot(gx, gy);
    if (g > 1e-6) {
      const w = Math.min(1.4, g * 40);
      a = Math.atan2(Math.sin(a) - (gy / g) * w, Math.cos(a) - (gx / g) * w);
    }
    let da = Math.atan2(Math.sin(a - base), Math.cos(a - base));
    a = base + Math.max(-1.1, Math.min(1.1, da));
    // a river bends, it does not kink: limit how sharply it can turn per step
    const turn = Math.atan2(Math.sin(a - heading), Math.cos(a - heading));
    heading += Math.max(-0.16, Math.min(0.16, turn));
    a = heading;
    x += Math.cos(a) * 12;
    y += Math.sin(a) * 12;
    pts.push([x, y]);
    if (x > W + PAD || y > H + PAD || x < -PAD - 20 || y < -PAD - 20) break;
  }
  for (let k = 0; k < 2; k++) pts = chaikin(pts);
  return { pts, width: rng.range(10, 13) };
}

function chaikin(pts) {
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function rasterize(river, water, gw, gh, cell) {
  const hw = river.width / 2;
  const p = river.pts;
  for (let k = 0; k < p.length - 1; k++) {
    const [ax, ay] = p[k];
    const [bx, by] = p[k + 1];
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - hw) / cell));
    const i1 = Math.min(gw - 1, Math.floor((Math.max(ax, bx) + hw) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by) - hw) / cell));
    const j1 = Math.min(gh - 1, Math.floor((Math.max(ay, by) + hw) / cell));
    const dx = bx - ax;
    const dy = by - ay;
    const L2 = dx * dx + dy * dy || 1;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const cx = (i + 0.5) * cell;
        const cy = (j + 0.5) * cell;
        let t = ((cx - ax) * dx + (cy - ay) * dy) / L2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = ax + dx * t - cx;
        const ey = ay + dy * t - cy;
        if (ex * ex + ey * ey <= hw * hw) water[j * gw + i] = 1;
      }
    }
  }
}

function traceContours(height, x0, y0, x1, y1, step) {
  const nx = Math.ceil((x1 - x0) / step) + 1;
  const ny = Math.ceil((y1 - y0) / step) + 1;
  const h = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = height(x0 + i * step, y0 + j * step);

  const minor = [];
  const major = [];
  let li = 0;
  for (let lv = -0.3; lv <= 1.1; lv += 0.04, li++) {
    isoSegments(h, nx, ny, lv, x0, y0, step, li % 5 === 0 ? major : minor);
  }
  return { minor, major };
}

// Hachures (ケバ): short strokes running downhill wherever the ground is steep,
// longer and closer where it is steeper. The old way of drawing a mountain.
function traceHachures(height, x0, y0, x1, y1) {
  const out = [];
  const step = 7;
  let n = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      n++;
      const jx = x + (((n * 7919) % 97) / 97 - 0.5) * step * 0.8;
      const jy = y + (((n * 104729) % 89) / 89 - 0.5) * step * 0.8;
      const gx = (elevOf(height(jx + 2, jy)) - elevOf(height(jx - 2, jy))) / 4;
      const gy = (elevOf(height(jx, jy + 2)) - elevOf(height(jx, jy - 2))) / 4;
      const g = Math.hypot(gx, gy);
      if (g < 2.6) continue;
      // thin out the gentler part of the steep band so density tracks steepness
      if (((n * 2654435761) >>> 0) / 4294967296 > (g - 2.2) / 2.5) continue;
      const len = Math.min(6.5, 1.6 + g * 0.7);
      out.push(jx, jy, jx - (gx / g) * len, jy - (gy / g) * len);
    }
  }
  return out;
}

// Survey marks on local summits, with elevations that are as meaningless as the names.
function findPeaks(height, W, H) {
  const step = 20;
  const cand = [];
  for (let y = 80; y < H - 80; y += step) {
    for (let x = 80; x < W - 80; x += step) {
      const v = height(x, y);
      if (v < 0.1) continue;
      let top = true;
      for (let dy = -3; dy <= 3 && top; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if ((dx || dy) && height(x + dx * step, y + dy * step) > v) {
            top = false;
            break;
          }
        }
      }
      if (top) cand.push({ x, y, v });
    }
  }
  cand.sort((a, b) => b.v - a.v);
  const out = [];
  for (const c of cand) {
    if (out.length >= 6) break;
    if (out.every((o) => Math.hypot(o.x - c.x, o.y - c.y) > 220)) {
      out.push({ x: c.x, y: c.y, label: (140 + c.v * 620).toFixed(1) });
    }
  }
  return out;
}
