import { el } from './dom.js';
import { doing, KIND_LABEL } from './describe.js';

const fold = s => s.normalize('NFKC').replace(/\s/g, '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96));

export function searchEntries(w, query, filter) {
  const q = fold(query);
  const marks = new Set(w.bookmarks);
  const entries = [];
  function add(kind, type, ref, name, detail, words = '') {
    if (filter !== 'すべて' && filter !== kind && !(filter === '栞' && type === 'person' && marks.has(ref.id))) return;
    if (q && !fold(name + detail + words).includes(q)) return;
    entries.push({ kind, type, ref, name, detail, marked: type === 'person' && marks.has(ref.id) });
  }
  for (const s of w.settlements) if (s.founded) add('里', 'town', s, s.name, s.ruined ? '廃村' : `${s.pop}人`);
  for (const p of w.persons) {
    if (p.died != null && !q && !marks.has(p.id)) continue;
    const town = w.sMap.get(p.town)?.name || '';
    const work = doing(w, p) || '没';
    add('人', 'person', p, w.fullName(p), `${town}　${Math.floor(w.ageOf(p))}歳・${work}`);
  }
  for (const h of w.houses) if (q || h.ended == null) add('家', 'house', h, w.houseName(h), h.ended != null ? '絶家' : w.sMap.get(h.town)?.name || '');
  for (const d of [...w.structures, ...w.deposits]) {
    add('場所', 'place', d, d.name, KIND_LABEL[d.kind] + (d.nurseryUntil ? '・育林中' : d.depleted ? '・跡' : ''));
  }
  return entries.sort((a, b) => Number(b.marked) - Number(a.marked));
}

export function searchPage(ledger) {
  const w = ledger.w;
  let filter = 'すべて';
  let limit = 50;
  const results = el('div');
  const field = el('input', { type: 'search', class: 'search', 'aria-label': '人と場所を探す', placeholder: '名・里・仕事で探す', oninput: reset });
  const chips = el('div', { class: 'chips' }, ['すべて', '栞', '人', '里', '家', '場所'].map(name =>
    el('button', { type: 'button', onclick: () => { filter = name; reset(); } }, name)));
  function reset() {
    limit = 50;
    update();
  }
  function visit({ type, ref }) {
    // Lookups are refreshed periodically. A very old record may have aged out in the meantime.
    if ((type === 'person' && !w.pMap.has(ref.id)) || (type === 'house' && !w.hMap.has(ref.id))) return update();
    if (type === 'person') ledger.showPerson(ref);
    else if (type === 'town') ledger.showTown(ref);
    else if (type === 'house') ledger.showHouse(ref);
    else {
      ledger.close();
      ledger.hooks.focus(ref.x, ref.y, 3);
    }
  }
  function update() {
    for (const b of chips.children) {
      b.classList.toggle('on', b.textContent === filter);
      b.setAttribute('aria-pressed', String(b.textContent === filter));
    }
    const matches = searchEntries(w, field.value, filter);
    results.replaceChildren(
      el('p', { class: 'dim small', role: 'status' }, matches.length ? `${matches.length}件` : filter === '栞' ? '人の頁で栞を挟むと、ここに残ります。' : '該当する記録がありません。'),
      ...matches.slice(0, limit).map(item =>
        el('button', { type: 'button', class: 'row result', onclick: () => visit(item) },
          el('span', { class: 'result-kind' }, item.marked ? '栞' : item.kind),
          el('span', { class: 'name' }, item.name), el('span', { class: 'dim small' }, item.detail))));
    if (matches.length > limit) results.append(el('button', { class: 'link', type: 'button', onclick: () => { limit += 50; update(); } }, 'さらに見る'));
  }
  update();
  queueMicrotask(() => field.focus({ preventScroll: true }));
  return { title: '人と場所を探す', nodes: [field, chips, results], keep() {
    // Preserve IME composition, focus and the list position while browsing.
    if (!results.contains(document.activeElement) && !ledger.body.scrollTop && !results.matches(':hover')) update();
  } };
}
