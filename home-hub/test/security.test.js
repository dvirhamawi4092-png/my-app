'use strict';
const test = require('node:test');
const assert = require('assert');
const { securityReport } = require('../lib/security');
const { evaluate } = require('../lib/rules');
const { sampleScan } = require('./fixtures/sample-network');
const { PORT_INFO } = require('../lib/types');

test('a clean home with Telegram alerts scores 100', () => {
  const r = securityReport({ devices: [{ id: 'a', name: 'טלוויזיה', type: 'tv', ports: [8001, 8002] }], items: [], telegram: { stage: 'ready', prefs: { newDevice: true } }, portInfo: PORT_INFO });
  assert.strictEqual(r.score, 100);
  assert.strictEqual(r.grade.he, 'מצוין');
  assert.ok(r.checks.every((c) => c.ok));
});

test('sample network: urgent problems pull the score down and every lost point is explained', () => {
  const scan = sampleScan();
  const items = evaluate(scan);
  const r = securityReport({ devices: scan.devices, items, upnp: scan.upnp, portInfo: PORT_INFO });
  assert.ok(r.score < 50, `score ${r.score}`);
  assert.strictEqual(r.score, Math.max(0, 100 - r.lost.reduce((a, l) => a + l.points, 0)));
  assert.ok(r.lost.every((l) => l.why && l.points > 0));
  assert.strictEqual(r.devices[0].worst, 'danger');
  assert.ok(!r.checks.find((c) => c.id === 'dangerous').ok);
});

test('"זה בסדר" on an unknown device stops it from costing points', () => {
  const devices = [{ id: 'x', name: 'מכשיר', type: 'unknown', ports: [] }];
  const tg = { stage: 'ready', prefs: { newDevice: true } };
  assert.strictEqual(securityReport({ devices, telegram: tg }).score, 95);
  assert.strictEqual(securityReport({ devices, telegram: tg, muted: { 'identify:x': 1 } }).score, 100);
});
