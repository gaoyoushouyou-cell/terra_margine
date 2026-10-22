import { Rng } from '../core/rng.js';
import { PAPER, INK } from './palette.js';

// The sheet itself: grain, a few soft stains, fibres, and the ruled border. Rendered once per resize.
export function renderPaper(vw, vh, dpr, L) {
  const c = document.createElement('canvas');
  c.width = Math.round(vw * dpr);
  c.height = Math.round(vh * dpr);
  const g = c.getContext('2d');
  const rng = new Rng(20261022);

  g.fillStyle = PAPER;
  g.fillRect(0, 0, c.width, c.height);

  // grain at device resolution so it stays fine on high-density screens
  const tile = document.createElement('canvas');
  tile.width = tile.height = 160;
  const tg = tile.getContext('2d');
  const img = tg.createImageData(160, 160);
  for (let i = 0; i < img.data.length; i += 4) {
    const dark = rng.next() < 0.55;
    img.data[i] = dark ? 70 : 255;
    img.data[i + 1] = dark ? 52 : 250;
    img.data[i + 2] = dark ? 36 : 238;
    img.data[i + 3] = Math.floor(rng.next() * rng.next() * 30);
  }
  tg.putImageData(img, 0, 0);
  g.fillStyle = g.createPattern(tile, 'repeat');
  g.fillRect(0, 0, c.width, c.height);

  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  for (let i = 0; i < 9; i++) {
    const x = rng.range(0, vw);
    const y = rng.range(0, vh);
    const r = rng.range(180, 520);
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, `rgba(160, 120, 70, ${rng.range(0.02, 0.045)})`);
    grd.addColorStop(1, 'rgba(160, 120, 70, 0)');
    g.fillStyle = grd;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }

  g.strokeStyle = 'rgba(110, 85, 60, 0.07)';
  g.lineWidth = 0.6;
  const fibres = Math.floor((vw * vh) / 7000);
  for (let i = 0; i < fibres; i++) {
    const x = rng.range(0, vw);
    const y = rng.range(0, vh);
    const a = rng.range(0, Math.PI * 2);
    const l = rng.range(4, 16);
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a + 0.6) * l * 0.5, y + Math.sin(a + 0.6) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }

  const vg = g.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.35, vw / 2, vh / 2, Math.max(vw, vh) * 0.78);
  vg.addColorStop(0, 'rgba(90, 60, 30, 0)');
  vg.addColorStop(1, 'rgba(90, 60, 30, 0.15)');
  g.fillStyle = vg;
  g.fillRect(0, 0, vw, vh);

  drawFrame(g, L);
  return c;
}

function drawFrame(g, L) {
  const o = L.outer;
  const i = L.inner;
  g.strokeStyle = INK;
  g.globalAlpha = 0.78;
  g.lineWidth = 1.3;
  g.strokeRect(o.x + 0.5, o.y + 0.5, o.w - 1, o.h - 1);
  g.globalAlpha = 0.55;
  g.lineWidth = 0.7;
  g.strokeRect(i.x + 0.5, i.y + 0.5, i.w - 1, i.h - 1);

  // small corner blocks between the two rules
  const gap = L.gap;
  g.globalAlpha = 0.6;
  for (const [x, y] of [
    [o.x, o.y],
    [i.x + i.w, o.y],
    [o.x, i.y + i.h],
    [i.x + i.w, i.y + i.h],
  ]) {
    g.strokeRect(x + 0.5, y + 0.5, gap - 1, gap - 1);
    g.fillStyle = INK;
    g.fillRect(x + gap / 2 - 1, y + gap / 2 - 1, 2, 2);
  }
  g.globalAlpha = 1;
}
