import { el, svg } from './dom.js';
import { WORLD } from '../sim/config.js';
import { TRAITS } from '../sim/realm.js';
import { almanac, decodeLand, survey } from '../sim/almanac.js';
import { toKanji } from '../sim/names.js';
import { Overlays, townColor } from '../render/overlays.js';
import { INK, MINCHO, PAPER, SHU } from '../render/palette.js';

// Draw from a survey alone. Today's ties, roads and buildings do not belong on an old map.
function drawSheet(canvas, renderer, sheet, date) {
  const { cols: gw, rows: gh, cell, towns } = sheet;
  const ink = new Overlays();
  ink.mode = 'power';
  const colors = decodeLand(sheet);
  ink.buildPower({ gw, gh, cell, towns, owner: Int16Array.from(colors, n => n - 1) });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, WORLD.W, WORLD.H);
  ctx.clip();
  renderer.drawTerrain(ctx, 1.8);
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(ink.powerCanvas, 0, 0, gw * cell, gh * cell);
  ctx.globalCompositeOperation = 'source-over';
  ink.drawBorders(ctx, 2);
  ctx.font = `600 46px ${MINCHO}`;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const labels = [];
  for (const s of [...towns].sort((a, b) => b.pop - a.pop)) {
    const { x, y } = s;
    ctx.fillStyle = townColor(s);
    ctx.beginPath();
    ctx.arc(x, y, 10 + Math.min(16, Math.sqrt(s.pop) * 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = 4;
    ctx.stroke();
    const width = ctx.measureText(s.name).width;
    const left = x + width + 40 > WORLD.W ? x - width - 30 : x + 30;
    for (const by of [y, y - 60, y + 60]) {
      if (by < 28 || by > WORLD.H - 28 || labels.some(([l, r, h]) => left < r && left + width > l && Math.abs(by - h) < 56)) continue;
      labels.push([left - 6, left + width + 6, by]);
      ctx.lineWidth = 10;
      ctx.strokeText(s.name, left, by);
      ctx.fillStyle = INK;
      ctx.fillText(s.name, left, by);
      break;
    }
  }
  ctx.restore();
  ctx.strokeStyle = INK;
  ctx.strokeRect(1, 1, WORLD.W - 2, WORLD.H - 2);
  ctx.fillStyle = SHU;
  ctx.font = `500 42px ${MINCHO}`;
  ctx.fillText(`余白の国　／　${date}`, 24, WORLD.H + 53);
  ctx.textAlign = 'right';
  ctx.fillStyle = INK;
  ctx.fillText(`${sheet.pop}人　${towns.length}里　 種 ${renderer.world.seed}`, WORLD.W - 24, WORLD.H + 53);
  ctx.textAlign = 'left';
}

function chart(sheets, index, metric) {
  const high = Math.max(1, ...sheets.map(s => s[metric]));
  const x = i => 6 + i * 588 / Math.max(1, sheets.length - 1);
  const y = i => 55 - sheets[i][metric] * 47 / high;
  const points = sheets.map((_, i) => `${x(i)},${y(i)}`).join(' ');
  return svg('svg', { viewBox: '0 0 600 62', 'aria-hidden': 'true', preserveAspectRatio: 'none' },
    svg('polygon', { points: `6,60 ${points} ${x(sheets.length - 1)},60`, fill: '#47685e22' }),
    svg('polyline', { points, fill: 'none', stroke: '#47685e', 'stroke-width': 1.6 }),
    svg('line', { x1: x(index), x2: x(index), y1: 0, y2: 60, stroke: SHU }),
    svg('circle', { cx: x(index), cy: y(index), r: 4, fill: SHU }));
}

export function openAtlas(dialog, renderer, visit) {
  const w = renderer.world;
  const sheets = [...w.atlas, survey(w)];
  const last = sheets.length - 1;
  let i = last;
  let metric = 'pop';
  let timer;
  const button = (text, onclick) => el('button', { type: 'button', onclick }, text);
  const canvas = el('canvas', { width: WORLD.W, height: WORLD.H + 80, role: 'img' });
  const graph = el('div', { class: 'atlas-graph' });
  const facts = el('div', { class: 'atlas-facts' });
  const date = el('h3', { 'aria-live': 'polite' });
  const prev = button('前年', () => seek(i - 1));
  const next = button('翌年', () => seek(i + 1));
  const range = el('input', { type: 'range', min: 0, max: last, 'aria-label': '図の年', oninput: e => seek(Number(e.target.value)) });
  const play = button('通覧', () => {
    if (timer) return stop();
    if (i === last) display(0);
    play.textContent = '停止';
    timer = setInterval(() => {
      display(i + 1);
      if (i === last) stop();
    }, 1000);
  });
  function stop() {
    clearInterval(timer);
    timer = null;
    play.textContent = '通覧';
  }
  function seek(index) {
    stop();
    display(index);
  }
  function display(index) {
    i = Math.min(last, Math.max(0, index));
    const s = sheets[i];
    const cal = almanac(w.seed, s.t);
    const label = `暦${toKanji(s.year)}年　${i === last ? cal.term + '（今）' : '年末'}`;
    date.textContent = label;
    range.value = i;
    range.setAttribute('aria-valuetext', label);
    prev.disabled = i === 0;
    next.disabled = i === last;
    play.disabled = range.disabled = !last;
    canvas.setAttribute('aria-label', `${label}の版図、${s.towns.length}里`);
    drawSheet(canvas, renderer, s, label);
    graph.replaceChildren(chart(sheets, i, metric));
    const before = sheets[i - 1];
    const totals = [['pop', '人口'], ['food', '里の糧'], ['works', '普請済']].map(([key, name]) => {
      const diff = before ? s[key] - before[key] : null;
      const control = button(name, () => {
        metric = key;
        graph.replaceChildren(chart(sheets, i, metric));
        for (const b of totals) b.setAttribute('aria-pressed', String(b === control));
      });
      control.setAttribute('aria-pressed', String(metric === key));
      control.append(el('b', {}, s[key]), el('small', {}, diff == null ? '—' : diff > 0 ? '+' + diff : String(diff)));
      return control;
    });
    facts.replaceChildren(
      el('div', { class: 'atlas-totals' }, totals),
      el('p', { class: 'dim small' }, '数字の下は前年末との差。項目を押すと折れ線が切り替わります。'),
      el('h4', {}, `空模様　${cal.weather}`),
      el('p', {}, '田の育ちは春に九割、夏に一・二五倍、秋に一・五倍、冬に三割五分。雨の多少でさらに変わります。'),
      el('h4', {}, '里　／　気風・人・糧・不満'),
      ...(s.towns.length ? s.towns.map(t => el('button', {
        type: 'button', class: 'row atlas-town', title: 'いまの里を開く',
        onclick: () => { dialog.close(); visit(w.sMap.get(t.id)); },
      }, el('span', { class: 'chip', style: `background:${townColor(t)}` }), el('span', { class: 'name' }, t.name),
      el('span', {}, TRAITS[t.trait]?.mark || '—'), el('span', {}, t.pop), el('span', {}, t.food), el('span', {}, t.unrest))) : [el('p', {}, '里は残っていない')]),
      el('h4', {}, 'この年の記録'),
      ...(s.news.length ? s.news.map(text => el('p', {}, text)) : [el('p', { class: 'dim' }, '記載なし')]));
  }
  // A real image can also be saved with a long press in browsers that ignore download.
  const proof = el('div', { class: 'atlas-proof', hidden: true });
  let imageUrl;
  const download = button('図を保存 ↓', () => {
    stop();
    const file = `余白の国-${w.seed}-${sheets[i].year}年.png`;
    const title = date.textContent;
    download.disabled = true;
    canvas.toBlob(blob => {
      download.disabled = false;
      if (!dialog.open || !pages.isConnected || date.textContent !== title) return;
      if (!blob) {
        download.textContent = '再試行';
        return;
      }
      imageUrl = URL.createObjectURL(blob);
      const link = el('a', { href: imageUrl, download: file }, 'PNG を保存 ↓');
      const back = button('歴図に戻る', () => {
        clearProof();
        pages.hidden = download.hidden = false;
        download.focus();
      });
      proof.replaceChildren(el('div', { class: 'atlas-controls' }, link, back),
        el('p', { class: 'dim' }, '画像の長押しや右クリックでも保存できます。'),
        el('img', { src: imageUrl, alt: title + 'の版図' }));
      pages.hidden = download.hidden = true;
      proof.hidden = false;
      dialog.scrollTop = 0;
      link.focus();
    }, 'image/png');
  });
  function clearProof() {
    proof.hidden = true;
    proof.replaceChildren();
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = null;
  }
  const pages = el('div', { class: 'atlas-pages' },
    el('div', { class: 'atlas-map' }, canvas, graph, range,
      el('div', { class: 'atlas-controls' }, prev, play, next, button('今に戻る', () => seek(last))),
      el('p', { class: 'dim small' }, last ? `暦${sheets[0].year}年から現在まで。里の名から今の姿を開けます。` : '年が明けると、前年末の版図が加わります。')),
    facts);
  dialog.replaceChildren(
    el('div', { class: 'atlas-head' }, el('h2', { id: 'atlas-title' }, '国の変遷'), date, download, button('閉じる', () => dialog.close())),
    pages, proof);
  dialog.onclose = () => {
    stop();
    clearProof();
    dialog.replaceChildren();
  };
  display(i);
  dialog.showModal();
  dialog.scrollTop = 0;
}
