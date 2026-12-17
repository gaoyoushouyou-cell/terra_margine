// 環境設定: every preference the person can change, with its choices and how they read.
// Kept in one place so the settings page, the bottom bar and the app agree.

export const SPEEDS = [1, 3, 10, 30, 100];

export const DEFAULTS = {
  speed: 1, // world seconds per real second
  paused: false,
  cycle: true, // day and night come round; false keeps it always day
  dayLength: 'normal', // short | normal | long (see DAY_LENGTHS)
  away: 'stop', // stop | run: while the page is closed or hidden, does the world go on?
  hazards: 1, // 0 none, 0.5 rare, 1 usual, 2 often
  hegemony: 1, // how many towns take the 覇 temper: weight multiplier
  revolts: 1, // 0 none, 0.5 rare, 1 usual, 2 often: how fast unrest builds
  notes: 'all', // all | major | none: which happenings are written on the map
  motion: 'eco', // eco (about 30 fps) | smooth (full rate)
  colors: true,
  sound: true,
  volume: 0.7,
  bells: true, // bell at dawn, clappers at dusk
  mode: 'map', // map lens
};

// The groups shown on the settings page. Each option is [value, label].
export const GROUPS = [
  [
    '時の流れ',
    [
      ['speed', '速さ', SPEEDS.map((s) => [s, `×${s}`]), '世界の進む速さ。止めるには下の「止」か Space'],
      ['cycle', '昼と夜', [[true, '巡る'], [false, 'いつも昼']], '夜は人が家に帰り、暦も止まる'],
      ['dayLength', '一日の長さ', [['short', '短い'], ['normal', 'ふつう'], ['long', '長い']], '×1で昼が三分・六分・十二分'],
      ['away', '留守の間', [['stop', '止まる'], ['run', '進む']], '閉じている間も、四時間まで時が進む'],
    ],
  ],
  ['災い', [['hazards', '起こり方', [[0, '起きない'], [0.5, 'まれ'], [1, 'ふつう'], [2, '多い']], '洪水・山崩れ・日照り。飢饉は暮らし次第']]],
  [
    '勢力',
    [
      ['hegemony', '覇の多さ', [[0.3, '少ない'], [1, 'ふつう'], [2.5, '多い'], [6, 'とても多い']], 'これから生まれる里が覇（帝国主義）の気風を持つ割合。最初の二つの里は国を改めると変わる'],
      ['revolts', '反乱', [[0, '起きない'], [0.5, 'まれ'], [1, 'ふつう'], [2, '多い']], '不満のたまった里で一揆・政変・独立が起きる'],
    ],
  ],
  [
    '地図',
    [
      ['notes', '注記', [['all', 'すべて'], ['major', '大きな事だけ'], ['none', '書かない']], '地図に朱で書き込む出来事'],
      ['colors', '季節の色', [[true, '彩色'], [false, '墨一色']], '田と森を季節の色で染める。実りの速さは変わらない'],
      ['motion', '動き', [['eco', '省電力'], ['smooth', 'なめらか']], '省電力はおよそ毎秒三十こま'],
    ],
  ],
  [
    '音',
    [
      ['sound', '音', [[true, 'あり'], [false, 'なし']], null],
      ['volume', '音量', 'range', null],
      ['bells', '時の鐘', [[true, '鳴らす'], [false, '鳴らさない']], '夜明けに鐘、日暮れに拍子木（×10まで）'],
    ],
  ],
];

export function loadSettings(saved, params) {
  const s = { ...DEFAULTS, ...(saved || {}) };
  if (!SPEEDS.includes(s.speed)) s.speed = 1;
  const speed = Number(params.get('speed'));
  if (Number.isFinite(speed) && speed > 0) s.speed = speed;
  return s;
}
