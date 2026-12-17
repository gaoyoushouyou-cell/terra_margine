import { WORLD } from '../sim/config.js';
import { isoSegments } from '../core/iso.js';
import { hash01 } from '../core/rng.js';
import { elevOf } from '../sim/terrain.js';

// Map modes (図), like the lenses of a strategy game but drawn as an old atlas would:
//   map      the plain survey sheet
//   power    勢力: each town's ground in its own colour, borders as dash-dot lines
//   elev     段彩: elevation tints, low green to high umber
//   traffic  往来: how much each path is walked, in vermilion
//   harvest  実り: how full each field is, and which towns are hungry
export const MODES = [
  ['map', '地図', '測量図のまま'],
  ['power', '勢力', '里ごとの地と境、里どうしの交わり。押されている地には朱の斜線'],
  ['elev', '段彩', '土地の高さを色で。低地は緑、高地は茶'],
  ['traffic', '往来', 'よく歩かれる道ほど朱が濃い'],
  ['harvest', '実り', '田の実りと、里の食べ物の足り具合'],
  ['land', '開発', '田は黄、森は緑、石場は藍。朱の輪は作業の進み、緑の輪は育林中。'],
];

// Traditional pigments, muted so they sit on paper rather than glow.
export const TOWN_COLORS = [
  [143, 46, 20], // 弁柄
  [61, 107, 69], // 萌葱
  [193, 138, 38], // 山吹
  [125, 107, 158], // 藤
  [79, 127, 128], // 錆浅葱
  [142, 59, 74], // 蘇芳
  [60, 79, 138], // 群青
  [156, 91, 60], // 柿渋
  [107, 106, 42], // 鶯
  [176, 122, 59], // 黄土
  [90, 96, 64], // 海松
  [92, 90, 85], // 鈍色
];

export const townColor = (s, a = 1) => {
  const [r, g, b] = TOWN_COLORS[(s.hue ?? 0) % TOWN_COLORS.length];
  return `rgba(${r}, ${g}, ${b}, ${a})`;
};

const ELEV_STOPS = [
  [-60, [196, 214, 176]],
  [120, [214, 222, 178]],
  [240, [232, 220, 170]],
  [360, [222, 192, 140]],
  [480, [196, 158, 116]],
  [620, [168, 132, 112]],
];

function elevColor(e) {
  for (let k = 1; k < ELEV_STOPS.length; k++) {
    const [e1, c1] = ELEV_STOPS[k];
    if (e <= e1 || k === ELEV_STOPS.length - 1) {
      const [e0, c0] = ELEV_STOPS[k - 1];
      const t = Math.max(0, Math.min(1, (e - e0) / (e1 - e0)));
      return c0.map((v, i) => v + (c1[i] - v) * t);
    }
  }
  return ELEV_STOPS[0][1];
}

const canvas = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

export class Overlays {
  constructor() {
    this.mode = 'map';
    this.terrVersion = -1;
  }

  setWorld(world) {
    this.world = world;
    const { gw, gh, height } = world.terrain;
    // the tint runs out into the margin beyond the world, like the contours do
    const step = 8;
    const ew = Math.ceil((WORLD.W + WORLD.PAD * 2) / step);
    const eh = Math.ceil((WORLD.H + WORLD.PAD * 2) / step);
    this.elevCanvas = canvas(ew, eh);
    const g = this.elevCanvas.getContext('2d');
    const img = g.createImageData(ew, eh);
    for (let j = 0; j < eh; j++) {
      for (let i = 0; i < ew; i++) {
        const [r, gg, b] = elevColor(elevOf(height(-WORLD.PAD + (i + 0.5) * step, -WORLD.PAD + (j + 0.5) * step)));
        const k = (j * ew + i) * 4;
        img.data[k] = r;
        img.data[k + 1] = gg;
        img.data[k + 2] = b;
        img.data[k + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    this.floodCanvas = canvas(gw, gh);
    this.floodImg = this.floodCanvas.getContext('2d').createImageData(gw, gh);
    this.floodKey = null;
    this.trafficCanvas = canvas(gw, gh);
    this.trafficImg = this.trafficCanvas.getContext('2d').createImageData(gw, gh);
    this.terrVersion = -1;
  }

  // --------------------------------------------------------------- under everything

  drawUnder(ctx, frame) {
    const w = this.world;
    if (this.mode === 'elev') {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.85;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.elevCanvas, -WORLD.PAD, -WORLD.PAD, WORLD.W + WORLD.PAD * 2, WORLD.H + WORLD.PAD * 2);
      ctx.restore();
    }
    if (this.mode === 'power') this.drawPower(ctx, frame);
    const f = w.hazards.flood;
    if (f) this.drawFlood(ctx, f);
  }

  drawPower(ctx, frame) {
    const terr = this.world.territory();
    if (terr.version !== this.terrVersion) this.buildPower(terr);
    if (this.world.realm.surveys !== this.contestSurvey) this.buildContest(terr);
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.powerCanvas, 0, 0, terr.gw * terr.cell, terr.gh * terr.cell);
    ctx.restore();
    this.powerFrame = frame;
  }

  buildPower(terr) {
    this.terrVersion = terr.version;
    const { gw, gh, owner, towns, cell } = terr;
    this.powerCanvas = canvas(gw, gh);
    const g = this.powerCanvas.getContext('2d');
    const img = g.createImageData(gw, gh);
    for (let i = 0; i < owner.length; i++) {
      const k = owner[i];
      if (k < 0) continue;
      const [r, gg, b] = TOWN_COLORS[(towns[k].hue ?? 0) % TOWN_COLORS.length];
      // a pale wash of the town's pigment, as if brushed on
      img.data[i * 4] = 255 - (255 - r) * 0.32;
      img.data[i * 4 + 1] = 255 - (255 - gg) * 0.32;
      img.data[i * 4 + 2] = 255 - (255 - b) * 0.32;
      img.data[i * 4 + 3] = 255;
    }
    for (let i = 0; i < owner.length; i++) {
      if (owner[i] < 0) {
        img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
        img.data[i * 4 + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    // borders: the edge of each town's ground, traced on a softened mask
    this.borders = towns.map((s, k) => {
      const m = new Float32Array((gw + 2) * (gh + 2));
      for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) if (owner[j * gw + i] === k) m[(j + 1) * (gw + 2) + i + 1] = 1;
      const seg = isoSegments(m, gw + 2, gh + 2, 0.5, -cell / 2, -cell / 2, cell, []);
      const p = new Path2D();
      for (let i = 0; i < seg.length; i += 4) {
        p.moveTo(seg[i], seg[i + 1]);
        p.lineTo(seg[i + 2], seg[i + 3]);
      }
      return [s, p];
    });
  }

  // Ground being pressed by a neighbour: vermilion hatching, one stroke per cell.
  buildContest(terr) {
    this.contestSurvey = this.world.realm.surveys;
    const { gw, owner, contest, cell } = terr;
    const p = new Path2D();
    let any = false;
    for (let k = 0; k < contest.length; k++) {
      if (!contest[k] || owner[k] < 0) continue;
      const x = (k % gw) * cell;
      const y = Math.floor(k / gw) * cell;
      p.moveTo(x + 2, y + cell - 2);
      p.lineTo(x + cell - 2, y + 2);
      any = true;
    }
    this.contestPath = any ? p : null;
  }

  drawBorders(ctx, px) {
    if (this.mode !== 'power' || !this.borders) return;
    ctx.save();
    ctx.lineWidth = 1.5 * px;
    // 一点鎖線, the line maps use for boundaries
    ctx.setLineDash([7 * px, 2.5 * px, 1.4 * px, 2.5 * px]);
    for (const [s, p] of this.borders) {
      ctx.strokeStyle = townColor(s, 0.85);
      ctx.stroke(p);
    }
    ctx.setLineDash([]);
    if (this.contestPath) {
      ctx.strokeStyle = 'rgba(176, 52, 32, 0.55)';
      ctx.lineWidth = 1 * px;
      ctx.stroke(this.contestPath);
    }
    if (this.world) this.drawTies(ctx, px);
    ctx.restore();
  }

  // How towns stand with one another, drawn between them: a double line for 同盟, a single fine
  // line for 友好, a dotted vermilion line for 不和, and a vermilion line struck through for 敵対.
  drawTies(ctx, px) {
    const w = this.world;
    const towns = w.settlements.filter((s) => s.founded && !s.ruined);
    for (let i = 0; i < towns.length; i++) {
      for (let j = i + 1; j < towns.length; j++) {
        const a = towns[i];
        const b = towns[j];
        const st = w.stanceOf(a, b);
        if (st === 'neutral') continue;
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d > 900 || d < 60) continue;
        const ux = (b.x - a.x) / d;
        const uy = (b.y - a.y) / d;
        const x0 = a.x + ux * 26;
        const y0 = a.y + uy * 26;
        const x1 = b.x - ux * 26;
        const y1 = b.y - uy * 26;
        const line = (o) => {
          ctx.beginPath();
          ctx.moveTo(x0 - uy * o, y0 + ux * o);
          ctx.lineTo(x1 - uy * o, y1 + ux * o);
          ctx.stroke();
        };
        if (st === 'ally' || st === 'friend') {
          ctx.strokeStyle = 'rgba(61, 107, 69, 0.7)';
          ctx.lineWidth = 0.9 * px;
          if (st === 'ally') {
            line(1.6 * px);
            line(-1.6 * px);
          } else {
            ctx.setLineDash([5 * px, 3 * px]);
            line(0);
            ctx.setLineDash([]);
          }
        } else {
          ctx.strokeStyle = 'rgba(176, 52, 32, 0.75)';
          ctx.lineWidth = (st === 'enemy' ? 1.4 : 0.9) * px;
          ctx.setLineDash(st === 'enemy' ? [] : [1.4 * px, 3 * px]);
          line(0);
          ctx.setLineDash([]);
          if (st === 'enemy') {
            // crossed swords, as it were, at the middle
            const mx = (x0 + x1) / 2;
            const my = (y0 + y1) / 2;
            const s = 5 * px;
            ctx.beginPath();
            ctx.moveTo(mx - s, my - s);
            ctx.lineTo(mx + s, my + s);
            ctx.moveTo(mx + s, my - s);
            ctx.lineTo(mx - s, my + s);
            ctx.stroke();
          }
        }
      }
    }
  }

  drawFlood(ctx, f) {
    const w = this.world;
    const key = `${f.k0}:${f.k1}:${f.level}`;
    if (key !== this.floodKey) {
      this.floodKey = key;
      const d = this.floodImg.data;
      const m = w.floodMask;
      for (let i = 0; i < m.length; i++) {
        d[i * 4] = 72;
        d[i * 4 + 1] = 104;
        d[i * 4 + 2] = 138;
        d[i * 4 + 3] = m[i] ? 120 : 0;
      }
      this.floodCanvas.getContext('2d').putImageData(this.floodImg, 0, 0);
    }
    // rises fast, lies a while, then drains away
    const age = w.t - f.t0;
    const left = f.until - w.t;
    const a = Math.min(1, age / 6) * Math.min(1, left / 30);
    ctx.save();
    ctx.globalAlpha = Math.max(0, a);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.floodCanvas, 0, 0, WORLD.W, WORLD.H);
    ctx.restore();
  }

  // --------------------------------------------------------------- above roads

  drawTraffic(ctx, frame) {
    if (this.mode !== 'traffic') return;
    if (frame % 8 === 1 || !this.trafficReady) {
      const v = this.world.field.v;
      const d = this.trafficImg.data;
      for (let i = 0; i < v.length; i++) {
        const a = 1 - Math.exp(-v[i] * 0.45);
        d[i * 4] = 176;
        d[i * 4 + 1] = 62;
        d[i * 4 + 2] = 38;
        d[i * 4 + 3] = a < 0.04 ? 0 : a * 230;
      }
      this.trafficCanvas.getContext('2d').putImageData(this.trafficImg, 0, 0);
      this.trafficReady = true;
    }
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.trafficCanvas, 0, 0, WORLD.W, WORLD.H);
    ctx.restore();
  }

  drawHarvest(ctx, px) {
    if (this.mode !== 'harvest') return;
    const w = this.world;
    for (const d of w.deposits) {
      if (d.kind !== 'food' || d.depleted) continue;
      const f = d.amount / d.max;
      // ochre when bare, deep green when full
      const r = 196 - 120 * f;
      const g = 150 + 10 * f;
      const b = 80 - 10 * f;
      ctx.fillStyle = `rgba(${r | 0}, ${g | 0}, ${b | 0}, 0.38)`;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r * 0.95, 0, Math.PI * 2);
      ctx.fill();
      if (d.irr || d.mill) {
        ctx.strokeStyle = 'rgba(63, 91, 116, 0.7)';
        ctx.lineWidth = (d.mill ? 2 : 1) * px;
        ctx.stroke();
      }
    }
    for (const s of w.settlements) {
      if (!s.founded || s.ruined) continue;
      const need = Math.max(1, s.pop * 2);
      const f = Math.min(1, s.stock.food / need);
      ctx.strokeStyle = s.famine ? 'rgba(168, 40, 30, 0.9)' : f < 0.5 ? 'rgba(193, 120, 38, 0.85)' : 'rgba(61, 107, 69, 0.8)';
      ctx.lineWidth = 2.2 * px;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 12 + 4.6 * Math.sqrt(Math.max(1, s.buildings.length)), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.04, f));
      ctx.stroke();
    }
  }
}

// Rubble from a landslide: a scatter of stones and scree lines, thinning as it is dug away.
export function drawSlide(ctx, sl, px) {
  const left = 1 - sl.work / sl.need;
  ctx.save();
  ctx.translate(sl.x, sl.y);
  ctx.strokeStyle = 'rgba(70, 52, 38, 0.85)';
  ctx.fillStyle = 'rgba(70, 52, 38, 0.75)';
  ctx.lineWidth = 0.9 * px;
  ctx.setLineDash([2 * px, 2 * px]);
  ctx.beginPath();
  ctx.arc(0, 0, sl.r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  const n = Math.ceil(26 * left);
  ctx.beginPath();
  for (let k = 0; k < n; k++) {
    const a = hash01(sl.seed + k * 7) * Math.PI * 2;
    const d = Math.sqrt(hash01(sl.seed + k * 13)) * sl.r * 0.9;
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d;
    const s = 0.8 + hash01(sl.seed + k * 29) * 1.4;
    ctx.moveTo(x, y - s);
    ctx.lineTo(x + s, y + s * 0.7);
    ctx.lineTo(x - s, y + s * 0.7);
    ctx.closePath();
  }
  ctx.fill();
  ctx.restore();
}

// What is left of an abandoned town: hollow foundations.
export function drawRuin(ctx, s, px) {
  ctx.save();
  ctx.strokeStyle = 'rgba(60, 50, 42, 0.45)';
  ctx.lineWidth = 0.8 * px;
  ctx.setLineDash([1.6 * px, 1.6 * px]);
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
  ctx.stroke();
  ctx.restore();
}

