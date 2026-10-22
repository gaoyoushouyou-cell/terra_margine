import { World } from './sim/world.js';
import { WORLD } from './sim/config.js';
import { DayClock, DAY_LENGTHS } from './core/clock.js';
import { SPEEDS, loadSettings } from './core/settings.js';
import { Camera } from './core/camera.js';
import { Ambience } from './core/audio.js';
import * as storage from './core/storage.js';
import { Renderer } from './render/renderer.js';
import { MODES } from './render/overlays.js';
import { Hud } from './ui/hud.js';
import { describe } from './ui/describe.js';
import { Ledger } from './ui/ledger.js';

// A country to watch. It lives in real time (sped up as you like): days of work, nights of
// rest, years on its own calendar. Nothing here asks anything of the person watching.
//
// URL knobs: ?speed=30 starts at that speed, ?fresh starts a new country.
const params = new URLSearchParams(location.search);
const saved = params.has('fresh') ? null : storage.load();
const settings = loadSettings(saved?.settings, params);
const AWAY_LIMIT = 4 * 3600; // the most time that passes while nobody is looking

function newWorld(seed = (Math.random() * 2 ** 32) >>> 0) {
  const w = World.create(seed >>> 0, { hegemonScale: settings.hegemony, revoltScale: settings.revolts });
  w.prewarm(240);
  return w;
}

// v1 countries were laid out on the old, flatter terrain; their towns would now stand in rivers.
let world;
try {
  world = saved?.world?.v >= 2 ? World.fromJSON(saved.world) : newWorld();
} catch (err) {
  console.warn('save could not be read, starting a new country', err);
  world = newWorld();
}
const clock = new DayClock(saved?.clock);
let pending = 0; // world seconds of daylight still to simulate
let catchTotal = 0; // size of an away catch-up in progress, for its progress note
let lagging = false;

const canvas = document.getElementById('map');
const camera = new Camera(WORLD.W, WORLD.H);
const renderer = new Renderer(canvas, camera);
renderer.setWorld(world);
const audio = new Ambience();

function applySettings() {
  world.hazardScale = settings.hazards;
  world.hegemonScale = settings.hegemony;
  world.revoltScale = settings.revolts;
  renderer.overlays.mode = settings.mode;
  renderer.noteMode = settings.notes;
  audio.setEnabled(settings.sound);
  audio.setVolume(settings.volume);
}

function setSetting(key, value) {
  settings[key] = value;
  if (key === 'speed') settings.paused = false;
  if (key === 'sound' && value) unlockAudio();
  applySettings();
  persist();
  ledger.render();
  refreshHud();
}

const dayLen = () => DAY_LENGTHS[settings.dayLength] || DAY_LENGTHS.normal;
const clockOpts = () => ({ dayLen: dayLen(), cycle: settings.cycle });

const hud = new Hud({
  speed: (s) => setSetting('speed', s),
  pause: () => togglePause(),
  sound: () => setSetting('sound', !settings.sound),
  menu: (act) => {
    if (act === 'settings') ledger.open('settings');
    if (act === 'legend') ledger.open('map');
    if (act === 'view') camera.reset();
  },
});

const ledger = new Ledger(() => world, {
  focus: (x, y, zoom) => camera.focus(x, y, zoom),
  select: (sel) => (renderer.selected = sel),
  mode: (m) => {
    if (m) setSetting('mode', m);
    return settings.mode;
  },
  settings: () => settings,
  set: setSetting,
  reset: (seed) => resetCountry(seed),
});

applySettings();
if (clock.phase === 'night') world.sleepAll();
else world.wake();
let night = clock.darkness(dayLen());

function persist() {
  storage.save({ v: 4, at: Date.now(), world: world.toJSON(), clock: clock.toJSON(), settings });
}

function unlockAudio() {
  if (settings.sound) audio.unlock();
}

function togglePause() {
  settings.paused = !settings.paused;
  persist();
  refreshHud();
}

function stepSpeed(dir) {
  const i = SPEEDS.indexOf(settings.speed);
  const next = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (i < 0 ? 0 : i) + dir))];
  setSetting('speed', next);
}

// Simulate whatever daylight is owed, within a frame budget so the page never stalls.
// Bigger steps at higher speeds keep ×100 affordable; walkers never step past their goal.
function runSim(budgetMs) {
  const end = performance.now() + budgetMs;
  const maxStep = Math.max(1 / 30, Math.min(0.25, settings.speed / 40));
  while (pending > 1e-4 && performance.now() < end) {
    const dt = Math.min(pending, pending > 4 ? 0.25 : maxStep);
    world.step(dt);
    pending -= dt;
  }
}

// Advance the day by `sec` world seconds: daylight goes to the world, dawn and dusk change it.
function advance(sec) {
  const { daylight, events } = clock.advance(sec, clockOpts());
  pending += daylight;
  for (const e of events) {
    if (e === 'dusk') {
      runSim(Infinity);
      world.dusk();
    } else {
      world.wake();
    }
    if (settings.bells && settings.speed <= 10 && !catchTotal) audio.play(e === 'dawn' ? 'dawn' : 'dusk');
  }
}

// Time that passed while nobody was looking: run it through, a slice per frame, if allowed.
function catchUp(seconds) {
  if (settings.away !== 'run' || seconds < 5) return;
  const sec = Math.min(AWAY_LIMIT, seconds);
  const before = pending;
  advance(sec);
  catchTotal = pending - before;
  if (catchTotal < 5) catchTotal = 0;
}

function resetCountry(seed) {
  world = newWorld(seed);
  renderer.setWorld(world);
  pending = 0;
  catchTotal = 0;
  clock.phase = 'day';
  clock.elapsed = 0;
  clock.day = 1;
  world.wake();
  camera.reset();
  ledger.close();
  applySettings();
  persist();
  refreshHud();
}

let stats = world.stats();
function refreshHud() {
  stats = world.stats();
  hud.update({
    label: clock.label(dayLen()),
    phase: clock.phase,
    stats,
    speed: settings.speed,
    paused: settings.paused,
    sound: settings.sound,
    lagging,
    catching: catchTotal ? 1 - pending / catchTotal : null,
  });
}

// ---------------------------------------------------------------- view

function layout() {
  const L = renderer.resize();
  camera.setView(L.inner);
  hud.layout(L);
  const r = document.querySelector('.cartouche').getBoundingClientRect();
  renderer.reserved = [{ x: r.x - 6, y: r.y - 6, w: r.width + 12, h: r.height + 12 }];
}
layout();
window.addEventListener('resize', layout);

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    camera.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0016));
  },
  { passive: false },
);

// Looking closer: the mouse shows what is under it; on touch, a tap does (for a few seconds).
let look = null; // { x, y, until }
function refreshLook() {
  if (!look || (look.until && performance.now() > look.until)) {
    look = null;
    renderer.hover = null;
    hud.showTip(null);
    return;
  }
  renderer.hover = renderer.pick(look.x, look.y);
  hud.showTip(describe(world, renderer.hover), look.x, look.y);
}

let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  unlockAudio();
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
  canvas.setPointerCapture(e.pointerId);
  canvas.classList.add('dragging');
});
canvas.addEventListener('pointermove', (e) => {
  if (drag && drag.id === e.pointerId) {
    drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y);
    camera.pan(e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.moved > 4) look = null;
  } else if (e.pointerType === 'mouse') {
    look = { x: e.clientX, y: e.clientY, until: 0 };
  }
  refreshLook();
});
const endDrag = (e) => {
  if (drag && drag.moved <= 4) {
    if (e.pointerType !== 'mouse') look = { x: e.clientX, y: e.clientY, until: performance.now() + 4000 };
    if (e.type === 'pointerup') openPicked(renderer.pick(e.clientX, e.clientY));
  }
  drag = null;
  canvas.classList.remove('dragging');
  refreshLook();
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'mouse' && !drag) {
    look = null;
    refreshLook();
  }
});
canvas.addEventListener('dblclick', () => camera.reset());

// Clicking something on the map opens its page in the ledger (looking, never touching).
function openPicked(h) {
  if (!h) return;
  if (h.type === 'town') ledger.showTown(h.ref);
  else if (h.type === 'person') ledger.showPerson(h.ref);
  else if (h.type === 'structure') {
    const s = world.sMap.get(h.ref.owner);
    if (s) ledger.showTown(s);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === 'Space' && !e.repeat && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    togglePause();
  }
  if (e.key === ']' || e.key === '+') stepSpeed(1);
  if (e.key === '[' || e.key === '-') stepSpeed(-1);
  if (e.key === '0') camera.reset();
  if (e.key === 'l' || e.key === 'L') ledger.toggle('map');
  if (e.key === ',') ledger.toggle('settings');
  if (e.key === 'Escape') ledger.close();
  // number keys switch map modes, as lenses do in strategy games
  const k = Number(e.key);
  if (k >= 1 && k <= MODES.length && !e.ctrlKey && !e.metaKey) setSetting('mode', MODES[k - 1][0]);
});

// Hidden tabs get no frames; when the person comes back, the time away may be caught up.
let hiddenAt = null;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    hiddenAt = Date.now();
    persist();
  } else if (hiddenAt) {
    if (!settings.paused) catchUp((Date.now() - hiddenAt) / 1000);
    hiddenAt = null;
  }
});
window.addEventListener('pagehide', persist);

// ---------------------------------------------------------------- loop

let last = performance.now();
let lastRender = 0;
let lastHud = 0;
let hudTicks = 0;
let lastSave = performance.now();
let behind = 0;

function frame(t) {
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  const speed = settings.paused ? 0 : settings.speed;

  advance(dt * speed);
  runSim(catchTotal ? 24 : 12);
  if (catchTotal && pending < 0.5) catchTotal = 0;
  // if this machine cannot keep up, let the world run slower rather than fall ever further behind
  if (!catchTotal) {
    const cap = Math.max(4, speed * 1.5);
    behind = pending > cap ? behind + dt : Math.max(0, behind - dt);
    lagging = behind > 1.5;
    if (pending > cap) pending = cap;
  }
  if (clock.phase === 'night' && speed > 0) world.ambient(dt * Math.max(1, Math.min(speed, 10)));

  const target = settings.cycle ? clock.darkness(dayLen()) : 0;
  night += (target - night) * (1 - Math.exp((-dt * Math.max(1, speed)) / 1.6));
  camera.update(dt);

  if (t - lastHud > 250) {
    lastHud = t;
    refreshHud();
    refreshLook(); // keep the card's numbers live while the world moves under the cursor
    if (++hudTicks % 4 === 0) ledger.render();
  }
  audio.update(dt, {
    night,
    activity: speed ? Math.min(1, (stats.walking + stats.working) / 40) : 0,
    working: speed && speed <= 10 ? stats.working : 0,
    pan: () => Math.random() * 1.2 - 0.6,
  });

  // ~30 fps is plenty for a slow world; go full rate while the view is moving or the light is changing
  const busy = settings.motion === 'smooth' || camera.moving || Math.abs(target - night) > 0.003;
  if (busy || t - lastRender > 32) {
    lastRender = t;
    renderer.render({ night, time: t / 1000, now: Date.now() });
    hud.setTint(renderer.tint, night);
  }
  if (t - lastSave > 15000) {
    lastSave = t;
    persist();
  }
  requestAnimationFrame(frame);
}

// the time between the last visit and this one
if (saved?.at && !settings.paused) catchUp((Date.now() - saved.at) / 1000);

document.fonts?.ready.then(layout); // the cartouche changes size once its fonts arrive
requestAnimationFrame(frame);

// started: tell the guard in index.html, and let a future failure try its one reload again
window.__yohakuReady = true;
try {
  sessionStorage.removeItem('yohaku-boot-retry');
} catch {
  // storage unavailable; nothing to clear
}

window.__yohaku = { get world() { return world; }, clock, camera, settings };
