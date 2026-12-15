'use strict';
const test = require('node:test');
const assert = require('assert');
const { evaluate, evaluateHome } = require('../lib/rules');
const { sampleScan } = require('./fixtures/sample-network');

const now = Date.UTC(2026, 5, 1, 12);
const H = 3600000;

test('sample network: urgent problems first, every item has steps and an action', () => {
  const items = evaluate(sampleScan());
  const ids = items.map((i) => i.id);
  assert.ok(ids.some((i) => i.startsWith('telnet:')));
  assert.ok(ids.some((i) => i.startsWith('adb:')));
  assert.ok(ids.some((i) => i.startsWith('rtsp-open:')));
  assert.strictEqual(items[0].level, 'urgent');
  for (const it of items) {
    assert.ok(['urgent', 'recommended', 'info'].includes(it.level), it.id);
    assert.ok(it.title && it.what && it.why && it.steps.length, it.id);
    assert.ok(it.actions.length > 0, `${it.id} has no action`);
  }
  assert.strictEqual(new Set(ids).size, ids.length, 'ids are unique');
});

test('a device that keeps dropping off is reported; phones are not', () => {
  const av = Array.from({ length: 40 }, (_, i) => [now - (40 - i) * 10 * 60000, i % 4 < 2 ? 1 : 0]);
  const items = evaluateHome({ now, devices: [
    { id: 'mac:1', name: 'שקע חכם', type: 'iot', availability: av },
    { id: 'mac:2', name: 'הטלפון של דנה', type: 'phone', availability: av },
    { id: 'mac:3', name: 'טלוויזיה', type: 'tv', availability: av.map(([t]) => [t, 1]) },
  ] });
  assert.deepStrictEqual(items.map((i) => i.id), ['flapping:mac:1']);
});

test('a computer that is turned on and off a few times a day is not "unstable"', () => {
  // On for an hour, off for three, four times: 8 switches, but no short drops.
  const av = [];
  for (let t = now - 23 * H; t < now; t += 5 * 60000) av.push([t, Math.floor((now - t) / H) % 4 === 0 ? 1 : 0]);
  assert.deepStrictEqual(evaluateHome({ now, devices: [{ id: 'mac:9', name: 'מחשב חדר תופים', type: 'computer', availability: av }] }), []);
});

test('internet: repeated outages, speed far below the plan, plan not set', () => {
  const internet = {
    checks24: 500,
    outages: [1, 3, 5].map((h) => ({ start: now - h * H, end: now - h * H + 5 * 60000, cause: 'isp' })),
    speedtests: [300, 320, 280].map((d, i) => ({ t: now - i * 6 * H, down: d })),
    connection: 'wired',
  };
  const ids = (plan) => evaluateHome({ now, internet, plan }).map((i) => i.id).sort();
  assert.deepStrictEqual(ids({ down: 1000 }), ['outages-24h', 'speed-low']);
  assert.deepStrictEqual(ids({ down: 500 }), ['outages-24h']);
  assert.deepStrictEqual(ids(null), ['outages-24h', 'plan-missing']);
  const out = evaluateHome({ now, internet, plan: { down: 1000 } }).find((i) => i.id === 'outages-24h');
  assert.match(out.what, /אצל הספק/);
});
