import { World } from './sim/world.js';
import { runTime } from './core/advance.js';
import { almanac } from './sim/almanac.js';
import { openAtlas } from './ui/atlas.js';
import { WORLD } from './sim/config.js';
import { DayClock, DAY_LENGTHS } from './core/clock.js';
import { SPEEDS, loadSettings } from './core/settings.js';
import { Camera } from './core/camera.js';
import { Ambience } from './core/audio.js';
import * as storage from './core/storage.js';
import { Renderer } from './render/renderer.js';
import { MODES } from './render/overlays.js';
import { Hud } from './ui/hud.js';
import { describe, doing } from './ui/describe.js';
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
let pending = 0; // world seconds including nights
let away = saved?.awayLeft || 0;
let catchTotal = away;
let lagging = false;

const canvas = document.getElementById('map');
const camera = new Camera(WORLD.W, WORLD.H);
const renderer = new Renderer(canvas, camera);
renderer.setWorld(world);
const audio = new Ambience();
const dialog = document.getElementById('atlas');
const watch = document.getElementById('watch');
const watched = document.getElementById('watch-person');
let following = null;

function atlas() {
  if (dialog.open) return;
  hud.toggleCountry(false);
  look = null;
  refreshLook();
  openAtlas(dialog, renderer, town => ledger.showTown(town));
}
document.getElementById('almanac').addEventListener('click', atlas);

function stopFollowing() {
  if (!following) return;
  following = null;
  watch.hidden = true;
  renderer.selected = null;
}

function track() {
  if (!following) return;
  if (following.died != null) return stopFollowing();
  const a = world.aMap.get(following.agent);
  const point = a && (a.mode === 'plan' || a.mode === 'dusk') ? a : world.sMap.get(following.town);
  if (point) camera.focus(point.x, point.y, 3);
}

function follow(p) {
  ledger.close();
  if (settings.mode === 'land') setSetting('mode', 'map');
  following = p;
  renderer.selected = { type: 'person', ref: p };
  watch.hidden = false;
  track();
  refreshHud();
}
document.getElementById('watch-stop').addEventListener('click', stopFollowing);
watched.addEventListener('click', () => ledger.showPerson(following));

function fullView() {
  stopFollowing();
  camera.reset();
}

function applySettings() {
  world.hazardScale = settings.hazards;
  world.hegemonScale = settings.hegemony;
  world.revoltScale = settings.revolts;
  renderer.overlays.mode = settings.mode;
  const resetMode = document.getElementById('reset-mode');
  resetMode.hidden = settings.mode === 'map';
  resetMode.textContent = (MODES.find(([id]) => id === settings.mode)?.[1] || '図') + '　×';
  renderer.noteMode = settings.notes;
  audio.setEnabled(settings.sound);
  audio.setVolume(settings.volume);
}

function setSetting(key, value) {
  if (key === 'mode' && value === 'land') stopFollowing();
  const previous = dayLen();
  settings[key] = value;
  if (key === 'dayLength') clock.elapsed *= dayLen() / previous;
  if (key === 'cycle' && !value && clock.phase === 'night') {
    clock.advance(0, clockOpts());
    world.wake();
  }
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
    if (act === 'view') fullView();
    if (act === 'search') ledger.open('search');
    if (act === 'atlas') atlas();
  },
});

const ledger = new Ledger(() => world, {
  atlas, follow, stopFollowing,
  bookmark: p => {
    const marks = world.bookmarks;
    if (marks.includes(p.id)) marks.splice(marks.indexOf(p.id), 1);
    else marks.push(p.id);
    persist();
    ledger.render();
  },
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
  const ok = storage.save({ v: 5, at: Date.now(), world: world.toJSON(), clock: clock.toJSON(), settings, awayLeft: away });
  document.getElementById('save-error').hidden = ok;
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

function advance(sec) {
  if (away > 0) {
    away = runTime(world, clock, clockOpts(), away, 0.25, performance.now() + 16, e => {
      if (e === 'dusk') world.sleepAll();
    });
    if (!away) catchTotal = 0;
    return;
  }
  pending += sec;
  const step = pending > 4 ? 0.25 : Math.max(1 / 30, Math.min(0.25, settings.speed / 40));
  pending = runTime(world, clock, clockOpts(), pending, step, performance.now() + 12, e => {
    if (settings.bells && settings.speed <= 10) audio.play(e);
  });
}

// Time that passed while nobody was looking: run it through, a slice per frame, if allowed.
function catchUp(seconds) {
  if (settings.away !== 'run' || seconds < 5) return;
  away = Math.min(AWAY_LIMIT, away + seconds);
  catchTotal = away;
}

function resetCountry(seed) {
  stopFollowing();
  world = newWorld(seed);
  renderer.setWorld(world);
  pending = 0;
  away = 0;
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
let calendar = almanac(world.seed, world.t);
function refreshHud() {
  stats = world.stats();
  calendar = almanac(world.seed, world.t);
  if (following) watched.textContent = `${world.fullName(following)}　·　${doing(world, following)}`;
  hud.update({
    calendar,
    label: clock.label(dayLen()),
    phase: clock.phase,
    stats,
    speed: settings.speed,
    paused: settings.paused,
    sound: settings.sound,
    lagging,
    catching: catchTotal ? 1 - away / catchTotal : null,
  });
}

// ---------------------------------------------------------------- view

function layout() {
  const L = renderer.resize();
  camera.setView(L.inner);
  hud.layout(L);
  const rect = ledger.tabs.getBoundingClientRect();
  renderer.reserved = [[rect.x - 8, rect.y - 3, rect.width + 8, rect.height + 6]];
}
layout();
refreshHud();
document.getElementById('reset-mode').addEventListener('click', () => setSetting('mode', 'map'));
window.addEventListener('resize', layout);

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    stopFollowing();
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

const pointers = new Map();
let pinching = false;
canvas.addEventListener('pointerdown', (e) => {
  unlockAudio();
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: 0 });
  if (pointers.size > 1) pinching = true;
  canvas.setPointerCapture(e.pointerId);
  canvas.classList.add('dragging');
});
canvas.addEventListener('pointermove', (e) => {
  const drag = pointers.get(e.pointerId);
  if (drag) {
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    if (pinching || drag.moved > 4) {
      stopFollowing();
      look = null;
      if (pointers.size === 2) {
        const other = [...pointers.values()].find(p => p !== drag);
        const old = Math.hypot(other.x - drag.x, other.y - drag.y);
        const now = Math.hypot(other.x - e.clientX, other.y - e.clientY);
        camera.pan(dx / 2, dy / 2);
        if (old > 2 && now > 2) camera.zoomAt((other.x + e.clientX) / 2, (other.y + e.clientY) / 2, now / old);
      } else camera.pan(dx, dy);
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
  } else if (e.pointerType === 'mouse') {
    look = { x: e.clientX, y: e.clientY, until: 0 };
  }
  refreshLook();
});
const endDrag = (e) => {
  const drag = pointers.get(e.pointerId);
  if (!pinching && drag && drag.moved <= 4 && e.type === 'pointerup') {
    if (e.pointerType !== 'mouse') look = { x: e.clientX, y: e.clientY, until: performance.now() + 4000 };
    openPicked(renderer.pick(e.clientX, e.clientY));
    if (ledger.isOpen) look = null;
  }
  pointers.delete(e.pointerId);
  if (!pointers.size) {
    pinching = false;
    canvas.classList.remove('dragging');
  }
  refreshLook();
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'mouse' && !pointers.size) {
    look = null;
    refreshLook();
  }
});
canvas.addEventListener('dblclick', fullView);

// Clicking something on the map opens its page in the ledger (looking, never touching).
function openPicked(h) {
  if (!h) return;
  if (h.type === 'town' || h.type === 'project') ledger.showTown(h.ref);
  else if (h.type === 'person') ledger.showPerson(h.ref);
  else if (h.type === 'structure') {
    const s = world.sMap.get(h.ref.owner);
    if (s) ledger.showTown(s);
  }
}

window.addEventListener('keydown', (e) => {
  if (dialog.open || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
  if (e.key === 'Escape') {
    hud.toggleCountry(false);
    hud.toggleMenu(false);
    ledger.close();
    stopFollowing();
    return;
  }
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === '/') {
    e.preventDefault();
    ledger.toggle('search');
  }
  if (e.key.toLowerCase() === 'h') atlas();
  if (e.code === 'Space' && !e.repeat && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    togglePause();
  }
  if (e.key === ']' || e.key === '+') stepSpeed(1);
  if (e.key === '[' || e.key === '-') stepSpeed(-1);
  if (e.key === '0') fullView();
  if (e.key === 'l' || e.key === 'L') ledger.toggle('map');
  if (e.key === ',') ledger.toggle('settings');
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
    if (!settings.paused && !dialog.open) catchUp((Date.now() - hiddenAt) / 1000);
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
  const speed = settings.paused || dialog.open || document.hidden ? 0 : settings.speed;

  if (speed) advance(dt * speed);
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
  track();
  camera.update(dt);

  if (t - lastHud > 250) {
    lastHud = t;
    refreshHud();
    refreshLook(); // keep the card's numbers live while the world moves under the cursor
    if (++hudTicks % 4 === 0) ledger.render(false, true);
  }
  audio.update(dt, {
    season: calendar.index,
    night,
    activity: speed ? Math.min(1, (stats.walking + stats.working) / 40) : 0,
    working: speed && speed <= 10 ? stats.working : 0,
    pan: () => Math.random() * 1.2 - 0.6,
  });

  // ~30 fps is plenty for a slow world; go full rate while the view is moving or the light is changing
  const busy = settings.motion === 'smooth' || camera.moving || Math.abs(target - night) > 0.003;
  if (busy || t - lastRender > 32) {
    lastRender = t;
    renderer.render({ night, time: t / 1000, now: Date.now(), season: settings.colors && calendar.season });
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

requestAnimationFrame(frame);

// started: tell the guard in index.html, and let a future failure try its one reload again
window.__yohakuReady = true;
try {
  sessionStorage.removeItem('yohaku-boot-retry');
} catch {
  // storage unavailable; nothing to clear
}

window.__yohaku = { get world() { return world; }, clock, camera, settings };
