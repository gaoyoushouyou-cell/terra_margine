import { WORLD, SIM } from '../sim/config.js';
import { townRadius } from '../sim/world.js';
import { hash01 } from '../core/rng.js';
import { isoSegments } from '../core/iso.js';
import { renderPaper } from './paper.js';
import { drawDeposit, drawSettlement, drawStructure, drawSeal } from './symbols.js';
import { Overlays, drawSlide, drawRuin, townColor } from './overlays.js';
import {
  INK, SHU, INDIGO, WATER, SEPIA_MINOR, SEPIA_MAJOR, PAPER_RGB, TRAIL_RGB, NIGHT_RGB, DUSK_RGB, LAMP_RGB,
  MINCHO, GARAMOND,
} from './palette.js';

const TAU = Math.PI * 2;
const IROHA = 'イロハニホヘトチリヌルヲ';
const ROWS = ['一', '二', '三', '四', '五', '六', '七', '八'];
const GRID = 200;
const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Renderer {
  constructor(canvas, camera) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = camera;
    this.dpr = 1;
    this.vw = 0;
    this.vh = 0;
    this.layout = null;
    this.reserved = []; // screen rects covered by DOM (the cartouche) that labels must avoid
    this.paper = null;
    this.frame = 0;
    this.tint = [1, 1, 1];
    this.glow = makeGlow();
    this.trailCanvas = document.createElement('canvas');
    this.trailCtx = this.trailCanvas.getContext('2d');
    this.overlays = new Overlays();
    this.selected = null; // { type: 'town' | 'person', ref } chosen in the ledger
  }

  setWorld(world) {
    this.world = world;
    const t = world.terrain;
    this.contourMinor = segPath(t.contours.minor);
    this.contourMajor = segPath(t.contours.major);
    this.hachures = segPath(t.hachures);
    this.river = riverPaths(t.river);
    this.trailCanvas.width = t.gw;
    this.trailCanvas.height = t.gh;
    this.trailImg = this.trailCtx.createImageData(t.gw, t.gh);
    this.updateTrail();
    this.overlays.setWorld(world);
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.canvas.width = Math.round(this.vw * this.dpr);
    this.canvas.height = Math.round(this.vh * this.dpr);
    const narrow = this.vw < 640;
    const m = Math.round(Math.max(12, Math.min(34, this.vw * 0.025)));
    const bottom = narrow ? 112 : 80;
    const gap = narrow ? 11 : 15;
    const outer = { x: m, y: m, w: this.vw - m * 2, h: this.vh - m - bottom };
    const inner = { x: outer.x + gap, y: outer.y + gap, w: outer.w - gap * 2, h: outer.h - gap * 2 };
    this.layout = { outer, inner, gap, narrow };
    this.paper = renderPaper(this.vw, this.vh, this.dpr, this.layout);
    this.nightVignette = null;
    return this.layout;
  }

  updateTrail() {
    const v = this.world.field.v;
    const water = this.world.terrain.water;
    const d = this.trailImg.data;
    const [r, g, b] = TRAIL_RGB;
    for (let i = 0, j = 0; i < v.length; i++, j += 4) {
      let a = 1 - Math.exp(-v[i] * 0.8);
      a = a < 0.05 ? 0 : (a - 0.05) / 0.95;
      if (water[i]) a *= 0.45;
      d[j] = r;
      d[j + 1] = g;
      d[j + 2] = b;
      d[j + 3] = a * a * 90 + a * 80;
    }
    this.trailCtx.putImageData(this.trailImg, 0, 0);
  }

  render(f) {
    const { ctx, cam, dpr, world: w } = this;
    const L = this.layout;
    const ir = L.inner;
    const z = cam.z;
    const px = 1 / z;
    this.frame++;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(this.paper, 0, 0, this.vw, this.vh);

    ctx.save();
    ctx.beginPath();
    ctx.rect(ir.x, ir.y, ir.w, ir.h);
    ctx.clip();

    cam.apply(ctx, dpr);
    this.drawTerrain(ctx, px);
    const ov = this.overlays;
    ov.drawUnder(ctx, this.frame);

    // Far out, wear reads as soft pencil. Close in, it becomes ruled road edges, as on a survey sheet.
    if (this.frame % 8 === 1) this.updateTrail();
    const roads = smoothstep(1.5, 2.4, z / cam.fitZ);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalAlpha = 1 - 0.62 * roads;
    ctx.drawImage(this.trailCanvas, 0, 0, WORLD.W, WORLD.H);
    ctx.globalAlpha = 1;
    if (roads > 0.01) {
      if (cam.moving || this.frame % 10 === 0 || !this.roadPath) this.roadPath = this.buildRoads();
      ctx.globalAlpha = roads;
      ctx.strokeStyle = 'rgba(42, 36, 32, 0.62)';
      ctx.lineWidth = 0.85 * px;
      ctx.stroke(this.roadPath);
      ctx.globalAlpha = 1;
    }
    ov.drawTraffic(ctx, this.frame);
    ov.drawBorders(ctx, px);

    for (const d of w.deposits) drawDeposit(ctx, d, px);
    ov.drawHarvest(ctx, px);
    for (const sl of w.hazards.slides) drawSlide(ctx, sl, px);
    for (const st of w.structures) {
      ctx.globalAlpha = st.abandoned ? 0.45 : 1;
      drawStructure(ctx, st, px);
    }
    ctx.globalAlpha = 1;
    this.drawHover(ctx, px);
    for (const s of w.settlements) {
      if (s.ruined) drawRuin(ctx, s, px);
      else if (s.founded) drawSettlement(ctx, s);
    }
    this.drawAgents(ctx, px, f.time);
    this.drawSelected(ctx, px, f.time);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawPeaks(ctx);
    this.drawLabels(ctx);
    this.drawNotes(ctx, f.now);
    ctx.restore();

    this.drawMargins(ctx);
    this.drawNight(ctx, f);
  }

  // What lies under a screen point: a town, a building, a resource, or just ground.
  pick(sx, sy) {
    const { cam, world: w } = this;
    const ir = this.layout.inner;
    if (sx < ir.x || sy < ir.y || sx > ir.x + ir.w || sy > ir.y + ir.h) return null;
    const x = cam.x + (sx - cam.cx) / cam.z;
    const y = cam.y + (sy - cam.cy) / cam.z;
    const slop = 7 / cam.z;
    let best = null;
    let bd = Infinity;
    const consider = (type, ref, d) => {
      if (d < bd) {
        bd = d;
        best = { type, ref };
      }
    };
    // close in, the people themselves can be picked out
    if (cam.z / cam.fitZ >= 1.6) {
      for (const a of w.agents) {
        if (a.mode !== 'plan' && a.mode !== 'dusk') continue;
        const d = Math.hypot(a.x - x, a.y - y);
        const p = w.pMap.get(a.pid);
        if (p && d < 3 + slop * 0.6) consider('person', p, d - 6);
      }
      if (best) return best;
    }
    for (const sl of w.hazards.slides) {
      const d = Math.hypot(sl.x - x, sl.y - y);
      if (d < sl.r + slop) consider('slide', sl, d - 2);
    }
    for (const st of w.structures) {
      const d = Math.hypot(st.x - x, st.y - y);
      if (d < 9 + slop) consider('structure', st, d - 4);
    }
    for (const s of w.settlements) {
      if (!s.founded) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < townRadius(s) + slop) consider('town', s, d - townRadius(s) * 0.5);
    }
    if (best) return best;
    for (const dp of w.deposits) {
      const d = Math.hypot(dp.x - x, dp.y - y);
      if (d < dp.r + slop) consider('deposit', dp, d);
    }
    return best || { type: 'ground', x, y };
  }

  // Whatever is open in the ledger is ringed on the map: a town and its reach, or one person.
  drawSelected(ctx, px, time) {
    const sel = this.selected;
    if (!sel) return;
    const w = this.world;
    ctx.save();
    ctx.strokeStyle = SHU;
    if (sel.type === 'town') {
      const s = sel.ref;
      const r = townRadius(s) + 6;
      ctx.lineWidth = 1.4 * px;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, TAU);
      ctx.stroke();
      if (!s.ruined) {
        ctx.globalAlpha = 0.5;
        ctx.setLineDash([4 * px, 4 * px]);
        ctx.lineWidth = 1 * px;
        ctx.beginPath();
        ctx.arc(s.x, s.y, w.reachOf(s), 0, TAU);
        ctx.stroke();
      }
    } else if (sel.type === 'person') {
      const p = sel.ref;
      const a = p.agent != null ? w.aMap.get(p.agent) : null;
      const s = w.sMap.get(p.town);
      const visible = a && (a.mode === 'plan' || a.mode === 'dusk');
      const [x, y] = visible ? [a.x, a.y] : s ? [s.x, s.y] : [0, 0];
      const pulse = 5 + Math.sin(time * 3) * 1.2;
      ctx.lineWidth = 1.3 * px;
      ctx.beginPath();
      ctx.arc(x, y, pulse * px * 1.6 + 2, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Show the reach of whatever is being looked at: a town's range, a mill's fields.
  drawHover(ctx, px) {
    const h = this.hover;
    if (!h || h.type === 'ground' || h.type === 'deposit' || h.type === 'person' || h.type === 'slide') return;
    if (h.type === 'town' && h.ref.ruined) return;
    const w = this.world;
    let cx;
    let cy;
    let r;
    if (h.type === 'town') {
      [cx, cy, r] = [h.ref.x, h.ref.y, w.reachOf(h.ref)];
    } else if (h.ref.kind === 'tower') {
      const s = w.sMap.get(h.ref.owner);
      if (!s) return;
      [cx, cy, r] = [s.x, s.y, w.reachOf(s)];
    } else if (h.ref.kind === 'mill') {
      [cx, cy, r] = [h.ref.x, h.ref.y, SIM.millReach];
    } else if (h.ref.kind === 'cut') {
      [cx, cy, r] = [h.ref.x, h.ref.y, SIM.cutRadius];
    } else if (h.ref.kind === 'market') {
      [cx, cy, r] = [h.ref.x, h.ref.y, SIM.tradeReach];
    } else if (h.ref.kind === 'watch') {
      [cx, cy, r] = [h.ref.x, h.ref.y, SIM.watchHold];
    } else if (h.ref.kind === 'checkpoint') {
      [cx, cy, r] = [h.ref.x, h.ref.y, SIM.gateHold];
    } else {
      return;
    }
    ctx.strokeStyle = SHU;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1 * px;
    ctx.setLineDash([4 * px, 4 * px]);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // Iso-line of the (lightly blurred) wear field over the visible window only.
  buildRoads() {
    const { cam } = this;
    const ir = this.layout.inner;
    const f = this.world.field;
    const water = this.world.terrain.water;
    const C = f.cell;
    const W = f.w;
    const x0 = cam.x + (ir.x - cam.cx) / cam.z;
    const x1 = cam.x + (ir.x + ir.w - cam.cx) / cam.z;
    const y0 = cam.y + (ir.y - cam.cy) / cam.z;
    const y1 = cam.y + (ir.y + ir.h - cam.cy) / cam.z;
    const i0 = Math.max(1, Math.floor(x0 / C) - 2);
    const i1 = Math.min(f.w - 2, Math.ceil(x1 / C) + 2);
    const j0 = Math.max(1, Math.floor(y0 / C) - 2);
    const j1 = Math.min(f.h - 2, Math.ceil(y1 / C) + 2);
    const nx = i1 - i0 + 1;
    const ny = j1 - j0 + 1;
    const path = new Path2D();
    if (nx < 2 || ny < 2) return path;
    const v = f.v;
    const s = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = (j0 + j) * W + i0 + i;
        let b =
          (4 * v[k] + 2 * (v[k - 1] + v[k + 1] + v[k - W] + v[k + W]) + v[k - W - 1] + v[k - W + 1] + v[k + W - 1] + v[k + W + 1]) / 16;
        if (water[k] === 1) b *= 0.3;
        s[j * nx + i] = b;
      }
    }
    const seg = isoSegments(s, nx, ny, 0.75, (i0 + 0.5) * C, (j0 + 0.5) * C, C, []);
    for (let i = 0; i < seg.length; i += 4) {
      path.moveTo(seg[i], seg[i + 1]);
      path.lineTo(seg[i + 2], seg[i + 3]);
    }
    return path;
  }

  drawTerrain(ctx, px) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = SEPIA_MINOR;
    ctx.lineWidth = 0.6 * px;
    ctx.stroke(this.contourMinor);
    ctx.strokeStyle = SEPIA_MAJOR;
    ctx.lineWidth = 0.9 * px;
    ctx.stroke(this.contourMajor);
    ctx.strokeStyle = 'rgba(120, 88, 60, 0.58)';
    ctx.lineWidth = 0.85 * px;
    ctx.stroke(this.hachures);

    // graticule
    ctx.strokeStyle = 'rgba(42, 36, 32, 0.09)';
    ctx.lineWidth = 0.7 * px;
    ctx.setLineDash([1 * px, 5 * px]);
    ctx.beginPath();
    for (let x = GRID; x < WORLD.W; x += GRID) {
      ctx.moveTo(x, -WORLD.PAD);
      ctx.lineTo(x, WORLD.H + WORLD.PAD);
    }
    for (let y = GRID; y < WORLD.H; y += GRID) {
      ctx.moveTo(-WORLD.PAD, y);
      ctx.lineTo(WORLD.W + WORLD.PAD, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    const r = this.river;
    ctx.fillStyle = WATER;
    ctx.fill(r.body);
    ctx.strokeStyle = 'rgba(63, 91, 116, 0.2)';
    ctx.lineWidth = 0.6 * px;
    ctx.stroke(r.far);
    ctx.strokeStyle = 'rgba(63, 91, 116, 0.34)';
    ctx.stroke(r.near);
    ctx.strokeStyle = INDIGO;
    ctx.lineWidth = 1 * px;
    ctx.stroke(r.banks);
    ctx.strokeStyle = 'rgba(63, 91, 116, 0.28)';
    ctx.lineWidth = 0.7 * px;
    ctx.setLineDash([7 * px, 9 * px]);
    ctx.stroke(r.flow);
    ctx.setLineDash([]);
  }

  // Ink dots; a raiding party goes out in vermilion.
  drawAgents(ctx, px, time) {
    this.drawDots(ctx, px, time, INK, (a) => a.job?.kind !== 'raid');
    this.drawDots(ctx, px, time, SHU, (a) => a.job?.kind === 'raid');
  }

  drawDots(ctx, px, time, color, which) {
    const rad = 1.0 + 0.8 * px;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const a of this.world.agents) {
      if ((a.mode !== 'plan' && a.mode !== 'dusk') || !which(a)) continue;
      let x = a.x;
      let y = a.y;
      const st = a.plan && a.plan[a.pi];
      if (a.mode === 'plan' && st && st[0] === 'wait') {
        x += Math.sin(time * 7 + a.id) * 0.45;
        y += Math.cos(time * 5.3 + a.id * 1.7) * 0.3;
      }
      ctx.moveTo(x + rad, y);
      ctx.arc(x, y, rad, 0, TAU);
      if (a.carry) {
        const bx = x - Math.cos(a.a) * rad * 2.2;
        const by = y - Math.sin(a.a) * rad * 2.2;
        ctx.moveTo(bx + rad * 0.72, by);
        ctx.arc(bx, by, rad * 0.72, 0, TAU);
      }
    }
    ctx.fill();
  }

  drawPeaks(ctx) {
    const cam = this.cam;
    ctx.strokeStyle = INK;
    ctx.fillStyle = INK;
    ctx.lineWidth = 0.8;
    ctx.font = `italic 10.5px ${GARAMOND}`;
    ctx.textBaseline = 'middle';
    for (const p of this.world.terrain.peaks) {
      const [x, y] = cam.toScreen(p.x, p.y);
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(x, y - 4.5);
      ctx.lineTo(x + 4.2, y + 2.6);
      ctx.lineTo(x - 4.2, y + 2.6);
      ctx.closePath();
      ctx.stroke();
      ctx.fillRect(x - 0.7, y - 0.2, 1.4, 1.4);
      ctx.globalAlpha = 0.5;
      ctx.fillText(p.label, x + 7, y + 0.5);
    }
    ctx.globalAlpha = 1;
  }

  // Town names win; lesser labels and notes are placed around whatever is already taken.
  drawLabels(ctx) {
    const cam = this.cam;
    const w = this.world;
    const zr = cam.z / cam.fitZ;
    const boxes = (this.boxes = this.reserved.map((r) => [r.x, r.y, r.w, r.h]));
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const halo = `rgba(${PAPER_RGB.join(',')}, 0.82)`;

    const size = Math.round(12.5 + Math.min(2.5, (zr - 1) * 1.2));
    const townFont = `500 ${size}px ${MINCHO}`;
    const towns = [];
    ctx.font = townFont;
    for (const s of w.settlements) {
      if (!s.founded) continue;
      const [x, y] = cam.toScreen(s.x, s.y);
      const lx = x + townRadius(s) * cam.z * 0.85 + 6;
      const tw = ctx.measureText(s.name).width + s.name.length * 1.5;
      towns.push([s, lx, y]);
      boxes.push([lx - 2, y - size / 2 - 3, tw + 17, size + 6]);
    }

    if (zr >= 1.5) {
      ctx.font = `11px ${MINCHO}`;
      ctx.textAlign = 'center';
      for (const d of w.deposits) {
        if (d.depleted) continue;
        const [x, y] = cam.toScreen(d.x, d.y);
        const ty = y + d.r * cam.z + 9;
        const tw = ctx.measureText(d.name).width;
        const box = [x - tw / 2 - 2, ty - 8, tw + 4, 16];
        if (hits(boxes, box)) continue;
        boxes.push(box);
        halostroke(ctx, d.name, x, ty, halo, 3);
        ctx.fillStyle = 'rgba(110, 82, 58, 0.85)';
        ctx.fillText(d.name, x, ty);
      }
    }
    ctx.textAlign = 'left';
    for (const st of w.structures) {
      const label = st.done ? (zr >= 2.3 ? st.name : null) : zr >= 1.25 ? '普請' : null;
      if (!label) continue;
      ctx.font = st.done ? `10px ${MINCHO}` : `9.5px ${MINCHO}`;
      const [x, y] = cam.toScreen(st.x, st.y);
      const tw = ctx.measureText(label).width;
      const box = [x + 7, y - 17, tw + 4, 15];
      if (hits(boxes, box)) continue;
      boxes.push(box);
      halostroke(ctx, label, x + 9, y - 9, halo, 3);
      ctx.fillStyle = st.done ? 'rgba(42, 36, 32, 0.72)' : SHU;
      ctx.fillText(label, x + 9, y - 9);
    }

    ctx.font = townFont;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '1.5px';
    for (const [s, lx, y] of towns) {
      if (s.ruined) {
        const label = `${s.name}（廃）`;
        halostroke(ctx, label, lx + 2, y + 0.5, halo, 3.5);
        ctx.fillStyle = 'rgba(42, 36, 32, 0.45)';
        ctx.fillText(label, lx + 2, y + 0.5);
        continue;
      }
      drawSeal(ctx, lx, y, 9, s.seal);
      halostroke(ctx, s.name, lx + 13, y + 0.5, halo, 3.5);
      ctx.fillStyle = INK;
      ctx.fillText(s.name, lx + 13, y + 0.5);
      if (this.overlays.mode === 'power') {
        // the town's colour, ruled under its name as on a political map
        ctx.fillStyle = townColor(s, 0.9);
        ctx.fillRect(lx + 13, y + size / 2 + 3, ctx.measureText(s.name).width, 2.2);
      }
    }
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }

  drawNotes(ctx, now) {
    const cam = this.cam;
    const ir = this.layout.inner;
    const boxes = this.boxes || [];
    ctx.font = `11.5px ${MINCHO}`;
    ctx.textBaseline = 'middle';
    const halo = `rgba(${PAPER_RGB.join(',')}, 0.85)`;
    const notes = this.world.notes;
    const mode = this.noteMode || 'all';
    if (mode === 'none') return;
    for (let k = notes.length - 1; k >= 0; k--) {
      const n = notes[k];
      // 大きな事だけ: disasters and the founding or growth of towns
      if (mode === 'major' && n.kind !== 'disaster' && n.kind !== 'town' && n.kind !== 'realm') continue;
      const age = (now - n.at) / 1000;
      const alpha = age < 1.5 ? age / 1.5 : age < 150 ? 1 : Math.max(0, 1 - (age - 150) / 60);
      if (alpha <= 0) continue;
      const [x, y] = cam.toScreen(n.x, n.y);
      const tw = ctx.measureText(n.text).width;
      let pick = NOTE_SPOTS[0];
      for (const spot of NOTE_SPOTS) {
        const b = noteBox(x, y, spot, tw);
        if (b[0] > ir.x + 4 && b[0] + b[2] < ir.x + ir.w - 4 && b[1] > ir.y + 4 && !hits(boxes, b)) {
          pick = spot;
          break;
        }
      }
      boxes.push(noteBox(x, y, pick, tw));
      const [sx, sy] = pick;
      const dir = Math.sign(sx);
      const ex = x + sx;
      const ey = y + sy;

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = SHU;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, TAU);
      const r0 = 7 / Math.hypot(sx, sy);
      ctx.moveTo(x + sx * r0, y + sy * r0);
      ctx.lineTo(ex, ey);
      ctx.lineTo(ex + dir * 6, ey);
      ctx.stroke();
      if (age < 3) {
        ctx.globalAlpha = alpha * (1 - age / 3);
        ctx.beginPath();
        ctx.arc(x, y, 7 + age * 6, 0, TAU);
        ctx.stroke();
        ctx.globalAlpha = alpha;
      }
      ctx.textAlign = dir > 0 ? 'left' : 'right';
      halostroke(ctx, n.text, ex + dir * 9, ey, halo, 3);
      ctx.fillStyle = SHU;
      ctx.fillText(n.text, ex + dir * 9, ey);
    }
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }

  // Grid letters in the border, a north arrow and a scale bar that follows the zoom.
  drawMargins(ctx) {
    const { cam } = this;
    const { outer: o, inner: i, gap } = this.layout;
    ctx.fillStyle = INK;
    ctx.strokeStyle = INK;
    ctx.globalAlpha = 0.6;
    ctx.font = `10px ${MINCHO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 0.7;
    const ty = o.y + gap / 2;
    const lx = o.x + gap / 2;
    ctx.beginPath();
    for (let k = 0; k * GRID < WORLD.W; k++) {
      const [sx] = cam.toScreen(k * GRID + GRID / 2, 0);
      if (sx > i.x + 6 && sx < i.x + i.w - 6) ctx.fillText(IROHA[k], sx, ty + 0.5);
      const [ex] = cam.toScreen(k * GRID, 0);
      if (k > 0 && ex > i.x && ex < i.x + i.w) {
        ctx.moveTo(ex, i.y);
        ctx.lineTo(ex, i.y - 4);
      }
    }
    for (let k = 0; k * GRID < WORLD.H; k++) {
      const [, sy] = cam.toScreen(0, k * GRID + GRID / 2);
      if (sy > i.y + 6 && sy < i.y + i.h - 6) ctx.fillText(ROWS[k], lx, sy);
      const [, ey] = cam.toScreen(0, k * GRID);
      if (k > 0 && ey > i.y && ey < i.y + i.h) {
        ctx.moveTo(i.x, ey);
        ctx.lineTo(i.x - 4, ey);
      }
    }
    ctx.stroke();

    // north arrow
    const cx = i.x + i.w - 40;
    const cy = i.y + i.h - 52;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(cx, cy, 15, 0, TAU);
    ctx.globalAlpha = 0.3;
    ctx.stroke();
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 21);
    ctx.lineTo(cx + 4, cy);
    ctx.lineTo(cx, cy - 2);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy - 21);
    ctx.lineTo(cx - 4, cy);
    ctx.lineTo(cx, cy - 2);
    ctx.moveTo(cx - 4, cy);
    ctx.lineTo(cx, cy + 19);
    ctx.lineTo(cx + 4, cy);
    ctx.stroke();
    ctx.font = `11px ${MINCHO}`;
    ctx.fillText('北', cx, cy - 30);

    // scale bar
    const steps = [25, 50, 100, 200, 400, 800];
    let len = steps[0];
    for (const s of steps) if (s * cam.z <= 150) len = s;
    const bw = len * cam.z;
    const bx = i.x + 22;
    const by = i.y + i.h - 30;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 0.8;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw, 4);
    for (let k = 0; k < 4; k += 2) ctx.fillRect(bx + 0.5 + (bw / 4) * k, by + 0.5, bw / 4, 4);
    ctx.font = `italic 11px ${GARAMOND}`;
    ctx.fillText('0', bx, by + 15);
    ctx.textAlign = 'left';
    ctx.fillText(String(len), bx + bw - 6, by + 15);
    ctx.font = `10px ${MINCHO}`;
    ctx.fillText('歩', bx + bw + 4 + String(len).length * 5, by + 15);
    ctx.globalAlpha = 1;
  }

  // Night is a multiply wash over the whole sheet, warmed at dusk and dawn; lamps are added light.
  drawNight(ctx, f) {
    const n = f.night;
    const d = Math.pow(Math.sin(Math.PI * n), 2) * 0.55;
    const tint = [0, 1, 2].map((k) => {
      const night = 1 - n * (1 - NIGHT_RGB[k] / 255);
      const dusk = 1 - d * (1 - DUSK_RGB[k] / 255);
      return night * dusk;
    });
    this.tint = tint;
    if (n < 0.002) return;

    const { ctx: c, cam, world: w } = this;
    c.globalCompositeOperation = 'multiply';
    c.fillStyle = `rgb(${tint.map((t) => Math.round(t * 255)).join(',')})`;
    c.fillRect(0, 0, this.vw, this.vh);
    if (!this.nightVignette) this.nightVignette = makeVignette(this.vw, this.vh);
    c.globalAlpha = n;
    c.drawImage(this.nightVignette, 0, 0, this.vw, this.vh);
    c.globalAlpha = 1;

    const li = smoothstep(0.3, 1, n);
    if (li <= 0.01) {
      c.globalCompositeOperation = 'source-over';
      return;
    }
    const ir = this.layout.inner;
    c.save();
    c.beginPath();
    c.rect(ir.x, ir.y, ir.w, ir.h);
    c.clip();
    c.globalCompositeOperation = 'lighter';
    const zr = cam.z / cam.fitZ;
    const S = 15 * Math.min(2.2, Math.sqrt(zr));
    const t = f.time;
    for (const s of w.settlements) {
      if (!s.founded) continue;
      for (let k = 0; k < s.buildings.length; k++) {
        const h = hash01(s.id * 131 + k);
        if (h > 0.78) continue;
        const b = s.buildings[k];
        const [x, y] = cam.toScreen(s.x + b.x, s.y + b.y);
        const flick = 0.82 + 0.18 * Math.sin(t * (1.3 + h * 2.1) + h * 40) * Math.sin(t * 0.7 + h * 9);
        c.globalAlpha = li * flick * 0.5;
        c.drawImage(this.glow, x - S / 2, y - S / 2, S, S);
        c.globalAlpha = li * flick * 0.85;
        c.fillStyle = 'rgb(255, 222, 168)';
        c.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
      }
    }
    // late walkers carry a small light
    for (const a of w.agents) {
      if (a.mode !== 'dusk') continue;
      const [x, y] = cam.toScreen(a.x, a.y);
      c.globalAlpha = li * 0.45;
      c.drawImage(this.glow, x - S * 0.3, y - S * 0.3, S * 0.6, S * 0.6);
    }
    c.restore();
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
  }
}

// Leader-line ends for notes, in order of preference.
const NOTE_SPOTS = [
  [17, -17], [-17, -17], [17, 17], [-17, 17], [22, -34], [-22, -34], [22, 34], [-22, 34], [30, -52], [-30, -52],
];

function noteBox(x, y, [sx, sy], tw) {
  const ex = x + sx;
  const ey = y + sy;
  return sx > 0 ? [ex + 7, ey - 9, tw + 6, 18] : [ex - tw - 13, ey - 9, tw + 6, 18];
}

function hits(boxes, b) {
  for (const o of boxes) {
    if (b[0] < o[0] + o[2] && b[0] + b[2] > o[0] && b[1] < o[1] + o[3] && b[1] + b[3] > o[1]) return true;
  }
  return false;
}

function halostroke(ctx, text, x, y, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.strokeText(text, x, y);
}

function segPath(seg) {
  const p = new Path2D();
  for (let i = 0; i < seg.length; i += 4) {
    p.moveTo(seg[i], seg[i + 1]);
    p.lineTo(seg[i + 2], seg[i + 3]);
  }
  return p;
}

function offset(pts, d) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    let nx = -(b[1] - a[1]);
    let ny = b[0] - a[0];
    const l = Math.hypot(nx, ny) || 1;
    nx /= l;
    ny /= l;
    out.push([pts[i][0] + nx * d, pts[i][1] + ny * d]);
  }
  return out;
}

function line(path, pts) {
  path.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) path.lineTo(pts[i][0], pts[i][1]);
}

// River as an engraver would cut it: banks, then echo lines fading outward, then current marks.
function riverPaths(river) {
  const hw = river.width / 2;
  const L = offset(river.pts, hw);
  const R = offset(river.pts, -hw);
  const body = new Path2D();
  line(body, L);
  for (let i = R.length - 1; i >= 0; i--) body.lineTo(R[i][0], R[i][1]);
  body.closePath();
  const banks = new Path2D();
  line(banks, L);
  line(banks, R);
  const near = new Path2D();
  line(near, offset(river.pts, hw + 2.6));
  line(near, offset(river.pts, -hw - 2.6));
  const far = new Path2D();
  line(far, offset(river.pts, hw + 5.4));
  line(far, offset(river.pts, -hw - 5.4));
  const flow = new Path2D();
  line(flow, offset(river.pts, hw * 0.35));
  line(flow, offset(river.pts, -hw * 0.3));
  return { body, banks, near, far, flow };
}

// Multiplied in at night: the room beyond the lamplight falls away toward the edges.
function makeVignette(vw, vh) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(vw / 2));
  c.height = Math.max(1, Math.round(vh / 2));
  const g = c.getContext('2d');
  const cx = c.width / 2;
  const cy = c.height / 2;
  const grd = g.createRadialGradient(cx, cy, Math.min(cx, cy) * 0.5, cx, cy, Math.hypot(cx, cy));
  grd.addColorStop(0, 'rgb(255, 255, 255)');
  grd.addColorStop(1, 'rgb(150, 150, 178)');
  g.fillStyle = grd;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

function makeGlow() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  const [r, gg, b] = LAMP_RGB;
  grd.addColorStop(0, `rgba(${r}, ${gg}, ${b}, 0.95)`);
  grd.addColorStop(0.3, `rgba(${r}, ${gg - 30}, ${b - 40}, 0.32)`);
  grd.addColorStop(1, `rgba(${r}, ${gg - 40}, ${b - 50}, 0)`);
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return c;
}
