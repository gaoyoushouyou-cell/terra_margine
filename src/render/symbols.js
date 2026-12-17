import { INK, INK_SOFT, SEPIA_LINE, SHU, PAPER } from './palette.js';
import { progressOf } from '../sim/world.js';
import { drawSlide, drawRuin } from './overlays.js';

// Everything here draws in world units; `px` is the size of one screen pixel in world units.
const TAU = Math.PI * 2;

const circle = (r, n = 28) => {
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push([Math.cos((i / n) * TAU) * r, Math.sin((i / n) * TAU) * r]);
  return pts;
};

// Structure outlines as polylines, so construction can trace them stroke by stroke.
const SHAPES = {
  tower: [[[-3.6, -3.6], [3.6, -3.6], [3.6, 3.6], [-3.6, 3.6], [-3.6, -3.6]]],
  store: [[[-6, -3.4], [6, -3.4], [6, 3.4], [-6, 3.4], [-6, -3.4]]],
  // 鳥居
  shrine: [
    [[-5.6, -3.8], [-2, -3.5], [2, -3.5], [5.6, -3.8]],
    [[-4.2, -1.9], [4.2, -1.9]],
    [[-3, -3.6], [-3, 4]],
    [[3, -3.6], [3, 4]],
  ],
  // a row of stalls under one roof line
  market: [
    [[-6.5, -2.2], [0, -5], [6.5, -2.2]],
    [[-5.5, -2.2], [5.5, -2.2], [5.5, 3.6], [-5.5, 3.6], [-5.5, -2.2]],
  ],
  plaza: [circle(8)],
  // a wheel beside its millhouse
  mill: [
    [[-1, -3], [7, -3], [7, 3], [-1, 3], [-1, -3]],
    circle(4.2, 18).map(([x, y]) => [x - 4.4, y]),
  ],
  // the two edges of a road cut into the hillside
  cut: [
    [[-8, -2.6], [8, -2.6]],
    [[-8, 2.6], [8, 2.6]],
  ],
  // 見張り台: a tall frame on four legs, with a platform near the top
  watch: [
    [[-3.6, 4.4], [-1.4, -4.6], [1.4, -4.6], [3.6, 4.4]],
    [[-2.6, 0.4], [2.6, 0.4]],
    [[-3.1, 2.4], [3.1, 2.4]],
  ],
  // 関所: two posts and a bar across the road, with a length of fence to either side
  checkpoint: [
    [[-3.4, -1.2], [-3.4, 1.2]],
    [[3.4, -1.2], [3.4, 1.2]],
    [[-4.6, 0], [4.6, 0]],
    [[-9, 0], [-6, 0]],
    [[6, 0], [9, 0]],
  ],
};

// Map symbols that always stand upright, whatever the lie of the land.
const UPRIGHT = new Set(['tower', 'shrine', 'market', 'watch']);

function bridgeShape(len) {
  const h = len / 2;
  return [
    [[-h - 1.6, -3.2], [-h, -1.7], [h, -1.7], [h + 1.6, -3.2]],
    [[-h - 1.6, 3.2], [-h, 1.7], [h, 1.7], [h + 1.6, 3.2]],
  ];
}

function strokeAll(ctx, lines) {
  ctx.beginPath();
  for (const l of lines) {
    ctx.moveTo(l[0][0], l[0][1]);
    for (let i = 1; i < l.length; i++) ctx.lineTo(l[i][0], l[i][1]);
  }
  ctx.stroke();
}

function strokeProgress(ctx, lines, p) {
  let total = 0;
  for (const l of lines) for (let i = 1; i < l.length; i++) total += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
  let left = total * p;
  ctx.beginPath();
  for (const l of lines) {
    if (left <= 0) break;
    ctx.moveTo(l[0][0], l[0][1]);
    for (let i = 1; i < l.length && left > 0; i++) {
      const [ax, ay] = l[i - 1];
      const [bx, by] = l[i];
      const seg = Math.hypot(bx - ax, by - ay);
      const t = Math.min(1, left / seg);
      ctx.lineTo(ax + (bx - ax) * t, ay + (by - ay) * t);
      left -= seg;
    }
  }
  ctx.stroke();
}

export function drawDeposit(ctx, d, px, season) {
  ctx.save();
  ctx.translate(d.x, d.y);

  ctx.setLineDash([1.2 * px, 3.4 * px]);
  ctx.lineWidth = 0.9 * px;
  ctx.strokeStyle = SEPIA_LINE;
  ctx.globalAlpha = d.depleted ? 0.4 : 1;
  ctx.beginPath();
  const o = d.outline;
  for (let i = 0; o.length && i <= o.length; i++) {
    const k = i % o.length;
    const a = (k / o.length) * TAU;
    const x = Math.cos(a) * d.r * o[k];
    const y = Math.sin(a) * d.r * o[k];
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  if (season && !d.depleted && d.kind !== 'stone') {
    ctx.fillStyle = d.kind === 'food' ? season.field : season.wood;
    ctx.globalAlpha = 0.08 + 0.18 * d.amount / d.max;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  if (!d.depleted) {
    const n = Math.ceil(d.glyphs.length * Math.min(1, d.amount / d.max));
    // zoomed far out, thin the symbols so an area reads as texture rather than a blot
    const stride = px > 1.6 ? 2 : 1;
    ctx.globalAlpha = Math.max(0.5, Math.min(1, 1.2 - px * 0.3));
    ctx.strokeStyle = INK_SOFT;
    ctx.lineWidth = 0.95 * px;
    ctx.beginPath();
    for (let i = 0; i < n; i += stride) {
      const [x, y, v] = d.glyphs[i];
      if (d.kind === 'food') {
        // 田: a pair of short uprights
        ctx.moveTo(x - 1.2, y - 1.8);
        ctx.lineTo(x - 1.2, y + 1.8);
        ctx.moveTo(x + 1.2, y - 1.8);
        ctx.lineTo(x + 1.2, y + 1.8);
      } else if (d.kind === 'wood') {
        if (v === 2) {
          // conifer
          ctx.moveTo(x - 2, y + 1);
          ctx.lineTo(x, y - 2.4);
          ctx.lineTo(x + 2, y + 1);
          ctx.moveTo(x, y + 1);
          ctx.lineTo(x, y + 3);
        } else {
          // broadleaf
          ctx.moveTo(x + 1.9, y - 1);
          ctx.arc(x, y - 1, 1.9, 0, TAU);
          ctx.moveTo(x, y + 0.9);
          ctx.lineTo(x, y + 3);
        }
      } else if (v === 2) {
        ctx.moveTo(x, y - 1.9);
        ctx.lineTo(x + 2.1, y + 1.5);
        ctx.lineTo(x - 2.1, y + 1.5);
        ctx.closePath();
      } else {
        for (let k = -1; k <= 1; k++) {
          ctx.moveTo(x - 1.5 + k * 1.5, y + 1.5);
          ctx.lineTo(x + 1.5 + k * 1.5, y - 1.5);
        }
      }
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

export function drawSettlement(ctx, s) {
  ctx.fillStyle = 'rgba(38, 32, 28, 0.86)';
  ctx.beginPath();
  for (const b of s.buildings) {
    const c = Math.cos(b.r);
    const sn = Math.sin(b.r);
    const hw = b.w / 2;
    const hh = b.h / 2;
    const cx = s.x + b.x;
    const cy = s.y + b.y;
    ctx.moveTo(cx - hw * c + hh * sn, cy - hw * sn - hh * c);
    ctx.lineTo(cx + hw * c + hh * sn, cy + hw * sn - hh * c);
    ctx.lineTo(cx + hw * c - hh * sn, cy + hw * sn + hh * c);
    ctx.lineTo(cx - hw * c - hh * sn, cy - hw * sn + hh * c);
    ctx.closePath();
  }
  ctx.fill();
}

export function drawStructure(ctx, st, px) {
  const shape = st.kind === 'bridge' ? bridgeShape(st.len || 18) : SHAPES[st.kind];
  if (!shape) return;
  ctx.save();
  ctx.translate(st.x, st.y);
  if (!UPRIGHT.has(st.kind)) ctx.rotate(st.rot);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (!st.done) {
    ctx.setLineDash([2 * px, 2.4 * px]);
    ctx.strokeStyle = SHU;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 0.9 * px;
    strokeAll(ctx, shape);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.25 * px;
    strokeProgress(ctx, shape, progressOf(st));
    ctx.restore();
    return;
  }

  ctx.globalAlpha = 0.45 + 0.55 * st.cond;
  if (st.kind === 'bridge') {
    const h = (st.len || 18) / 2;
    ctx.fillStyle = PAPER;
    ctx.fillRect(-h, -1.7, h * 2, 3.4);
  }
  if (st.cond < 0.55) ctx.setLineDash([3 * px, 1.5 * px]);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.25 * px;
  strokeAll(ctx, shape);
  ctx.setLineDash([]);

  ctx.fillStyle = INK;
  if (st.kind === 'tower') {
    ctx.fillRect(-1.3, -1.3, 2.6, 2.6);
  } else if (st.kind === 'store') {
    ctx.lineWidth = 0.8 * px;
    ctx.beginPath();
    for (let x = -4.5; x <= 4.5; x += 2.2) {
      ctx.moveTo(x - 1.6, 2.6);
      ctx.lineTo(x + 1.6, -2.6);
    }
    ctx.stroke();
  } else if (st.kind === 'plaza') {
    ctx.beginPath();
    ctx.arc(0, 0, 1.1, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 0.8 * px;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + Math.PI / 4;
      ctx.moveTo(Math.cos(a) * 9.6, Math.sin(a) * 9.6);
      ctx.lineTo(Math.cos(a) * 11.4, Math.sin(a) * 11.4);
    }
    ctx.stroke();
  } else if (st.kind === 'shrine') {
    ctx.lineWidth = 2 * px;
    ctx.beginPath();
    ctx.moveTo(-5.6, -3.8);
    ctx.lineTo(-2, -3.5);
    ctx.lineTo(2, -3.5);
    ctx.lineTo(5.6, -3.8);
    ctx.stroke();
  } else if (st.kind === 'market') {
    ctx.lineWidth = 0.8 * px;
    ctx.beginPath();
    for (const x of [-1.9, 1.9]) {
      ctx.moveTo(x, -2.2);
      ctx.lineTo(x, 3.6);
    }
    ctx.stroke();
  } else if (st.kind === 'mill') {
    ctx.lineWidth = 0.8 * px;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI + 0.3;
      ctx.moveTo(-4.4 + Math.cos(a) * 4.2, Math.sin(a) * 4.2);
      ctx.lineTo(-4.4 - Math.cos(a) * 4.2, -Math.sin(a) * 4.2);
    }
    ctx.stroke();
  } else if (st.kind === 'watch') {
    ctx.fillRect(-1.9, -6.4, 3.8, 1.8);
  } else if (st.kind === 'checkpoint') {
    ctx.fillRect(-4.2, -1.9, 1.6, 3.8);
    ctx.fillRect(2.6, -1.9, 1.6, 3.8);
    // fence palings
    ctx.lineWidth = 0.7 * px;
    ctx.beginPath();
    for (const x of [-8.4, -7.2, -6.2, 6.2, 7.2, 8.4]) {
      ctx.moveTo(x, -1.1);
      ctx.lineTo(x, 1.1);
    }
    ctx.stroke();
  } else if (st.kind === 'cut') {
    // cut-slope ticks running outward from both edges
    ctx.lineWidth = 0.8 * px;
    ctx.beginPath();
    for (let x = -7; x <= 7; x += 2) {
      ctx.moveTo(x, -2.6);
      ctx.lineTo(x, -5.4);
      ctx.moveTo(x, 2.6);
      ctx.lineTo(x, 5.4);
    }
    ctx.stroke();
  }
  ctx.restore();
}

// For the legend: one symbol, centred in a small canvas at a legible size.
export function drawLegendSymbol(ctx, key, w, h) {
  const s = 1.9;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(s, s);
  const px = 1 / s;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (key === 'town') {
    drawSettlement(ctx, {
      x: 0,
      y: 0,
      buildings: [
        { x: 0, y: 0, w: 4.6, h: 3.4, r: 0.1 },
        { x: -5, y: 2.5, w: 3.8, h: 3, r: 0.12 },
        { x: 4.8, y: -2.2, w: 4, h: 3.2, r: 0.08 },
        { x: 2, y: 4.2, w: 3.6, h: 2.8, r: 0.1 },
      ],
    });
  } else if (key === 'food' || key === 'wood' || key === 'stone') {
    const glyphs = [[-6, -2, 0], [0, 2, 1], [6, -2, 2], [-3, 4, 1], [3, -5, 0]];
    drawDeposit(ctx, { x: 0, y: 0, r: 0, outline: [], kind: key, glyphs, amount: 1, max: 1, depleted: false }, px);
  } else if (key === 'road') {
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 0.85 * px;
    ctx.beginPath();
    ctx.moveTo(-9, -1.6);
    ctx.bezierCurveTo(-3, -3.5, 3, 0.4, 9, -1.6);
    ctx.moveTo(-9, 1.6);
    ctx.bezierCurveTo(-3, -0.3, 3, 3.6, 9, 1.6);
    ctx.stroke();
  } else if (key === 'hachure') {
    ctx.strokeStyle = 'rgba(120, 88, 60, 0.75)';
    ctx.lineWidth = 0.8 * px;
    ctx.beginPath();
    for (let x = -8; x <= 8; x += 2) {
      const y0 = -2 + Math.abs(x) * 0.25;
      ctx.moveTo(x, y0);
      ctx.lineTo(x * 1.08, y0 + 4.5);
    }
    ctx.stroke();
  } else if (key === 'slide') {
    drawSlide(ctx, { x: 0, y: 0, r: 9, work: 0, need: 1, seed: 7 }, px);
  } else if (key === 'ruin') {
    drawRuin(ctx, { x: 0, y: 0, buildings: [{ x: -4, y: 0, w: 4.6, h: 3.4, r: 0.1 }, { x: 3, y: -2, w: 4, h: 3, r: 0.1 }, { x: 2, y: 3.5, w: 3.6, h: 2.8, r: 0.1 }] }, px);
  } else if (key === 'flood') {
    ctx.fillStyle = 'rgba(72, 104, 138, 0.45)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 10, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(63, 91, 116, 0.8)';
    ctx.lineWidth = 1 * px;
    ctx.beginPath();
    ctx.moveTo(-10, 0.5);
    ctx.bezierCurveTo(-4, -1.5, 4, 2.5, 10, 0.5);
    ctx.stroke();
  } else if (key === 'border') {
    ctx.strokeStyle = 'rgba(143, 46, 20, 0.85)';
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([7 * px, 2.5 * px, 1.4 * px, 2.5 * px]);
    ctx.beginPath();
    ctx.moveTo(-10, 0);
    ctx.lineTo(10, 0);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (key === 'contest') {
    ctx.fillStyle = 'rgba(214, 196, 170, 0.6)';
    ctx.fillRect(-10, -6, 20, 12);
    ctx.strokeStyle = 'rgba(176, 52, 32, 0.6)';
    ctx.lineWidth = 1 * px;
    ctx.beginPath();
    for (let x = -10; x < 10; x += 4) {
      ctx.moveTo(x + 0.6, 5.4);
      ctx.lineTo(x + 3.4, -5.4);
    }
    ctx.stroke();
  } else if (key === 'tie-ally' || key === 'tie-enemy') {
    ctx.lineWidth = 0.9 * px;
    const ally = key === 'tie-ally';
    ctx.strokeStyle = ally ? 'rgba(61, 107, 69, 0.8)' : 'rgba(176, 52, 32, 0.8)';
    ctx.beginPath();
    if (ally) {
      ctx.moveTo(-10, -3.2);
      ctx.lineTo(10, -3.2);
      ctx.moveTo(-10, -1.4);
      ctx.lineTo(10, -1.4);
      ctx.stroke();
      ctx.setLineDash([2.6, 1.6]);
      ctx.beginPath();
      ctx.moveTo(-10, 3);
      ctx.lineTo(10, 3);
    } else {
      ctx.moveTo(-10, -2.4);
      ctx.lineTo(10, -2.4);
      ctx.moveTo(-2, -4.4);
      ctx.lineTo(2, -0.4);
      ctx.moveTo(2, -4.4);
      ctx.lineTo(-2, -0.4);
      ctx.stroke();
      ctx.setLineDash([0.8, 1.6]);
      ctx.beginPath();
      ctx.moveTo(-10, 3);
      ctx.lineTo(10, 3);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (key === 'planned') {
    const st = { kind: 'store', x: 0, y: 0, rot: 0, done: false, got: { stone: 9, wood: 0 }, need: { stone: 10, wood: 12 } };
    drawStructure(ctx, st, px);
  } else {
    drawStructure(ctx, { kind: key, x: 0, y: 0, rot: 0, len: 12, done: true, cond: 1 }, px);
  }
  ctx.restore();
}

// A tiny vermilion seal (朱印) with a rune that belongs to the settlement.
export function drawSeal(ctx, x, y, size, seal) {
  ctx.fillStyle = 'rgba(168, 68, 43, 0.86)';
  ctx.fillRect(x, y - size / 2, size, size);
  ctx.strokeStyle = 'rgba(244, 236, 220, 0.92)';
  ctx.lineWidth = 1;
  ctx.lineCap = 'square';
  const cell = (size - 4) / 2;
  const at = (k) => [x + 2 + (k % 3) * cell, y - size / 2 + 2 + Math.floor(k / 3) * cell];
  ctx.beginPath();
  for (const [a, b] of seal) {
    const [ax, ay] = at(a);
    const [bx, by] = at(b);
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
  }
  ctx.stroke();
  ctx.lineCap = 'butt';
}
