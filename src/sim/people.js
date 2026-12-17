import { SIM } from './config.js';
import { makeName, givenName, toKanji } from './names.js';

// Everyone in the country is a person with a name, a household (家), parents, maybe a spouse
// and children. Adults of working age also have a body on the map (an agent); children and
// the old live in the town without walking about.
//
// Households follow a simple 家 (ie) system:
//   - a household has a head (当主). When the head dies the eldest grown child in the house
//     inherits (家督), then the spouse, then the eldest adult member.
//   - when two people marry, whoever is heir to their house brings the other in.
//     If neither is an heir they found a branch house (分家). A branch takes a house name
//     (屋号) of its own and remembers the house it split from.
//   - children left with no adult are taken in by the largest house in town (養子).
//   - a house with no one left ends (絶家).
//
// These are mixed into World; `this` is the world.

const kin = (a, b) =>
  a.parents.includes(b.id) || b.parents.includes(a.id) || a.parents.some((p) => b.parents.includes(p));

export const peopleMethods = {
  ageOf(p) {
    return ((p.died ?? this.t) - p.born) / SIM.year;
  },

  yearAt(t) {
    return Math.floor(t / SIM.year) + 1;
  },

  houseName(h) {
    return h ? `${h.name}家` : '';
  },

  fullName(p) {
    const h = this.hMap.get(p.house);
    return h ? `${h.name} ${p.given}` : p.given;
  },

  spouseOf(p) {
    const s = p.spouse != null ? this.pMap.get(p.spouse) : null;
    return s && s.died == null ? s : null;
  },

  // ---------------------------------------------------------------- records

  addHouse(name, town, parent = null) {
    const h = {
      id: this.nextId++,
      name: name || makeName(this.rng, this.familyNames),
      town: town.id,
      head: null,
      founder: null,
      parent: parent ? parent.id : null,
      founded: this.t,
      ended: null,
    };
    this.houses.push(h);
    this.hMap.set(h.id, h);
    return h;
  },

  addPerson({ house, town, born, parents = [] }) {
    const p = {
      id: this.nextId++,
      given: givenName(this.rng),
      house: house.id,
      town: town.id,
      born,
      died: null,
      cause: null,
      parents: parents.map((x) => x.id),
      spouse: null,
      children: [],
      agent: null,
      gen: parents.length ? Math.max(...parents.map((x) => x.gen)) + 1 : 0,
    };
    for (const par of parents) par.children.push(p.id);
    this.persons.push(p);
    this.pMap.set(p.id, p);
    return p;
  },

  spawnAgentFor(p) {
    const s = this.sMap.get(p.town);
    const a = this.addAgent(s);
    a.pid = p.id;
    p.agent = a.id;
    return a;
  },

  removeAgent(a) {
    if (a.gone) return;
    a.gone = true;
    const home = this.sMap.get(a.home);
    if (a.carry && home) home.stock[a.carry] += 1;
    a.carry = null;
    const p = this.pMap.get(a.pid);
    if (p) p.agent = null;
    this.agentsDirty = true;
  },

  sweepAgents() {
    if (!this.agentsDirty) return;
    this.agents = this.agents.filter((a) => !a.gone);
    this.aMap = new Map(this.agents.map((a) => [a.id, a]));
    this.agentsDirty = false;
  },

  // The first families of a new country: two couples per town, each with a grown child.
  genesisPeople(s) {
    const Y = SIM.year;
    const r = this.rng;
    for (let k = 0; k < 2; k++) {
      const h = this.addHouse(null, s);
      const a = this.addPerson({ house: h, town: s, born: this.t - r.range(28, 38) * Y });
      const b = this.addPerson({ house: h, town: s, born: this.t - r.range(26, 36) * Y });
      a.spouse = b.id;
      b.spouse = a.id;
      h.head = a.id;
      h.founder = a.id;
      this.addPerson({ house: h, town: s, born: this.t - r.range(14.2, 17) * Y, parents: [a, b] });
    }
    for (const p of this.persons) if (p.town === s.id && !p.agent) this.spawnAgentFor(p);
  },

  // Older saves had workers but no people: give each one a name, an age and a house.
  adoptAgents() {
    const Y = SIM.year;
    const r = this.rng;
    for (const s of this.settlements) {
      const mine = this.agents.filter((a) => a.home === s.id && a.pid == null);
      for (let i = 0; i < mine.length; i += 2) {
        const h = this.addHouse(null, s);
        const a = this.addPerson({ house: h, town: s, born: this.t - r.range(20, 48) * Y });
        mine[i].pid = a.id;
        a.agent = mine[i].id;
        h.head = a.id;
        h.founder = a.id;
        if (mine[i + 1]) {
          const b = this.addPerson({ house: h, town: s, born: this.t - r.range(18, 46) * Y });
          mine[i + 1].pid = b.id;
          b.agent = mine[i + 1].id;
          a.spouse = b.id;
          b.spouse = a.id;
        }
      }
    }
  },

  // ---------------------------------------------------------------- life

  lifeTick(dt) {
    const Y = SIM.year;
    const r = this.rng;
    for (const p of this.persons) {
      if (p.died != null) continue;
      const s = this.sMap.get(p.town);
      if (!s || !s.founded || s.ruined) continue;
      const age = (this.t - p.born) / Y;

      if (s.hunger > SIM.hungerGrace) {
        const f = SIM.starveRate * Math.min(3, s.hunger / 120) * (age < 6 || age > 60 ? 2 : 1);
        if (r.next() < f * dt) {
          this.die(p, '飢え');
          continue;
        }
      }
      const q = age < 5 ? 0.015 : age < 45 ? 0.003 : 0.003 + 0.03 * Math.exp((age - 60) / 8);
      if (r.next() < (q * dt) / Y) {
        this.die(p, age >= 55 ? '老い' : '病');
        continue;
      }

      if (!p.agent && age >= SIM.adultAge && age < SIM.retireAge && this.agents.length < SIM.maxAgents) {
        this.spawnAgentFor(p);
      } else if (p.agent && age >= SIM.retireAge) {
        // the old stop going out to work; they finish today's errand first
        const a = this.aMap.get(p.agent);
        if (!a) p.agent = null;
        else if (a.mode === 'rest' || a.mode === 'sleep') this.removeAgent(a);
        else a.retire = true;
      }
    }
    for (const s of this.settlements) {
      if (s.founded && !s.ruined && r.next() < (SIM.marryRate * dt) / Y) this.matchmake(s);
    }
    this.sweepAgents();
    if ((this.clocks.prune = (this.clocks.prune || 0) + dt) > Y * 4) {
      this.clocks.prune = 0;
      this.prunePeople();
    }
  },

  die(p, cause) {
    if (p.died != null) return;
    const age = this.ageOf(p);
    p.died = this.t;
    p.cause = cause;
    if (p.agent) {
      const a = this.aMap.get(p.agent);
      if (a) this.removeAgent(a);
      p.agent = null;
    }
    const s = this.sMap.get(p.town);
    if (cause === '飢え' && s?.famine) s.famine.dead++;
    if (s) s.deaths = (s.deaths || 0) + 1;
    const h = this.hMap.get(p.house);
    if (h && h.head === p.id) {
      this.log('life', `${this.houseName(h)}当主 ${p.given}、没す（${toKanji(age)}）`, s);
      this.succeed(h, p);
    }
  },

  // 家督: pass the house on, or see it taken in, or see it end.
  succeed(h, prev) {
    const members = this.persons.filter((m) => m.died == null && m.house === h.id);
    const adult = (m) => this.ageOf(m) >= SIM.adultAge;
    const byAge = (a, b) => a.born - b.born;
    const children = prev.children
      .map((id) => this.pMap.get(id))
      .filter((c) => c && c.died == null && c.house === h.id && adult(c))
      .sort(byAge);
    const spouse = this.spouseOf(prev);
    const heir =
      children[0] || (spouse && spouse.house === h.id ? spouse : null) || members.filter(adult).sort(byAge)[0] || null;
    const town = this.sMap.get(h.town);
    if (heir) {
      h.head = heir.id;
      return;
    }
    if (members.length) {
      const counts = new Map();
      for (const m of this.persons) if (m.died == null && m.town === members[0].town && m.house !== h.id) counts.set(m.house, (counts.get(m.house) || 0) + 1);
      let foster = null;
      let most = 0;
      for (const [id, n] of counts) {
        if (n > most) {
          most = n;
          foster = this.hMap.get(id);
        }
      }
      if (foster) {
        for (const m of members) m.house = foster.id;
        this.log('life', `${this.houseName(h)}の子ら、${this.houseName(foster)}に引き取られる`, town);
      } else {
        h.head = members.sort(byAge)[0].id;
        return;
      }
    }
    h.ended = this.t;
    h.head = null;
    this.log('life', `${this.houseName(h)}、絶える`, town);
  },

  isHeir(p) {
    const h = this.hMap.get(p.house);
    if (!h) return false;
    if (h.head === p.id) return true;
    const head = this.pMap.get(h.head);
    if (!head) return false;
    const eldest = head.children
      .map((id) => this.pMap.get(id))
      .filter((c) => c && c.died == null && c.house === h.id)
      .sort((a, b) => a.born - b.born)[0];
    return eldest === p;
  },

  singlesIn(s) {
    return this.persons.filter((p) => {
      if (p.died != null || p.town !== s.id || this.spouseOf(p)) return false;
      const age = this.ageOf(p);
      return age >= SIM.marryMin && age <= SIM.marryMax;
    });
  },

  matchmake(s) {
    const r = this.rng;
    const singles = this.singlesIn(s);
    if (singles.length >= 2) {
      const a = r.pick(singles);
      const b = r.pick(singles.filter((x) => x !== a && !kin(a, x)));
      if (b) this.wed(a, b);
      return;
    }
    // nobody at home: look to the nearest town that has someone
    if (singles.length === 1 && r.chance(0.5)) {
      const a = singles[0];
      const others = this.settlements
        // no one marries into a town their own is at odds with
        .filter((o) => o !== s && o.founded && !o.ruined && Math.hypot(o.x - s.x, o.y - s.y) < SIM.matchReach && !['rival', 'enemy'].includes(this.stanceOf(s, o)))
        .sort((p, q) => Math.hypot(p.x - s.x, p.y - s.y) - Math.hypot(q.x - s.x, q.y - s.y));
      for (const o of others) {
        const b = this.singlesIn(o).find((x) => !kin(a, x));
        if (b) return this.wed(a, b);
      }
    }
  },

  wed(a, b) {
    a.spouse = b.id;
    b.spouse = a.id;
    const ha = this.hMap.get(a.house);
    const hb = this.hMap.get(b.house);
    let mover;
    if (this.isHeir(a)) {
      this.join(b, ha);
      mover = b;
    } else if (this.isHeir(b)) {
      this.join(a, hb);
      mover = a;
    } else {
      const base = a.born <= b.born ? a : b;
      const other = base === a ? b : a;
      const town = this.sMap.get(base.town);
      const nh = this.addHouse(null, town, this.hMap.get(base.house));
      nh.head = base.id;
      nh.founder = base.id;
      this.join(base, nh);
      this.join(other, nh);
      mover = other;
    }
    const home = this.sMap.get(mover === a ? b.town : a.town);
    const h = this.hMap.get(mover.house);
    if (mover.town !== home.id) {
      this.log('life', `${this.sMap.get(mover.town).name}の${mover.given}、${home.name}の${this.houseName(h)}へ縁づく`, home);
      this.relocate(mover, home);
    } else {
    }
  },

  join(p, h) {
    const old = this.hMap.get(p.house);
    p.house = h.id;
    if (old && old !== h && old.head === p.id) this.succeed(old, p);
    if (old && old !== h && old.ended == null && !this.persons.some((m) => m.died == null && m.house === old.id)) {
      old.ended = this.t;
      old.head = null;
    }
  },

  relocate(p, dest) {
    p.town = dest.id;
    const a = p.agent != null ? this.aMap.get(p.agent) : null;
    if (!a) return;
    const old = this.sMap.get(a.home);
    if (a.carry && old) old.stock[a.carry] += 1;
    a.carry = null;
    a.home = dest.id;
    if (a.mode === 'sleep') {
      a.x = dest.x;
      a.y = dest.y;
    } else if (a.mode !== 'dusk') {
      this.begin(a, [['go', dest.x, dest.y]], { kind: 'migrate' });
    }
  },

  // A town ready to grow has a child, if it has a couple young enough.
  birth(s) {
    const couples = [];
    for (const p of this.persons) {
      if (p.died != null || p.town !== s.id) continue;
      const q = this.spouseOf(p);
      if (!q || q.town !== s.id || p.id > q.id) continue;
      const ap = this.ageOf(p);
      const aq = this.ageOf(q);
      if (ap < SIM.marryMin || aq < SIM.marryMin || ap > SIM.birthMax || aq > SIM.birthMax) continue;
      couples.push([p, q, 1 / (1 + p.children.length)]);
    }
    if (!couples.length) return null;
    let roll = this.rng.next() * couples.reduce((n, c) => n + c[2], 0);
    const [a, b] = couples.find((c) => (roll -= c[2]) <= 0) || couples[0];
    s.births = (s.births || 0) + 1;
    return this.addPerson({ house: this.hMap.get(a.house), town: s, born: this.t, parents: [a, b] });
  },

  // Hunger drives households away to a town that can feed them.
  flee(s) {
    const houses = new Map();
    for (const p of this.persons) if (p.died == null && p.town === s.id) houses.set(p.house, (houses.get(p.house) || 0) + 1);
    if (!houses.size) return;
    const dest = this.settlements
      .filter((o) => o !== s && o.founded && !o.ruined && o.stock.food > o.pop * 2 && Math.hypot(o.x - s.x, o.y - s.y) < 700 && !this.hostile(s, o))
      .sort((p, q) => Math.hypot(p.x - s.x, p.y - s.y) - Math.hypot(q.x - s.x, q.y - s.y))[0];
    if (!dest) return;
    const h = this.hMap.get(this.rng.pick([...houses.keys()]));
    for (const p of this.persons) if (p.died == null && p.town === s.id && p.house === h.id) this.relocate(p, dest);
    this.note(s.x, s.y, `${this.houseName(h)}、飢えて${dest.name}へ移る`, 'disaster', s);
  },

  // Keep the dead who still matter to the living (three generations up, and every head and founder);
  // let the rest pass out of the record so the save stays small.
  prunePeople() {
    if (this.persons.length < 1400) return;
    const keep = new Set();
    const up = (id, depth) => {
      const p = this.pMap.get(id);
      if (!p || depth > 3 || keep.has(id)) return;
      keep.add(id);
      if (p.spouse != null) keep.add(p.spouse);
      for (const par of p.parents) up(par, depth + 1);
    };
    for (const p of this.persons) if (p.died == null) up(p.id, 0);
    for (const id of this.bookmarks) keep.add(id);
    for (const h of this.houses) {
      if (h.head != null) keep.add(h.head);
      if (h.founder != null) keep.add(h.founder);
    }
    const cutoff = this.t - SIM.year * 30;
    this.persons = this.persons.filter((p) => p.died == null || keep.has(p.id) || p.died > cutoff);
    this.pMap = new Map(this.persons.map((p) => [p.id, p]));
    const live = new Set();
    for (const p of this.persons) live.add(p.house);
    const ended = this.houses.filter((h) => h.ended != null && !live.has(h.id));
    if (ended.length > 200) {
      const drop = new Set(ended.slice(0, ended.length - 200).map((h) => h.id));
      this.houses = this.houses.filter((h) => !drop.has(h.id));
      this.hMap = new Map(this.houses.map((h) => [h.id, h]));
    }
  },
};
