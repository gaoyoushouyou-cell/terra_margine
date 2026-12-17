import { Rng } from '../core/rng.js';
import { WORLD, SIM } from './config.js';
import { Field } from './field.js';
import { buildTerrain } from './terrain.js';
import { makeName, toKanji } from './names.js';
import { peopleMethods } from './people.js';
import { hazardMethods } from './disasters.js';
import { territoryMethods } from './territory.js';
import { realmMethods } from './realm.js';
import { unrestMethods } from './unrest.js';
import { almanac, archiveYear, growthFactor, harvestFestival } from './almanac.js';
import { landMethods, fertile, resourcesNear } from './land.js';

export const KINDS = ['food', 'stone', 'wood'];
const BUILD_RES = ['stone', 'wood'];
const DEP_SUFFIX = { food: '田', stone: '石場', wood: '森' };

// What each kind of building is for is decided in this file; see `effects` below.
//   cap: people the town can house    max: how many one town will build
export const STRUCTS = {
  store: { suffix: '倉', need: { stone: 8, wood: 18 }, cap: 8, max: 3 },
  tower: { suffix: '物見', need: { stone: 18, wood: 8 }, cap: 4, max: 2 },
  market: { suffix: '市', need: { stone: 10, wood: 16 }, cap: 8, max: 1 },
  plaza: { suffix: '辻', need: { stone: 26, wood: 12 }, cap: 24, max: 3 },
  shrine: { suffix: '社', need: { stone: 6, wood: 14 }, cap: 8, max: 1 },
  mill: { suffix: '水車', need: { stone: 10, wood: 20 }, cap: 4, max: 2 },
  bridge: { suffix: '橋', need: { stone: 8, wood: 18 }, cap: 0 },
  cut: { suffix: '坂', need: { stone: 14, wood: 4 }, cap: 0 },
  watch: { suffix: '番所', need: { stone: 16, wood: 14 }, cap: 0, max: 3 },
  checkpoint: { suffix: '関', need: { stone: 14, wood: 16 }, cap: 0, max: 2 },
};
export const TOWN_WORKS = ['store', 'tower', 'market', 'plaza', 'shrine', 'mill', 'watch', 'checkpoint'];
// planned on their own, by the town's dealings with its neighbours (see realm.js)
export const BORDER_WORKS = ['watch', 'checkpoint'];
const LEGACY_KIND = { gate: 'shrine' };

const OFFS = [-1.25, -0.85, -0.42, 0, 0.42, 0.85, 1.25];
const TAU = Math.PI * 2;
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const r1 = (v) => Math.round(v * 10) / 10;

export function townRadius(s) {
  return 4.6 * Math.sqrt(Math.max(1, s.buildings.length)) + 6;
}

export function progressOf(st) {
  return (st.got.stone + st.got.wood) / (st.need.stone + st.need.wood);
}

// A building only does its job while it stands; one left to rot past this, or whose town
// has been abandoned, stops working.
export function working(st) {
  return st.done && st.cond >= 0.3 && !st.abandoned;
}

export const isActive = (s) => !!s && s.founded && !s.ruined;

// Plans are lists of plain steps so they serialize as-is:
//   ['go', x, y]  walk there      ['wait', sec]  linger
//   ['do', name, arg]  run ACTIONS[name]; returning false aborts the plan and sends the walker home
const ACTIONS = {
  develop(a, id) {
    return this.workLand(this.sMap.get(a.home), id);
  },
  // ground that has passed to another town is no longer worked
  mine(a, id) {
    const d = this.dMap.get(id);
    return !!d && !d.depleted && d.amount >= 1 && this.canUse(this.sMap.get(a.home), d);
  },
  take(a, id) {
    const d = this.dMap.get(id);
    if (!d || d.depleted || d.amount < 1 || !this.canUse(this.sMap.get(a.home), d)) return false;
    d.amount -= 1;
    a.carry = d.kind;
    if (d.kind !== 'food' && d.amount < 1) this.deplete(d);
    return true;
  },
  store(a) {
    if (a.carry) {
      this.sMap.get(a.home).stock[a.carry] += 1;
      a.carry = null;
    }
    return true;
  },
  load(a, res) {
    const s = this.sMap.get(a.home);
    if (s.stock[res] < 1) return false;
    s.stock[res] -= 1;
    a.carry = res;
    return true;
  },
  build(a, id) {
    const st = this.stMap.get(id);
    if (!st || st.done || !a.carry || !(a.carry in st.need)) return true;
    if (st.got[a.carry] >= st.need[a.carry]) return true;
    st.got[a.carry] += 1;
    a.carry = null;
    if (st.got.stone >= st.need.stone && st.got.wood >= st.need.wood) this.complete(st);
    return true;
  },
  fix(a, id) {
    const st = this.stMap.get(id);
    if (st) st.cond = 1;
    a.carry = null; // the timber goes into the repair
    return true;
  },
  give(a, id) {
    const o = this.sMap.get(id);
    if (!o || !a.carry) return true;
    o.stock[a.carry] += 1;
    a.carry = null;
    this.deed(this.sMap.get(a.home), o, 'trade', 2);
    const back = KINDS.find((k) => this.surplus(o, k));
    if (back && o.stock[back] >= 1) {
      o.stock[back] -= 1;
      a.carry = back;
    }
    return true;
  },
  dig(a, id) {
    const sl = this.hazards.slides.find((s) => s.id === id);
    if (sl && ++sl.work >= sl.need) this.clearSlide(sl);
    return true;
  },
  raze(a, id) {
    const rd = this.raids.find((r) => r.id === id);
    if (rd) this.raze(a, rd);
    return true;
  },
  relief(a, [id, n]) {
    const o = this.sMap.get(id);
    if (o && a.carry === 'food') {
      o.stock.food += n;
      this.deed(this.sMap.get(a.home), o, 'gift', 6);
    }
    a.carry = null;
    return true;
  },
};

export class World {
  // opts: settings that shape a new country from its first day (hegemonScale, revoltScale)
  static create(seed, opts = {}) {
    const w = new World({
      seed,
      t: 0,
      rng: seed,
      nextId: 1,
      settlements: [],
      deposits: [],
      structures: [],
      agents: [],
      persons: [],
      houses: [],
      notes: [],
      chronicle: [],
      clocks: {},
    });
    Object.assign(w, opts);
    w.genesis();
    return w;
  }

  static fromJSON(o) {
    return new World(o);
  }

  constructor(o) {
    this.seed = o.seed;
    this.t = o.t;
    this.nextId = o.nextId;
    this.settlements = o.settlements;
    this.deposits = o.deposits;
    this.structures = o.structures;
    this.agents = o.agents;
    this.persons = o.persons || [];
    this.houses = o.houses || [];
    this.notes = o.notes || [];
    this.chronicle = o.chronicle || [];
    this.atlas = o.atlas || [];
    this.bookmarks = o.bookmarks || [];
    this.riverName = o.riverName || null;
    this.clocks = Object.assign({ econ: 0, decay: 0, discover: 0, infra: 0, busy: 0, busyCool: 0 }, o.clocks);
    this.rng = new Rng(o.rng);
    this.quiet = false;
    this.terrain = buildTerrain(this.seed);
    const { gw, gh } = this.terrain;
    this.field = new Field(gw, gh, WORLD.CELL);
    if (o.trail) this.field.decode(o.trail, o.v >= 4 ? gw : WORLD.oldW / WORLD.CELL);
    // how much of the climb has been cut away by 切通し, per cell (runtime, rebuilt from structures)
    this.ease = new Float32Array(gw * gh);
    this.reindex();
    this.initHazards(o.hazards);
    this.initRealm(o.realm);
    this.initRelations(o.relations);
    this.ensureRiverName();

    for (const st of this.structures) {
      st.kind = LEGACY_KIND[st.kind] || st.kind;
      if (st.kind === 'tower' && st.done && st.reachBonus == null) st.reachBonus = this.towerReach(st);
      if (st.kind === 'bridge' && st.done) this.applyBridge(st);
      if (st.kind === 'cut' && st.done) this.applyCut(st);
    }
    for (const d of this.deposits) if (d.irr == null) d.irr = this.nearRiver(d.x, d.y);
    this.settlements.forEach((s, i) => {
      if (s.hue == null) s.hue = i;
      s.hist ??= [];
      s.trait ??= this.pickTrait();
    });
    if (!o.persons) this.adoptAgents();
    for (const s of this.settlements) this.refreshTown(s);
    // standings are kept; what makes them up is worked out again
    this.updateRelations(0, true);
    this.buildBars();
  }

  reindex() {
    this.sMap = new Map(this.settlements.map((s) => [s.id, s]));
    this.dMap = new Map(this.deposits.map((d) => [d.id, d]));
    this.stMap = new Map(this.structures.map((s) => [s.id, s]));
    this.aMap = new Map(this.agents.map((a) => [a.id, a]));
    this.pMap = new Map(this.persons.map((p) => [p.id, p]));
    this.hMap = new Map(this.houses.map((h) => [h.id, h]));
    this.names = new Set([...this.settlements, ...this.deposits, ...this.structures].map((e) => e.name));
    this.familyNames = new Set(this.houses.map((h) => h.name));
  }

  toJSON() {
    return {
      v: 4,
      seed: this.seed,
      t: this.t,
      rng: this.rng.s,
      nextId: this.nextId,
      riverName: this.riverName,
      settlements: this.settlements,
      deposits: this.deposits,
      structures: this.structures,
      agents: this.agents,
      persons: this.persons,
      houses: this.houses,
      hazards: this.hazards,
      realm: this.encodeRealm(),
      relations: this.relationsJSON(),
      notes: this.notes,
      chronicle: this.chronicle,
      atlas: this.atlas,
      bookmarks: this.bookmarks,
      clocks: this.clocks,
      trail: this.field.encode(),
    };
  }

  // ---------------------------------------------------------------- terrain queries

  elevAt(x, y) {
    return this.terrain.elevAt(x, y);
  }

  avgGrade(x, y, r) {
    const g = this.terrain.gradeAt;
    return (g(x, y) * 2 + g(x + r, y) + g(x - r, y) + g(x, y + r) + g(x, y - r)) / 6;
  }

  easeAt(x, y) {
    const C = WORLD.CELL;
    const { gw, gh } = this.terrain;
    const i = Math.floor(x / C);
    const j = Math.floor(y / C);
    if (i < 0 || j < 0 || i >= gw || j >= gh) return 0;
    return this.ease[j * gw + i];
  }

  // Building on a slope means terracing and hauling uphill: it costs more.
  costMul(x, y) {
    return 1 + SIM.slopeCost * this.avgGrade(x, y, 8);
  }

  riverAt(x, y) {
    const p = this.terrain.river.pts;
    let best = Infinity;
    let pt = [x, y];
    let dir = [1, 0];
    for (let k = 0; k < p.length - 1; k++) {
      const [ax, ay] = p[k];
      const [bx, by] = p[k + 1];
      const dx = bx - ax;
      const dy = by - ay;
      const L2 = dx * dx + dy * dy || 1;
      let t = ((x - ax) * dx + (y - ay) * dy) / L2;
      t = Math.max(0, Math.min(1, t));
      const qx = ax + dx * t;
      const qy = ay + dy * t;
      const d = (qx - x) ** 2 + (qy - y) ** 2;
      if (d < best) {
        best = d;
        pt = [qx, qy];
        const L = Math.sqrt(L2);
        dir = [dx / L, dy / L];
      }
    }
    return { pt, dir, d: Math.sqrt(best) };
  }

  nearRiver(x, y) {
    return this.riverAt(x, y).d < SIM.riverNear;
  }

  // How well a spot suits a kind of resource: paddies on level ground (best by the river),
  // forests on the slopes, quarries up where the rock is.
  suits(kind, x, y) {
    const g = this.avgGrade(x, y, 12);
    const e = this.elevAt(x, y);
    if (kind === 'food') {
      if (g > SIM.fieldMaxGrade) return -Infinity;
      return 1 - g / SIM.fieldMaxGrade + (this.nearRiver(x, y) ? 0.7 : 0);
    }
    if (kind === 'wood') return 1 - Math.abs(g - 1.8) / 2 + (e > 200 ? 0.2 : 0);
    return Math.min(1.5, (e - 120) / 250) + Math.min(1, g / 3);
  }

  // Towns want level, dry ground near water and not too high up.
  townScore(x, y) {
    const g = this.avgGrade(x, y, 18);
    if (g > 2.2) return -Infinity;
    const river = this.riverAt(x, y).d;
    return -g * 1.2 + (river < 170 ? 0.8 : 0) - Math.max(0, this.elevAt(x, y) - 300) / 300;
  }

  // ---------------------------------------------------------------- creation

  genesis() {
    const r = this.rng;
    const best = (pred, tries) => {
      let pick = null;
      let score = -Infinity;
      for (let k = 0; k < tries; k++) {
        const p = this.findLand(pred, 40, 200);
        if (!p) continue;
        const v = this.townScore(p[0], p[1]) + r.next() * 0.3;
        if (v > score) {
          score = v;
          pick = p;
        }
      }
      return pick;
    };
    const clear = (x, y) => x > 180 && y > 140 && x < WORLD.W - 180 && y < WORLD.H - 140;
    const a = best(clear, 60) || [WORLD.W / 2, WORLD.H / 2];
    const b =
      best((x, y) => {
        const d = dist(x, y, a[0], a[1]);
        return clear(x, y) && d > 590 && d < 1050;
      }, 60) || [WORLD.W - a[0], WORLD.H - a[1]];

    for (const [x, y] of [a, b]) {
      const s = this.addSettlement(x, y, true);
      // the first two towns differ in temper, so the country has something to settle between them
      // (unless the person asked for more 覇, when two 覇 towns may well face each other)
      while (this.settlements.length === 2 && s.trait === this.settlements[0].trait && (this.hegemonScale ?? 1) <= 1) s.trait = this.pickTrait();
      s.stock = { food: 60, stone: 6, wood: 6 };
      this.genesisPeople(s);
      s.pop = this.persons.filter((p) => p.town === s.id).length;
      this.growBuildings(s);
    }
    for (const s of this.settlements) {
      for (const kind of KINDS) {
        const p = this.placeDeposit(kind, s.x, s.y, 70, 170) || this.placeDeposit(kind, s.x, s.y, 60, 260);
        if (p) this.addDeposit(kind, p[0], p[1]);
      }
    }
    for (let i = 0; i < 24; i++) {
      const kind = KINDS[i % 3];
      const p = this.placeDeposit(kind, null, null, 0, 0);
      if (p) this.addDeposit(kind, p[0], p[1]);
    }
    for (const s of this.settlements) this.refreshTown(s);
  }

  // Run the world forward without ceremony, so a new country already has faint paths.
  prewarm(seconds) {
    this.quiet = true;
    this.wake();
    for (const a of this.agents) a.rest = this.rng.range(0, 2);
    for (let t = 0; t < seconds; t += 0.25) this.step(0.25);
    this.sleepAll();
    this.quiet = false;
  }

  addSettlement(x, y, founded, parent = null) {
    const r = this.rng;
    const s = {
      id: this.nextId++,
      name: makeName(r, this.names),
      x: r1(x),
      y: r1(y),
      founded,
      pop: 0,
      stock: { food: 0, stone: 0, wood: 0 },
      buildings: [],
      bseq: 0,
      ori: r1(r.range(0, Math.PI)),
      seal: makeSeal(r),
      birthT: this.t,
      planT: this.t - SIM.planCooldown + 60,
      migT: this.t,
      farTrips: 0,
      hue: this.settlements.length, // index into the town colours used on the territory map
      born: this.t,
      hunger: 0,
      hist: [],
      trait: this.pickTrait(parent), // 気風, see realm.js
      parent: parent ? parent.id : null,
    };
    this.settlements.push(s);
    this.sMap.set(s.id, s);
    this.refreshTown(s);
    return s;
  }

  addBuilding(s) {
    const r = this.rng;
    for (let tries = 0; tries < 24; tries++) {
      const i = s.bseq++;
      const ang = i * 2.39996 + s.id;
      const rad = i === 0 ? 0 : 4.6 * Math.sqrt(i) + 1.5;
      const x = Math.cos(ang) * rad;
      const y = Math.sin(ang) * rad;
      // houses keep to the dry, buildable ground, so towns on hillsides grow lopsided along the contours
      if (this.terrain.wetAt(s.x + x, s.y + y)) continue;
      if (i > 0 && this.terrain.gradeAt(s.x + x, s.y + y) > SIM.houseMaxGrade) continue;
      s.buildings.push({
        x: r1(x),
        y: r1(y),
        w: r1(r.range(3.4, 5.8)),
        h: r1(r.range(2.6, 4.2)),
        r: Math.round((s.ori + r.range(-0.12, 0.12)) * 100) / 100,
      });
      return;
    }
  }

  growBuildings(s) {
    const target = Math.ceil(s.pop * 0.6) + 1;
    let guard = 40;
    while (s.buildings.length < target && guard-- > 0) this.addBuilding(s);
  }

  // Best-suited free spot for a resource, in a ring around (cx, cy) or anywhere if cx is null.
  placeDeposit(kind, cx, cy, rmin, rmax, tries = 60, ok = null) {
    const r = this.rng;
    let pick = null;
    let score = -Infinity;
    for (let k = 0; k < tries; k++) {
      let x;
      let y;
      if (cx == null) {
        x = r.range(60, WORLD.W - 60);
        y = r.range(60, WORLD.H - 60);
      } else {
        const a = r.next() * TAU;
        const d = r.range(rmin, rmax);
        x = cx + Math.cos(a) * d;
        y = cy + Math.sin(a) * d;
      }
      // Check the exact coordinates that will be saved, especially along borders.
      x = r1(x);
      y = r1(y);
      if (!this.isLand(x, y, 14) || !this.roomFor(x, y, 34) || (ok && !ok(x, y))) continue;
      const v = this.suits(kind, x, y) + r.next() * 0.4;
      if (v > score) {
        score = v;
        pick = [x, y];
      }
    }
    return pick;
  }

  addDeposit(kind, x, y) {
    const r = this.rng;
    const rad = r.range(22, 36);
    const max = kind === 'food' ? Math.round(r.range(50, 90)) : Math.round(r.range(160, 320));
    const glyphs = [];
    const wet = this.terrain.wetAt;
    const grade = this.terrain.gradeAt; // permanent water only; floods pass
    if (kind === 'food') {
      // fields are laid out on a grid, like paddies, and only where the ground is level
      const rot = r.range(0, Math.PI);
      const c = Math.cos(rot);
      const sn = Math.sin(rot);
      const sp = 7.2;
      for (let gy = -rad; gy <= rad; gy += sp) {
        for (let gx = -rad; gx <= rad; gx += sp) {
          if (gx * gx + gy * gy > (rad * 0.9) ** 2) continue;
          const px = gx * c - gy * sn;
          const py = gx * sn + gy * c;
          if (wet(x + px, y + py) || grade(x + px, y + py) > SIM.fieldMaxGrade * 1.6) continue;
          glyphs.push([r1(px), r1(py), 0]);
        }
      }
    } else {
      const sp = kind === 'wood' ? 7 : 6.4;
      for (let k = 0; k < 500 && glyphs.length < 70; k++) {
        const a = r.next() * TAU;
        const d = Math.sqrt(r.next()) * rad * 0.92;
        const px = Math.cos(a) * d;
        const py = Math.sin(a) * d;
        if (wet(x + px, y + py)) continue;
        if (glyphs.some((g) => (g[0] - px) ** 2 + (g[1] - py) ** 2 < sp * sp)) continue;
        glyphs.push([r1(px), r1(py), r.int(0, 2)]);
      }
    }
    // shuffled so that depletion thins the area evenly rather than from one side
    for (let i = glyphs.length - 1; i > 0; i--) {
      const j = Math.floor(r.next() * (i + 1));
      [glyphs[i], glyphs[j]] = [glyphs[j], glyphs[i]];
    }
    const raw = Array.from({ length: 20 }, () => r.range(0.86, 1.14));
    const outline = raw.map((v, i) => r1(((raw[(i + 19) % 20] + v * 2 + raw[(i + 1) % 20]) / 4) * 100) / 100);
    const faces = Array.from({ length: r.int(2, 3) }, () => {
      const a = r.next() * TAU;
      const d = rad * r.range(0.2, 0.55);
      return [r1(Math.cos(a) * d), r1(Math.sin(a) * d)];
    });
    const d = {
      id: this.nextId++,
      kind,
      name: makeName(r, this.names, DEP_SUFFIX[kind]),
      x: r1(x),
      y: r1(y),
      r: r1(rad),
      amount: max,
      max,
      glyphs,
      outline,
      faces,
      depleted: false,
      irr: kind === 'food' && this.nearRiver(x, y),
      mill: false,
    };
    this.deposits.push(d);
    this.dMap.set(d.id, d);
    return d;
  }

  addAgent(s) {
    const a = {
      id: this.nextId++,
      home: s.id,
      x: s.x,
      y: s.y,
      a: r1(this.rng.next() * TAU),
      goal: 0,
      sense: 0,
      mode: 'rest',
      rest: this.rng.range(0.5, 6),
      plan: null,
      pi: 0,
      w: 0,
      carry: null,
      job: null,
      pid: null,
    };
    this.agents.push(a);
    this.aMap.set(a.id, a);
    return a;
  }

  addStructure(kind, owner, x, y, rot) {
    const def = STRUCTS[kind];
    const mul = this.costMul(x, y);
    const st = {
      id: this.nextId++,
      kind,
      name: makeName(this.rng, this.names, def.suffix),
      owner: owner.id,
      x: r1(x),
      y: r1(y),
      rot: Math.round(rot * 100) / 100,
      mul: Math.round(mul * 100) / 100,
      need: { stone: Math.round(def.need.stone * mul), wood: Math.round(def.need.wood * mul) },
      got: { stone: 0, wood: 0 },
      done: false,
      cond: 1,
      t0: this.t,
    };
    this.structures.push(st);
    this.stMap.set(st.id, st);
    return st;
  }

  // ---------------------------------------------------------------- queries

  isLand(x, y, m = 10) {
    if (x < 30 || y < 30 || x > WORLD.W - 30 || y > WORLD.H - 30) return false;
    const w = this.terrain.wetAt;
    return !(w(x, y) || w(x + m, y) || w(x - m, y) || w(x, y + m) || w(x, y - m));
  }

  findLand(pred, tries = 200, margin = 60) {
    const r = this.rng;
    for (let i = 0; i < tries; i++) {
      const x = r.range(margin, WORLD.W - margin);
      const y = r.range(margin, WORLD.H - margin);
      if (this.isLand(x, y, 14) && pred(x, y)) return [x, y];
    }
    return null;
  }

  roomFor(x, y, d) {
    for (const s of this.settlements) if (dist(x, y, s.x, s.y) < townRadius(s) + d) return false;
    for (const dp of this.deposits) if (dist(x, y, dp.x, dp.y) < dp.r + d) return false;
    for (const st of this.structures) if (dist(x, y, st.x, st.y) < 12 + d) return false;
    return true;
  }

  // Per-town effects of its standing buildings, recomputed every simulated second.
  refreshTown(s) {
    const works = {};
    let cap = SIM.baseCap;
    let reach = SIM.baseReach;
    for (const st of this.structures) {
      if (st.owner !== s.id || !working(st)) continue;
      works[st.kind] = (works[st.kind] || 0) + 1;
      cap += STRUCTS[st.kind].cap;
      if (st.kind === 'tower') reach += st.reachBonus || 0;
    }
    s.works = works;
    s.cap = cap;
    s.reach = reach;
    s.storeCap = SIM.baseStore + SIM.storeBonus * (works.store || 0);
  }

  structMax(kind) {
    return STRUCTS[kind].max ?? Infinity;
  }

  capOf(s) {
    return s.cap ?? SIM.baseCap;
  }

  storeCap(s) {
    return s.storeCap ?? SIM.baseStore;
  }

  reachOf(s) {
    return s.reach ?? SIM.baseReach;
  }

  // A watchtower sees farther the higher it stands above its town.
  towerReach(st) {
    const s = this.sMap.get(st.owner);
    const lift = s ? this.elevAt(st.x, st.y) - this.elevAt(s.x, s.y) : 0;
    return Math.round(110 + Math.max(0, Math.min(140, lift * 0.5)));
  }

  surplus(s, res) {
    return res === 'food' ? s.stock.food > s.pop * 3 + 8 : s.stock[res] > 14;
  }

  lacks(s, res) {
    return res === 'food' ? s.stock.food < s.pop * 1.5 + 2 : s.stock[res] < 3;
  }

  inflight(stId, res) {
    let n = 0;
    for (const a of this.agents) if (a.job && a.job.kind === 'haul' && a.job.st === stId && a.job.res === res && a.carry === res) n++;
    return n;
  }

  // Effort to reach a deposit: distance, plus the climb to get there.
  tripCost(s, d) {
    return dist(s.x, s.y, d.x, d.y) + Math.abs(this.elevAt(d.x, d.y) - this.elevAt(s.x, s.y)) * 0.8;
  }

  nearestDeposit(s, kind) {
    const reach = this.reachOf(s);
    const near = [];
    const far = [];
    for (const d of this.deposits) {
      if (d.depleted || d.amount < 1 || (kind && d.kind !== kind) || !this.canUse(s, d)) continue;
      const entry = [this.tripCost(s, d), d];
      (dist(s.x, s.y, d.x, d.y) <= reach ? near : far).push(entry);
    }
    // beyond the town's reach only when nothing nearer will do; a 物見 widens that reach
    const c = near.length ? near : far;
    if (!c.length) return null;
    c.sort((p, q) => p[0] - q[0]);
    s.farTrips = (s.farTrips || 0) * 0.92 + (near.length ? 0 : 0.08);
    return c.length > 1 && this.rng.chance(0.25) ? c[1][1] : c[0][1];
  }

  missingInReach(s) {
    const reach = this.reachOf(s);
    let missing = 0;
    for (const k of KINDS) {
      if (!this.deposits.some((d) => d.kind === k && !d.depleted && d.amount >= 1 && dist(s.x, s.y, d.x, d.y) <= reach && this.canUse(s, d))) missing++;
    }
    return missing;
  }

  // Trade runs only between towns that both keep a 市.
  tradeFor(s) {
    if (!s.works?.market) return null;
    for (const o of this.settlements) {
      if (o === s || !isActive(o) || !o.works?.market || dist(s.x, s.y, o.x, o.y) > SIM.tradeReach || this.hostile(s, o)) continue;
      for (const res of KINDS) if (this.surplus(s, res) && this.lacks(o, res)) return { o, res };
    }
    return null;
  }

  stats() {
    let towns = 0;
    for (const s of this.settlements) if (isActive(s)) towns++;
    let works = 0;
    for (const st of this.structures) if (st.done) works++;
    let walking = 0;
    let working = 0;
    for (const a of this.agents) {
      if (a.mode !== 'plan' && a.mode !== 'dusk') continue;
      const st = a.plan && a.plan[a.pi];
      if (st && st[0] === 'wait') working++;
      else walking++;
    }
    let pop = 0;
    for (const p of this.persons) if (p.died == null) pop++;
    // what is going wrong right now, for the cartouche
    const alert = [
      this.hazards.flood && `${this.riverName} 洪水`,
      this.hazards.drought && '日照り',
      ...this.settlements.filter((t) => t.famine && !t.ruined).map((t) => `${t.name} 飢饉`),
      this.hazards.slides.length && `山崩れ ${toKanji(this.hazards.slides.length)}`,
      this.raids.length && `打ち壊し ${toKanji(this.raids.length)}`,
    ]
      .filter(Boolean)
      .join('　');
    return { pop, workers: this.agents.length, towns, works, walking, working, year: this.yearAt(this.t), alert };
  }

  // A short note written onto the map (and kept in the chronicle).
  note(x, y, text, kind = 'town', town = null) {
    if (this.quiet) return;
    this.notes.push({ x: r1(x), y: r1(y), text, kind, at: Date.now() });
    if (this.notes.length > 8) this.notes.shift();
    this.log(kind, text, town, x, y);
  }

  // The chronicle (記): every event worth remembering, on the country's own calendar.
  //   kind: town | work | find | life | disaster
  log(kind, text, town = null, x = null, y = null) {
    if (this.quiet) return;
    const c = this.chronicle;
    c.push({ t: Math.floor(this.t), kind, text, town: town ? town.id : null, x: x == null ? null : r1(x), y: y == null ? null : r1(y) });
    // family news is plentiful; keep it from crowding out the country's history
    if (kind === 'life') {
      let lives = 0;
      for (const e of c) if (e.kind === 'life') lives++;
      if (lives > 240) c.splice(c.findIndex((e) => e.kind === 'life'), 1);
    }
    if (c.length > 600) c.splice(0, c.length - 600);
  }

  // ---------------------------------------------------------------- daytime

  step(dt) {
    if (this.yearAt(this.t + dt) !== this.yearAt(this.t)) archiveYear(this);
    this.t += dt;
    const c = this.clocks;
    c.decay += dt;
    if (c.decay >= 6) {
      this.field.decay(Math.pow(0.5, c.decay / SIM.trailHalfLife));
      c.decay = 0;
    }
    for (const a of this.agents) {
      if (a.gone) continue;
      if (a.mode === 'rest') {
        a.rest -= dt;
        if (a.rest <= 0) this.assign(a);
      } else if (a.mode === 'plan') {
        this.runPlan(a, dt);
      }
    }
    c.econ += dt;
    while (c.econ >= 1) {
      c.econ -= 1;
      this.economy(1);
    }
  }

  // Walkers look a few steps ahead and pick a heading that balances going straight,
  // keeping to worn ground, staying dry, and not climbing more than they must.
  move(a, tx, ty, dt, speedMul = 1) {
    const dx = tx - a.x;
    const dy = ty - a.y;
    const d = Math.hypot(dx, dy);
    if (d < 2.5) return true;
    const f = this.field;
    const { elevAt } = this.terrain;
    const wet = (x, y) => this.isWet(x, y);

    // Not getting any closer (rubble, a river bend)? Swing wide for a moment and try again.
    a.chk = (a.chk || 0) + dt;
    if (a.chk > 3) {
      if (a.lastD != null && a.lastD - d < 3) {
        a.detour = 1.8;
        a.dside = this.rng.chance(0.5) ? 1 : -1;
      }
      a.lastD = d;
      a.chk = 0;
    }
    if (a.detour > 0) a.detour -= dt;

    a.sense -= dt;
    if (a.sense <= 0) {
      a.sense = 0.18 + this.rng.next() * 0.1;
      const want = Math.atan2(dy, dx) + (a.detour > 0 ? a.dside * 1.4 : 0);
      if (d < 20 && !(a.detour > 0)) {
        a.goal = want;
      } else {
        const L = SIM.senseDist;
        const e0 = elevAt(a.x, a.y);
        let best = want;
        let bestScore = -Infinity;
        for (const off of OFFS) {
          const ang = want + off;
          const sx = a.x + Math.cos(ang) * L;
          const sy = a.y + Math.sin(ang) * L;
          const tr = f.sample(sx, sy);
          const climb = ((elevAt(sx, sy) - e0) / L) * (1 - this.easeAt(sx, sy));
          const score =
            Math.cos(off) +
            (SIM.trailWeight * tr) / (tr + 0.6) -
            (wet(sx, sy) ? 0.7 : 0) -
            (this.isBlocked(sx, sy) || this.barredFor(a, sx, sy) ? 5 : 0) -
            SIM.climbAvoid * (climb > 0 ? climb : -climb * 0.4) +
            (this.rng.next() - 0.5) * 0.08;
          if (score > bestScore) {
            bestScore = score;
            best = ang;
          }
        }
        a.goal = best;
      }
    }
    let da = a.goal - a.a;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    a.a += da * Math.min(1, dt * 6);
    const cx = Math.cos(a.a);
    const cy = Math.sin(a.a);
    const here = f.sample(a.x, a.y);
    const g = ((elevAt(a.x + cx * 3, a.y + cy * 3) - elevAt(a.x, a.y)) / 3) * (1 - this.easeAt(a.x, a.y));
    const sp =
      (SIM.agentSpeed * speedMul * (wet(a.x, a.y) ? SIM.waterSlow : 1) * (1 + (SIM.roadBoost * here) / (here + 1))) /
      (1 + SIM.climb * (g > 0 ? g : -g * 0.35));
    const stepLen = Math.min(sp * dt, d);
    const nx = a.x + cx * stepLen;
    const ny = a.y + cy * stepLen;
    // rubble cannot be walked through, nor an enemy's 関所; turn aside and look again
    const barred = this.barredFor(a, nx, ny) && !this.barredFor(a, a.x, a.y);
    if ((this.isBlocked(nx, ny) && !this.isBlocked(a.x, a.y)) || barred) {
      if (barred && !a.barNoted) {
        a.barNoted = true;
        const b = this.bars.find((q) => (nx - q.x) ** 2 + (ny - q.y) ** 2 < q.r2);
        if (b) this.deed(this.sMap.get(a.home), this.sMap.get(b.st.owner), 'barred', -1);
      }
      a.goal = a.a + (this.rng.chance(0.5) ? 1.3 : -1.3);
      a.sense = 0.4;
      return false;
    }
    a.x = nx;
    a.y = ny;
    f.deposit(a.x, a.y, SIM.trailDeposit * dt);
    return false;
  }

  begin(a, plan, job) {
    a.plan = plan;
    a.job = job;
    a.mode = 'plan';
    a.pi = -1;
    a.tollAt = null;
    a.barNoted = false;
    this.advance(a);
  }

  advance(a) {
    a.pi++;
    const n = a.plan[a.pi];
    if (n && n[0] === 'wait') a.w = n[1];
    a.sense = 0;
    a.lastD = null;
    a.chk = 0;
    a.gt = 0;
  }

  runPlan(a, dt) {
    for (let guard = 0; guard < 4; guard++) {
      const st = a.plan[a.pi];
      if (!st) return this.endPlan(a);
      if (st[0] === 'go') {
        // the way there is buried; give up and go home
        if (this.isBlocked(st[1], st[2]) && a.job) return this.abort(a);
        // kept from getting there (an enemy's 関所, a way that never opens): give up
        a.gt = (a.gt || 0) + dt;
        if (a.gt > 210 && a.job) return this.abort(a);
        if (!this.move(a, st[1], st[2], dt)) return;
        this.advance(a);
      } else if (st[0] === 'wait') {
        a.w -= dt;
        if (a.w > 0) return;
        this.advance(a);
      } else {
        if (ACTIONS[st[1]].call(this, a, st[2]) === false) return this.abort(a);
        this.advance(a);
      }
    }
  }

  abort(a) {
    const s = this.sMap.get(a.home);
    this.begin(a, [['go', s.x, s.y], ['do', 'store']], null);
  }

  endPlan(a) {
    const s = this.sMap.get(a.home);
    a.plan = null;
    a.job = null;
    a.mode = 'rest';
    a.rest = this.rng.range(1.5, 5);
    a.x = s.x;
    a.y = s.y;
    if (!s.founded) this.found(s);
    if (a.retire) this.removeAgent(a);
  }

  assign(a) {
    const s = this.sMap.get(a.home);
    const r = this.rng;

    // rubble on the roads comes first: the town nearest it sends people to dig
    for (const sl of this.hazards.slides) {
      if (sl.owner !== s.id) continue;
      if (this.agents.filter((o) => o.job && o.job.kind === 'dig' && o.job.slide === sl.id).length >= 3) continue;
      const ang = Math.atan2(s.y - sl.y, s.x - sl.x) + r.range(-0.6, 0.6);
      const ex = sl.x + Math.cos(ang) * (sl.r + 3);
      const ey = sl.y + Math.sin(ang) * (sl.r + 3);
      return this.begin(a, [['go', ex, ey], ['wait', 5], ['do', 'dig', sl.id], ['go', s.x, s.y]], { kind: 'dig', slide: sl.id });
    }

    if (this.sendCrew(a, s)) return;

    for (const st of this.structures) {
      if (st.owner !== s.id || !st.done || st.cond > SIM.repairBelow) continue;
      if (s.stock.wood < 1 || this.agents.some((o) => o.job && o.job.kind === 'repair' && o.job.st === st.id)) continue;
      return this.begin(
        a,
        [['do', 'load', 'wood'], ['go', st.x, st.y], ['wait', 6], ['do', 'fix', st.id], ['go', s.x, s.y]],
        { kind: 'repair', st: st.id },
      );
    }

    if (r.chance(0.65)) {
      for (const st of this.structures) {
        if (st.owner !== s.id || st.done) continue;
        if (this.agents.filter((o) => o.job && o.job.kind === 'haul' && o.job.st === st.id).length >= SIM.haulers) continue;
        for (const res of BUILD_RES) {
          if (s.stock[res] < 1 || st.got[res] + this.inflight(st.id, res) >= st.need[res]) continue;
          return this.begin(
            a,
            [
              ['do', 'load', res],
              ['go', st.x + r.range(-3, 3), st.y + r.range(-3, 3)],
              ['wait', 1.5],
              ['do', 'build', st.id],
              ['go', s.x, s.y],
              ['do', 'store'],
            ],
            { kind: 'haul', st: st.id, res },
          );
        }
      }
    }

    if (s.works?.market && r.chance(0.22)) {
      const tr = this.tradeFor(s);
      if (tr) {
        return this.begin(
          a,
          [['do', 'load', tr.res], ['go', tr.o.x, tr.o.y], ['do', 'give', tr.o.id], ['go', s.x, s.y], ['do', 'store']],
          { kind: 'trade' },
        );
      }
    }

    const pop = s.pop || 1;
    let kind;
    if (s.stock.food < pop * 2 + 3 && r.chance(0.8)) {
      kind = 'food';
    } else {
      const w = { food: s.stock.food < pop * 4 + 6 ? 0.35 : 0, stone: 0.3, wood: 0.3 };
      for (const st of this.structures) {
        if (st.owner !== s.id || st.done) continue;
        for (const res of BUILD_RES) if (st.got[res] < st.need[res] && s.stock[res] < 2) w[res] += 0.5;
      }
      const cap = this.storeCap(s);
      for (const res of BUILD_RES) if (s.stock[res] >= cap) w[res] = 0;
      const sum = w.food + w.stone + w.wood;
      if (sum <= 0 || r.chance(0.12)) return this.leisure(a, s);
      let roll = r.next() * sum;
      kind = KINDS.find((k) => w[k] > 0 && (roll -= w[k]) <= 0) || KINDS.find((k) => w[k] > 0);
    }
    const dep = this.nearestDeposit(s, kind);
    if (!dep) {
      // Do not strip a healthy forest merely because a quarry is exhausted.
      return this.leisure(a, s);
    }
    const face = r.pick(dep.faces);
    this.begin(
      a,
      [
        ['go', dep.x + face[0] + r.range(-2, 2), dep.y + face[1] + r.range(-2, 2)],
        ['do', 'mine', dep.id],
        ['wait', r.range(3, 7)],
        ['do', 'take', dep.id],
        ['go', s.x, s.y],
        ['do', 'store'],
      ],
      { kind: 'gather', dep: dep.id },
    );
  }

  // Nothing needs doing: wander out and back, or call on the next town over.
  leisure(a, s) {
    const r = this.rng;
    let near = null;
    let nd = 1050;
    for (const o of this.settlements) {
      if (o === s || !isActive(o) || this.hostile(s, o)) continue;
      const d = dist(s.x, s.y, o.x, o.y);
      if (d < nd) {
        nd = d;
        near = o;
      }
    }
    if (near && r.chance(0.45)) {
      return this.begin(a, [['go', near.x, near.y], ['wait', r.range(2, 5)], ['go', s.x, s.y]], { kind: 'visit' });
    }
    const own = this.structures.filter((st) => st.owner === s.id && st.done);
    let x;
    let y;
    if (own.length && r.chance(0.6)) {
      const st = r.pick(own);
      x = st.x + r.range(-6, 6);
      y = st.y + r.range(-6, 6);
    } else {
      const ang = r.next() * TAU;
      const d = townRadius(s) + r.range(25, Math.min(320, this.reachOf(s) * 0.6));
      x = s.x + Math.cos(ang) * d;
      y = s.y + Math.sin(ang) * d;
      if (!this.isLand(x, y, 4)) {
        a.rest = 4;
        return;
      }
    }
    this.begin(a, [['go', x, y], ['wait', r.range(3, 9)], ['go', s.x, s.y]], { kind: 'stroll' });
  }

  economy(dt) {
    // who lives where, by age
    const census = new Map();
    for (const p of this.persons) {
      if (p.died != null) continue;
      let c = census.get(p.town);
      if (!c) census.set(p.town, (c = { pop: 0, kids: 0, elders: 0 }));
      c.pop++;
      const age = this.ageOf(p);
      if (age < SIM.adultAge) c.kids++;
      else if (age >= SIM.retireAge) c.elders++;
    }
    const year = this.yearAt(this.t);
    const newYear = year !== this.clocks.year;
    this.clocks.year = year;
    const calendar = almanac(this.seed, this.t);
    if (newYear && calendar.rain !== 1) this.log('season', `この年は${calendar.weather}`);

    for (const s of this.settlements) {
      if (!s.founded) {
        // a party that never arrived: found it anyway once someone lives there, or let it go
        if (this.t - (s.born ?? 0) > 600) {
          if ((census.get(s.id)?.pop || 0) > 0) this.found(s);
          else if (!s.ruined) s.ruined = this.t;
        }
        continue;
      }
      if (s.ruined) continue;
      this.refreshTown(s);
      const c = census.get(s.id) || { pop: 0, kids: 0, elders: 0 };
      const pop = c.pop;
      s.pop = pop;
      s.kids = c.kids;
      s.elders = c.elders;

      if (pop === 0 && !this.agents.some((a) => a.home === s.id)) {
        this.abandon(s);
        continue;
      }

      s.stock.food = Math.max(0, s.stock.food - pop * SIM.foodPerPop * dt);
      // hunger: empty stores, then famine, then flight
      s.hunger = s.stock.food < 1 ? (s.hunger || 0) + dt : Math.max(0, (s.hunger || 0) - 3 * dt);
      if (s.hunger > SIM.hungerGrace && !s.famine) {
        s.famine = { t0: this.t, dead: 0 };
        this.note(s.x, s.y, `${s.name}、飢饉`, 'disaster', s);
      } else if (s.famine && s.hunger === 0) {
        this.log('disaster', `${s.name}の飢饉おさまる${s.famine.dead ? `（没${toKanji(s.famine.dead)}）` : ''}`, s);
        s.famine = null;
      }
      if (s.hunger > SIM.famineFlee && this.rng.chance(dt / 120)) this.flee(s);

      // More households can raise children concurrently, even before the next plaza is built.
      const cooldown = SIM.birthCooldown * Math.pow(SIM.plazaBirth, s.works.plaza || 0) / Math.max(1, pop / 13);
      if (pop < s.cap && s.stock.food >= pop * 1.2 + 4 && this.t - s.birthT > cooldown && this.birth(s)) {
        s.stock.food -= 3;
        s.birthT = this.t;
        s.pop = pop + 1;
        this.growBuildings(s);
        if (s.pop % 10 === 0 && s.pop > (s.peak || 0)) this.note(s.x, s.y, `${s.name}　人${toKanji(s.pop)}`, 'town', s);
        s.peak = Math.max(s.peak || 0, s.pop);
      }
      if (newYear) {
        // Ordinary houses consume materials too. Existing buildings get first call on the last few.
        if (year > 1) {
          s.stock.wood -= Math.min(Math.max(0, s.stock.wood - 4), Math.floor(s.pop / 8));
          s.stock.stone -= Math.min(Math.max(0, s.stock.stone - 4), Math.floor(s.pop / 15));
        }
        s.hist.push([year, s.pop, Math.round(s.stock.food), s.births || 0, s.deaths || 0]);
        if (s.hist.length > 160) s.hist.shift();
        s.births = 0;
        s.deaths = 0;
      }
      if (calendar.term === '秋分') harvestFestival(this, s, year);
      this.planWork(s);
      this.maybeMigrate(s);
      this.reviewLand(s);
    }

    this.lifeTick(dt);
    this.hazardTick(dt);
    this.realmTick(dt);
    this.tolls();

    const mills = this.structures.filter((st) => st.kind === 'mill' && working(st));
    for (const d of this.deposits) {
      if (d.nurseryUntil) this.matureForest(d);
      if (d.depleted) continue;
      if (d.kind === 'food') {
        d.mill = mills.some((m) => dist(m.x, m.y, d.x, d.y) < SIM.millReach);
        const mul = (1 + (d.irr ? SIM.irrigatedBonus : 0) + (d.mill ? SIM.millBonus : 0)) * this.rainFor(d);
        const soil = fertile(d, this.t) ? 1.65 : 1;
        d.amount = Math.min(d.max, d.amount + SIM.fieldRegrow * mul * growthFactor(calendar, d) * soil * dt);
      } else if (d.kind === 'wood') {
        d.amount = Math.min(d.max, d.amount + SIM.forestRegrow * dt);
      }
    }
    for (const st of this.structures) {
      if (!st.done) continue;
      const owner = this.sMap.get(st.owner);
      // an abandoned town's buildings fall to ruin twice as fast, with no one to mend them
      const wear = SIM.wear * (st.abandoned ? 2 : owner?.works?.shrine ? SIM.shrineWear : 1);
      st.cond = Math.max(0.12, st.cond - wear * dt);
    }

    const c = this.clocks;
    if ((c.discover += dt) >= 240) {
      c.discover = 0;
      this.maybeDiscover();
    }
    if ((c.infra += dt) >= 8) {
      c.infra = 0;
      this.maybeBridge();
      this.maybeCut();
    }
    if ((c.busy += dt) >= 45) {
      c.busy = 0;
      this.maybeBusy();
    }
  }

  // ---------------------------------------------------------------- town works

  planWork(s) {
    if (this.t - s.planT < SIM.planCooldown) return;
    const owned = this.structures.filter((st) => st.owner === s.id && TOWN_WORKS.includes(st.kind) && !BORDER_WORKS.includes(st.kind));
    const allowed = Math.min(SIM.maxStructuresPer, 2 + Math.floor(s.pop / 3));
    if (owned.some((st) => !st.done) || owned.length >= allowed) return;
    if (s.stock.stone < 3 || s.stock.wood < 3) return;
    const kind = this.chooseWork(s, owned);
    const site = kind && this.siteForWork(kind, s);
    if (!site) {
      s.planT = this.t - SIM.planCooldown * 0.6;
      return;
    }
    const st = this.addStructure(kind, s, site.x, site.y, site.rot);
    s.planT = this.t;
    if (kind === 'plaza' || kind === 'market' || kind === 'mill') this.note(st.x, st.y, `${st.name}　普請はじまる`, 'work', s);
    else this.log('work', `${st.name}の普請はじまる`, s);
  }

  // Each town builds what it is short of, judged from its own circumstances.
  chooseWork(s, owned) {
    const count = (k) => owned.filter((st) => st.kind === k).length;
    const crowded = s.pop >= this.capOf(s) * 0.85;
    const scap = this.storeCap(s);
    const partners = this.settlements.filter((o) => o !== s && isActive(o) && dist(s.x, s.y, o.x, o.y) <= SIM.tradeReach);
    const w = {
      // full stores call for another 倉, but less so with each one already standing
      store: ((s.stock.stone >= scap - 3 || s.stock.wood >= scap - 3 ? 2.4 : 0.5) + (crowded ? 0.5 : 0)) / (1 + count('store')),
      tower: (this.missingInReach(s) > 0 ? 2.6 : 0.6) + (s.farTrips > 0.3 ? 1.2 : 0),
      market: partners.length && s.pop >= 8 ? 1.1 + (partners.some((o) => o.works?.market) ? 1.4 : 0) : 0,
      plaza: s.pop >= 6 ? (crowded ? 3 : 0.4) : 0,
      shrine: owned.length >= 3 ? 1.1 : 0,
      mill: this.millSite(s) ? (s.stock.food < s.pop * 2 + 4 ? 2.6 : 0.4) : 0,
    };
    let pick = null;
    let best = 0;
    for (const k of TOWN_WORKS) {
      if (!(w[k] > 0) || count(k) >= STRUCTS[k].max) continue;
      const v = w[k] + this.rng.next() * 0.9;
      if (v > best) {
        best = v;
        pick = k;
      }
    }
    return pick;
  }

  siteForWork(kind, s) {
    if (kind === 'mill') return this.millSite(s);
    if (kind === 'watch') return this.watchSite(s);
    if (kind === 'checkpoint') return this.gateSite(s);
    const r = this.rng;
    const tr = townRadius(s);
    const e0 = this.elevAt(s.x, s.y);
    const far = kind === 'tower' ? 75 : 34;
    let pick = null;
    let best = -Infinity;
    for (let k = 0; k < 28; k++) {
      const ang = r.next() * TAU;
      const d = tr + r.range(8, far);
      const x = s.x + Math.cos(ang) * d;
      const y = s.y + Math.sin(ang) * d;
      if (!this.isLand(x, y, 8) || !this.roomFor(x, y, 8)) continue;
      const g = this.avgGrade(x, y, 8);
      let v = -g;
      if (kind === 'tower') v = (this.elevAt(x, y) - e0) / 70 - g * 0.2; // watchtowers want height
      if (kind === 'market') v += this.field.sample(x, y) * 0.5; // markets want the road
      v += r.next() * 0.2;
      if (v > best) {
        best = v;
        pick = { x, y, rot: s.ori + r.range(-0.15, 0.15) };
      }
    }
    return pick;
  }

  // A mill goes on the riverbank, facing the town, where it can water the most fields.
  millSite(s) {
    const river = this.terrain.river;
    // only fields no mill already waters count, so a second mill must earn its place
    const fields = this.deposits.filter((d) => d.kind === 'food' && !d.depleted && !d.mill);
    if (!fields.length) return null;
    let pick = null;
    let best = -Infinity;
    const p = river.pts;
    for (let k = 0; k < p.length - 1; k += 2) {
      const [ax, ay] = p[k];
      if (dist(ax, ay, s.x, s.y) > 180) continue;
      const [bx, by] = p[k + 1];
      const L = Math.hypot(bx - ax, by - ay) || 1;
      let nx = -(by - ay) / L;
      let ny = (bx - ax) / L;
      if (nx * (s.x - ax) + ny * (s.y - ay) < 0) {
        nx = -nx;
        ny = -ny;
      }
      const off = river.width / 2 + 6;
      const x = ax + nx * off;
      const y = ay + ny * off;
      if (!this.isLand(x, y, 3) || !this.roomFor(x, y, 6)) continue;
      const watered = fields.filter((d) => dist(d.x, d.y, x, y) < SIM.millReach).length;
      if (!watered) continue;
      const v = watered - dist(x, y, s.x, s.y) / 200 - this.avgGrade(x, y, 6) * 0.3;
      if (v > best) {
        best = v;
        pick = { x, y, rot: Math.atan2(by - ay, bx - ax) };
      }
    }
    return pick;
  }

  maybeMigrate(s) {
    if (s.pop < SIM.migratePop || this.t - s.migT < SIM.migrateCooldown || s.stock.food < s.pop * 1.5) return;
    if (this.settlements.filter((o) => !o.ruined).length >= SIM.maxSettlements) return;
    if (this.t - (this.clocks.lastMigration ?? -Infinity) < SIM.migrateGap) return;
    const r = this.rng;
    let best = null;
    let bestScore = -Infinity;
    for (let k = 0; k < 70; k++) {
      const x = r.range(70, WORLD.W - 70);
      const y = r.range(70, WORLD.H - 70);
      const d0 = dist(x, y, s.x, s.y);
      if (d0 < 320 || d0 > 1200 || !this.isLand(x, y, 14)) continue;
      if (this.settlements.some((o) => dist(o.x, o.y, x, y) < 300)) continue;
      if (this.deposits.some((d) => dist(d.x, d.y, x, y) < d.r + 18)) continue;
      const site = this.townScore(x, y);
      if (site === -Infinity) continue;
      let score = site - d0 * 0.004 - Math.abs(this.elevAt(x, y) - this.elevAt(s.x, s.y)) / 300;
      // settlers would rather go out onto their own town's ground or nobody's than a neighbour's,
      // and never onto a friend's
      const held = this.ownerAt(x, y);
      if (held && held !== s.id) {
        if (this.friendly(s, this.sMap.get(held))) continue;
        score -= 0.5;
      }
      for (const d of this.deposits) {
        if (d.depleted) continue;
        const dd = dist(d.x, d.y, x, y);
        if (dd < 220) score += d.amount / (dd + 40) / 2;
      }
      if (score > bestScore) {
        bestScore = score;
        best = [x, y];
      }
    }
    if (!best) {
      s.migT = this.t - SIM.migrateCooldown * 0.5;
      return;
    }
    const movers = this.pickSettlers(s);
    const adults = movers.filter((g) => g.adults.some((p) => p.agent));
    if (!adults.length) {
      s.migT = this.t - SIM.migrateCooldown * 0.5;
      return;
    }
    const ns = this.addSettlement(best[0], best[1], false, s);
    const provisions = Math.min(30, Math.floor(s.stock.food * 0.2));
    ns.stock.food = provisions;
    s.stock.food -= provisions;
    let n = 0;
    for (const g of adults) {
      // the settlers found a branch house of their own in the new town
      const base = g.adults[0];
      const nh = this.addHouse(null, ns, this.hMap.get(base.house));
      nh.head = base.id;
      nh.founder = base.id;
      for (const p of [...g.adults, ...g.kids]) {
        this.join(p, nh);
        this.relocate(p, ns);
        n++;
      }
    }
    s.migT = this.t;
    this.clocks.lastMigration = this.t;
    this.note(s.x, s.y, `${s.name}より${toKanji(n)}人発つ`, 'town', s);
    this.log('town', `新しい里${ns.name}へ`, s);
  }

  // Who leaves to found a new town: young couples (with their small children), then young
  // people who are not heirs. Heads of houses and heirs stay.
  pickSettlers(s) {
    const young = (p) => {
      const a = this.ageOf(p);
      return a >= SIM.adultAge + 2 && a <= 34;
    };
    const groups = [];
    const taken = new Set();
    for (const p of this.persons) {
      if (groups.length >= 4) break;
      if (p.died != null || p.town !== s.id || taken.has(p.id) || !young(p) || this.isHeir(p)) continue;
      const q = this.spouseOf(p);
      if (q && (q.town !== s.id || this.isHeir(q))) continue;
      const adults = q ? [p, q] : [p];
      const kids = this.persons.filter((c) => c.died == null && c.town === s.id && c.parents.includes(p.id) && this.ageOf(c) < SIM.adultAge);
      for (const x of [...adults, ...kids]) taken.add(x.id);
      groups.push({ adults, kids });
    }
    return groups;
  }

  // Nobody left: the town is abandoned and its buildings go to ruin.
  abandon(s) {
    s.ruined = this.t;
    s.project = null;
    for (const st of this.structures) if (st.owner === s.id) st.abandoned = true;
    this.note(s.x, s.y, `${s.name}、廃れる`, 'disaster', s);
  }

  // Settlers start their own economy once they reach the new village.

  found(s) {
    s.founded = true;
    s.birthT = this.t;
    s.planT = this.t - SIM.planCooldown + 90;
    s.migT = this.t;
    let pop = 0;
    for (const p of this.persons) if (p.died == null && p.town === s.id) pop++;
    s.pop = pop;
    this.growBuildings(s);
    this.refreshTown(s);
    // whoever held the site gives up the ground nearer to the new town, at the next survey;
    // it may not take that kindly
    const held = this.ownerAt(s.x, s.y);
    this.realm.grants = [...(this.realm.grants || []), { from: held || (s.parent ?? 0), to: s.id }];
    this.clocks.realm = SIM.realmEvery;
    this.note(s.x, s.y, `${s.name}　ひらく`, 'town', s);
    if (held && held !== s.id && !s.rebel) this.settledOn(s, this.sMap.get(held));
  }

  complete(st) {
    st.done = true;
    st.cond = 1;
    this.note(st.x, st.y, `${st.name}　成る`, 'work', this.sMap.get(st.owner));
    if (st.kind === 'bridge') this.applyBridge(st);
    if (st.kind === 'cut') this.applyCut(st);
    if (st.kind === 'tower') st.reachBonus = this.towerReach(st);
    const s = this.sMap.get(st.owner);
    if (s) this.refreshTown(s);
    if (st.kind === 'checkpoint') this.buildBars();
  }

  deplete(d) {
    d.depleted = true;
    d.amount = 0;
    d.goneAt = this.t;
    this.note(d.x, d.y, `${d.name}　尽きる`, 'find');
    // Keep the plot: people can plant new trees here or excavate a deeper seam.
  }

  // New stone and timber are mostly found by watchtowers; without one, finds are rare.
  maybeDiscover() {
    const r = this.rng;
    const towers = this.structures.filter(st => st.kind === 'tower' && working(st));
    const by = towers.length && r.chance(0.8) ? r.pick(towers) : null;
    if (!by && !r.chance(0.35)) return;
    const town = by ? this.sMap.get(by.owner) : r.pick(this.settlements.filter(isActive));
    if (!isActive(town)) return;

    // Look for local shortages. A distant stockpile must not stop exploration here.
    const sites = resourcesNear(this, town);
    const reserve = kind => sites[kind].reduce((n, d) => n + (d.nurseryUntil ? d.max * 0.65 : d.amount), 0);
    const stone = reserve('stone');
    const wood = reserve('wood');
    if (Math.min(stone, wood) >= 90 + town.pop) return;
    const kind = stone < wood ? 'stone' : 'wood';
    const available = (x, y) => dist(town.x, town.y, x, y) <= this.reachOf(town) &&
      this.canUse(town, { x, y }) && !this.isBlocked(x, y) &&
      !this.settlements.some(s => s.project && dist(s.project.x, s.project.y, x, y) < 72);
    const p = by
      ? this.placeDeposit(kind, by.x, by.y, 60, 60 + (by.reachBonus || 110) * 1.3, 40, available)
      : this.placeDeposit(kind, town.x, town.y, 120, 320, 40, available);
    if (!p) return;
    const d = this.addDeposit(kind, ...p);
    this.note(d.x, d.y, by ? `${by.name}より　${d.name}を見つける` : `${d.name}　見つかる`, 'find', town);
  }

  // ---------------------------------------------------------------- shared works

  nearestTown(x, y, within) {
    let owner = null;
    let od = within;
    for (const s of this.settlements) {
      if (!isActive(s)) continue;
      const d = dist(s.x, s.y, x, y);
      if (d < od) {
        od = d;
        owner = s;
      }
    }
    return owner;
  }

  maybeBridge() {
    const { water, gw } = this.terrain;
    const v = this.field.v;
    const hot = [];
    for (let i = 0; i < v.length; i++) if (water[i] === 1 && v[i] > SIM.bridgeTrail) hot.push(i);
    if (!hot.length) return;
    hot.sort((p, q) => v[q] - v[p]);
    const C = WORLD.CELL;
    for (const i of hot.slice(0, 12)) {
      const x = ((i % gw) + 0.5) * C;
      const y = (Math.floor(i / gw) + 0.5) * C;
      if (this.structures.some((st) => st.kind === 'bridge' && dist(st.x, st.y, x, y) < 70)) continue;
      const owner = this.nearestTown(x, y, 500);
      if (!owner) return;
      const { pt, dir } = this.riverAt(x, y);
      const st = this.addStructure('bridge', owner, pt[0], pt[1], Math.atan2(dir[1], dir[0]) + Math.PI / 2);
      st.len = r1(this.terrain.river.width + 8);
      this.note(st.x, st.y, `${st.name}　普請はじまる`, 'work', owner);
      return;
    }
  }

  // Where a well-used path climbs a steep slope, people cut the slope down.
  maybeCut() {
    const { water, grade, elev, gw, gh } = this.terrain;
    const v = this.field.v;
    const hot = [];
    for (let i = 0; i < v.length; i++) {
      if (water[i] || v[i] < SIM.cutTrail || grade[i] < SIM.cutGrade || this.ease[i] > 0.1) continue;
      hot.push(i);
    }
    if (!hot.length) return;
    hot.sort((p, q) => v[q] * grade[q] - v[p] * grade[p]);
    const C = WORLD.CELL;
    for (const i of hot.slice(0, 12)) {
      const ci = i % gw;
      const cj = Math.floor(i / gw);
      const x = (ci + 0.5) * C;
      const y = (cj + 0.5) * C;
      if (this.structures.some((st) => st.kind === 'cut' && dist(st.x, st.y, x, y) < 60)) continue;
      const owner = this.nearestTown(x, y, 450);
      if (!owner || owner.pop < 12) return; // a cutting is a big undertaking
      const ex = elev[cj * gw + Math.min(gw - 1, ci + 1)] - elev[cj * gw + Math.max(0, ci - 1)];
      const ey = elev[Math.min(gh - 1, cj + 1) * gw + ci] - elev[Math.max(0, cj - 1) * gw + ci];
      const st = this.addStructure('cut', owner, x, y, Math.atan2(ey, ex));
      this.note(st.x, st.y, `${st.name}　切通しの普請`, 'work', owner);
      return;
    }
  }

  applyBridge(st) {
    const { water, gw, gh } = this.terrain;
    const C = WORLD.CELL;
    const ux = Math.cos(st.rot);
    const uy = Math.sin(st.rot);
    const half = (st.len || 18) / 2;
    for (let s = -half; s <= half; s += 1) {
      for (let o = -3; o <= 3; o += 1) {
        const x = st.x + ux * s - uy * o;
        const y = st.y + uy * s + ux * o;
        const i = Math.floor(x / C);
        const j = Math.floor(y / C);
        if (i < 0 || j < 0 || i >= gw || j >= gh) continue;
        if (water[j * gw + i] === 1) water[j * gw + i] = 2;
      }
    }
  }

  applyCut(st) {
    const { gw, gh } = this.terrain;
    const C = WORLD.CELL;
    const R = SIM.cutRadius;
    const i0 = Math.max(0, Math.floor((st.x - R) / C));
    const i1 = Math.min(gw - 1, Math.floor((st.x + R) / C));
    const j0 = Math.max(0, Math.floor((st.y - R) / C));
    const j1 = Math.min(gh - 1, Math.floor((st.y + R) / C));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = dist((i + 0.5) * C, (j + 0.5) * C, st.x, st.y) / R;
        if (d >= 1) continue;
        const k = j * gw + i;
        this.ease[k] = Math.max(this.ease[k], SIM.cutEase * (1 - d * d));
      }
    }
  }

  maybeBusy() {
    if (this.t < this.clocks.busyCool) return;
    const bins = new Map();
    for (const a of this.agents) {
      if (a.mode !== 'plan') continue;
      const k = Math.floor(a.x / 28) * 1000 + Math.floor(a.y / 28);
      bins.set(k, (bins.get(k) || 0) + 1);
    }
    let bestK = -1;
    let bestN = 8;
    for (const [k, n] of bins) {
      if (n <= bestN) continue;
      const x = (Math.floor(k / 1000) + 0.5) * 28;
      const y = ((k % 1000) + 0.5) * 28;
      if (this.settlements.some((s) => dist(s.x, s.y, x, y) < townRadius(s) + 12)) continue;
      bestN = n;
      bestK = k;
    }
    if (bestK < 0) return;
    this.note((Math.floor(bestK / 1000) + 0.5) * 28, ((bestK % 1000) + 0.5) * 28, 'にぎわう', 'town');
    this.clocks.busyCool = this.t + 420;
  }

  // ---------------------------------------------------------------- night

  // Break begins: everyone heads home, carrying whatever they had.
  dusk() {
    for (const a of this.agents) {
      if (a.mode === 'plan') {
        a.mode = 'dusk';
        a.sense = 0;
      } else if (a.mode === 'rest') {
        a.mode = 'sleep';
      }
    }
  }

  // Runs on real time while the world is paused, only to walk people home.
  ambient(dt) {
    for (const a of this.agents) {
      if (a.mode !== 'dusk') continue;
      const s = this.sMap.get(a.home);
      if (!this.move(a, s.x, s.y, dt, 1.7)) continue;
      this.tuckIn(a, s);
    }
  }

  sleepAll() {
    for (const a of this.agents) {
      if (a.mode === 'sleep') continue;
      const s = this.sMap.get(a.home);
      a.x = s.x;
      a.y = s.y;
      this.tuckIn(a, s);
    }
  }

  tuckIn(a, s) {
    if (a.carry) s.stock[a.carry] += 1;
    a.carry = null;
    a.plan = null;
    a.job = null;
    a.mode = 'sleep';
    if (!s.founded) this.found(s);
  }

  wake() {
    for (const a of this.agents) {
      if (a.mode === 'sleep') {
        a.mode = 'rest';
        a.rest = this.rng.range(0.3, 9);
      } else if (a.mode === 'dusk') {
        const s = this.sMap.get(a.home);
        this.begin(a, [['go', s.x, s.y], ['do', 'store']], null);
      }
    }
  }
}

function makeSeal(r) {
  const strokes = [];
  const n = r.int(3, 5);
  for (let k = 0; strokes.length < n && k < 60; k++) {
    const a = r.int(0, 8);
    const ax = a % 3;
    const ay = (a / 3) | 0;
    const bx = ax + r.int(-1, 1);
    const by = ay + r.int(-1, 1);
    if (bx < 0 || by < 0 || bx > 2 || by > 2 || (bx === ax && by === ay)) continue;
    const b = by * 3 + bx;
    if (strokes.some((s) => (s[0] === a && s[1] === b) || (s[0] === b && s[1] === a))) continue;
    strokes.push([a, b]);
  }
  return strokes;
}

Object.assign(World.prototype, peopleMethods, hazardMethods, territoryMethods, realmMethods, unrestMethods, landMethods);
