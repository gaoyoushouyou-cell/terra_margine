import test from 'node:test';
import assert from 'node:assert/strict';
import { groupWalkers, hits, placeName } from '../src/render/declutter.js';
import { Camera } from '../src/core/camera.js';

test('a portrait view can zoom out to show the entire country', () => {
  const cam = new Camera(2400, 1500);
  cam.setView({ x: 0, y: 0, w: 330, h: 600 });
  cam.focus(100, 100, 4);
  cam.reset();
  cam.update(10);
  assert.ok(cam.toScreen(0, 0)[0] >= 0);
  assert.ok(cam.toScreen(2400, 1500)[0] <= 330);
  cam.zoomAt(150, 200, 0.5);
  assert.equal(cam.tz, cam.sheetZ);
});

test('names avoid previous labels and the tab strip, or are suppressed', () => {
  const view = { x: 0, y: 0, w: 240, h: 150 };
  const boxes = [[200, 0, 40, 150]];
  for (let i = 0; i < 8; i++) placeName(view, boxes, 144, 75, 26, 72, 20);
  assert.equal(boxes.length, 4);
  for (let i = 1; i < boxes.length; i++) assert.equal(hits(boxes.slice(0, i), boxes[i]), false);
  assert.equal(placeName(view, boxes, 0, 0, 10, 44, 10), null);
});

test('town names avoid a resource symbol when possible but stay visible in dense farmland', () => {
  const view = { x: 0, y: 0, w: 300, h: 200 };
  const place = sites => placeName(view, [], 150, 100, 20, 60, 18, sites);
  assert.ok(place([[176, 90, 10, 16]])[0] < 150);
  assert.ok(place([[0, 0, 300, 200]]));
});

test('groups retain their population, distinguishing selected people, raiders and sleepers', () => {
  const workers = Array.from({ length: 60 }, (_, pid) => ({ pid, x: pid % 5, y: 5, mode: 'plan' }));
  workers[1].job = { kind: 'raid' };
  workers[2].mode = 'sleep';
  const groups = [...groupWalkers(workers, 8, 0)];
  assert.equal(groups.length, 3);
  assert.equal(groups.find(g => g.raid).count, 1);
  assert.equal(groups.reduce((n, g) => n + g.count, 0), 59);
});
