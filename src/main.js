import { World } from './sim/world.js';
import { WORLD } from './sim/config.js';
import { Pomodoro } from './core/timer.js';
import { Camera } from './core/camera.js';
import { Ambience } from './core/audio.js';
import * as storage from './core/storage.js';
import { Renderer } from './render/renderer.js';
import { Hud } from './ui/hud.js';
import { describe } from './ui/describe.js';
import { Ledger } from './ui/ledger.js';
import { MODES } from './render/overlays.js';

// Dev knobs: ?speed=20 runs the world 20x faster, ?min=0.1 shrinks pomodoro minutes, ?fresh starts over.
const params = new URLSearchParams(location.search);
const DEV = { speed: Number(params.get('speed')) || 1, scale: Number(params.get('min')) || 1 };

const saved = params.has('fresh') ? null : storage.load();

function newWorld() {
  const w = World.create((Math.random() * 2 ** 32) >>> 0);
  w.prewarm(240);
  return w;
}

// v1 countries were laid out on the old, flatter terrain; their towns would now stand in rivers.
const compatible = saved?.world?.v >= 2;
let world;
try {
  world = compatible ? World.fromJSON(saved.world) : newWorld();
} catch (err) {
  console.warn('save could not be read, starting a new country', err);
  world = newWorld();
}
const timer = new Pomodoro(saved?.timer, DEV.scale);
const settings = { sound: saved?.settings?.sound ?? true, mode: saved?.settings?.mode ?? 'map' };
let totalFocus = compatible ? (saved?.totalFocus ?? 0) : 0;
let pending = 0; // simulated seconds owed to the world

const canvas = document.getElementById('map');
const camera = new Camera(WORLD.W, WORLD.H);
const renderer = new Renderer(canvas, camera);
renderer.setWorld(world);
renderer.overlays.mode = settings.mode;
const audio = new Ambience();
audio.enabled = settings.sound;

const ledger = new Ledger(() => world, {
  focus: (x, y, zoom) => camera.focus(x, y, zoom),
  select: (sel) => (renderer.selected = sel),
  mode: (m) => {
    if (m) {
      renderer.overlays.mode = settings.mode = m;
      persist();
    }
    return renderer.overlays.mode;
  },
});

const hud = new Hud({
  primary: onPrimary,
  preset: () => {
    timer.cyclePreset();
    persist();
  },
  sound: () => {
    settings.sound = !settings.sound;
    audio.setEnabled(settings.sound);
    if (settings.sound) unlockAudio();
    persist();
  },
  menu: (act) => {
    if (act === 'legend') ledger.open('map');
    if (act === 'view') camera.reset();
    if (act === 'reset' && window.confirm('この国を閉じて、まっさらな余白から始めますか。\nいまの国は戻りません。')) resetCountry();
  },
});

timer.update(Date.now());
if (timer.phase !== 'focus') world.sleepAll();
let night = timer.phase === 'focus' ? 0 : 1;

function persist() {
  storage.save({ v: 3, world: world.toJSON(), timer: timer.toJSON(), totalFocus, settings });
}

function unlockAudio() {
  const first = !audio.ready;
  audio.unlock();
  if (first) syncChimes();
}

function syncChimes() {
  audio.cancelScheduled();
  const up = timer.upcoming(Date.now());
  if (up.toDusk != null) audio.schedule('dusk', up.toDusk / 1000);
  if (up.toWake != null) audio.schedule('wake', up.toWake / 1000);
}

// Simulate whatever focus time is owed, within a frame budget so the page never stalls.
function runSim(budgetMs) {
  const end = performance.now() + budgetMs;
  while (pending > 1e-4 && performance.now() < end) {
    const dt = Math.min(pending, pending > 4 ? 0.25 : 1 / 30);
    world.step(dt);
    pending -= dt;
  }
}

function settleFocus(now) {
  const f = timer.consumeFocus(now);
  if (f > 0) {
    totalFocus += f;
    pending += f * DEV.speed;
  }
}

function tick(budgetMs) {
  const now = Date.now();
  settleFocus(now);
  for (const e of timer.update(now)) {
    if (e.type === 'dusk') {
      runSim(Infinity);
      world.dusk();
    }
    persist();
  }
  runSim(budgetMs);
}

function onPrimary() {
  unlockAudio();
  const now = Date.now();
  if (timer.phase === 'focus') {
    settleFocus(now);
    runSim(Infinity);
    timer.stop();
    world.dusk();
    audio.play('dusk');
  } else {
    timer.begin(now);
    world.wake();
    audio.play('dawn');
  }
  syncChimes();
  persist();
  refreshHud();
}

function resetCountry() {
  timer.stop();
  world = newWorld();
  renderer.setWorld(world);
  totalFocus = 0;
  pending = 0;
  night = 1;
  camera.reset();
  audio.cancelScheduled();
  ledger.close();
  persist();
  refreshHud();
}

function refreshHud() {
  hud.update(timer, Date.now(), world.stats(), totalFocus, settings.sound);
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
  if (e.code === 'Space' && !e.repeat && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    onPrimary();
  }
  if (e.key === '0') camera.reset();
  if (e.key === 'l' || e.key === 'L') ledger.toggle('map');
  if (e.key === 'Escape') ledger.close();
  // number keys switch map modes, as lenses do in strategy games
  const k = Number(e.key);
  if (k >= 1 && k <= MODES.length && !e.ctrlKey && !e.metaKey) {
    renderer.overlays.mode = settings.mode = MODES[k - 1][0];
    ledger.render();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) persist();
});
window.addEventListener('pagehide', persist);

// ---------------------------------------------------------------- loop

let last = performance.now();
let lastRender = 0;
let lastHud = 0;
let hudTicks = 0;
let lastSave = performance.now();
let stats = world.stats();

function frame(t) {
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  tick(10);
  if (timer.phase !== 'focus') world.ambient(dt);

  const target = timer.phase === 'focus' ? 0 : 1;
  night += (target - night) * (1 - Math.exp(-dt / 1.6));
  camera.update(dt);

  if (t - lastHud > 250) {
    lastHud = t;
    stats = world.stats();
    hud.update(timer, Date.now(), stats, totalFocus, settings.sound);
    refreshLook(); // keep the card's numbers live while the world moves under the cursor
    if (++hudTicks % 4 === 0) ledger.render();
  }
  audio.update(dt, {
    night,
    activity: Math.min(1, (stats.walking + stats.working) / 40),
    working: stats.working,
    pan: () => Math.random() * 1.2 - 0.6,
  });

  // ~30 fps is plenty for a slow world; go full rate while the view is moving or the light is changing
  const busy = camera.moving || Math.abs(target - night) > 0.003;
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

// keeps the clock and the world honest while the tab is hidden and frames stop
setInterval(() => {
  if (document.hidden) {
    tick(25);
    refreshHud();
  }
}, 1000);

document.fonts?.ready.then(layout); // the cartouche changes size once its fonts arrive
requestAnimationFrame(frame);

window.__yohaku = { get world() { return world; }, timer, camera };
