'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { FloorMap } = require('../lib/floormap');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'map-'));

test('layout is validated and clamped into the 100x70 space', () => {
  const m = new FloorMap(tmp());
  m.setLayout({ rooms: [{ id: 'a', name: '<b>סלון</b>', x: 95, y: -5, w: 30, h: 2 }], devices: { d1: { x: 150, y: 20 }, bad: { x: 'x' } } });
  const r = m.data.rooms[0];
  assert.strictEqual(r.name, 'bסלון/b');
  assert.strictEqual(r.h, 4);
  assert.strictEqual(r.x, 70);
  assert.strictEqual(r.y, 0);
  assert.deepStrictEqual(m.data.devices, { d1: { x: 100, y: 20 } });
  assert.throws(() => m.setLayout({ rooms: [{ x: 1 }] }));
  assert.throws(() => m.setLayout({ rooms: 'no' }));
});

test('roomAt picks the smallest room containing the point', () => {
  const m = new FloorMap(tmp());
  m.setLayout({ rooms: [{ id: 'big', name: 'סלון', x: 0, y: 0, w: 60, h: 60 }, { id: 'small', name: 'פינת אוכל', x: 10, y: 10, w: 10, h: 10 }], devices: {} });
  assert.strictEqual(m.roomAt(15, 15).name, 'פינת אוכל');
  assert.strictEqual(m.roomAt(40, 40).name, 'סלון');
  assert.strictEqual(m.roomAt(90, 65), null);
});

test('wifi points are capped and persisted, forget removes a pin', () => {
  const dir = tmp();
  const m = new FloorMap(dir);
  for (let i = 0; i < 210; i++) m.addWifi({ x: 1, y: 1, mbps: i });
  assert.strictEqual(m.data.wifi.length, 200);
  assert.strictEqual(m.data.wifi[0].mbps, 10);
  assert.throws(() => m.addWifi({ x: 1, y: 1 }));
  m.setLayout({ rooms: [], devices: { d: { x: 1, y: 1 } } });
  m.forget('d');
  assert.deepStrictEqual(m.data.devices, {});
  m.clearWifi();
  m.store.saveNow();
  assert.strictEqual(new FloorMap(dir).data.wifi.length, 0);
});

test('one wifi measurement can be removed by its time stamp', () => {
  const m = new FloorMap(tmp());
  m.addWifi({ x: 1, y: 1, mbps: 5 });
  m.data.wifi[0].t = 111;
  m.addWifi({ x: 2, y: 2, mbps: 179 });
  m.data.wifi[1].t = 222;
  assert.strictEqual(m.removeWifi(111), true);
  assert.deepStrictEqual(m.data.wifi.map((p) => p.mbps), [179]);
  assert.strictEqual(m.removeWifi(111), false);
});
