import test from 'node:test';
import assert from 'node:assert/strict';
import { DayClock } from '../src/core/clock.js';
import { runTime } from '../src/core/advance.js';
import { World } from '../src/sim/world.js';
import { SIM } from '../src/sim/config.js';
import { almanac, growthFactor, harvestFestival, survey, decodeLand } from '../src/sim/almanac.js';
import { searchEntries } from '../src/ui/search.js';

test('24 terms wrap at the year boundary and irrigation buffers a dry year', () => {
  const terms = Array.from({ length: 24 }, (_, i) => almanac(123, (i + 0.5) * SIM.year / 24));
  assert.equal(new Set(terms.map(c => c.term)).size, 24);
  assert.equal(almanac(123, SIM.year).term, '立春');
  assert.equal(terms[15].term, '秋分');
  const dry = { ...terms[15], rain: 0.8 };
  assert.ok(growthFactor(dry, {}) < growthFactor(dry, { irr: true }));
  assert.ok(growthFactor(dry, { irr: true }) < growthFactor(dry, { mill: true }));
  assert.ok(Math.abs(terms.reduce((sum, c) => sum + c.season.growth, 0) - 24) < 1e-8);
});

test('autumn feast needs a working shrine and a surplus, and happens once a year', () => {
  const events = [];
  const w = { note: (...args) => events.push(args) };
  const s = { works: {}, pop: 7, stock: { food: 28 }, unrest: 5 };
  harvestFestival(w, s, 8);
  s.works.shrine = 1;
  s.stock.food = 26;
  harvestFestival(w, s, 8);
  assert.equal(events.length, 0);
  s.stock.food = 28;
  harvestFestival(w, s, 8);
  harvestFestival(w, s, 8);
  assert.equal(s.unrest, 0);
  assert.equal(s.stock.food, 25);
  assert.equal(events.length, 1);
});

test('a full absence runs all 64 short days and respects the time budget', () => {
  let time = 0;
  const events = [];
  const w = { step(dt) { time += dt; }, dusk() { events.push(['dusk', time]); }, wake() { events.push(['dawn', time]); } };
  const clock = new DayClock();
  const opts = { cycle: true, dayLen: 180 };
  const owed = runTime(w, clock, opts, 14400, 0.25, -1);
  assert.equal(owed, 14400);
  assert.equal(time, 0);
  assert.equal(runTime(w, clock, opts, owed, 0.25, Infinity), 0);
  assert.equal(time, 11520);
  assert.equal(clock.day, 65);
  assert.equal(events.length, 128);
  assert.deepEqual(events.slice(0, 3), [['dusk', 180], ['dawn', 180], ['dusk', 360]]);
});

test('a shortened day never sends the calendar backwards', () => {
  const clock = new DayClock({ phase: 'day', elapsed: 310 });
  assert.deepEqual(clock.advance(1, { dayLen: 180, cycle: true }), { daylight: 0, events: ['dusk'] });
  assert.equal(clock.elapsed, 1);
  const steps = [];
  runTime({ wake: () => steps.push('wake'), step: dt => steps.push(dt) }, clock,
    { dayLen: 180, cycle: false }, 0.25, 0.25, Infinity);
  assert.deepEqual(steps, ['wake', 0.25]);
});

test('surveys preserve every occupied cell, independently of future changes', () => {
  const w = World.create(54);
  w.prewarm(240);
  const sheet = survey(w);
  const pixels = decodeLand(sheet);
  assert.ok(pixels.some(Boolean));
  assert.deepEqual(Array.from(pixels, c => sheet.towns[c - 1]?.id || 0), Array.from(w.realm.owner));
  w.realm.owner.fill(0);
  w.settlements[0].stock.food = 500;
  assert.deepEqual(decodeLand(sheet), pixels);
  assert.notEqual(sheet.towns[0].food, 500);
  assert.ok(decodeLand(survey(w)).every(c => c === 0));
});

test('older saves start recording at the next year boundary, preserving kana search and bookmarks', () => {
  const w = World.create(100);
  w.prewarm(240);
  const old = JSON.parse(JSON.stringify(w));
  delete old.atlas;
  delete old.bookmarks;
  const loaded = World.fromJSON(old);
  const p = loaded.persons[0];
  p.given = 'あおい';
  loaded.bookmarks.push(p.id);
  assert.equal(searchEntries(loaded, ' ｱｵｲ ', '人')[0].ref.id, p.id);
  assert.equal(searchEntries(loaded, '', '栞').length, 1);
  loaded.wake();
  for (let n = 0; n < 240; n++) loaded.step(0.25);
  const restored = World.fromJSON(JSON.parse(JSON.stringify(loaded)));
  assert.deepEqual(restored.bookmarks, [p.id]);
  assert.deepEqual(restored.atlas.map(s => s.year), [2]);
  assert.deepEqual(restored.atlas, loaded.atlas);
});

test('a century of simulation keeps the latest 80 years and playable saves', { timeout: 240000 }, () => {
  const w = World.create(437);
  w.prewarm(240);
  w.wake();
  const clock = new DayClock();
  runTime(w, clock, { cycle: true, dayLen: 360 }, 18750, 0.25, Infinity, e => {
    if (e === 'dusk') w.sleepAll();
  });
  assert.equal(w.atlas.length, 80);
  assert.ok(w.atlas.some(sheet => sheet.towns.some(s => s.pop >= 100)));
  assert.ok(w.settlements.some(s => s.landWorks?.clear && s.landWorks?.plant && s.landWorks?.dig));
  assert.equal(w.atlas.at(-1).year, w.yearAt(w.t) - 1);
  assert.equal(w.atlas[0].year, w.yearAt(w.t) - 80);
  assert.ok(w.deposits.every(d => Number.isFinite(d.amount)));
  const saved = JSON.stringify(w);
  const next = World.fromJSON(JSON.parse(saved));
  assert.equal(next.stats().pop, w.stats().pop);
  assert.equal(next.atlas.length, 80);
  next.step(0.25);
});
