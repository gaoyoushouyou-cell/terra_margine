import { SIM } from '../sim/config.js';
import { TASKS, fertile } from '../sim/land.js';
import { almanac, growthFactor } from '../sim/almanac.js';
import { STRUCTS, TOWN_WORKS, progressOf, working } from '../sim/world.js';
import { toKanji, yearLabel } from '../sim/names.js';
import { TRAITS, stanceLabel } from '../sim/realm.js';

export const KIND_LABEL = {
  store: '倉',
  tower: '物見',
  market: '市',
  plaza: '辻',
  shrine: '社',
  mill: '水車',
  bridge: '橋',
  cut: '切通し',
  watch: '見張り台',
  checkpoint: '関所',
  food: '田',
  wood: '森',
  stone: '石場',
};

// What each building does, in the same terms the simulation uses.
export const HELP = {
  store: `石と木を${SIM.storeBonus}ずつ多く蓄えられる。住める人 +${STRUCTS.store.cap}`,
  tower: `里の手の届く範囲を広げ、新しい石場や森を見つける。高い所ほど遠くまで見える。住める人 +${STRUCTS.tower.cap}`,
  market: `市のある里どうしで、余ったものと足りないものを取り替える。住める人 +${STRUCTS.market.cap}`,
  plaza: `人が集い、住める人 +${STRUCTS.plaza.cap}。子の生まれる間が短くなる`,
  shrine: `里の建物が傷みにくくなる。住める人 +${STRUCTS.shrine.cap}`,
  mill: `川べりに建ち、近くの田の実りを増やす。住める人 +${STRUCTS.mill.cap}`,
  bridge: '川を歩いて渡らずにすむ。人が多く渡る所に架かる',
  cut: '急な坂を削り、登りを楽にする。よく歩かれる坂に開かれる',
  watch: `里の地をここまで押し広げ、まわり${SIM.watchHold}歩の地を固める。焼かれるとその地は誰のものでもなくなる`,
  checkpoint: `境の道に建ち、よその者から通行料を取る。敵対する里の者は通さない。まわり${SIM.gateHold}歩の地を固める`,
};

export const LEGEND = [
  ['town', '里', '人の住むところ。家は平らな地に建ち並ぶ'],
  ['food', '田', '平らな地にだけ拓ける。川の近くは実りが早い'],
  ['wood', '森', '木を伐る。伐り尽くしたら植林し、育つのを待つ'],
  ['stone', '石場', '高地や岩場に多い。尽きた跡でも次の層を発掘できる'],
  ['road', '道', 'よく歩かれた跡が道になり、速く歩ける'],
  ['hachure', 'ケバ', '急な斜面。登りは遅く、建てるには資材が多くいる'],
  ...TOWN_WORKS.map((k) => [k, KIND_LABEL[k], HELP[k]]),
  ['bridge', '橋', HELP.bridge],
  ['cut', '切通し', HELP.cut],
  ['planned', '普請', '朱の破線は普請中。資材が届くたびに墨でなぞられる'],
  ['slide', '山崩れ', '急な斜面が崩れ、道を塞ぐ。近くの里の人々が掘り起こすまで通れない'],
  ['flood', '洪水', '川があふれ、低い岸辺が水に浸かる。橋が流され、田がだめになる'],
  ['ruin', '廃村', '人がいなくなった里。建物は荒れていく'],
  ['border', '勢力の境', '「勢力」の図で、里ごとの地の境。よその里の地にある田・森・石場は使えない'],
  ['contest', '押される地', '仲の悪い隣に押されている地。押され続けると隣のものになる'],
  ['tie-ally', '同盟・友好', '「勢力」の図で、二重線は同盟、破線は友好'],
  ['tie-enemy', '不和・敵対', '点線は不和、×のついた線は敵対。敵対すると縁組も交易も絶え、打ち壊しが起きる'],
];

const pct = (v) => `${Math.round(v * 100)}%`;
const n0 = (v) => Math.floor(v);

export function lie(grade) {
  if (grade < 1) return '平ら';
  if (grade < 2) return 'ゆるやか';
  if (grade < 3.2) return '坂';
  return '急斜面';
}

const JOB = {
  haul: '普請に資材を運んでいる',
  repair: '建物を繕っている',
  trade: '交易に出ている',
  visit: '隣の里を訪ねている',
  stroll: 'そぞろ歩き',
  migrate: '移り住む途中',
  dig: '山崩れを掘り起こしている',
  raid: '打ち壊しに出ている',
  aid: '飢えた里へ糧を届けている',
};
const GATHER = { food: '田で働いている', wood: '木を伐っている', stone: '石を切っている' };

// What a person is doing right now, in a few words.
export function doing(world, p) {
  if (p.died != null) return null;
  const age = world.ageOf(p);
  const a = p.agent != null ? world.aMap.get(p.agent) : null;
  if (!a) {
    if (age < SIM.adultAge) return age < 6 ? '幼い' : '里で遊んでいる';
    return '隠居している';
  }
  if (a.mode === 'sleep') return '眠っている';
  if (a.mode === 'dusk') return '家路についている';
  if (a.mode === 'rest') return '家で休んでいる';
  if (a.job?.kind === 'develop') return TASKS[a.job.task].verb;
  if (a.job?.kind === 'gather') return GATHER[world.dMap.get(a.job.dep)?.kind] || '働いている';
  return JOB[a.job?.kind] || '家へ戻るところ';
}

export function lifeLine(world, p) {
  const y = (t) => `${yearLabel(world.yearAt(t))}年`;
  const age = Math.floor(world.ageOf(p));
  if (p.died == null) return `${toKanji(age)}歳　暦${y(p.born)}生まれ`;
  return `享年${toKanji(age)}　暦${y(p.born)}–${y(p.died)}　${p.cause}により`;
}

export function townState(s) {
  if (s.ruined) return ['廃', 'ruin'];
  if (s.famine) return ['飢', 'bad'];
  if (s.stock.food < s.pop) return ['乏', 'warn'];
  if (s.stock.food > s.pop * 3) return ['豊', 'good'];
  return ['並', ''];
}

// Title and lines for the hover card.
export function describe(world, h) {
  if (!h) return null;
  const w = world;
  if (h.type === 'project') {
    const s = h.ref;
    const p = s.project;
    if (!p) return null;
    const task = TASKS[p.kind];
    return { title: task.label, sub: s.name, lines: [task.verb, `作業 ${p.work} / ${task.need}`] };
  }
  if (h.type === 'person') {
    const p = h.ref;
    const house = w.hMap.get(p.house);
    const town = w.sMap.get(p.town);
    const lines = [lifeLine(w, p), doing(w, p)];
    const spouse = w.spouseOf(p);
    if (spouse) lines.push(`連れ合い ${spouse.given}`);
    if (town) lines.push(`${town.name}に住む`);
    return { title: p.given, sub: `${w.houseName(house)}${house?.head === p.id ? '当主' : ''}`, lines };
  }
  if (h.type === 'slide') {
    const sl = h.ref;
    const owner = w.sMap.get(sl.owner);
    return {
      title: '山崩れ',
      sub: '災',
      lines: [`${sl.place}`, `掘り起こし ${Math.round((sl.work / sl.need) * 100)}%`, owner ? `${owner.name}の人々が取り除いている` : '近くに里がなく、そのまま'],
    };
  }
  if (h.type === 'town' && h.ref.ruined) {
    const s = h.ref;
    return { title: s.name, sub: '廃村', lines: [`暦${toKanji(w.yearAt(s.ruined))}年に廃れる`, '住む人はいない'] };
  }
  if (h.type === 'town') {
    const s = h.ref;
    const cap = w.storeCap(s);
    const works = TOWN_WORKS.filter((k) => s.works?.[k])
      .map((k) => `${KIND_LABEL[k]}${s.works[k] > 1 ? toKanji(s.works[k]) : ''}`)
      .join('・');
    return {
      title: s.name,
      sub: '里',
      lines: [
        `人 ${s.pop} / ${w.capOf(s)}${s.famine ? '　飢饉' : ''}`,
        `蓄え　糧 ${n0(s.stock.food)}　石 ${n0(s.stock.stone)}/${cap}　木 ${n0(s.stock.wood)}/${cap}`,
        `標高 ${Math.round(w.elevAt(s.x, s.y))}　${lie(w.avgGrade(s.x, s.y, 18))}`,
        `手の届く範囲 ${w.reachOf(s)}歩`,
        `気風 ${TRAITS[s.trait]?.mark || ''}（${TRAITS[s.trait]?.name || '—'}）　不満 ${Math.round(s.unrest || 0)}${s.unrest >= SIM.revoltAt ? '　乱の兆し' : ''}`,
        w.wantLine(s),
        works ? `普請 ${works}` : '普請 まだ無し',
      ].filter(Boolean),
    };
  }
  if (h.type === 'structure') {
    const st = h.ref;
    const owner = w.sMap.get(st.owner);
    const lines = [HELP[st.kind]];
    if (!st.done) {
      lines.push(`普請 ${pct(progressOf(st))}　石 ${st.got.stone}/${st.need.stone}　木 ${st.got.wood}/${st.need.wood}`);
    } else {
      lines.push(working(st) ? `状態 ${pct(st.cond)}` : `状態 ${pct(st.cond)}　荒れて働いていない`);
    }
    if (st.mul > 1.15) lines.push(`${lie(w.avgGrade(st.x, st.y, 8))}に建つため資材 ×${st.mul.toFixed(1)}`);
    if (st.kind === 'tower' && st.reachBonus) lines.push(`見渡し +${st.reachBonus}歩`);
    if (st.kind === 'mill') {
      const n = w.deposits.filter((d) => d.kind === 'food' && !d.depleted && Math.hypot(d.x - st.x, d.y - st.y) < SIM.millReach).length;
      lines.push(`潤す田 ${n}`);
    }
    if (st.kind === 'checkpoint' && st.tolls) lines.push(`取った通行料 糧${n0(st.tolls)}`);
    if (owner) lines.push(`${owner.name}の${KIND_LABEL[st.kind]}`);
    return { title: st.name, sub: KIND_LABEL[st.kind], lines };
  }
  if (h.type === 'deposit') {
    const d = h.ref;
    const lines = [];
    if (d.nurseryUntil) lines.push(`育林中　暦${yearLabel(w.yearAt(d.nurseryUntil))}年から伐採できる`);
    else if (d.depleted) lines.push(d.kind === 'wood' ? '伐採跡　植林できる' : '石場の跡　再び発掘できる');
    else if (d.kind === 'food') {
      lines.push(`実り ${pct(d.amount / d.max)}`);
      if (fertile(d, w.t)) lines.push(`緑地化　育ち ×1.65（暦${yearLabel(w.yearAt(d.greenUntil))}年まで）`);
      const calendar = almanac(w.seed, w.t);
      lines.push(`${calendar.term}・${calendar.weather}　季節と雨の補正 ×${growthFactor(calendar, d).toFixed(2)}`);
      if (w.hazards.drought) lines.push(`日照りの補正 ×${w.rainFor(d)}`);
      const water = [d.irr && '川の水', d.mill && '水車'].filter(Boolean).join('と');
      lines.push(water ? `${water}で実りが早い` : '水の便が無く実りが遅い');
    } else {
      lines.push(`残り ${n0(d.amount)}`);
      if (d.depth) lines.push(`発掘 ${d.depth}回`);
    }
    lines.push(`標高 ${Math.round(w.elevAt(d.x, d.y))}　${lie(w.avgGrade(d.x, d.y, 12))}`);
    if (!d.depleted) lines.push(holderLine(w, d.x, d.y, true));
    return { title: d.name, sub: KIND_LABEL[d.kind], lines };
  }
  const g = w.terrain.gradeAt(h.x, h.y);
  const wet = w.terrain.wetAt(h.x, h.y);
  return {
    title: wet ? '川' : lie(g),
    sub: '',
    lines: [`標高 ${Math.round(w.elevAt(h.x, h.y))}${wet ? '' : `　勾配 ${g.toFixed(1)}`}`, holderLine(w, h.x, h.y)],
  };
}

// Whose ground this is, and whether anyone is pressing it.
function holderLine(w, x, y, resource = false) {
  const o = w.sMap.get(w.ownerAt(x, y));
  if (!o) return resource ? '誰の地でもない（どの里も使える）' : '誰の地でもない';
  const k = w.cellAt(x, y);
  const by = k >= 0 ? w.sMap.get(w.realm.contest[k]) : null;
  return `${o.name}の地${resource ? '（ほかの里は使えない）' : ''}${by ? `　${by.name}に押されている` : ''}`;
}

// One line on how two towns stand: the band and the figure.
export function tieLine(w, a, b) {
  const { v } = w.opinionOf(a, b);
  return `${stanceLabel(w.stanceOf(a, b))}（${v > 0 ? '+' : ''}${v}）`;
}
