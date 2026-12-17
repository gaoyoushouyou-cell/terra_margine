import { SIM } from './config.js';

// A site is reserved while a crew is at work. No stone or wood is required to restart a
// stalled economy. Labour, travel, time to grow and control of the land are the constraints.
export const TASKS = {
  clear: { label: '開拓', resource: 'food', need: 3, verb: '田を拓いている' },
  green: { label: '緑地化', resource: 'food', need: 2, verb: '緑肥で地力を戻している' },
  plant: { label: '植林', resource: 'wood', need: 3, verb: '苗木を植えている' },
  dig: { label: '発掘', resource: 'stone', need: 4, verb: '石の層を掘っている' },
};

const distance = (s, d) => Math.hypot(s.x - d.x, s.y - d.y);
const active = s => s.founded && !s.ruined;
export const fertile = (d, t) => (d.greenUntil || 0) > t;

export function resourcesNear(w, s) {
  const sites = { food: [], wood: [], stone: [] };
  const reach = w.reachOf(s);
  for (const d of w.deposits) {
    if (distance(s, d) <= reach && w.canUse(s, d)) sites[d.kind].push(d);
  }
  return sites;
}

function legal(w, s, p) {
  if (!active(s) || !w.canUse(s, p) || w.isBlocked(p.x, p.y) || w.isWet(p.x, p.y)) return false;
  if (!p.dep) return w.roomFor(p.x, p.y, 34);
  const d = w.dMap.get(p.dep);
  if (!d || d.nurseryUntil || d.kind !== TASKS[p.kind].resource) return false;
  return p.kind === 'green' ? !d.depleted : d.depleted;
}

function proposals(w, s) {
  const sites = resourcesNear(w, s);
  const food = sites.food.filter(d => !d.depleted);
  const options = [];
  const offer = (kind, priority, site) => options.push({ kind, priority, site });
  const hungry = s.stock.food < s.pop * 1.5 + 4;
  const target = Math.max(1, Math.ceil(s.pop / 9));
  // Irrigation, waterwheels and green manure make a plot more productive than a bare field.
  const yieldUnits = food.reduce((n, d) => n + (d.irr ? 1.25 : 1) + (d.mill ? 0.6 : 0) + (fertile(d, w.t) ? 0.5 : 0), 0);
  const thin = food.filter(d => !fertile(d, w.t)).sort((a, b) => a.amount / a.max - b.amount / b.max)[0];
  if (yieldUnits < target || (hungry && food.length < target + 2)) offer('clear', !food.length ? 120 : hungry ? 92 : 55);
  if (thin && (thin.amount < thin.max * 0.42 || hungry || yieldUnits < target)) {
    offer('green', hungry ? 96 : 46, thin);
  }
  for (const [kind, task] of [['wood', 'plant'], ['stone', 'dig']]) {
    const sources = sites[kind];
    const reserve = sources.reduce((n, d) => n + (d.depleted ? 0 : d.amount), 0);
    const old = sources.filter(d => d.depleted && !d.nurseryUntil && !w.isBlocked(d.x, d.y) &&
      !(s.failedSite?.until > w.t && distance(s.failedSite, d) < 35))
      .sort((a, b) => distance(s, a) - distance(s, b))[0];
    const absent = !sources.some(d => !d.depleted && d.amount >= 1);
    if (kind === 'wood' && sources.some(d => d.nurseryUntil)) continue;
    if (old || reserve < 38 + s.pop * 0.65) {
      const priority = absent ? (s.stock[kind] < 4 ? 100 : 82) : old ? 54 : 38;
      offer(task, priority, old);
    }
  }
  return options.sort((a, b) => b.priority - a.priority);
}

export const landMethods = {
  reviewLand(s) {
    if (s.project && (!legal(this, s, s.project) || this.t - s.project.last > SIM.year * 2)) {
      // A blocked route must not pin all future work to the same inaccessible spot.
      s.failedSite = { x: s.project.x, y: s.project.y, until: this.t + SIM.year };
      s.project = null;
    }
    if (s.project || this.t < (s.reviewAt || 0) || !active(s) || !s.pop) return;
    s.reviewAt = this.t + SIM.landReview;
    const available = (x, y) => {
      const failed = s.failedSite;
      if (failed?.until > this.t && Math.hypot(failed.x - x, failed.y - y) < 35) return false;
      if (this.isBlocked(x, y) || this.isWet(x, y) || !this.canUse(s, { x, y })) return false;
      return !this.settlements.some(o => active(o) && o.project && Math.hypot(o.project.x - x, o.project.y - y) < 72);
    };
    for (const { kind, site } of proposals(this, s)) {
      const task = TASKS[kind];
      let point;
      if (site) {
        if (available(site.x, site.y)) point = [site.x, site.y];
      } else {
        const reach = this.reachOf(s);
        // Try nearby sites first. A long food run can starve a growing settlement.
        point = this.placeDeposit(task.resource, s.x, s.y, 90, Math.min(270, reach), 48, available)
          || this.placeDeposit(task.resource, s.x, s.y, 90, reach, 90, available);
      }
      if (!point) continue;
      s.project = { id: this.nextId++, kind, x: point[0], y: point[1], dep: site?.id, work: 0, last: this.t };
      return;
    }
  },

  sendCrew(a, s) {
    const p = s.project;
    if (!p || a.retire) return false;
    const slots = Math.min(3, TASKS[p.kind].need - p.work);
    let busy = 0;
    for (const worker of this.agents) if (worker.job?.project === p.id && ++busy >= slots) return false;
    this.begin(a, [
      ['go', p.x, p.y], ['wait', 7], ['do', 'develop', p.id], ['go', s.x, s.y],
    ], { kind: 'develop', project: p.id, task: p.kind });
    return true;
  },

  workLand(s, id) {
    const p = s.project;
    if (!p || p.id !== id || !legal(this, s, p)) return false;
    p.last = this.t;
    const task = TASKS[p.kind];
    if (++p.work < task.need) return true;
    const d = p.dep ? this.dMap.get(p.dep) : this.addDeposit(task.resource, p.x, p.y);
    let result;
    if (p.kind === 'green') {
      d.greenUntil = this.t + SIM.greenYears * SIM.year;
      result = '緑肥を入れ、地力が戻る';
    } else if (p.kind === 'plant') {
      d.amount = 0;
      d.depleted = true;
      d.nurseryUntil = this.t + SIM.nurseryTime;
      result = '苗木を植える';
    } else if (p.kind === 'dig') {
      d.depth = (d.depth || 0) + 1;
      d.depleted = false;
      d.amount = d.max;
      result = p.dep ? 'さらに深い石の層を掘り当てる' : '新たな石場を掘り当てる';
    } else {
      d.amount = Math.ceil(d.max * 0.35);
      result = '田を拓く';
    }
    d.developedBy = s.id;
    delete d.goneAt;
    s.landWorks ??= {};
    s.landWorks[p.kind] = (s.landWorks[p.kind] || 0) + 1;
    this.log('land', `${s.name}、${d.name}にて${result}`, s, d.x, d.y);
    s.project = null;
    s.reviewAt = this.t + 12;
    return true;
  },

  matureForest(d) {
    if (!d.nurseryUntil || this.t < d.nurseryUntil) return;
    d.depleted = false;
    d.amount = Math.ceil(d.max * 0.65);
    delete d.nurseryUntil;
    this.log('land', `${d.name}、木が育ち伐採できるようになる`, this.sMap.get(d.developedBy), d.x, d.y);
  },
};
