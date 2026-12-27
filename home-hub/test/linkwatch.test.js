'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { LinkWatch } = require('../lib/linkwatch');
const { Notifier } = require('../lib/notify');

function make(plan = { down: 1000 }) {
  let t = 1_800_000_000_000;
  const settings = { data: { plan }, save() {} };
  const sent = [];
  const events = [];
  const w = new LinkWatch({ settings, notify: (ev) => sent.push(ev), addEvent: (e) => events.push(e), now: () => t });
  return { w, sent, events, settings, tick: (ms) => { t += ms; } };
}
const cable = (mbps) => ({ mbps, wifi: false, desc: 'Realtek' });

test('a drop to 100 is reported once, after two checks in a row, and the return too', () => {
  const { w, sent, events, tick } = make();
  assert.strictEqual(w.check(cable(1000)), null);
  assert.strictEqual(w.check(cable(100)), null); // one check could be a blip
  tick(120000);
  assert.strictEqual(w.check(cable(100)).kind, 'link-slow');
  assert.strictEqual(w.check(cable(100)), null); // not again while it stays slow
  tick(3600000);
  assert.strictEqual(w.check(cable(1000)), null);
  const ok = w.check(cable(1000));
  assert.strictEqual(ok.kind, 'link-ok');
  assert.ok(ok.sinceMs >= 3600000);
  assert.deepStrictEqual(sent.map((e) => e.kind), ['link-slow', 'link-ok']);
  assert.strictEqual(events.length, 2);
});

test('a single 100 between two 1000s says nothing; Wi-Fi and unplugged are ignored', () => {
  const { w, sent } = make();
  w.check(cable(100)); w.check(cable(1000)); w.check(cable(100)); w.check(cable(1000));
  w.check({ mbps: 300, wifi: true }); w.check({ mbps: 300, wifi: true });
  w.check(null); w.check({ mbps: null, wifi: false });
  assert.deepStrictEqual(sent, []);
});

test('a plan of 100 makes a 100 cable normal; a flapping cable stops messaging after 6 a day', () => {
  const small = make({ down: 100 });
  small.w.check(cable(100)); small.w.check(cable(100));
  assert.deepStrictEqual(small.sent, []);
  const { w, sent, events } = make();
  for (let i = 0; i < 10; i++) { w.check(cable(100)); w.check(cable(100)); w.check(cable(1000)); w.check(cable(1000)); }
  assert.strictEqual(sent.length, 6);
  assert.strictEqual(events.length, 20); // the event log still has every change
});

test('Telegram text for the link, and it can be turned off', () => {
  const n = new Notifier({ settings: { data: { telegram: { token: 'x', chatId: 1, prefs: {} } } }, telegram: {} });
  assert.match(n.textFor({ kind: 'link-slow', mbps: 100 }), /ירד ל-100/);
  assert.match(n.textFor({ kind: 'link-ok', mbps: 1000, sinceMs: 2 * 3600000 }), /חזר ל-1000 מגה, אחרי 2 שעות/);
  const off = new Notifier({ settings: { data: { telegram: { token: 'x', chatId: 1, prefs: { link: false } } } }, telegram: {} });
  assert.strictEqual(off.textFor({ kind: 'link-slow', mbps: 100 }), null);
  n.stop(); off.stop();
});
