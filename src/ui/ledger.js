import { el, svg } from './dom.js';
import { searchPage } from './search.js';
import { landPage, landStatus } from './land.js';
import { progressOf, working } from '../sim/world.js';
import { toKanji, yearLabel } from '../sim/names.js';
import { MODES, townColor } from '../render/overlays.js';
import { drawLegendSymbol } from '../render/symbols.js';
import { buildTree } from './familytree.js';
import { KIND_LABEL, LEGEND, doing, lifeLine, townState, lie } from './describe.js';
import { TRAITS, TRAIT_KEYS, STANCES, stanceLabel } from '../sim/realm.js';
import { GROUPS } from '../core/settings.js';
import { SIM } from '../sim/config.js';

// The ledger (帳面): index tabs down the right edge of the map, each opening a page.
//   里  every town and its figures; a town's page has its history, buildings and households
//   家  the households; a house's page has its 系図 and whoever is chosen in it
//   勢  every town as a realm: its temper, its ground, and how it stands with each other town
//   記  the chronicle of the country, on its own calendar
//   図  map modes and the legend
// Pages are rebuilt from the world once a second while open, so their figures stay live.

const TABS = [
  ['search', '探'],
  ['towns', '里'],
  ['land', '拓'],
  ['realm', '勢'],
  ['houses', '家'],
  ['chron', '記'],
  ['map', '図'],
  ['settings', '設'],
];
const CHRON_KINDS = [
  ['all', 'すべて'],
  ['disaster', '災い'],
  ['life', '人'],
  ['work', '普請'],
  ['town', '里'],
  ['realm', '勢力'],
  ['season', '四季'],
  ['land', '開発'],
  ['find', '発見'],
];
const year = (w, t) => `${yearLabel(w.yearAt(t))}年`;
const n0 = (v) => Math.floor(v);

export class Ledger {
  constructor(getWorld, hooks) {
    this.getWorld = getWorld;
    this.hooks = hooks; // { focus(x, y, zoom), select(sel), mode(name) }
    this.state = { tab: null, town: null, house: null, person: null, chron: 'all', ended: false };
    this.root = document.getElementById('ledger');
    this.title = document.getElementById('ledger-title');
    this.body = document.getElementById('ledger-body');
    this.back = document.getElementById('ledger-back');
    this.tabs = document.getElementById('tabs');
    for (const [id, label] of TABS) {
      const title = { search: '人と場所を探す（/）', towns: '里', land: '土地の開発', realm: '勢力', houses: '家と系図', chron: '年代記', map: '図と凡例', settings: '環境設定' }[id];
      this.tabs.append(el('button', { type: 'button', 'data-tab': id, title, 'aria-label': title, onclick: () => this.toggle(id) }, label));
    }
    document.getElementById('ledger-close').addEventListener('click', () => this.close());
    this.back.addEventListener('click', () => this.goBack());
    this.treeKey = null;
  }

  get w() {
    return this.getWorld();
  }

  toggle(tab) {
    if (this.state.tab === tab && !this.root.hidden) this.close();
    else this.open(tab);
  }

  open(tab, patch = {}) {
    this.hooks.stopFollowing();
    this.hooks.select(null);
    if (tab === 'search') this.search = null;
    if (tab === 'towns') this.state.town = null;
    if (tab === 'houses') this.state.house = null;
    Object.assign(this.state, { tab }, patch);
    this.root.hidden = false;
    this.treeKey = null;
    for (const b of this.tabs.children) {
      b.classList.toggle('on', b.dataset.tab === tab);
      b.setAttribute('aria-expanded', String(b.dataset.tab === tab));
    }
    this.render(true);
  }

  close() {
    this.root.hidden = true;
    this.state.tab = null;
    this.search = null;
    for (const b of this.tabs.children) {
      b.classList.remove('on');
      b.setAttribute('aria-expanded', 'false');
    }
    this.hooks.select(null);
  }

  goBack() {
    const s = this.state;
    if (s.tab === 'towns') s.town = null;
    if (s.tab === 'houses') {
      s.house = null;
      s.person = null;
    }
    this.hooks.select(null);
    this.render(true);
  }

  get isOpen() {
    return !this.root.hidden;
  }

  // Called once a second; `hard` also resets scroll (a new page rather than a refresh).
  render(hard = false, periodic = false) {
    if (this.root.hidden) return;
    // Avoid detaching the focused action between keyboard navigation and activation.
    if (periodic && this.body.contains(document.activeElement) && document.activeElement.matches('button:focus-visible')) return;
    const s = this.state;
    const scroll = this.body.scrollTop;
    let page;
    if (s.tab === 'search') page = this.search ??= searchPage(this);
    else if (s.tab === 'towns') page = s.town != null ? this.townPage() : this.townsList();
    else if (s.tab === 'houses') page = s.house != null ? this.housePage() : this.housesList();
    else if (s.tab === 'realm') page = this.realmPage();
    else if (s.tab === 'land') page = landPage(this);
    else if (s.tab === 'chron') page = this.chronicle();
    else if (s.tab === 'map') page = this.mapPage();
    else page = this.settingsPage();
    if (!page) return;
    this.title.textContent = page.title;
    this.back.hidden = !page.back;
    if (page.keep && !hard) {
      page.keep();
      return;
    }
    this.body.replaceChildren(...page.nodes.flat(Infinity).filter(Boolean));
    if (!hard) this.body.scrollTop = scroll;
    else this.body.scrollTop = 0;
    const tree = this.body.querySelector('.tree');
    const ft = tree?.querySelector('svg');
    if (ft) tree.scrollLeft = Number(ft.dataset.focus) - tree.clientWidth / 2;
  }

  // --------------------------------------------------------------- 里

  townsList() {
    const w = this.w;
    const towns = [...w.settlements].filter((s) => s.founded).sort((a, b) => (a.ruined ? 1 : 0) - (b.ruined ? 1 : 0) || b.pop - a.pop);
    const houses = new Map();
    for (const h of w.houses) if (h.ended == null) houses.set(h.town, (houses.get(h.town) || 0) + 1);
    const st = w.stats();
    const rows = towns.map((s) => {
      const [tag, cls] = townState(s);
      const need = Math.max(1, s.pop * 3);
      return el(
        'button',
        { type: 'button', class: `row town${s.ruined ? ' ruined' : ''}`, onclick: () => this.showTown(s) },
        el('span', { class: 'chip', style: `background:${townColor(s, 0.85)}` }),
        el('span', { class: 'name' }, s.name),
        el('span', { class: 'num' }, s.ruined ? '—' : `${s.pop}/${s.cap}`),
        el('span', { class: 'bar' }, el('i', { style: `width:${Math.min(100, (s.stock.food / need) * 100)}%` })),
        el('span', { class: `tag ${cls}` }, tag),
        el('span', { class: 'num dim' }, s.ruined ? '' : `${houses.get(s.id) || 0}家`),
      );
    });
    return {
      title: '里',
      nodes: [
        el('p', { class: 'lead' }, `暦${toKanji(st.year)}年　人${toKanji(st.pop)}　里${toKanji(st.towns)}`),
        el('div', { class: 'thead town' }, el('span'), el('span', {}, '名'), el('span', {}, '人'), el('span', {}, '糧'), el('span', {}, '状'), el('span', {}, '家')),
        ...rows,
      ],
    };
  }

  showTown(s) {
    this.open('towns', { town: s.id });
    this.hooks.select({ type: 'town', ref: s });
    this.hooks.focus(s.x, s.y);
  }

  townPage() {
    const w = this.w;
    const s = w.sMap.get(this.state.town);
    if (!s) return this.townsList();
    const terr = w.territory();
    const k = terr.towns.indexOf(s);
    const total = terr.area.reduce((a, b) => a + b, 0) || 1;
    const share = k >= 0 ? terr.area[k] / total : 0;
    const workers = w.agents.filter((a) => a.home === s.id).length;
    const cap = w.storeCap(s);
    const [tag, cls] = townState(s);

    const stat = (k, v) => [el('dt', {}, k), el('dd', {}, v)];
    const grid = el(
      'dl',
      { class: 'stats' },
      stat('人', `${s.pop} / ${s.cap ?? '—'}`),
      stat('働き手', workers),
      stat('子', s.kids ?? 0),
      stat('老', s.elders ?? 0),
      stat('糧', n0(s.stock.food)),
      stat('石', `${n0(s.stock.stone)} / ${cap}`),
      stat('木', `${n0(s.stock.wood)} / ${cap}`),
      stat('手の届く', `${w.reachOf(s)}歩`),
      stat('勢力', s.ruined ? '—' : `国の${Math.round(share * 100)}%`),
      stat('気風', TRAITS[s.trait] ? `${TRAITS[s.trait].mark}　${TRAITS[s.trait].name}` : '—'),
      stat('不満', s.ruined ? '—' : el('span', { class: s.unrest >= SIM.revoltAt ? 'st-enemy' : s.unrest >= 40 ? 'st-rival' : '' }, `${Math.round(s.unrest || 0)} / 100`)),
      stat('標高', `${Math.round(w.elevAt(s.x, s.y))}　${lie(w.avgGrade(s.x, s.y, 18))}`),
    );

    const works = w.structures
      .filter((st) => st.owner === s.id)
      .map((st) =>
        el(
          'div',
          { class: 'row work' },
          el('span', { class: 'name' }, st.name),
          el('span', { class: 'dim' }, KIND_LABEL[st.kind]),
          el('span', { class: 'bar' + (st.done ? '' : ' plan') }, el('i', { style: `width:${Math.round((st.done ? st.cond : progressOf(st)) * 100)}%` })),
          el('span', { class: 'dim small' }, !st.done ? '普請' : !working(st) ? '荒れ' : `${Math.round(st.cond * 100)}%`),
        ),
      );

    const houses = w.houses
      .filter((h) => h.ended == null && w.persons.some((p) => p.died == null && p.house === h.id && p.town === s.id))
      .map((h) => {
        const members = w.persons.filter((p) => p.died == null && p.house === h.id).length;
        const head = w.pMap.get(h.head);
        return el(
          'button',
          { type: 'button', class: 'row house', onclick: () => this.showHouse(h) },
          el('span', { class: 'name' }, w.houseName(h)),
          el('span', { class: 'dim' }, head ? `当主 ${head.given}（${n0(w.ageOf(head))}）` : ''),
          el('span', { class: 'num' }, `${members}人`),
        );
      });

    const events = w.chronicle
      .filter((c) => c.town === s.id)
      .slice(-8)
      .reverse()
      .map((c) => el('li', {}, el('span', { class: 'yr' }, year(w, c.t)), c.text));

    return {
      title: s.name,
      back: true,
      nodes: [
        el(
          'p',
          { class: 'lead' },
          el('span', { class: 'chip', style: `background:${townColor(s, 0.85)}` }),
          ` 暦${year(w, s.born ?? 0)}ひらく`,
          s.ruined ? `　${year(w, s.ruined)}廃れる` : '',
          el('span', { class: `tag ${cls}` }, tag),
        ),
        grid,
        !s.ruined ? [
          el('h3', {}, '資源地と開発　', link('全ての里 →', () => this.open('land'))),
          landStatus(this, s),
        ] : null,
        w.wantLine(s) ? el('p', { class: 'dim small' }, w.wantLine(s)) : null,
        el('h3', {}, '人の移り変わり'),
        popChart(w, s),
        el('h3', {}, '交わり'),
        s.ruined ? el('p', { class: 'dim' }, '—') : this.tiesOf(s),
        s.ruined ? null : [el('h3', {}, '不満'), this.unrestOf(s)],
        el('h3', {}, '普請'),
        works.length ? works : el('p', { class: 'dim' }, 'まだ無い'),
        el('h3', {}, '家'),
        houses.length ? houses : el('p', { class: 'dim' }, '無し'),
        el('h3', {}, '出来事'),
        events.length ? el('ul', { class: 'events' }, events) : el('p', { class: 'dim' }, 'まだ無い'),
      ],
    };
  }

  // How one town stands with each other town, and why (the figures that make up the standing).
  tiesOf(s) {
    const w = this.w;
    const others = w.settlements.filter((o) => o !== s && o.founded && !o.ruined);
    if (!others.length) return el('p', { class: 'dim' }, 'ほかに里が無い');
    return others
      .map((o) => [o, w.opinionOf(s, o)])
      .sort((p, q) => q[1].v - p[1].v)
      .map(([o, { v, parts }]) => {
        const st = w.stanceOf(s, o);
        return el(
          'div',
          { class: 'tie' },
          el(
            'button',
            { type: 'button', class: 'row tie-row', onclick: () => this.showTown(o) },
            el('span', { class: 'chip', style: `background:${townColor(o, 0.85)}` }),
            el('span', { class: 'name' }, o.name),
            el('span', { class: 'dim small' }, TRAITS[o.trait]?.mark || ''),
            el('span', { class: `stance st-${st}` }, stanceLabel(st)),
            el('span', { class: 'num' }, `${v > 0 ? '+' : ''}${v}`),
          ),
          el('p', { class: 'parts dim small' }, parts.map(([k, x]) => `${k} ${x > 0 ? '+' : ''}${x}`).join('　')),
        );
      });
  }

  // What raises and settles a town's unrest, a year at a time, and what happens when it boils over.
  unrestOf(s) {
    const w = this.w;
    const u = Math.round(s.unrest || 0);
    const parts = w.unrestParts(s);
    const rate = parts.reduce((n, [, v]) => n + v, 0);
    return [
      el('div', { class: 'row work' }, el('span', { class: 'name' }, `不満 ${u}`), el('span', { class: 'dim small' }, rate > 0 ? '募る' : '静まる'), el('span', { class: 'bar' + (u >= SIM.revoltAt ? ' plan' : '') }, el('i', { style: `width:${u}%` })), el('span', { class: 'dim small' }, `${rate > 0 ? '+' : ''}${rate}/年`)),
      el('p', { class: 'parts dim small' }, parts.map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`).join('　')),
      el('p', { class: 'dim small' }, `${SIM.revoltAt}を越えると一揆・政変・独立が起きうる`),
    ];
  }

  // --------------------------------------------------------------- 勢

  realmPage() {
    const w = this.w;
    const towns = w.settlements.filter((s) => s.founded && !s.ruined).sort((a, b) => b.pop - a.pop);
    const terr = w.territory();
    const total = terr.area.reduce((a, b) => a + b, 0) || 1;
    const posts = (s, k) => w.structures.filter((st) => st.owner === s.id && st.kind === k && st.done).length;
    const rows = towns.map((s) => {
      const k = terr.towns.indexOf(s);
      const t = TRAITS[s.trait];
      return el(
        'button',
        { type: 'button', class: 'row realm', onclick: () => this.showTown(s) },
        el('span', { class: 'chip', style: `background:${townColor(s, 0.85)}` }),
        el('span', { class: 'name' }, s.name),
        el('span', { class: 'trait', title: t?.name }, t?.mark || ''),
        el('span', { class: 'num' }, `${Math.round(((k >= 0 ? terr.area[k] : 0) / total) * 100)}%`),
        el('span', { class: 'num dim' }, `${posts(s, 'watch')}・${posts(s, 'checkpoint')}`),
        el('span', { class: `num${s.unrest >= SIM.revoltAt ? ' st-enemy' : ''}` }, Math.round(s.unrest || 0)),
      );
    });

    // every pair at a glance, like a diplomacy screen
    let grid = null;
    if (towns.length >= 2) {
      const head = el('tr', {}, el('th'), towns.map((s) => el('th', { title: s.name }, el('span', { class: 'chip', style: `background:${townColor(s, 0.85)}` }))));
      const body = towns.map((a) =>
        el(
          'tr',
          {},
          el('th', { class: 'rn' }, a.name),
          towns.map((b) => {
            if (a === b) return el('td', { class: 'self' }, '');
            const st = w.stanceOf(a, b);
            return el('td', { class: `st-${st}`, title: `${a.name}と${b.name}　${stanceLabel(st)}（${w.opinionOf(a, b).v}）` }, stanceLabel(st).slice(0, 1));
          }),
        ),
      );
      grid = el('div', { class: 'ties-grid' }, el('table', {}, head, body));
    }

    const events = w.chronicle
      .filter((c) => c.kind === 'realm')
      .slice(-12)
      .reverse()
      .map((c) => el('li', { class: c.x != null ? 'go' : '', onclick: c.x != null ? () => this.hooks.focus(c.x, c.y, 2.2) : null }, el('span', { class: 'yr' }, year(w, c.t)), c.text));

    const traits = el(
      'dl',
      { class: 'stats wide' },
      TRAIT_KEYS.map((k) => [el('dt', {}, `${TRAITS[k].mark}　${TRAITS[k].name}`), el('dd', { class: 'small' }, TRAITS[k].help)]),
    );
    const bands = el('p', { class: 'dim small' }, STANCES.map(([k, label, min]) => `${label}${min > -Infinity ? ` ${min}〜` : ''}`).join('　'), '。交わりの数は気風・縁組・本村と枝村・境・交易・贈りもの・打ち壊しなどの足し合わせで、行いの分は年とともに薄れる');

    return {
      title: '勢力',
      nodes: [
        el('p', { class: 'lead' }, `里${toKanji(towns.length)}　見張り台・関所の数を右に`),
        el('div', { class: 'thead realm' }, el('span'), el('span', {}, '名'), el('span', {}, '風'), el('span', {}, '地'), el('span', {}, '見・関'), el('span', {}, '不満')),
        rows,
        el('h3', {}, '交わり'),
        grid || el('p', { class: 'dim' }, '里がひとつだけ'),
        bands,
        el('h3', {}, '近ごろの勢力の動き'),
        events.length ? el('ul', { class: 'events' }, events) : el('p', { class: 'dim' }, 'まだ無い'),
        el('h3', {}, '気風'),
        traits,
      ],
    };
  }

  // --------------------------------------------------------------- 家

  housesList() {
    const w = this.w;
    const alive = new Map();
    for (const p of w.persons) if (p.died == null) alive.set(p.house, (alive.get(p.house) || 0) + 1);
    const list = w.houses
      .filter((h) => this.state.ended || h.ended == null)
      .sort((a, b) => (alive.get(b.id) || 0) - (alive.get(a.id) || 0) || a.founded - b.founded);
    const rows = list.slice(0, 200).map((h) => {
      const head = w.pMap.get(h.head);
      const town = w.sMap.get(h.town);
      const gens = generations(w, h);
      return el(
        'button',
        { type: 'button', class: `row house${h.ended != null ? ' ruined' : ''}`, onclick: () => this.showHouse(h) },
        el('span', { class: 'name' }, w.houseName(h)),
        el('span', { class: 'dim' }, town ? town.name : ''),
        el('span', { class: 'dim' }, h.ended != null ? `${year(w, h.ended)}絶える` : head ? `${head.given}（${n0(w.ageOf(head))}）` : ''),
        el('span', { class: 'num' }, `${alive.get(h.id) || 0}人`),
        el('span', { class: 'num dim' }, `${toKanji(gens)}代`),
      );
    });
    const toggle = el(
      'label',
      { class: 'check' },
      el('input', {
        type: 'checkbox',
        checked: this.state.ended,
        onchange: (e) => {
          this.state.ended = e.target.checked;
          this.render(true);
        },
      }),
      '絶えた家も見る',
    );
    return {
      title: '家',
      nodes: [el('p', { class: 'lead' }, `家${toKanji(list.filter((h) => h.ended == null).length)}`, toggle), ...rows],
    };
  }

  showHouse(h, personId = null) {
    this.open('houses', { house: h.id, person: personId ?? h.head });
    const p = this.w.pMap.get(this.state.person);
    if (p) this.hooks.select({ type: 'person', ref: p });
  }

  showPerson(p) {
    this.showHouse(this.w.hMap.get(p.house), p.id);
    const town = this.w.sMap.get(p.town);
    if (town) this.hooks.focus(town.x, town.y);
  }

  housePage() {
    const w = this.w;
    const h = w.hMap.get(this.state.house);
    if (!h) return this.housesList();
    const sel = w.pMap.get(this.state.person) || w.pMap.get(h.head);
    const town = w.sMap.get(h.town);
    const parent = h.parent != null ? w.hMap.get(h.parent) : null;
    const branches = w.houses.filter((o) => o.parent === h.id);

    // the tree only changes when someone is born, dies, marries or is chosen
    const living = w.persons.filter((p) => p.house === h.id);
    const key = `${h.id}:${sel?.id}:${living.length}:${living.filter((p) => p.died == null).length}:${living.filter((p) => w.spouseOf(p)).length}`;
    const pick = (p) => {
      this.state.person = p.id;
      this.hooks.select({ type: 'person', ref: p });
      this.render();
    };

    const card = personCard(w, sel, (p) => this.showPerson(p), this.hooks);
    if (key === this.treeKey && this.cardSlot?.isConnected) {
      // same tree: refresh only the person's card, so the tree keeps its scroll
      const slot = this.cardSlot;
      return { title: w.houseName(h), back: true, keep: () => slot.replaceChildren(card), nodes: [] };
    }
    this.treeKey = key;
    this.cardSlot = el('div', { class: 'card-slot' }, card);
    const tree = buildTree(w, h, sel?.id, pick);

    return {
      title: w.houseName(h),
      back: true,
      nodes: [
        el(
          'p',
          { class: 'lead' },
          town ? `${town.name}　` : '',
          `暦${year(w, h.founded)}おこる`,
          h.ended != null ? `　${year(w, h.ended)}絶える` : '',
        ),
        parent || branches.length
          ? el(
              'p',
              { class: 'links' },
              parent ? ['本家 ', link(w.houseName(parent), () => this.showHouse(parent))] : '',
              branches.length ? [parent ? '　' : '', '分家 ', ...branches.slice(0, 6).map((b) => link(w.houseName(b), () => this.showHouse(b)))] : '',
            )
          : null,
        el('h3', {}, '系図'),
        el('div', { class: 'tree' }, tree || el('p', { class: 'dim' }, '記録が残っていない')),
        this.cardSlot,
      ],
    };
  }

  // --------------------------------------------------------------- 記

  chronicle() {
    const w = this.w;
    const f = this.state.chron;
    const chips = el(
      'div',
      { class: 'chips' },
      CHRON_KINDS.map(([k, label]) =>
        el(
          'button',
          {
            type: 'button',
            class: k === f ? 'on' : '',
            onclick: () => {
              this.state.chron = k;
              this.render(true);
            },
          },
          label,
        ),
      ),
    );
    const items = w.chronicle
      .filter((c) => f === 'all' || c.kind === f)
      .slice(-160)
      .reverse()
      .map((c) => {
        const where = c.x != null;
        return el(
          'li',
          { class: `k-${c.kind}${where ? ' go' : ''}`, onclick: where ? () => this.hooks.focus(c.x, c.y, 2.2) : null },
          el('span', { class: 'yr' }, year(w, c.t)),
          el('span', { class: 'kind' }, KIND_MARK[c.kind] || ''),
          el('span', { class: 'txt' }, c.text),
        );
      });
    return {
      title: '年代記',
      nodes: [el('p', { class: 'lead' }, link('歴図で国の変遷を見る →', this.hooks.atlas)), chips,
        items.length ? el('ul', { class: 'events chron' }, items) : el('p', { class: 'dim' }, 'まだ何も起きていない')],
    };
  }

  // --------------------------------------------------------------- 設

  // Built once; later refreshes only move the highlights, so a slider is never rebuilt mid-drag.
  settingsPage() {
    const cur = this.hooks.settings();
    if (this.setNodes) {
      return { title: '環境設定', nodes: this.setNodes, keep: () => this.markSettings(cur) };
    }
    const nodes = [];
    for (const [heading, items] of GROUPS) {
      nodes.push(el('h3', {}, heading));
      for (const [key, label, options, help] of items) {
        let control;
        if (options === 'range') {
          control = el('input', {
            type: 'range',
            min: 0,
            max: 100,
            value: Math.round(cur[key] * 100),
            'aria-label': label,
            oninput: (e) => this.hooks.set(key, Number(e.target.value) / 100),
          });
        } else {
          control = el(
            'div',
            { class: 'seg', role: 'group', 'aria-label': label },
            options.map(([value, text]) =>
              el('button', { type: 'button', 'data-key': key, 'data-value': JSON.stringify(value), onclick: () => this.hooks.set(key, value) }, text),
            ),
          );
        }
        nodes.push(el('div', { class: 'pref' }, el('span', { class: 'p-label' }, label), control, help ? el('span', { class: 'p-help' }, help) : null));
      }
    }

    // the country itself: its seed, and starting over
    const w = this.w;
    const seedIn = el('input', { type: 'text', inputmode: 'numeric', placeholder: '種（空なら新しく）', class: 'seed', 'aria-label': '新しい国の種' });
    nodes.push(
      el('h3', {}, '国'),
      el('div', { class: 'pref' }, el('span', { class: 'p-label' }, '種'), el('span', { class: 'mono', id: 'seed-now' }, String(w.seed)), el('span', { class: 'p-help' }, '同じ種からは同じ地形の国が生まれる')),
      el(
        'div',
        { class: 'pref' },
        el('span', { class: 'p-label' }, '改める'),
        el(
          'div',
          { class: 'reset' },
          seedIn,
          el(
            'button',
            {
              type: 'button',
              class: 'danger',
              onclick: () => {
                const raw = seedIn.value.trim();
                const seed = raw ? Number(raw.replace(/\D/g, '')) >>> 0 : undefined;
                if (window.confirm('この国を閉じて、まっさらな余白から始めますか。\nいまの国は戻りません。')) this.hooks.reset(seed);
              },
            },
            '国を改める',
          ),
        ),
        el('span', { class: 'p-help' }, 'いまの国は消える'),
      ),
      el('p', { class: 'dim small keys' }, 'Space 止める・進める　[ ] 速さ　1〜6 図　L 凡例　, 環境設定　0 全図　H 歴図　/ 探す　Esc 閉じる・追跡を終える'),
    );
    this.setNodes = nodes;
    this.markSettings(cur);
    return { title: '環境設定', nodes };
  }

  markSettings(cur) {
    for (const n of this.setNodes) {
      for (const b of n.querySelectorAll?.('button[data-key]') || []) {
        const v = JSON.parse(b.dataset.value);
        const on = b.dataset.key === 'speed' ? !cur.paused && cur.speed === v : cur[b.dataset.key] === v;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
      const seed = n.querySelector?.('#seed-now');
      if (seed) seed.textContent = String(this.w.seed);
    }
  }

  // --------------------------------------------------------------- 図

  mapPage() {
    if (this.mapNodes) {
      for (const b of this.mapNodes[0].querySelectorAll('button')) b.classList.toggle('on', b.dataset.mode === this.hooks.mode());
      return { title: '図', nodes: this.mapNodes, keep: () => {} };
    }
    const modes = el(
      'div',
      { class: 'modes' },
      MODES.map(([id, label, help], i) =>
        el(
          'button',
          {
            type: 'button',
            'data-mode': id,
            class: id === this.hooks.mode() ? 'on' : '',
            onclick: () => {
              this.hooks.mode(id);
              this.render();
            },
          },
          el('span', { class: 'key' }, String(i + 1)),
          el('span', { class: 'name' }, label),
          el('span', { class: 'dim small' }, help),
        ),
      ),
    );
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const legend = el(
      'dl',
      { class: 'legend-list' },
      LEGEND.map(([key, name, help]) => {
        const c = el('canvas', { width: 44 * dpr, height: 28 * dpr });
        const ctx = c.getContext('2d');
        ctx.scale(dpr, dpr);
        drawLegendSymbol(ctx, key, 44, 28);
        return [el('dt', {}, c, el('span', {}, name)), el('dd', {}, help)];
      }),
    );
    this.mapNodes = [modes, el('h3', {}, '凡例'), legend, el('p', { class: 'dim small' }, '遠くからは近くの人を一つの点にまとめ、大きさで人数を示す。拡大すると一人ずつ見られる。開発図では人を隠し、作業と資源地を表示する。')];
    return { title: '図', nodes: this.mapNodes };
  }
}

const KIND_MARK = { disaster: '災', life: '人', work: '普', town: '里', find: '見', realm: '勢', season: '季', land: '拓' };

function link(text, onclick) {
  return el('button', { type: 'button', class: 'link', onclick }, text);
}

function generations(w, h) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of w.persons) {
    if (p.house !== h.id) continue;
    lo = Math.min(lo, p.gen);
    hi = Math.max(hi, p.gen);
  }
  return hi >= lo ? hi - lo + 1 : 1;
}

function personCard(w, p, go, hooks) {
  if (!p) return el('p', { class: 'dim' }, '人を選ぶと、ここに詳しく出る');
  const house = w.hMap.get(p.house);
  const town = w.sMap.get(p.town);
  const names = (ids) => ids.map((id) => w.pMap.get(id)).filter(Boolean);
  const plink = (q) => link(q.given + (q.died != null ? '†' : ''), () => go(q));
  const spouse = p.spouse != null ? w.pMap.get(p.spouse) : null;
  const rows = [
    ['齢', lifeLine(w, p)],
    ['家', [w.houseName(house), house?.head === p.id ? '（当主）' : '']],
    ['里', town ? town.name : '—'],
    ['親', names(p.parents).length ? names(p.parents).map(plink) : '記録無し'],
    ['連れ合い', spouse ? [plink(spouse), spouse.house !== p.house ? `（${w.houseName(w.hMap.get(spouse.house))}）` : ''] : 'いない'],
    ['子', names(p.children).length ? names(p.children).map(plink) : 'いない'],
    ['いま', doing(w, p) || '—'],
  ];
  return el(
    'div',
    { class: 'person' },
    el('h4', {}, el('span', { class: 'big' }, p.given), el('span', { class: 'dim' }, `　${w.houseName(house)}`)),
    el('div', { class: 'person-actions' },
      link(w.bookmarks.includes(p.id) ? '栞を外す' : '栞を挟む', () => hooks.bookmark(p)),
      p.died == null ? link('地図で追う →', () => hooks.follow(p)) : null),
    el('dl', { class: 'stats wide' }, rows.map(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
  );
}

// Population over the town's recorded years, with births and deaths as ticks beneath.
function popChart(w, s) {
  const h = s.hist || [];
  const W = 300;
  const H = 82;
  if (h.length < 2) return el('p', { class: 'dim' }, 'まだ記録が少ない');
  const max = Math.max(4, ...h.map((r) => r[1]));
  const x = (i) => 6 + (i / (h.length - 1)) * (W - 12);
  const y = (v) => 8 + (1 - v / max) * (H - 30);
  const pts = h.map((r, i) => `${x(i).toFixed(1)},${y(r[1]).toFixed(1)}`).join(' ');
  const ticks = [];
  h.forEach((r, i) => {
    if (r[3]) ticks.push(svg('line', { class: 'pc-birth', x1: x(i), x2: x(i), y1: H - 18, y2: H - 18 - Math.min(8, r[3] * 3) }));
    if (r[4]) ticks.push(svg('line', { class: 'pc-death', x1: x(i), x2: x(i), y1: H - 16, y2: H - 16 + Math.min(8, r[4] * 3) }));
  });
  return el(
    'div',
    { class: 'chart' },
    svg(
      'svg',
      { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': '人の移り変わり' },
      svg('line', { class: 'pc-axis', x1: 6, x2: W - 6, y1: H - 17, y2: H - 17 }),
      svg('polyline', { class: 'pc-line', points: pts }),
      ticks,
      svg('text', { class: 'pc-lbl', x: 6, y: H - 2 }, `${toKanji(h[0][0])}年`),
      svg('text', { class: 'pc-lbl', x: W - 6, y: H - 2, 'text-anchor': 'end' }, `${toKanji(h[h.length - 1][0])}年`),
      svg('text', { class: 'pc-lbl', x: W - 6, y: 10, 'text-anchor': 'end' }, `最多 ${max}人`),
    ),
    el('p', { class: 'dim small' }, '線は人の数。上の目盛りは生まれ、下は没'),
  );
}

