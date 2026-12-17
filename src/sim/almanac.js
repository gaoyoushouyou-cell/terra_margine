import { SIM } from './config.js';
import { hash01 } from '../core/rng.js';

const TERMS = '立春 雨水 啓蟄 春分 清明 穀雨 立夏 小満 芒種 夏至 小暑 大暑 立秋 処暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至 小寒 大寒'.split(' ');
// The seasonal factors average one. Weather is independent of the walkers' random stream.
export const SEASONS = [
  { name: '春', growth: 0.9, field: '#92a84a', wood: '#b97379' },
  { name: '夏', growth: 1.25, field: '#579450', wood: '#347665' },
  { name: '秋', growth: 1.5, field: '#ca8e1e', wood: '#b24b23' },
  { name: '冬', growth: 0.35, field: '#7990a3', wood: '#567588' },
];

export function almanac(seed, t) {
  const year = Math.floor(t / SIM.year) + 1;
  const fraction = (t % SIM.year) / SIM.year;
  const term = Math.floor(fraction * 24);
  const index = Math.floor(term / 6);
  const season = SEASONS[index];
  const roll = hash01(seed ^ Math.imul(year, 0x45d9f3b));
  const weather = roll < 0.2 ? '少雨' : roll > 0.8 ? '雨多し' : '平年並み';
  const rain = roll < 0.2 ? 0.8 : roll > 0.8 ? 1.2 : 1;
  return { year, fraction, term: TERMS[term], index, season, weather, rain };
}

export function growthFactor(calendar, field) {
  // A waterwheel buffers the effect of a dry year. Actual droughts still follow rainFor().
  const rain = field.mill ? 1 : field.irr ? (1 + calendar.rain) / 2 : calendar.rain;
  return calendar.season.growth * rain;
}

export function harvestFestival(world, s, year) {
  if (s.festivalYear === year || !s.works.shrine || s.famine || !s.pop || s.stock.food < s.pop * 3 + 6) return;
  s.festivalYear = year;
  s.stock.food -= 3;
  s.unrest = Math.max(0, (s.unrest || 0) - 8);
  world.note(s.x, s.y, `${s.name}、社で実りの祭り`, 'season', s);
}

// Runs of equal colour, in scan order. Colour zero is unclaimed. No references to live towns.
function encodeLand(owner, colors) {
  let bytes = '';
  for (let i = 0; i < owner.length;) {
    const id = owner[i];
    let end = i + 1;
    while (owner[end] === id && end - i < 255) end++;
    bytes += String.fromCharCode(end - i, colors.get(id) || 0);
    i = end;
  }
  return btoa(bytes);
}

export function decodeLand(sheet) {
  const bytes = atob(sheet.land);
  const pixels = new Uint8Array(sheet.cols * sheet.rows);
  let offset = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    const end = offset + bytes.charCodeAt(i);
    pixels.fill(bytes.charCodeAt(i + 1), offset, end);
    offset = end;
  }
  return pixels;
}

export function survey(world) {
  const { gw, gh, cell, owner } = world.realm;
  const stats = world.stats();
  const population = new Map();
  for (const p of world.persons) {
    if (p.died == null) population.set(p.town, (population.get(p.town) || 0) + 1);
  }
  const towns = world.settlements.filter(s => s.founded && !s.ruined).map(s => ({
    id: s.id, name: s.name, x: s.x, y: s.y, hue: s.hue, pop: population.get(s.id) || 0,
    food: Math.floor(s.stock.food), unrest: Math.round(s.unrest || 0), trait: s.trait,
  }));
  const colors = new Map(towns.map((s, i) => [s.id, i + 1]));
  const news = world.chronicle.filter(e => world.yearAt(e.t) === stats.year);
  // Preserve a few headlines even after the rolling chronicle has moved on.
  const major = news.filter(e => ['town', 'realm', 'disaster', 'season'].includes(e.kind));
  return {
    year: stats.year, t: world.t, pop: stats.pop, works: stats.works,
    food: towns.reduce((n, s) => n + s.food, 0),
    towns, cols: gw, rows: gh, cell, land: encodeLand(owner, colors),
    news: (major.length ? major : news).slice(-4).map(e => e.text),
  };
}

export function archiveYear(world) {
  world.atlas.push(survey(world));
  if (world.atlas.length > 80) world.atlas.shift();
}
