// Place names: short katakana words that sound like somewhere, but mean nothing.
const SYL = [
  'ル', 'ベ', 'ナ', 'オ', 'ス', 'ト', 'カ', 'リ', 'ム', 'エ', 'ネ', 'サ', 'ヨ', 'ミ', 'ラ', 'ア', 'ロ', 'テ', 'イ',
  'ハ', 'ノ', 'ク', 'シ', 'マ', 'ウ', 'レ', 'タ', 'セ', 'ホ', 'ユ', 'ソ', 'キ', 'モ', 'ヤ', 'フィ', 'ティ', 'ヴァ', 'ディ',
];

export function makeName(rng, used, suffix = '') {
  for (let k = 0; k < 40; k++) {
    const n = rng.chance(0.4) ? 3 : 2;
    let s = '';
    let prev = '';
    for (let i = 0; i < n; i++) {
      let y;
      do y = rng.pick(SYL);
      while (y === prev);
      s += y;
      prev = y;
      if (i === 0 && n === 2 && rng.chance(0.22)) s += rng.chance(0.6) ? 'ン' : 'ー';
    }
    const full = s + suffix;
    if (!used.has(full)) {
      used.add(full);
      return full;
    }
  }
  const full = rng.pick(SYL) + rng.pick(SYL) + used.size + suffix;
  used.add(full);
  return full;
}

// People are named in hiragana, so a person never reads like a place.
const MORA = [
  'か', 'な', 'よ', 'い', 'ち', 'ま', 'つ', 'す', 'た', 'け', 'し', 'ろ', 'う', 'め', 'は', 'る', 'そ', 'の',
  'き', 'く', 'も', 'と', 'え', 'み', 'あ', 'り', 'や', 'ひ', 'さ', 'お', 'ふ', 'ゆ', 'こ', 'ね', 'せ', 'わ',
];
const ENDINGS = ['じ', 'の', 'え', 'よ', 'すけ', 'べえ', 'ぞう', 'ね'];

export function givenName(rng) {
  const n = rng.chance(0.7) ? 2 : 3;
  let s = '';
  let prev = '';
  for (let i = 0; i < n; i++) {
    let m;
    do m = rng.pick(MORA);
    while (m === prev);
    s += m;
    prev = m;
  }
  if (n === 2 && rng.chance(0.25)) s += rng.pick(ENDINGS);
  return s;
}

const DIGITS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

// A year of the country's calendar. The first families were born before it began: 前十二.
export function yearLabel(y) {
  return y >= 1 ? toKanji(y) : `前${toKanji(1 - y)}`;
}

// Kanji numerals as written in a ledger: 十二, 百五, 千二百三十.
export function toKanji(n) {
  n = Math.floor(n);
  if (n <= 0) return '〇';
  let out = '';
  for (const [unit, mark] of [[1000, '千'], [100, '百'], [10, '十']]) {
    const d = Math.floor(n / unit) % 10;
    if (d) out += (d > 1 ? DIGITS[d] : '') + mark;
  }
  return out + DIGITS[n % 10];
}
