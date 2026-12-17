import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim/world.js';
import { WORLD, SIM } from '../src/sim/config.js';
import { fertile, TASKS } from '../src/sim/land.js';

function step(w, seconds) {
  for (let i = 0; i < seconds * 4; i++) w.step(0.25);
}

function settlement() {
  const w = World.create(437);
  w.hazardScale = 0;
  w.wake();
  step(w, 2);
  const s = w.settlements[0];
  s.project = null;
  s.reviewAt = 0;
  return { w, s };
}

test('existing cells and tracks retain their coordinates when the sheet grows', () => {
  const old = World.create(12).toJSON();
  old.v = 3;
  const bytes = (size, i, n) => {
    const data = Buffer.alloc(size);
    data[i] = n;
    return data.toString('base64');
  };
  old.trail = bytes(400 * 250, 143 * 400 + 231, 255);
  old.realm = {
    ids: [old.settlements[0].id],
    own: bytes(100 * 63, 35 * 100 + 57, 1),
    hold: bytes(100 * 63, 35 * 100 + 57, 204),
  };
  const w = World.fromJSON(old);
  assert.equal(w.field.sample(231.5 * 4, 143.5 * 4), 8);
  assert.equal(w.ownerAt(57 * 16, 35 * 16), old.realm.ids[0]);
  assert.equal(w.ownerAt(WORLD.oldW + 16, 400), 0);
  const again = World.fromJSON(JSON.parse(JSON.stringify(w)));
  assert.equal(again.ownerAt(57 * 16, 35 * 16), old.realm.ids[0]);
  // Saved wear is quantized to one byte, so 8 rounds to 250 on the saturating curve.
  assert.equal(again.field.sample(231.5 * 4, 143.5 * 4), Math.fround(-2 * Math.log(1 - 250 / 255)));
});

test('real crews restart both depleted resources from empty stores, including a saved nursery', () => {
  let { w, s } = settlement();
  const stone = w.nearestDeposit(s, 'stone');
  const wood = w.nearestDeposit(s, 'wood');
  assert.ok(wood && stone);
  w.deplete(wood);
  w.deplete(stone);
  s.stock.stone = s.stock.wood = 0;
  s.stock.food = 180;
  const untilNursery = w.t + 600;
  while (!wood.nurseryUntil && w.t < untilNursery) step(w, 1);
  assert.ok(wood.nurseryUntil && wood.depleted);
  assert.equal(wood.amount, 0);
  w = World.fromJSON(JSON.parse(JSON.stringify(w)));
  s = w.sMap.get(s.id);
  step(w, SIM.nurseryTime + 500);
  assert.ok(s.landWorks.dig && s.landWorks.plant);
  assert.ok(w.dMap.get(stone.id).depth >= 1);
  assert.ok(w.dMap.get(wood.id).amount > 0);
  assert.equal(w.dMap.get(wood.id).nurseryUntil, undefined);
  assert.ok(s.stock.wood > 0 && s.stock.stone > 0);

  // A recovered site can be worked through another complete cycle.
  const mine = w.dMap.get(stone.id);
  const forest = w.dMap.get(wood.id);
  const oldDepth = mine.depth;
  const planted = s.landWorks.plant;
  w.deplete(mine);
  w.deplete(forest);
  step(w, SIM.nurseryTime + 600);
  assert.ok(mine.depth > oldDepth && !mine.depleted);
  assert.ok(s.landWorks.plant > planted && !forest.depleted);
});

test('field recovery is temporary, takes work and cannot cross a newly hostile border', () => {
  const { w, s } = settlement();
  const field = w.nearestDeposit(s, 'food');
  field.amount = 0;
  s.stock.food = 12;
  w.reviewLand(s);
  const p = s.project;
  assert.equal(p.kind, 'green');
  assert.ok(w.workLand(s, p.id));
  assert.equal(fertile(field, w.t), false);
  const cell = w.cellAt(p.x, p.y);
  w.realm.owner[cell] = w.settlements[1].id;
  assert.equal(w.workLand(s, p.id), false);
  assert.equal(fertile(field, w.t), false);
  w.reviewLand(s);
  assert.notEqual(s.project?.id, p.id);
  w.realm.owner[cell] = s.id;
  s.project = null;
  s.failedSite = null;
  s.reviewAt = 0;
  w.reviewLand(s);
  const id = s.project.id;
  for (let i = 0; i < TASKS.green.need; i++) assert.ok(w.workLand(s, id));
  assert.equal(fertile(field, w.t), true);
  assert.equal(fertile(field, w.t + SIM.greenYears * SIM.year), false);
  assert.equal(w.workLand(s, id), false);
});

test('a town can open fields even with more than 48 deposits elsewhere', () => {
  const { w, s } = settlement();
  while (w.deposits.length < 50) {
    const pos = w.placeDeposit('wood', null, null, 0, 0);
    assert.ok(pos);
    w.addDeposit('wood', ...pos);
  }
  s.pop = 125;
  s.stock.food = 300;
  w.reviewLand(s);
  const p = s.project;
  assert.equal(p.kind, 'clear');
  assert.ok(w.canUse(s, p));
  assert.ok(w.avgGrade(p.x, p.y, 12) <= SIM.fieldMaxGrade);
  const n = w.deposits.length;
  for (let i = 0; i < TASKS.clear.need; i++) assert.ok(w.workLand(s, p.id));
  assert.equal(w.deposits.length, n + 1);
  assert.equal(w.deposits.at(-1).kind, 'food');
});
