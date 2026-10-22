import { WORLD, SIM } from './config.js';
import { makeName, toKanji } from './names.js';

// Misfortunes that come from the land itself:
//   洪水  the river rises along one stretch and spreads over the low ground beside it.
//         Bridges may be carried off, crops drowned, roads scoured, people caught out lost.
//   山崩れ a steep slope gives way, most often where a busy road has worn it. The rubble
//         blocks the way until the nearest town digs it out.
//   日照り rain fails. Fields away from the river stop yielding; a mill keeps its fields going.
// Famine and abandoned towns follow from these on their own (see economy and people).
//
// These are mixed into World; `this` is the world.

const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

export const hazardMethods = {
  initHazards(saved) {
    const { gw, gh } = this.terrain;
    this.hazards = Object.assign({ flood: null, drought: null, slides: [] }, saved);
    this.floodMask = new Uint8Array(gw * gh);
    this.block = new Uint8Array(gw * gh);
    if (this.hazards.flood) this.buildFloodMask(this.hazards.flood);
    this.rebuildBlock();
  },

  cellOf(x, y) {
    const C = WORLD.CELL;
    const { gw, gh } = this.terrain;
    const i = Math.floor(x / C);
    const j = Math.floor(y / C);
    if (i < 0 || j < 0 || i >= gw || j >= gh) return -1;
    return j * gw + i;
  },

  isWet(x, y) {
    const k = this.cellOf(x, y);
    return k >= 0 && (this.terrain.water[k] === 1 || this.floodMask[k] === 1);
  },

  isBlocked(x, y) {
    const k = this.cellOf(x, y);
    return k >= 0 && this.block[k] === 1;
  },

  hazardTick(dt) {
    const h = this.hazards;
    if (h.flood && this.t > h.flood.until) {
      h.flood = null;
      this.floodMask.fill(0);
      this.log('disaster', `${this.riverName}の水が引く`);
    }
    if (h.drought && this.t > h.drought.until) {
      h.drought = null;
      this.log('disaster', '雨が戻る');
    }
    for (const sl of h.slides) {
      const owner = this.sMap.get(sl.owner);
      if (!owner || !owner.founded || owner.ruined) sl.owner = this.nearestTown(sl.x, sl.y, 500)?.id ?? null;
    }
    if (this.quiet || this.t < SIM.hazardGrace) return;
    if ((this.clocks.hazard = (this.clocks.hazard || 0) + dt) < SIM.hazardEvery) return;
    this.clocks.hazard = 0;
    // the person's 災い setting: none, rare, usual or often
    const k = this.hazardScale ?? 1;
    if (k <= 0) return;
    const r = this.rng;
    // the same misfortune does not strike twice in quick succession
    const rested = (kind) => this.t - (this.clocks[kind] ?? -Infinity) > SIM.hazardRest;
    const strike = (kind, fn) => {
      this.clocks[kind] = this.t;
      fn.call(this);
    };
    if (!h.flood && rested('lastFlood') && r.chance(SIM.floodChance * k)) strike('lastFlood', this.flood);
    if (rested('lastSlide') && r.chance(SIM.slideChance * k)) strike('lastSlide', this.landslide);
    if (!h.drought && rested('lastDrought') && r.chance(SIM.droughtChance * k)) strike('lastDrought', this.drought);
  },

  // ---------------------------------------------------------------- flood

  flood() {
    const r = this.rng;
    const pts = this.terrain.river.pts;
    const inside = [];
    for (let k = 0; k < pts.length - 1; k++) {
      const [x, y] = pts[k];
      if (x > 40 && y > 40 && x < WORLD.W - 40 && y < WORLD.H - 40) inside.push(k);
    }
    if (!inside.length) return;
    const k0 = r.pick(inside);
    const want = r.range(260, 480);
    let k1 = k0;
    let len = 0;
    while (k1 < pts.length - 1 && len < want) {
      len += dist(pts[k1][0], pts[k1][1], pts[k1 + 1][0], pts[k1 + 1][1]);
      k1++;
    }
    const f = { k0, k1, level: Math.round(r.range(14, 34)), t0: this.t, until: this.t + SIM.floodTime };
    this.hazards.flood = f;
    this.buildFloodMask(f);
    this.afterFlood(f);
  },

  buildFloodMask(f) {
    const { gw, gh, river, elev } = this.terrain;
    const C = WORLD.CELL;
    const pts = river.pts;
    const hw = river.width / 2;
    const reach = hw + SIM.floodReach;
    const mask = this.floodMask;
    mask.fill(0);
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let k = f.k0; k < f.k1; k++) {
      const [ax, ay] = pts[k];
      const [bx, by] = pts[k + 1];
      const surface = this.terrain.elevAt(ax, ay);
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach) / C));
      const i1 = Math.min(gw - 1, Math.floor((Math.max(ax, bx) + reach) / C));
      const j0 = Math.max(0, Math.floor((Math.min(ay, by) - reach) / C));
      const j1 = Math.min(gh - 1, Math.floor((Math.max(ay, by) + reach) / C));
      const dx = bx - ax;
      const dy = by - ay;
      const L2 = dx * dx + dy * dy || 1;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const idx = j * gw + i;
          if (mask[idx]) continue;
          const cx = (i + 0.5) * C;
          const cy = (j + 0.5) * C;
          let t = ((cx - ax) * dx + (cy - ay) * dy) / L2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const d = Math.hypot(ax + dx * t - cx, ay + dy * t - cy);
          if (d > reach) continue;
          // water climbs the low banks; it reaches less far the further it has to spread
          const rise = elev[idx] - surface;
          if (d <= hw || rise < f.level * (1 - (d - hw) / SIM.floodReach)) {
            mask[idx] = 1;
            sx += cx;
            sy += cy;
            n++;
          }
        }
      }
    }
    f.x = n ? sx / n : pts[f.k0][0];
    f.y = n ? sy / n : pts[f.k0][1];
  },

  afterFlood(f) {
    const r = this.rng;
    const wet = (x, y) => {
      const k = this.cellOf(x, y);
      return k >= 0 && this.floodMask[k] === 1;
    };
    this.note(f.x, f.y, `${this.riverName}、あふれる`, 'disaster');

    for (const st of this.structures) {
      if (!st.done || !wet(st.x, st.y)) continue;
      if (st.kind === 'bridge') {
        if (r.next() < 0.35 + 0.6 * (1 - st.cond)) this.washBridge(st);
      } else {
        st.cond = Math.max(0.12, st.cond - 0.35);
      }
    }
    let drowned = 0;
    for (const d of this.deposits) {
      if (d.kind === 'food' && !d.depleted && wet(d.x, d.y)) {
        d.amount *= 0.25;
        drowned++;
      }
    }
    let dead = 0;
    for (const s of this.settlements) {
      if (!s.founded || s.ruined || !wet(s.x, s.y)) continue;
      s.stock.food *= 0.6;
      s.stock.stone *= 0.85;
      s.stock.wood *= 0.85;
      s.buildings = s.buildings.filter((b, i) => i === 0 || !wet(s.x + b.x, s.y + b.y) || r.chance(0.6));
      for (const p of this.persons) {
        if (p.died == null && p.town === s.id && !p.agent && r.chance(0.03)) {
          this.die(p, '洪水');
          dead++;
        }
      }
      this.note(s.x, s.y, `${s.name}、水に浸かる`, 'disaster', s);
    }
    for (const a of this.agents) {
      if ((a.mode === 'plan' || a.mode === 'dusk') && wet(a.x, a.y) && r.chance(0.3)) {
        const p = this.pMap.get(a.pid);
        if (p) {
          this.die(p, '洪水');
          dead++;
        }
      }
    }
    const v = this.field.v;
    for (let i = 0; i < v.length; i++) if (this.floodMask[i]) v[i] *= 0.4;
    const parts = [];
    if (drowned) parts.push(`田${toKanji(drowned)}つ水をかぶる`);
    if (dead) parts.push(`${toKanji(dead)}人が流される`);
    if (parts.length) this.log('disaster', `洪水にて${parts.join('、')}`);
    this.sweepAgents();
  },

  washBridge(st) {
    st.done = false;
    st.got = { stone: 0, wood: 0 };
    st.cond = 1;
    st.washed = this.t;
    this.unapplyBridge(st);
    this.note(st.x, st.y, `${st.name}、流される`, 'disaster', this.sMap.get(st.owner));
  },

  unapplyBridge(st) {
    const { water, gw, gh } = this.terrain;
    const C = WORLD.CELL;
    const ux = Math.cos(st.rot);
    const uy = Math.sin(st.rot);
    const half = (st.len || 18) / 2;
    for (let s = -half - 2; s <= half + 2; s += 1) {
      for (let o = -4; o <= 4; o += 1) {
        const i = Math.floor((st.x + ux * s - uy * o) / C);
        const j = Math.floor((st.y + uy * s + ux * o) / C);
        if (i < 0 || j < 0 || i >= gw || j >= gh) continue;
        if (water[j * gw + i] === 2) water[j * gw + i] = 1;
      }
    }
  },

  // ---------------------------------------------------------------- landslide

  landslide() {
    const r = this.rng;
    const { grade, water, gw, gh } = this.terrain;
    const v = this.field.v;
    const C = WORLD.CELL;
    let pick = -1;
    let total = 0;
    for (let n = 0; n < 700; n++) {
      const i = Math.floor(r.next() * gw * gh);
      if (grade[i] < SIM.slideGrade || water[i] || this.block[i]) continue;
      const wgt = grade[i] * (1 + v[i] * 1.5);
      total += wgt;
      if (r.next() * total < wgt) pick = i;
    }
    if (pick < 0) return;
    const x = ((pick % gw) + 0.5) * C;
    const y = (Math.floor(pick / gw) + 0.5) * C;
    if (x < 30 || y < 30 || x > WORLD.W - 30 || y > WORLD.H - 30) return;
    if (this.hazards.slides.some((s) => dist(s.x, s.y, x, y) < 80)) return;
    const rad = r.range(9, 15);
    const road = this.field.sample(x, y) > 0.5;
    const owner = this.nearestTown(x, y, 500);
    const sl = {
      id: this.nextId++,
      x: Math.round(x),
      y: Math.round(y),
      r: Math.round(rad * 10) / 10,
      need: Math.round(6 + rad),
      work: 0,
      t0: this.t,
      owner: owner ? owner.id : null,
      place: this.placeNear(x, y),
      seed: Math.floor(r.next() * 1e6),
    };
    this.hazards.slides.push(sl);
    this.rebuildBlock();

    for (let k = 0; k < v.length; k++) if (this.block[k]) v[k] = 0;
    let dead = 0;
    for (const a of this.agents) {
      if ((a.mode === 'plan' || a.mode === 'dusk') && dist(a.x, a.y, x, y) < rad + 3 && r.chance(0.7)) {
        const p = this.pMap.get(a.pid);
        if (p) {
          this.die(p, '山崩れ');
          dead++;
        }
      }
    }
    for (const st of this.structures) if (st.done && dist(st.x, st.y, x, y) < rad + 8) st.cond = Math.max(0.12, st.cond - 0.5);
    for (const d of this.deposits) if (!d.depleted && dist(d.x, d.y, x, y) < rad + d.r) d.amount *= 0.6;
    for (const s of this.settlements) s.buildings = s.buildings.filter((b) => dist(s.x + b.x, s.y + b.y, x, y) > rad);
    this.note(x, y, `${sl.place}で山崩れ${road ? '、道が塞がる' : ''}`, 'disaster', owner);
    if (dead) this.log('disaster', `山崩れにて${toKanji(dead)}人が埋もれる`, owner);
    this.sweepAgents();
  },

  rebuildBlock() {
    const { gw, gh } = this.terrain;
    const C = WORLD.CELL;
    this.block.fill(0);
    for (const sl of this.hazards.slides) {
      const i0 = Math.max(0, Math.floor((sl.x - sl.r) / C));
      const i1 = Math.min(gw - 1, Math.floor((sl.x + sl.r) / C));
      const j0 = Math.max(0, Math.floor((sl.y - sl.r) / C));
      const j1 = Math.min(gh - 1, Math.floor((sl.y + sl.r) / C));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          if (dist((i + 0.5) * C, (j + 0.5) * C, sl.x, sl.y) < sl.r) this.block[j * gw + i] = 1;
        }
      }
    }
  },

  clearSlide(sl) {
    this.hazards.slides = this.hazards.slides.filter((s) => s !== sl);
    this.rebuildBlock();
    this.note(sl.x, sl.y, `${sl.place}の崩れ、取り除かれる`, 'work', this.sMap.get(sl.owner));
  },

  placeNear(x, y) {
    let best = null;
    let bd = 260;
    for (const e of [...this.settlements, ...this.deposits, ...this.structures]) {
      if (e.ruined) continue;
      const d = dist(e.x, e.y, x, y);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best ? `${best.name}の近く` : '山中';
  },

  // ---------------------------------------------------------------- drought

  drought() {
    const r = this.rng;
    this.hazards.drought = { t0: this.t, until: this.t + r.range(450, 750) };
    const towns = this.settlements.filter((s) => s.founded && !s.ruined);
    const s = towns.sort((a, b) => b.pop - a.pop)[0];
    if (s) this.note(s.x, s.y, '日照り続く', 'disaster');
    else this.log('disaster', '日照り続く');
  },

  // How fast a field regrows this season, given its water.
  rainFor(d) {
    if (!this.hazards.drought) return 1;
    return d.mill ? 1 : d.irr ? 0.55 : 0.12;
  },

  ensureRiverName() {
    if (!this.riverName) this.riverName = makeName(this.rng, this.names, '川');
  },
};
