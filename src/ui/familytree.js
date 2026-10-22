import { svg } from './dom.js';
import { yearLabel } from '../sim/names.js';

// 系図: a household's line drawn the way Japanese genealogies are written.
//   a couple is joined by ＝; a line drops from the ＝ to a bar, and from the bar to each child.
// Unlike a dynasty view that hides spouses, spouses are always shown, with the house they came
// from. Children who married into another house are shown with an arrow to that house and are
// not followed further; children taken in from elsewhere (養子) start their own branch of the tree.

const NODE = 64; // width of one name
const GAP = 14; // between sibling subtrees
const ROW = 76; // between generations
const MAX_DEPTH = 9;

export function buildTree(world, house, selectedId, onPick) {
  const w = world;
  const members = w.persons.filter((p) => p.house === house.id);
  const inHouse = (p) => p.house === house.id;
  const seen = new Set();

  const node = (p, depth) => {
    seen.add(p.id);
    const spouse = p.spouse != null ? w.pMap.get(p.spouse) : null;
    if (spouse) seen.add(spouse.id);
    const kids = [];
    if (depth < MAX_DEPTH) {
      const ids = new Set([...p.children, ...(spouse ? spouse.children : [])]);
      for (const id of ids) {
        const c = w.pMap.get(id);
        if (!c || seen.has(c.id)) continue;
        // follow only those who stayed in (or were born to) this house
        kids.push(inHouse(c) || c.children.some((g) => w.pMap.get(g)?.house === house.id) ? node(c, depth + 1) : leaf(c));
      }
      kids.sort((a, b) => a.p.born - b.p.born);
    }
    return { p, spouse, kids };
  };
  const leaf = (p) => {
    seen.add(p.id);
    return { p, spouse: null, kids: [], left: true };
  };

  // root at the founder; if the line is very long, start a few generations above the head instead
  let root = w.pMap.get(house.founder) || members.sort((a, b) => a.born - b.born)[0];
  const head = w.pMap.get(house.head);
  if (head && root && head.gen - root.gen > MAX_DEPTH - 2) {
    let r = head;
    for (let k = 0; k < 5; k++) {
      const up = r.parents.map((id) => w.pMap.get(id)).find((q) => q && q.house === house.id);
      if (!up) break;
      r = up;
    }
    root = r;
  }
  const roots = root ? [node(root, 0)] : [];
  // anyone in the house the tree has not reached (adopted, or the line was pruned) starts their own branch
  for (const p of members.sort((a, b) => a.born - b.born)) {
    if (seen.has(p.id) || p.died != null) continue;
    const n = node(p, 0);
    n.adopted = true;
    roots.push(n);
  }
  if (!roots.length) return null;

  const unitW = (n) => (n.spouse ? NODE * 2 + 20 : NODE);
  const measure = (n) => {
    const kidsW = n.kids.reduce((s, k) => s + measure(k), 0) + GAP * Math.max(0, n.kids.length - 1);
    n.w = Math.max(unitW(n), kidsW);
    n.kidsW = kidsW;
    return n.w;
  };
  let total = 0;
  for (const r of roots) total += measure(r) + GAP * 2;
  let depth = 0;
  const place = (n, x0, d) => {
    depth = Math.max(depth, d);
    n.cx = x0 + n.w / 2;
    n.y = 28 + d * ROW;
    let x = x0 + (n.w - n.kidsW) / 2;
    for (const k of n.kids) {
      place(k, x, d + 1);
      x += k.w + GAP;
    }
  };
  let x = GAP;
  for (const r of roots) {
    place(r, x, 0);
    x += r.w + GAP * 2;
  }

  const width = Math.max(total + GAP, 280);
  const height = 28 + (depth + 1) * ROW;
  const g = svg('g');
  const lines = svg('g', { class: 'ft-lines' });
  g.append(lines);
  const year = (t) => yearLabel(w.yearAt(t));

  let focusX = null;
  const person = (p, cx, y, extra) => {
    if (p.id === selectedId || (focusX == null && p.id === house.head)) focusX = cx;
    const dead = p.died != null;
    const isHead = house.head === p.id;
    const cls = ['ft-p', dead && 'dead', p.id === selectedId && 'sel', extra?.outsider && 'out'].filter(Boolean).join(' ');
    const grp = svg('g', { class: cls, transform: `translate(${cx}, ${y})`, tabindex: 0, role: 'button', 'aria-label': p.given });
    grp.addEventListener('click', () => onPick(p));
    grp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') onPick(p);
    });
    grp.append(svg('rect', { x: -NODE / 2, y: -16, width: NODE, height: 50, class: 'ft-hit' }));
    if (isHead) grp.append(svg('text', { class: 'ft-head', y: -8, 'text-anchor': 'middle' }, '当主'));
    grp.append(svg('text', { class: 'ft-name', y: 8, 'text-anchor': 'middle' }, p.given));
    grp.append(svg('text', { class: 'ft-yrs', y: 22, 'text-anchor': 'middle' }, `${year(p.born)}–${dead ? year(p.died) : ''}`));
    if (extra?.note) grp.append(svg('text', { class: 'ft-note', y: 34, 'text-anchor': 'middle' }, extra.note));
    if (p.id === selectedId) grp.append(svg('line', { class: 'ft-mark', x1: -16, x2: 16, y1: 12, y2: 12 }));
    g.append(grp);
  };

  const draw = (n) => {
    const outsider = (q) => q.house !== house.id;
    if (n.spouse) {
      const lx = n.cx - NODE / 2 - 10;
      const rx = n.cx + NODE / 2 + 10;
      person(n.p, lx, n.y, { note: n.left ? leftNote(n.p) : outsider(n.p) ? houseNote(n.p) : n.adopted ? '養子' : null, outsider: outsider(n.p) });
      person(n.spouse, rx, n.y, { note: outsider(n.spouse) ? houseNote(n.spouse) : null, outsider: outsider(n.spouse) });
      g.append(svg('text', { class: 'ft-eq', x: n.cx, y: n.y + 7, 'text-anchor': 'middle' }, '＝'));
    } else {
      person(n.p, n.cx, n.y, { note: n.left ? leftNote(n.p) : n.adopted ? '養子' : null });
    }
    if (!n.kids.length) return;
    const top = n.y + 38;
    const bar = n.y + ROW - 22;
    const xs = n.kids.map((k) => (k.spouse ? k.cx - NODE / 2 - 10 : k.cx));
    lines.append(svg('line', { x1: n.cx, y1: top, x2: n.cx, y2: bar }));
    lines.append(svg('line', { x1: Math.min(n.cx, ...xs), y1: bar, x2: Math.max(n.cx, ...xs), y2: bar }));
    for (const kx of xs) lines.append(svg('line', { x1: kx, y1: bar, x2: kx, y2: bar + 8 }));
    for (const k of n.kids) draw(k);
  };
  const houseNote = (q) => `${w.hMap.get(q.house)?.name ?? ''}家`;
  const leftNote = (q) => `→ ${w.hMap.get(q.house)?.name ?? ''}家`;
  for (const r of roots) draw(r);

  // the ledger scrolls the tree so this x (the chosen person, else the head) is in view
  return svg('svg', { class: 'ft', width, height, viewBox: `0 0 ${width} ${height}`, 'data-focus': focusX ?? width / 2 }, g);
}
