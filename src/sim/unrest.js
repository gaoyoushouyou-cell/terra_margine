import { WORLD, SIM } from './config.js';
import { TRAITS } from './realm.js';

// Trouble inside a town, after the unrest of strategy games (Europa Universalis' unrest and
// rebels, Crusader Kings' factions):
//
//   不満   each town keeps a measure of unrest, 0 to 100. Hunger, crowding, sheer size and war
//          raise it; a 社, 辻 and full granaries settle it. It is worked out from the town's
//          circumstances as [label, points a year] lines, so the ledger can show why.
//   反乱   past a point the town may rise up, in one of three ways:
//            一揆  the hungry or crowded loot the stores and break things
//            政変  the town's rulers are overturned; the new ones may bring a new temper
//            独立  some of its households break away and found a town of their own on its
//                  ground, taking that ground with them, and the two are enemies from then on
//
// And when a town is founded on someone else's ground, the holder may take it badly (settledOn).
//
// Mixed into World; `this` is the world.

const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const isActive = (s) => !!s && s.founded && !s.ruined;

export const unrestMethods = {
  // What is pushing unrest up or down in a town, in points a year.
  unrestParts(s) {
    const parts = [];
    const recent = (t) => t != null && this.t - t < SIM.year * 3;
    if (s.famine) parts.push(['飢饉', 40]);
    else if (s.stock.food < s.pop) parts.push(['糧が乏しい', 10]);
    if (s.pop > (s.cap ?? SIM.baseCap)) parts.push(['人があふれる', 10]);
    if (s.pop >= 70) parts.push(['大きな里はまとまりにくい', Math.ceil((s.pop - 65) / 6)]);
    // ground beyond what its people can hold together (overextension)
    const terr = this.territory();
    const k = terr.towns.indexOf(s);
    const perHead = k >= 0 ? terr.area[k] / (terr.cell * terr.cell) / Math.max(1, s.pop) : 0;
    if (perHead > 95 && s.pop >= 8) parts.push(['広すぎる地', Math.min(20, Math.round((perHead - 95) / 6))]);
    let enemies = 0;
    let raided = false;
    for (const o of this.settlements) {
      if (o === s || !isActive(o)) continue;
      if (this.hostile(s, o)) enemies++;
      const t = this.ties[s.id < o.id ? `${s.id}:${o.id}` : `${o.id}:${s.id}`];
      if (t?.raidBy === o.id && recent(t.raidT)) raided = true;
    }
    // war weighs least on the warlike
    const weary = { hegemon: 4, guard: 8, merchant: 12, peace: 16 }[s.trait] ?? 8;
    if (enemies) parts.push(['戦が続く', enemies * weary]);
    if (raided) parts.push(['打ち壊しを受けた', 12]);
    if (s.trait === 'hegemon' && recent(s.raidT)) parts.push(['戦に駆り出される', 8]);
    if (s.works?.shrine) parts.push(['社', -8]);
    if (s.works?.plaza) parts.push(['辻', -3 * s.works.plaza]);
    if (s.stock.food > s.pop * 3 + 8) parts.push(['蔵が満ちる', -5]);
    parts.push(['日々の落ち着き', -6]);
    return parts;
  },

  unrestTick(s, dt) {
    // a hamlet of a few households does not rise against itself
    const k = s.pop < 6 ? 0 : this.revoltScale ?? 1;
    let rate = 0;
    for (const [, v] of this.unrestParts(s)) rate += v > 0 ? v * k : v;
    s.unrest = Math.max(0, Math.min(100, (s.unrest || 0) + (rate * dt) / SIM.year));
    if (k <= 0 || this.quiet || s.unrest < SIM.revoltAt) return;
    if (this.t - (s.revoltT ?? s.born ?? 0) < SIM.revoltRest) return;
    if (!this.rng.chance(((s.unrest - SIM.revoltAt + 10) / 300) * Math.min(1, dt / SIM.realmEvery))) return;
    s.revoltT = this.t;
    this.revolt(s);
  },

  // The town rises up. Which way depends on what is wrong.
  revolt(s) {
    const r = this.rng;
    if (s.famine || s.stock.food < s.pop) return this.uprising(s);
    const room = this.settlements.filter((o) => !o.ruined).length < SIM.maxSettlements;
    if (s.pop >= 48 && room && r.chance(0.55) && this.secede(s)) return;
    if (r.chance(0.35)) return this.uprising(s);
    this.coup(s);
  },

  // 一揆: stores looted, buildings broken, a few dead.
  uprising(s) {
    const r = this.rng;
    s.stock.food *= 0.5;
    s.stock.stone *= 0.7;
    s.stock.wood *= 0.7;
    const own = this.structures.filter((st) => st.owner === s.id && st.done);
    for (let k = 0; k < 2 && own.length; k++) {
      const st = own.splice(r.int(0, own.length - 1), 1)[0];
      st.cond = Math.max(0.12, st.cond - 0.35);
    }
    let dead = 0;
    for (const p of this.persons) {
      if (p.died != null || p.town !== s.id || p.agent == null || !r.chance(0.04)) continue;
      this.die(p, '一揆');
      dead++;
    }
    s.unrest = 30;
    this.note(s.x, s.y, `${s.name}で一揆${dead ? `、${dead}人死す` : ''}`, 'realm', s);
  },

  // 政変: new rulers, drawn like a new town's temper (so the 覇の多さ setting holds here too).
  coup(s) {
    const old = TRAITS[s.trait];
    s.trait = this.pickTrait();
    const t = TRAITS[s.trait];
    s.unrest = 20;
    s.want = null;
    this.note(s.x, s.y, t === old ? `${s.name}で政変、気風は${t.mark}のまま` : `${s.name}で政変、${old.mark}から${t.mark}（${t.name}）へ`, 'realm', s);
  },

  // 独立: a third of the households leave to found their own town on the town's ground.
  secede(s) {
    const r = this.rng;
    let site = null;
    let best = -Infinity;
    for (let k = 0; k < 70; k++) {
      const x = r.range(70, WORLD.W - 70);
      const y = r.range(70, WORLD.H - 70);
      const d0 = dist(x, y, s.x, s.y);
      if (d0 < 170 || d0 > 440 || this.ownerAt(x, y) !== s.id || !this.isLand(x, y, 14)) continue;
      if (this.settlements.some((o) => !o.ruined && dist(o.x, o.y, x, y) < 170)) continue;
      if (this.deposits.some((d) => dist(d.x, d.y, x, y) < d.r + 18)) continue;
      const v = this.townScore(x, y);
      if (v === -Infinity) continue;
      if (v + r.next() * 0.3 > best) {
        best = v;
        site = [x, y];
      }
    }
    if (!site) return false;
    // households of the town, smallest first; the biggest (the town's leading house) stays
    const count = new Map();
    for (const p of this.persons) if (p.died == null && p.town === s.id) count.set(p.house, (count.get(p.house) || 0) + 1);
    const houses = [...count.keys()].sort((a, b) => count.get(a) - count.get(b)).slice(0, -1);
    const leaving = [];
    let n = 0;
    for (const id of houses) {
      if (n >= s.pop / 3) break;
      const members = this.persons.filter((p) => p.died == null && p.town === s.id && p.house === id);
      if (!members.some((p) => p.agent != null)) continue;
      leaving.push(id);
      n += members.length;
    }
    if (n < 3) return false;

    const ns = this.addSettlement(site[0], site[1], false, s);
    ns.rebel = true;
    ns.trait = this.pickTrait(null, s.trait);
    for (const res of ['food', 'stone', 'wood']) {
      const take = Math.floor(s.stock[res] * 0.3);
      s.stock[res] -= take;
      ns.stock[res] += take;
    }
    for (const id of leaving) {
      const h = this.hMap.get(id);
      if (h) h.town = ns.id;
      for (const p of this.persons) if (p.died == null && p.town === s.id && p.house === id) this.relocate(p, ns);
    }
    this.found(ns);
    s.unrest = 10;
    ns.unrest = 0;
    ns.revoltT = this.t;
    this.deed(s, ns, 'revolt', -80);
    const t = this.tie(s, ns);
    t.st = 'enemy';
    t.stT = Math.round(this.t);
    this.buildBars();
    this.note(ns.x, ns.y, `${s.name}の${n}人、背いて${ns.name}を立てる`, 'realm', s);
    return true;
  },

  // A town has been founded on someone else's ground. The holder may let it be, or take it as a
  // theft and turn on it: a mother town is more forgiving than a stranger, a 覇 town least of all.
  settledOn(s, o) {
    if (!isActive(o) || o === s) return;
    const mother = s.parent === o.id;
    let p = SIM.settleQuarrel * (mother ? 0.5 : 1.5);
    p *= { hegemon: 1.6, guard: 1.3, merchant: 1, peace: 0.5 }[o.trait] ?? 1;
    if (s.trait === 'hegemon') p *= 1.3;
    if (this.rng.chance(Math.min(0.9, p))) {
      this.deed(s, o, 'split', -70);
      const t = this.tie(s, o);
      t.st = 'enemy';
      t.stT = Math.round(this.t);
      this.buildBars();
      this.note(s.x, s.y, mother ? `${s.name}、本村${o.name}の地を割いたと争う` : `${o.name}、地に入った${s.name}と争う`, 'realm', s);
    } else if (!mother) {
      this.deed(s, o, 'split', -15);
      this.log('realm', `${s.name}、${o.name}の地にひらかれる`, s, s.x, s.y);
    }
  },
};
