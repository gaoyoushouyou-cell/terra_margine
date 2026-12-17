// Text boxes are in screen pixels, independent of map coordinates and device pixel ratio.
export function hits(boxes, b) {
  return boxes.some(o => b[0] < o[0] + o[2] && b[0] + b[2] > o[0] &&
    b[1] < o[1] + o[3] && b[1] + b[3] > o[1]);
}

export function fits(view, boxes, box) {
  const [x, y, w, h] = box;
  return x >= view.x + 3 && y >= view.y + 3 && x + w <= view.x + view.w - 3 &&
    y + h <= view.y + view.h - 3 && !hits(boxes, box);
}

// Give each name four possible positions. Never force a label through an earlier one.
export function placeName(view, boxes, x, y, radius, width, height, sites = []) {
  const candidates = [
    [x + radius, y - height / 2], [x - radius - width, y - height / 2],
    [x - width / 2, y - radius - height], [x - width / 2, y + radius],
  ];
  let fallback;
  for (const [left, top] of candidates) {
    const box = [left, top, width, height];
    if (!fits(view, boxes, box)) continue;
    fallback ??= box;
    if (hits(sites, box)) continue;
    boxes.push(box);
    return [left + 3, top + height / 2];
  }
  // A ring of fields should never make the town name disappear.
  if (!fallback) return null;
  boxes.push(fallback);
  return [fallback[0] + 3, fallback[1] + height / 2];
}

// A fixed ground grid keeps a group together when panning. Never merge raiders with workers.
export function groupWalkers(agents, cell, selectedId) {
  const bins = new Map();
  for (const a of agents) {
    if (a.mode !== 'plan' && a.mode !== 'dusk') continue;
    const raid = a.job?.kind === 'raid';
    const key = a.pid === selectedId && selectedId != null ? 'selected' :
      (Math.floor(a.y / cell) * 8192 + Math.floor(a.x / cell)) * 2 + Number(raid);
    let g = bins.get(key);
    if (!g) {
      g = { x: 0, y: 0, raid, count: 0 };
      bins.set(key, g);
    }
    g.count++;
    g.x += (a.x - g.x) / g.count;
    g.y += (a.y - g.y) / g.count;
  }
  return bins.values();
}
