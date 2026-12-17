import { el } from './dom.js';
import { TASKS, fertile, resourcesNear } from '../sim/land.js';
import { SIM } from '../sim/config.js';
import { townColor } from '../render/overlays.js';
import { yearLabel } from '../sim/names.js';

const bar = (n, max) => el('span', { class: 'bar' }, el('i', { style: `width:${100 * Math.max(0, Math.min(1, n / max))}%` }));
const button = (name, onclick) => el('button', { type: 'button', class: 'link', onclick }, name);

export function landStatus(ledger, s) {
  const w = ledger.w;
  const p = s.project;
  const sites = resourcesNear(w, s);
  const crews = p && w.agents.filter(a => a.job?.project === p.id && a.mode === 'plan').length;
  const task = p && TASKS[p.kind];
  const supplies = [['food', '田'], ['wood', '森'], ['stone', '石場']].map(([kind, name]) => {
    const plots = sites[kind].filter(d => !d.depleted);
    const sum = plots.reduce((n, d) => n + d.amount, 0);
    const max = plots.reduce((n, d) => n + d.max, 0);
    return el('div', { class: 'supply ' + kind },
      el('span', {}, name, el('b', {}, plots.length)),
      bar(sum, max || 1), el('span', { class: 'num' }, max ? Math.round(100 * sum / max) + '%' : '—'));
  });
  return el('div', { class: 'land-status' },
    el('div', { class: 'supplies' }, supplies),
    p ? el('button', {
      type: 'button', class: 'project-row', title: '現地を開く', onclick: () => showSite(ledger, p),
    }, el('strong', {}, task.label), bar(p.work, task.need), `${p.work}/${task.need}　${crews}人 ›`) :
      el('p', { class: 'dim small' }, '現在の作業なし'),
    el('div', { class: 'land-counts' }, Object.entries(TASKS).map(([kind, item]) =>
      el('span', {}, item.label, ' ', s.landWorks?.[kind] || 0))));
}

function showSite(ledger, place) {
  ledger.close();
  ledger.hooks.mode('land');
  ledger.hooks.focus(place.x, place.y, 3.6);
}

export function landPage(ledger) {
  const w = ledger.w;
  const towns = w.settlements.filter(s => s.founded && !s.ruined);
  const trees = w.deposits.filter(d => d.nurseryUntil);
  const green = w.deposits.filter(d => fertile(d, w.t));
  const active = towns.filter(s => s.project);
  const counts = [['作業中', active.length], ['育林中', trees.length], ['緑地化済', green.length]];
  const history = w.chronicle.filter(e => e.kind === 'land').slice(-8).reverse();
  return { title: '土地の開発', nodes: [
    el('div', { class: 'land-summary' }, counts.map(([label, n]) => el('div', {}, label, el('b', {}, n)))),
    el('p', { class: 'lead' }, button('開発図をひらく →', () => {
      ledger.close();
      ledger.hooks.mode('land');
    }), '□ 田　○ 森　△ 石場'),
    el('p', { class: 'dim small' }, '印の濃さは残量。緑の輪は緑地化や育林、朱の輪は作業中の場所。'),
    el('p', { class: 'dim small' }, '里ごとに手の届く資源地の数と残量の割合を表示。下段はこれまでに終えた作業の回数。'),
    towns.map(s => [
      el('h3', { class: 'land-head' }, el('span', { class: 'chip', style: `background:${townColor(s)}` }),
        button(s.name, () => ledger.showTown(s)), el('span', { class: 'num' }, `${s.pop}人　${w.reachOf(s)}歩`)),
      landStatus(ledger, s),
    ]),
    !towns.length ? el('p', {}, 'いまは人の住む里がない') : null,
    trees.length ? el('h3', {}, '育林中') : null,
    trees.map(d => el('button', { type: 'button', class: 'project-row', onclick: () => showSite(ledger, d) },
      d.name, bar(SIM.nurseryTime - (d.nurseryUntil - w.t), SIM.nurseryTime), `${yearLabel(w.yearAt(d.nurseryUntil))}年に伐採可 ›`)),
    el('h3', {}, '近ごろの開発'),
    history.length ? history.map(e => el('button', {
      type: 'button', class: 'land-event', onclick: () => showSite(ledger, e),
    }, el('span', { class: 'dim' }, yearLabel(w.yearAt(e.t)) + '年'), e.text)) : el('p', { class: 'dim' }, 'まだ記録がない'),
    el('h3', {}, '土地の手入れ'),
    el('p', {}, '田が足りなければ開拓し、痩せた田は緑肥で八年間育ちを助ける。森には苗木を植え、石場では次の層を掘る。木や石の蓄えが尽きても人手があれば始められる。'),
  ] };
}
