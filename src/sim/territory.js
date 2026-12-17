import { WORLD, SIM } from './config.js';

// Who holds which ground. Ground, once held, stays held: each cell remembers its owner and how
// firmly it is held (hold, 0..1). Every few seconds each town's pressure is spread out from its
// centre and from its 見張り台 and 関所 over a coarse grid; the cost of each step grows with the
// slope and with crossing water, so borders follow ridges and rivers.
//
//   unclaimed ground goes to whoever presses on it hardest
//   held ground changes hands only when a neighbour that is not on good terms presses it much
//     harder than the holder does, and only slowly, as the hold wears away
//   ground near a town, or under its 見張り台 or 関所, cannot be pressed at all
//   ground of an abandoned town loosens and falls free
//
// Mixed into World; `this` is the world.

const CELL = 16;
const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

export const territoryMethods = {
  initRealm(saved) {
    const gw = Math.ceil(WORLD.W / CELL);
    const gh = Math.ceil(WORLD.H / CELL);
    const n = gw * gh;
    const cost = new Float32Array(n);
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        const x = (i + 0.5) * CELL;
        const y = (j + 0.5) * CELL;
        cost[j * gw + i] = (1 + this.terrain.gradeAt(x, y) * 0.3) * (this.terrain.wetAt(x, y) ? 3 : 1);
      }
    }
    this.realm = {
      gw,
      gh,
      cell: CELL,
      cost,
      owner: new Int32Array(n), // town id, 0 for nobody
      hold: new Float32Array(n),
      contest: new Int32Array(n), // runtime: who is pressing this cell, 0 for nobody
      lapse: new Float32Array(n), // runtime: ground broken loose lies unclaimed until this time
      press: new Map(), // runtime: town id -> pressure per cell
      version: 1,
    };
    if (saved?.own) this.decodeRealm(saved);
    else this.realm.boot = true; // an older country: lay the borders down at once on the first survey
  },

  // ---------------------------------------------------------------- queries

  cellAt(x, y) {
    const { gw, gh } = this.realm;
    const i = Math.floor(x / CELL);
    const j = Math.floor(y / CELL);
    if (i < 0 || j < 0 || i >= gw || j >= gh) return -1;
    return j * gw + i;
  },

  ownerAt(x, y) {
    const k = this.cellAt(x, y);
    return k < 0 ? 0 : this.realm.owner[k];
  },

  // A town may only work ground that is its own or nobody's.
  canUse(s, d) {
    const o = this.ownerAt(d.x, d.y);
    return o === 0 || o === s.id;
  },

  pressureAt(s, x, y) {
    const p = this.realm.press.get(s.id);
    const k = this.cellAt(x, y);
    return p && k >= 0 ? p[k] : 0;
  },

  // Where each town's hold is firm: its own streets, and around its 見張り台 and 関所.
  anchorsOf(s) {
    const out = [[s.x, s.y, SIM.coreHold + 4.6 * Math.sqrt(Math.max(1, s.buildings.length))]];
    for (const st of this.structures) {
      if (st.owner !== s.id || !st.done || st.cond < 0.3 || st.abandoned) continue;
      if (st.kind === 'watch') out.push([st.x, st.y, SIM.watchHold]);
      else if (st.kind === 'checkpoint') out.push([st.x, st.y, SIM.gateHold]);
    }
    return out;
  },

  // ---------------------------------------------------------------- survey

  // Each town's pressure: how strongly it reaches each cell, spreading from its centre and its posts.
  spreadPressure(s) {
    const { gw, gh, cost } = this.realm;
    const n = gw * gh;
    // float64, the same as the heap's keys, so a cell is never skipped as stale by a rounding
    const best = new Float64Array(n).fill(Infinity);
    const heap = new Heap();
    const seed = (x, y, strength) => {
      const k = this.cellAt(Math.min(WORLD.W - 1, Math.max(0, x)), Math.min(WORLD.H - 1, Math.max(0, y)));
      if (k < 0 || -strength >= best[k]) return;
      best[k] = -strength;
      heap.push(-strength, k);
    };
    const trait = this.traitOf(s);
    seed(s.x, s.y, this.townClaim(s));
    for (const st of this.structures) {
      if (st.owner !== s.id || !st.done || st.cond < 0.3 || st.abandoned) continue;
      if (st.kind === 'watch') seed(st.x, st.y, SIM.watchClaim * trait.expand);
      else if (st.kind === 'checkpoint') seed(st.x, st.y, SIM.gateClaim);
    }
    while (heap.size) {
      const [c, idx] = heap.pop();
      if (c > best[idx]) continue;
      const i = idx % gw;
      const j = (idx - i) / gw;
      for (const [di, dj, len] of DIRS) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= gw || nj >= gh) continue;
        const nidx = nj * gw + ni;
        const nc = c + CELL * len * (cost[idx] + cost[nidx]) * 0.5;
        if (nc >= best[nidx] || nc >= 0) continue;
        best[nidx] = nc;
        heap.push(nc, nidx);
      }
    }
    const p = new Float32Array(n);
    for (let k = 0; k < n; k++) p[k] = best[k] < 0 ? -best[k] : 0;
    return p;
  },

  // How hard a town presses out from its centre: farther with its reach, its people and its temper.
  townClaim(s) {
    // Working farther from home is easier than controlling that whole area.
    return (this.reachOf(s) * 0.78 + 19 * Math.sqrt(Math.max(1, s.pop))) * this.traitOf(s).expand;
  },

  // The periodic survey: spread every town's pressure, then let the ground shift where it may.
  surveyRealm() {
    const R = this.realm;
    const { gw, gh, owner, hold, contest } = R;
    const n = gw * gh;
    const towns = this.settlements.filter((s) => s.founded && !s.ruined);
    // a town's pressure is spread again only when its strength or its posts have changed
    R.cache ||= new Map();
    R.press = new Map();
    for (const s of towns) {
      const posts = this.structures.filter((st) => st.owner === s.id && (st.kind === 'watch' || st.kind === 'checkpoint') && st.done && st.cond >= 0.3 && !st.abandoned);
      const key = `${Math.round(this.townClaim(s) / 6)}|${posts.map((st) => st.id).join(',')}`;
      let c = R.cache.get(s.id);
      if (!c || c.key !== key) R.cache.set(s.id, (c = { key, p: this.spreadPressure(s) }));
      R.press.set(s.id, c.p);
    }

    // firm ground, per town
    const anchored = new Int32Array(n);
    for (const s of towns) {
      for (const [ax, ay, r] of this.anchorsOf(s)) {
        const i0 = Math.max(0, Math.floor((ax - r) / CELL));
        const i1 = Math.min(gw - 1, Math.floor((ax + r) / CELL));
        const j0 = Math.max(0, Math.floor((ay - r) / CELL));
        const j1 = Math.min(gh - 1, Math.floor((ay + r) / CELL));
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) if (dist((i + 0.5) * CELL, (j + 0.5) * CELL, ax, ay) < r) anchored[j * gw + i] = s.id;
        }
      }
    }

    // a new town is granted the ground nearer to it, by the way there, than to the town it came from
    for (const g of R.grants || []) {
      const pf = R.press.get(g.from);
      const pt = R.press.get(g.to);
      if (!pt) continue;
      const from = this.sMap.get(g.from);
      const st = this.townClaim(this.sMap.get(g.to));
      const sf = from ? this.townClaim(from) : 0;
      for (let k = 0; k < n; k++) {
        if (!(owner[k] === g.from || owner[k] === 0) || pt[k] <= 0) continue;
        if (!pf || pf[k] <= 0 || sf - pf[k] > st - pt[k]) {
          owner[k] = g.to;
          hold[k] = 1;
        }
      }
      // and its own streets, whoever held them
      const s = this.sMap.get(g.to);
      const [[ax, ay, r]] = this.anchorsOf(s);
      for (let k = 0; k < n; k++) {
        const i = k % gw;
        if (dist((i + 0.5) * CELL, ((k - i) / gw + 0.5) * CELL, ax, ay) < r) {
          owner[k] = g.to;
          hold[k] = 1;
        }
      }
      R.version++;
    }
    R.grants = [];

    const active = new Set(towns.map((s) => s.id));
    const taken = new Map(); // "from:to" -> cells that changed hands this survey
    const pressures = [...R.press.values()];
    let changed = false;
    for (let k = 0; k < n; k++) {
      let bestId = 0;
      let bestP = 0;
      for (let i = 0; i < pressures.length; i++) {
        if (pressures[i][k] > bestP) {
          bestP = pressures[i][k];
          bestId = towns[i].id;
        }
      }
      const o = owner[k];
      contest[k] = 0;
      if (R.boot) {
        if (bestId !== o) changed = true;
        owner[k] = bestId;
        hold[k] = bestId ? 1 : 0;
        continue;
      }
      if (o === 0) {
        if (bestId && R.lapse[k] <= this.t) {
          owner[k] = bestId;
          hold[k] = 0.25;
          changed = true;
        }
        continue;
      }
      if (!active.has(o)) {
        // an abandoned town's ground loosens and falls free
        hold[k] -= SIM.holdFade;
        if (hold[k] <= 0) {
          owner[k] = 0;
          hold[k] = 0;
          changed = true;
        }
        continue;
      }
      if (anchored[k] === o) {
        hold[k] = Math.min(1, hold[k] + SIM.holdGain * 2);
        continue;
      }
      const po = R.press.get(o)[k];
      if (bestId && bestId !== o && bestP > po * SIM.borderMargin + 10 && this.mayPress(bestId, o)) {
        const presser = this.sMap.get(bestId);
        contest[k] = bestId;
        hold[k] -= SIM.holdErode * this.traitOf(presser).expand;
        if (hold[k] <= 0) {
          owner[k] = bestId;
          hold[k] = 0.3;
          changed = true;
          const key = `${o}:${bestId}`;
          taken.set(key, (taken.get(key) || 0) + 1);
        }
      } else {
        hold[k] = Math.min(1, hold[k] + SIM.holdGain);
      }
    }
    R.boot = false;
    R.surveys = (R.surveys || 0) + 1;
    if (changed) R.version++;
    for (const [key, cells] of taken) {
      const [from, to] = key.split(':').map(Number);
      this.landTaken(this.sMap.get(from), this.sMap.get(to), cells);
    }
  },

  // Ground around (x, y) breaks loose from whoever held it: a burned post, a raid. Ground left to
  // nobody lies unclaimed for a while, and anyone may work it.
  loosen(x, y, r, from, to = 0, hold = 0) {
    const { gw, gh, owner, lapse } = this.realm;
    const i0 = Math.max(0, Math.floor((x - r) / CELL));
    const i1 = Math.min(gw - 1, Math.floor((x + r) / CELL));
    const j0 = Math.max(0, Math.floor((y - r) / CELL));
    const j1 = Math.min(gh - 1, Math.floor((y + r) / CELL));
    let n = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * gw + i;
        if (owner[k] !== from || dist((i + 0.5) * CELL, (j + 0.5) * CELL, x, y) >= r) continue;
        owner[k] = to;
        this.realm.hold[k] = hold;
        if (!to) lapse[k] = this.t + SIM.lapseTime;
        n++;
      }
    }
    if (n) this.realm.version++;
    return n;
  },

  // The view the map and ledger read: owner as an index into `towns`, and each town's area.
  territory() {
    const R = this.realm;
    if (this._terr && this._terr.version === R.version) return this._terr;
    const { gw, gh, owner, contest } = R;
    const towns = this.settlements.filter((s) => s.founded && !s.ruined);
    const index = new Map(towns.map((s, k) => [s.id, k]));
    const own = new Int16Array(gw * gh).fill(-1);
    const area = new Float32Array(towns.length);
    for (let k = 0; k < own.length; k++) {
      const t = index.get(owner[k]);
      if (t == null) continue;
      own[k] = t;
      area[t] += CELL * CELL;
    }
    this._terr = { gw, gh, cell: CELL, owner: own, towns, area, contest, version: R.version };
    return this._terr;
  },

  // ---------------------------------------------------------------- saving

  encodeRealm() {
    const { owner, hold } = this.realm;
    const ids = [...new Set(owner)].filter((id) => id !== 0);
    const index = new Map(ids.map((id, i) => [id, i + 1]));
    const own = new Uint8Array(owner.length);
    const hq = new Uint8Array(owner.length);
    for (let k = 0; k < owner.length; k++) {
      own[k] = index.get(owner[k]) || 0;
      hq[k] = Math.round(hold[k] * 255);
    }
    return { ids, cols: this.realm.gw, own: b64(own), hold: b64(hq) };
  },

  decodeRealm(o) {
    const { owner, hold } = this.realm;
    const own = unb64(o.own);
    const hq = unb64(o.hold);
    const cols = o.cols ?? WORLD.oldW / CELL;
    for (let i = 0; i < owner.length && i < own.length; i++) {
      const k = Math.floor(i / cols) * this.realm.gw + i % cols;
      owner[k] = own[i] ? o.ids[own[i] - 1] || 0 : 0;
      hold[k] = hq[i] / 255;
    }
  },
};

function b64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

function unb64(str) {
  const s = atob(str);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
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
