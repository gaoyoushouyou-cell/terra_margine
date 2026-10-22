import { SIM } from './config.js';
import { hash01 } from '../core/rng.js';

// How towns get on with one another, after strategy games where every realm has a temper and a
// standing with each neighbour (Crusader Kings' opinion, Civilization's agendas).
//
//   気風   each town's temper, fixed at its founding and mostly passed on to the towns it sends out.
//          It decides how hard the town presses its borders and what it does when it wants ground
//          that belongs to someone else.
//   交わり  every pair of towns has a standing, the sum of what they are (temper, kinship by
//          marriage, mother and daughter towns, quarrels over the border) and of what they have
//          done (trade, gifts, tolls, raids). Deeds are remembered, then slowly forgotten.
//          The standing reads as 同盟 友好 平 不和 敵対.
//
// What a town does about ground it wants but cannot work (a quarry in a neighbour's land):
//   覇  presses the border with 見張り台, and when on bad terms sends a party to burn the post that
//       holds the ground, or to drive off the neighbour's people and take the ground outright
//   和  asks a friend to cede it, paying in goods; otherwise trades for what it lacks
//   商  buys the ground from anyone not hostile, and keeps 関所 for the tolls
//   守  never takes, never gives; holds its own with 関所 and 見張り台, and answers raids in kind
//
// Mixed into World; `this` is the world.

export const TRAITS = {
  hegemon: {
    mark: '覇',
    name: '帝国主義',
    help: '版図を広げたがる。境を強く押し、仲の悪い里の見張り台を焼き、望む地を奪う',
    expand: 1.3,
    raid: 1,
    warmth: -8,
    cede: 0,
    guard: 0.8,
    weight: 0.25,
  },
  peace: {
    mark: '和',
    name: '平和主義',
    help: '争わない。足りない地は親しい里に譲ってもらい、飢えた里には糧を送る',
    expand: 0.9,
    raid: 0,
    warmth: 8,
    cede: 1,
    guard: 0.4,
    weight: 0.3,
  },
  merchant: {
    mark: '商',
    name: '重商主義',
    help: '地は買い取る。関所で通行料を取り、市を好む',
    expand: 1,
    raid: 0,
    warmth: 2,
    cede: 0.6,
    guard: 0.9,
    weight: 0.2,
  },
  guard: {
    mark: '守',
    name: '専守',
    help: '攻めず、譲らず。境に関所と見張り台を置いて固め、打ち壊されれば打ち返す',
    expand: 1,
    raid: 0.5,
    warmth: -3,
    cede: 0,
    guard: 1.5,
    weight: 0.25,
  },
};
export const TRAIT_KEYS = Object.keys(TRAITS);

// Standings, from best to worst, with the opinion at which each begins.
export const STANCES = [
  ['ally', '同盟', 50],
  ['friend', '友好', 20],
  ['neutral', '平', -20],
  ['rival', '不和', -50],
  ['enemy', '敵対', -Infinity],
];
const STANCE_RANK = Object.fromEntries(STANCES.map(([k], i) => [k, i]));
export const stanceLabel = (k) => STANCES[STANCE_RANK[k] ?? 2][1];

// Remembered deeds, each with its label and the most it can add up to.
const DEEDS = {
  trade: ['交易', 30],
  gift: ['贈りもの', 40],
  cede: ['地を譲る', 40],
  toll: ['通行料', -15],
  barred: ['関所で止められる', -20],
  raid: ['打ち壊し', -90],
  split: ['地を割かれる', -80],
  revolt: ['背く', -90],
};

const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const pairKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);
const isActive = (s) => !!s && s.founded && !s.ruined;

export const realmMethods = {
  initRelations(saved) {
    this.ties = saved || {};
    this.raids = this.ties._raids || [];
    delete this.ties._raids;
    this.opinions = new Map();
    this.bars = [];
  },

  relationsJSON() {
    return { ...this.ties, _raids: this.raids };
  },

  traitOf(s) {
    return TRAITS[s?.trait] || TRAITS.peace;
  },

  // A temper for a new town: often its mother town's, otherwise drawn by weight. The person's
  // 覇の多さ setting (hegemonScale) multiplies the weight of 覇, and makes a town likelier to keep
  // a 覇 mother's temper and less likely to keep any other (or the reverse, when turned down).
  // `not` rules one temper out.
  pickTrait(parent = null, not = null) {
    const r = this.rng;
    const k = this.hegemonScale ?? 1;
    const keep = 0.6 * Math.min(1, parent?.trait === 'hegemon' ? k : 1 / k);
    if (parent?.trait && parent.trait !== not && r.chance(keep)) return parent.trait;
    const keys = TRAIT_KEYS.filter((k) => k !== not);
    const weight = (k) => TRAITS[k].weight * (k === 'hegemon' ? (this.hegemonScale ?? 1) : 1);
    let roll = r.next() * keys.reduce((n, k) => n + weight(k), 0);
    for (const k of keys) if ((roll -= weight(k)) <= 0) return k;
    return keys[keys.length - 1];
  },

  tie(a, b) {
    const key = pairKey(a.id ?? a, b.id ?? b);
    return (this.ties[key] ||= { ev: {}, st: 'neutral' });
  },

  // Something one town did to another, remembered by both.
  deed(a, b, kind, amount) {
    if (!a || !b || a === b) return;
    const ev = this.tie(a, b).ev;
    const [, cap] = DEEDS[kind];
    const v = (ev[kind] || 0) + amount;
    ev[kind] = cap < 0 ? Math.max(cap, v) : Math.min(cap, v);
  },

  // ---------------------------------------------------------------- opinion

  // Everything that makes up how two towns stand, as [label, value] lines.
  opinionParts(a, b) {
    const ta = this.traitOf(a);
    const tb = this.traitOf(b);
    const parts = [];
    if (a.trait === b.trait) parts.push(a.trait === 'hegemon' ? ['覇を競う', -12] : ['気風が同じ', 12]);
    else parts.push(['気風', Math.round((ta.warmth + tb.warmth) / 2)]);
    if (a.trait === 'hegemon' || b.trait === 'hegemon') parts.push(['覇道を恐れる', -10]);
    // how the two simply get on, the way neighbours do: fixed for each pair
    parts.push(['相性', Math.round((hash01(Math.min(a.id, b.id) * 7919 + Math.max(a.id, b.id)) - 0.5) * 30)]);
    if ((a.parent === b.id || b.parent === a.id) && !a.rebel && !b.rebel) parts.push(['本村と枝村', 25]);
    // people married into a town from the other one
    const wed = this.marriedFrom(a, b) + this.marriedFrom(b, a);
    if (wed) parts.push(['縁組', Math.min(30, wed * 8)]);
    const bs = this.borderStats?.get(pairKey(a.id, b.id));
    if (bs?.edge) {
      // a long shared border rubs, more so for the warlike and the wary
      const touchy = (a.trait === 'hegemon' || a.trait === 'guard' ? 1 : 0) + (b.trait === 'hegemon' || b.trait === 'guard' ? 1 : 0);
      parts.push(['境を接する', -Math.min(18, Math.round(bs.edge * (0.04 + 0.04 * touchy)))]);
    }
    if (bs?.fight) parts.push(['境の争い', -Math.min(30, Math.round(bs.fight * 0.6) + 5)]);
    if (a.want?.owner === b.id || b.want?.owner === a.id) parts.push(['地を望まれる', a.trait === 'hegemon' || b.trait === 'hegemon' ? -16 : -8]);
    const ev = this.tie(a, b).ev;
    for (const k of Object.keys(DEEDS)) if (Math.abs(ev[k] || 0) >= 0.5) parts.push([DEEDS[k][0], Math.round(ev[k])]);
    return parts.filter(([, v]) => v !== 0);
  },

  marriedFrom(a, b) {
    let n = 0;
    for (const p of this.persons) {
      if (p.died != null || p.town !== a.id || !this.spouseOf(p)) continue;
      if (p.parents.some((id) => this.pMap.get(id)?.town === b.id)) n++;
    }
    return n;
  },

  // For every pair of towns: how many cell edges their ground shares, and how many cells one is pressing.
  measureBorders() {
    const { gw, gh, owner, contest } = this.realm;
    const m = new Map();
    const bump = (x, y, f) => {
      const key = pairKey(x, y);
      let e = m.get(key);
      if (!e) m.set(key, (e = { edge: 0, fight: 0 }));
      e[f]++;
    };
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        const k = j * gw + i;
        const o = owner[k];
        if (!o) continue;
        if (contest[k]) bump(o, contest[k], 'fight');
        if (i + 1 < gw && owner[k + 1] && owner[k + 1] !== o) bump(o, owner[k + 1], 'edge');
        if (j + 1 < gh && owner[k + gw] && owner[k + gw] !== o) bump(o, owner[k + gw], 'edge');
      }
    }
    this.borderStats = m;
  },

  opinion(a, b) {
    if (!a || !b || a === b) return 100;
    const o = this.opinions.get(pairKey(a.id, b.id));
    return o ? o.v : 0;
  },

  // The standing and what makes it up, as last surveyed.
  opinionOf(a, b) {
    return this.opinions.get(pairKey(a.id, b.id)) || { v: 0, parts: [] };
  },

  stanceOf(a, b) {
    if (!a || !b || a === b) return 'ally';
    return this.ties[pairKey(a.id, b.id)]?.st || 'neutral';
  },

  hostile(a, b) {
    return this.stanceOf(a, b) === 'enemy';
  },

  friendly(a, b) {
    const st = this.stanceOf(a, b);
    return st === 'ally' || st === 'friend';
  },

  // May town `pid` wear away ground held by `oid`? Not between friends, and only a 覇 town
  // presses a neighbour it has no quarrel with.
  mayPress(pid, oid) {
    const p = this.sMap.get(pid);
    const o = this.sMap.get(oid);
    const st = this.stanceOf(p, o);
    if (st === 'ally' || st === 'friend') return false;
    // nor a mother town its branch village, or the other way, unless they have fallen out
    if (st === 'neutral') return p.trait === 'hegemon' && p.parent !== o.id && o.parent !== p.id;
    return true;
  },

  // Recompute every standing; note when one crosses into another band. On loading a country the
  // figures are worked out again but the bands are left as they were saved (`keep`).
  updateRelations(dt, keep = false) {
    const towns = this.settlements.filter(isActive);
    const fade = Math.pow(0.5, dt / SIM.relHalfLife);
    this.measureBorders();
    this.opinions = new Map();
    for (let i = 0; i < towns.length; i++) {
      for (let j = i + 1; j < towns.length; j++) {
        const a = towns[i];
        const b = towns[j];
        const t = this.tie(a, b);
        for (const k of Object.keys(t.ev)) {
          t.ev[k] *= fade;
          if (Math.abs(t.ev[k]) < 0.2) delete t.ev[k];
        }
        const parts = this.opinionParts(a, b);
        const v = Math.max(-100, Math.min(100, parts.reduce((n, [, x]) => n + x, 0)));
        this.opinions.set(pairKey(a.id, b.id), { v, parts });
        if (keep) continue;
        // a band is left only once the standing is well past its edge, and not within two years
        // of entering it (unless it comes to open enmity), so it does not flicker
        const cur = STANCE_RANK[t.st] ?? 2;
        let next = STANCES.findIndex(([, , min]) => v >= min);
        if (next > cur && v >= STANCES[cur][2] - 10) next = cur;
        if (next < cur && v < STANCES[next][2] + 10) next = cur;
        if (next !== cur && STANCES[next][0] !== 'enemy' && this.t - (t.stT ?? -Infinity) < SIM.year * 2) next = cur;
        if (next !== cur) {
          t.st = STANCES[next][0];
          t.stT = Math.round(this.t);
          if (!this.quiet) this.stanceNote(a, b, next < cur, t.st);
        }
      }
    }
    // a town that is gone keeps no ties
    const live = new Set(towns.map((s) => s.id));
    for (const key of Object.keys(this.ties)) {
      const [x, y] = key.split(':').map(Number);
      if (!live.has(x) || !live.has(y)) delete this.ties[key];
    }
  },

  stanceNote(a, b, better, st) {
    const pair = `${a.name}と${b.name}`;
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y) / 2;
    const text = {
      ally: `${pair}、盟を結ぶ`,
      friend: better ? `${pair}、誼を通じる` : `${pair}の盟、ほどける`,
      neutral: better ? `${pair}、和睦する` : `${pair}、疎遠になる`,
      rival: better ? `${pair}、争いを収める` : `${pair}、不和となる`,
      enemy: `${pair}、争う`,
    }[st];
    if (st === 'ally' || st === 'enemy') this.note(x, y, text, 'realm', a);
    else this.log('realm', text, a, x, y);
  },

  // ---------------------------------------------------------------- the survey, and what towns do

  realmTick(dt) {
    const c = this.clocks;
    if ((c.realm = (c.realm || 0) + dt) < SIM.realmEvery && !this.realm.boot) return;
    const span = c.realm;
    c.realm = 0;
    this.surveyRealm();
    this.updateRelations(span);
    this.buildBars();
    for (const s of this.settlements) {
      if (!isActive(s)) continue;
      s.want = this.covet(s);
      this.unrestTick(s, span);
      if (!isActive(s)) continue;
      this.planBorder(s);
      if (this.t - (s.actT ?? -Infinity) < SIM.actEvery) continue;
      s.actT = this.t + this.rng.range(-20, 20);
      this.weigh(s);
    }
    this.raids = this.raids.filter((rd) => this.t - rd.t0 < 300 && this.agents.some((a) => a.job?.raid === rd.id));
  },

  // Ground lost to a neighbour's pressure.
  landTaken(from, to, cells) {
    if (!from || !to) return;
    if (this.quiet) return;
    const last = this.tie(from, to);
    if (this.t - (last.takenT ?? -Infinity) < 300) return; // one note per stretch of border war
    last.takenT = this.t;
    const x = (from.x + to.x) / 2;
    const y = (from.y + to.y) / 2;
    this.log('realm', `${to.name}、${from.name}の境を押す`, to, x, y);
  },

  // Does the town have enough of a kind within reach on ground it may work (leaving out one deposit)?
  // Fields count by number, enough for its people; stone and wood by what is left in them.
  hasEnough(s, kind, without = null) {
    const reach = this.reachOf(s);
    let mine = 0;
    for (const d of this.deposits) {
      if (d === without || d.kind !== kind || d.depleted || d.amount < 1 || dist(s.x, s.y, d.x, d.y) > reach) continue;
      if (this.canUse(s, d)) mine += kind === 'food' ? 1 : d.amount;
    }
    return mine >= (kind === 'food' ? Math.ceil(s.pop / 10) : 25);
  },

  // The nearest deposit of a kind the town has too little of in its own ground, but a neighbour has.
  covet(s) {
    const reach = this.reachOf(s);
    let pick = null;
    let bd = Infinity;
    for (const kind of ['food', 'stone', 'wood']) {
      if (this.hasEnough(s, kind)) continue;
      for (const d of this.deposits) {
        if (d.kind !== kind || d.depleted || d.amount < 10) continue;
        const dd = dist(s.x, s.y, d.x, d.y);
        if (dd > reach * 1.35 || dd >= bd) continue;
        const o = this.ownerAt(d.x, d.y);
        if (!o || o === s.id || !isActive(this.sMap.get(o))) continue;
        bd = dd;
        pick = { dep: d.id, owner: o, kind };
      }
    }
    // a 覇 town wants a neighbour's rich ground even when it lacks nothing
    if (!pick && s.trait === 'hegemon' && s.pop >= 8) {
      for (const d of this.deposits) {
        if (d.depleted || d.amount < 30) continue;
        const dd = dist(s.x, s.y, d.x, d.y);
        if (dd > reach || dd >= bd) continue;
        const o = this.ownerAt(d.x, d.y);
        const os = this.sMap.get(o);
        if (!o || o === s.id || !isActive(os) || dist(os.x, os.y, d.x, d.y) < SIM.coreHold + 40) continue;
        bd = dd;
        pick = { dep: d.id, owner: o, kind: d.kind, greed: true };
      }
    }
    return pick;
  },

  // A town decides what to do about its neighbours, by its temper.
  weigh(s) {
    const trait = this.traitOf(s);
    // help a friend who is starving
    if (s.stock.food > s.pop * 3 + SIM.aidFood + 6) {
      for (const o of this.settlements) {
        if (!isActive(o) || o === s || !o.famine || dist(s.x, s.y, o.x, o.y) > 700) continue;
        const ok = trait.cede >= 1 ? !this.hostile(s, o) : this.friendly(s, o);
        if (ok && this.sendAid(s, o)) return;
      }
    }
    const want = s.want;
    if (!want) return this.maybeAvenge(s);
    const d = this.dMap.get(want.dep);
    const o = this.sMap.get(want.owner);
    if (!d || !isActive(o)) return;
    const st = this.stanceOf(s, o);
    // buy or beg for it
    if (trait.cede > 0 && st !== 'enemy' && st !== 'rival' && this.askCession(s, o, d)) return;
    // or take it
    if (trait.raid >= 1 && STANCE_RANK[st] >= STANCE_RANK.neutral && this.t - (s.raidT ?? -Infinity) > SIM.raidCooldown && s.pop >= o.pop * 0.5) {
      // a 覇 town raids a neighbour it is merely cool with only when it is no weaker and thinks little of it
      if (st === 'neutral' && !(s.pop >= o.pop * 0.8 && this.opinion(s, o) < 5)) return;
      this.launchRaid(s, o, d);
      return;
    }
    this.maybeAvenge(s);
  },

  // A 守 town that has been raided answers in kind, once.
  maybeAvenge(s) {
    if (this.traitOf(s).raid <= 0 || this.t - (s.raidT ?? -Infinity) < SIM.raidCooldown) return;
    for (const o of this.settlements) {
      if (!isActive(o) || o === s || !this.hostile(s, o)) continue;
      const t = this.tie(s, o);
      if (t.raidBy !== o.id || this.t - (t.raidT ?? -Infinity) > SIM.raidCooldown * 2) continue;
      const post = this.structures.find((st) => st.owner === o.id && (st.kind === 'watch' || st.kind === 'checkpoint') && dist(st.x, st.y, s.x, s.y) < this.reachOf(s) * 1.4);
      if (post) {
        t.raidBy = null;
        this.launchRaid(s, o, null, post);
        return;
      }
    }
  },

  // ---------------------------------------------------------------- ceding ground

  // Ask the holder to give up the ground around a deposit, for a price.
  askCession(s, o, d) {
    const to = this.traitOf(o);
    const v = this.opinion(o, s);
    // nobody gives away what it would then have to ask for itself, nor asks back what it gave
    if (!this.hasEnough(o, d.kind, d)) return false;
    if (d.ceded?.from === s.id && this.t - d.ceded.t < SIM.year * 15) return false;
    // the holder weighs it: what it thinks of the asker, and its temper
    const willing = to.cede * 40 + v + 25 + (s.trait === 'merchant' ? 15 : 0);
    if (willing < 45 || o.trait === 'guard') return false;
    if (dist(o.x, o.y, d.x, d.y) < SIM.coreHold + 40) return false; // never the fields at its door
    const price = Math.round(8 + d.amount / 20);
    const pay = ['food', 'stone', 'wood'].sort((p, q) => s.stock[q] - s.stock[p])[0];
    if (s.stock[pay] < price) return false;
    s.stock[pay] -= price;
    o.stock[pay] += price;
    const n = this.loosen(d.x, d.y, d.r + 22, o.id, s.id, 1);
    if (!n) return false;
    d.ceded = { from: o.id, t: Math.round(this.t) };
    this.deed(s, o, 'cede', 20);
    this.note(d.x, d.y, `${o.name}、${s.name}に${d.name}を譲る`, 'realm', s);
    return true;
  },

  // ---------------------------------------------------------------- aid

  sendAid(s, o) {
    const party = this.idleAgents(s, 2);
    if (!party.length) return false;
    for (const a of party) {
      s.stock.food -= SIM.aidFood / party.length;
      a.carry = 'food';
      this.begin(a, [['go', o.x, o.y], ['do', 'relief', [o.id, SIM.aidFood / party.length]], ['go', s.x, s.y]], { kind: 'aid', to: o.id });
    }
    this.log('realm', `${s.name}、飢える${o.name}へ糧を送る`, s, o.x, o.y);
    return true;
  },

  // People who can be called away from what they are doing: anyone resting or at ordinary work.
  // What they were carrying is counted back into the town's stores.
  idleAgents(s, n) {
    const free = (a) => a.mode === 'rest' || (a.mode === 'plan' && (!a.job || ['gather', 'stroll', 'visit'].includes(a.job.kind)));
    const party = this.agents.filter((a) => a.home === s.id && !a.gone && !a.retire && free(a)).slice(0, n);
    for (const a of party) {
      if (a.carry) s.stock[a.carry] += 1;
      a.carry = null;
    }
    return party;
  },

  // ---------------------------------------------------------------- raids

  // A party sets out to burn the post that holds the ground, or, with no post there, to drive
  // the holder's people off and take the ground itself.
  launchRaid(s, o, d, post = null) {
    if (!post && d) {
      post = this.structures
        .filter((st) => st.owner === o.id && (st.kind === 'watch' || st.kind === 'checkpoint'))
        .find((st) => dist(st.x, st.y, d.x, d.y) < (st.kind === 'watch' ? SIM.watchHold : SIM.gateHold) + d.r);
    }
    // ground under the holder's own roofs is not to be had
    if (!post && d && dist(o.x, o.y, d.x, d.y) < SIM.coreHold + 40) return false;
    const party = this.idleAgents(s, SIM.raidParty);
    if (party.length < 3) return false;
    const tx = post ? post.x : d.x;
    const ty = post ? post.y : d.y;
    const rd = { id: this.nextId++, from: s.id, to: o.id, post: post?.id ?? null, dep: d?.id ?? null, x: tx, y: ty, t0: this.t, hits: 0, lost: 0 };
    this.raids.push(rd);
    s.raidT = this.t;
    for (const a of party) {
      const r = this.rng;
      this.begin(
        a,
        [['go', tx + r.range(-6, 6), ty + r.range(-6, 6)], ['wait', r.range(3, 6)], ['do', 'raze', rd.id], ['go', s.x, s.y], ['do', 'store']],
        { kind: 'raid', raid: rd.id },
      );
    }
    const t = this.tie(s, o);
    t.raidBy = s.id;
    t.raidT = this.t;
    this.deed(s, o, 'raid', -50);
    this.note(s.x, s.y, `${s.name}の者ども、${post ? post.name : d.name}へ押し出す`, 'realm', s);
    return true;
  },

  // One raider reaches the target.
  raze(a, rd) {
    const s = this.sMap.get(rd.from);
    const o = this.sMap.get(rd.to);
    if (!s || !o) return;
    // the defenders turn out: more of them near their town and their posts
    let guard = 0.12 + (dist(o.x, o.y, rd.x, rd.y) < 160 ? 0.2 : 0);
    for (const st of this.structures) {
      if (st.owner === o.id && st.kind === 'watch' && st.done && st.cond >= 0.3 && dist(st.x, st.y, rd.x, rd.y) < 180) guard += 0.12;
    }
    guard *= this.traitOf(o).guard;
    if (this.rng.chance(Math.min(0.6, guard))) {
      rd.lost++;
      const p = this.pMap.get(a.pid);
      if (p && this.rng.chance(0.35)) this.die(p, '争い');
      if (rd.lost === 2 && !rd.done) {
        rd.done = true;
        this.note(rd.x, rd.y, `${o.name}、${s.name}の打ち壊しを退ける`, 'realm', o);
      }
      return;
    }
    rd.hits++;
    const post = rd.post != null ? this.stMap.get(rd.post) : null;
    if (post) {
      post.cond -= 0.3;
      if (post.cond <= 0.12 && !rd.done) {
        rd.done = true;
        this.burn(post, s);
      }
    } else if (rd.hits >= 2 && !rd.done) {
      rd.done = true;
      const dep = this.dMap.get(rd.dep);
      const r = dep ? dep.r + 30 : 40;
      if (this.loosen(rd.x, rd.y, r, o.id, s.id, 0.4)) this.note(rd.x, rd.y, `${s.name}、${o.name}より${dep ? dep.name : '地'}を奪う`, 'realm', s);
    }
  },

  // A post burned to the ground: gone, and the ground it held breaks loose.
  burn(st, by) {
    const o = this.sMap.get(st.owner);
    const r = st.kind === 'watch' ? SIM.watchHold + 20 : SIM.gateHold + 16;
    this.structures.splice(this.structures.indexOf(st), 1);
    this.stMap.delete(st.id);
    if (o) {
      this.loosen(st.x, st.y, r, o.id);
      this.refreshTown(o);
    }
    this.note(st.x, st.y, `${st.name}、${by.name}に焼かれる`, 'realm', by);
    this.buildBars();
  },

  // ---------------------------------------------------------------- 関所

  // Where each 関所 keeps out its town's enemies.
  buildBars() {
    this.bars = [];
    this.gates = [];
    for (const st of this.structures) {
      if (st.kind !== 'checkpoint' || !st.done || st.cond < 0.3 || st.abandoned) continue;
      const o = this.sMap.get(st.owner);
      if (!isActive(o)) continue;
      this.gates.push(st);
      const deny = new Set();
      for (const s of this.settlements) if (isActive(s) && s !== o && this.hostile(s, o)) deny.add(s.id);
      if (deny.size) this.bars.push({ x: st.x, y: st.y, r2: SIM.gateBar ** 2, deny, st });
    }
  },

  barredFor(a, x, y) {
    if (!this.bars.length || a.mode !== 'plan' || !a.job || a.job.kind === 'migrate') return false;
    for (const b of this.bars) if (b.deny.has(a.home) && (x - b.x) ** 2 + (y - b.y) ** 2 < b.r2) return true;
    return false;
  },

  // Strangers passing a 関所 pay their way; friends of the town pass free.
  tolls() {
    for (const st of this.gates || []) {
      const o = this.sMap.get(st.owner);
      if (!o) continue;
      for (const a of this.agents) {
        if (a.mode !== 'plan' || a.home === o.id || a.tollAt === st.id) continue;
        if ((a.x - st.x) ** 2 + (a.y - st.y) ** 2 > 144) continue;
        a.tollAt = st.id;
        const s = this.sMap.get(a.home);
        if (this.stanceOf(s, o) === 'ally') continue;
        const fee = SIM.tollEvery * (o.trait === 'merchant' ? 2 : 1);
        o.stock.food += fee;
        st.tolls = Math.round(((st.tolls || 0) + fee) * 10) / 10;
        this.deed(s, o, 'toll', -0.4);
      }
    }
  },

  // ---------------------------------------------------------------- building for the border

  // 見張り台 and 関所, by the town's temper: toward ground it wants, or against neighbours it fears.
  borderWorks(s, count) {
    const trait = this.traitOf(s);
    const foes = this.foes(s).length;
    const want = s.want ? { hegemon: 2.4, guard: 1.2, merchant: 0.9, peace: 0.2 }[s.trait] : 0;
    return {
      watch: s.pop >= 6 ? (want + foes * trait.guard) / (1 + count('watch') * 0.7) : 0,
      checkpoint: s.pop >= 8 ? (foes * trait.guard + (s.trait === 'merchant' ? 1.2 : 0) + (s.trait === 'guard' ? 1 : 0)) / (1 + count('checkpoint')) : 0,
    };
  },

  // Border works are planned apart from the town's other works, one at a time.
  planBorder(s) {
    if (this.t - (s.borderT ?? s.born ?? 0) < SIM.borderEvery) return;
    s.borderT = this.t;
    const mine = this.structures.filter((st) => st.owner === s.id && (st.kind === 'watch' || st.kind === 'checkpoint'));
    if (mine.some((st) => !st.done) || s.stock.stone < 3 || s.stock.wood < 3) return;
    const count = (k) => mine.filter((st) => st.kind === k).length;
    const w = this.borderWorks(s, count);
    let pick = null;
    let best = 0.9;
    for (const k of ['watch', 'checkpoint']) {
      const v = w[k] + this.rng.next() * 0.5;
      if (count(k) < this.structMax(k) && v > best) {
        best = v;
        pick = k;
      }
    }
    const site = pick && (pick === 'watch' ? this.watchSite(s) : this.gateSite(s));
    if (!site) return;
    const st = this.addStructure(pick, s, site.x, site.y, site.rot);
    this.note(st.x, st.y, `${st.name}　普請はじまる`, 'work', s);
  },

  // Neighbours this town is on bad terms with, nearest first.
  foes(s) {
    return this.settlements
      .filter((o) => isActive(o) && o !== s && STANCE_RANK[this.stanceOf(s, o)] >= STANCE_RANK.rival && dist(s.x, s.y, o.x, o.y) < 800)
      .sort((p, q) => dist(s.x, s.y, p.x, p.y) - dist(s.x, s.y, q.x, q.y));
  },

  // A 見張り台 goes up toward what the town wants, or toward the neighbour it fears, on its own
  // ground or nobody's, high up if it can.
  watchSite(s) {
    const want = s.want && this.dMap.get(s.want.dep);
    const foe = this.foes(s)[0];
    const tgt = want || foe;
    if (!tgt) return null;
    const r = this.rng;
    const e0 = this.elevAt(s.x, s.y);
    const dd = dist(s.x, s.y, tgt.x, tgt.y);
    const own = this.structures.filter((st) => st.owner === s.id && st.kind === 'watch');
    let pick = null;
    let best = -Infinity;
    for (let k = 0; k < 40; k++) {
      const f = r.range(0.35, want ? 0.85 : 0.6);
      const x = s.x + (tgt.x - s.x) * f + r.range(-50, 50);
      const y = s.y + (tgt.y - s.y) * f + r.range(-50, 50);
      if (!this.isLand(x, y, 8) || !this.roomFor(x, y, 10)) continue;
      const o = this.ownerAt(x, y);
      if (o && o !== s.id) continue;
      if (own.some((st) => dist(st.x, st.y, x, y) < SIM.watchHold * 1.6)) continue;
      const v = (this.elevAt(x, y) - e0) / 120 - this.avgGrade(x, y, 8) * 0.25 - dist(x, y, tgt.x, tgt.y) / Math.max(120, dd) + r.next() * 0.2;
      if (v > best) {
        best = v;
        pick = { x, y, rot: s.ori };
      }
    }
    return pick;
  },

  // A 関所 goes where a well-walked road leaves the town's ground for a neighbour's.
  gateSite(s) {
    const { gw, gh, owner } = this.realm;
    const C = this.realm.cell;
    const gates = this.structures.filter((st) => st.kind === 'checkpoint');
    let pick = null;
    let best = 0.2;
    for (let j = 1; j < gh - 1; j++) {
      for (let i = 1; i < gw - 1; i++) {
        const k = j * gw + i;
        if (owner[k] !== s.id) continue;
        let edge = 0;
        for (const n of [k - 1, k + 1, k - gw, k + gw]) if (owner[n] && owner[n] !== s.id) edge = owner[n];
        if (!edge) continue;
        const x = (i + 0.5) * C;
        const y = (j + 0.5) * C;
        const v = this.field.sample(x, y) + (this.hostile(s, this.sMap.get(edge)) ? 0.8 : 0);
        if (v <= best || !this.isLand(x, y, 4) || this.isWet(x, y)) continue;
        if (gates.some((g) => dist(g.x, g.y, x, y) < 90) || !this.roomFor(x, y, 4)) continue;
        best = v;
        // the gate stands across the road
        const e = 6;
        const gx = this.field.sample(x + e, y) - this.field.sample(x - e, y);
        const gy = this.field.sample(x, y + e) - this.field.sample(x, y - e);
        pick = { x, y, rot: Math.atan2(gy, gx) };
      }
    }
    return pick;
  },

  // A short line for the ledger: what the town is after, and from whom.
  wantLine(s) {
    const w = s.want;
    if (!w) return null;
    const d = this.dMap.get(w.dep);
    const o = this.sMap.get(w.owner);
    if (!d || !o) return null;
    return `${o.name}の地にある${d.name}を望む`;
  },

  stanceCount(s) {
    const n = {};
    for (const o of this.settlements) {
      if (!isActive(o) || o === s) continue;
      const st = this.stanceOf(s, o);
      n[st] = (n[st] || 0) + 1;
    }
    return n;
  },
};

