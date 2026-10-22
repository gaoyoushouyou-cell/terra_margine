import { WORLD } from './config.js';

// Who holds which ground. Every town spreads out from its centre over a coarse grid, and the
// cost of each step grows with the slope and with crossing water, so borders follow ridges and
// rivers. Bigger towns start with a head start; nobody claims beyond their reach.
// Returns per-cell owner indices into `towns`, plus each town's area in square 歩.

const CELL = 16;

export function computeTerritory(world) {
  const gw = Math.ceil(WORLD.W / CELL);
  const gh = Math.ceil(WORLD.H / CELL);
  const n = gw * gh;
  const towns = world.settlements.filter((s) => s.founded && !s.ruined);
  const owner = new Int16Array(n).fill(-1);
  const best = new Float32Array(n).fill(Infinity);
  const area = new Float32Array(towns.length);
  if (!towns.length) return { gw, gh, cell: CELL, owner, towns, area };

  const cost = new Float32Array(n);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const x = (i + 0.5) * CELL;
      const y = (j + 0.5) * CELL;
      const wet = world.terrain.wetAt(x, y);
      cost[j * gw + i] = (1 + world.terrain.gradeAt(x, y) * 0.3) * (wet ? 3 : 1);
    }
  }

  const heap = new Heap();
  const limit = towns.map((s) => world.reachOf(s) * 1.15);
  towns.forEach((s, k) => {
    const i = Math.min(gw - 1, Math.max(0, Math.floor(s.x / CELL)));
    const j = Math.min(gh - 1, Math.max(0, Math.floor(s.y / CELL)));
    const c = -25 * Math.sqrt(Math.max(1, s.pop));
    const idx = j * gw + i;
    if (c < best[idx]) {
      best[idx] = c;
      owner[idx] = k;
      heap.push(c, idx);
    }
  });

  const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  while (heap.size) {
    const [c, idx] = heap.pop();
    if (c > best[idx]) continue;
    const k = owner[idx];
    const i = idx % gw;
    const j = (idx - i) / gw;
    for (const [di, dj, len] of dirs) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= gw || nj >= gh) continue;
      const nidx = nj * gw + ni;
      const nc = c + CELL * len * (cost[idx] + cost[nidx]) * 0.5;
      if (nc >= best[nidx] || nc > limit[k]) continue;
      best[nidx] = nc;
      owner[nidx] = k;
      heap.push(nc, nidx);
    }
  }
  for (let i = 0; i < n; i++) if (owner[i] >= 0) area[owner[i]] += CELL * CELL;
  return { gw, gh, cell: CELL, owner, towns, area };
}

class Heap {
  constructor() {
    this.k = [];
    this.v = [];
  }

  get size() {
    return this.k.length;
  }

  push(key, val) {
    const { k, v } = this;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }

  pop() {
    const { k, v } = this;
    const top = [k[0], v[0]];
    const lk = k.pop();
    const lv = v.pop();
    if (k.length) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= k.length) break;
        const r = l + 1;
        const c = r < k.length && k[r] < k[l] ? r : l;
        if (k[c] >= lk) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return top;
  }
}
