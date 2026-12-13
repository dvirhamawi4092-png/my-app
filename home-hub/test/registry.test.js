'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Registry } = require('../lib/registry');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
const d = (id, ip, o = {}) => ({ id: `mac:${id}`, mac: id, ip, type: 'phone', typeHe: 'טלפון', icon: '📱', name: 'טלפון (כתובת פרטית) 1', nameSource: 'זיהוי', confidence: 'low', ports: [], ...o });
const MIN = 60 * 1000;

test('first scan: one summary event, no flood of "new device"', () => {
  let t = 0;
  const r = new Registry(tmp(), { now: () => t, startedAt: 0 });
  const ev = r.applyScan({ devices: [d('aa:00:00:00:00:01', '10.0.0.7'), d('aa:00:00:00:00:02', '10.0.0.9')] });
  assert.deepStrictEqual(ev.map((e) => e.kind), ['first-scan']);
  assert.strictEqual(r.list().length, 2);
});

test('same MAC with a new IP is the same device, and the user name stays', () => {
  let t = 0;
  const dir = tmp();
  const r = new Registry(dir, { now: () => t, startedAt: 0 });
  r.applyScan({ devices: [d('aa:00:00:00:00:01', '10.0.0.7')] });
  r.update('mac:aa:00:00:00:00:01', { name: 'הטלפון של דביר', room: 'סלון' });
  t += 5 * MIN;
  const ev = r.applyScan({ devices: [d('aa:00:00:00:00:01', '10.0.0.20')] });
  assert.strictEqual(r.list().length, 1);
  const dev = r.get('mac:aa:00:00:00:00:01');
  assert.strictEqual(dev.name, 'הטלפון של דביר');
  assert.strictEqual(dev.ip, '10.0.0.20');
  assert.strictEqual(dev.ipHistory[0].ip, '10.0.0.7');
  assert.ok(ev.some((e) => e.kind === 'ip-changed'));
  r.store.saveNow();
  const again = new Registry(dir, { now: () => t });
  assert.strictEqual(again.get('mac:aa:00:00:00:00:01').name, 'הטלפון של דביר', 'survives restart');
});

test('arrive / leave: quiet right after start, logged later; phones need 3 misses', () => {
  let t = 0;
  const r = new Registry(tmp(), { now: () => t, startedAt: 0 });
  const phone = d('aa:00:00:00:00:01', '10.0.0.7');
  r.applyScan({ devices: [phone] });
  for (let i = 0; i < 3; i++) { t += 30 * 1000; r.applyScan({ devices: [] }); }
  assert.strictEqual(r.get(phone.id).online, false);
  t += 30 * 1000;
  assert.deepStrictEqual(r.applyScan({ devices: [phone] }).map((e) => e.kind), [], 'no "arrived" during start-up quiet period');
  t = 10 * MIN;
  const evs = [];
  for (let i = 0; i < 3; i++) { t += 5 * MIN; evs.push(...r.applyScan({ devices: [] })); }
  assert.deepStrictEqual(evs.map((e) => e.kind), ['left']);
  t += 5 * MIN;
  assert.deepStrictEqual(r.applyScan({ devices: [phone] }).map((e) => e.kind), ['arrived']);
  assert.ok(r.get(phone.id).availability.length > 5);
});

test('new device after the first scan, user type override, forget', () => {
  let t = 0;
  const r = new Registry(tmp(), { now: () => t, startedAt: 0 });
  r.applyScan({ devices: [d('aa:00:00:00:00:01', '10.0.0.7')] });
  t += 10 * MIN;
  const ev = r.applyScan({ devices: [d('aa:00:00:00:00:01', '10.0.0.7'), d('bb:00:00:00:00:02', '10.0.0.8', { type: 'unknown' })] });
  assert.deepStrictEqual(ev.map((e) => e.kind), ['joined']);
  const v = r.update('mac:bb:00:00:00:00:02', { type: 'smart', name: '   ' });
  assert.strictEqual(v.type, 'smart');
  assert.strictEqual(v.named, false);
  r.forget('mac:bb:00:00:00:00:02');
  assert.strictEqual(r.list().length, 1);
  t += 5 * MIN;
  assert.deepStrictEqual(r.applyScan({ devices: [d('aa:00:00:00:00:01', '10.0.0.7'), d('bb:00:00:00:00:02', '10.0.0.8')] }).map((e) => e.kind), ['joined']);
});

test('a scan that learned less keeps the earlier name and type', () => {
  let t = 0;
  const r = new Registry(tmp(), { now: () => t, startedAt: 0 });
  r.applyScan({ devices: [d('f0:00:00:00:00:01', '10.0.0.7', { name: 'iPhone של דנה', nameSource: 'Bonjour', confidence: 'high', mdns: { hostnames: ['iPhone'], services: {} } })] });
  t += 5 * MIN;
  r.applyScan({ devices: [d('f0:00:00:00:00:01', '10.0.0.7', { type: 'unknown', name: 'מכשיר לא מזוהה', nameSource: 'זיהוי', confidence: 'none' })] });
  const v = r.get('mac:f0:00:00:00:00:01');
  assert.strictEqual(v.name, 'iPhone של דנה');
  assert.strictEqual(v.type, 'phone');
  assert.ok(v.mdns);
});

test('a phone the scan missed is recorded when it opens the hub, and matched by MAC later', () => {
  let t = 0;
  const r = new Registry(tmp(), { now: () => t, startedAt: 0 });
  r.applyScan({ devices: [d('aa:00:00:00:00:01', '10.0.0.7')] });
  t += MIN;
  const v = r.sighting({ ip: '10.0.0.30', mac: 'da:00:00:00:00:30', randomMac: true, hint: { type: 'phone', label: 'iPhone' } });
  assert.strictEqual(v.type, 'phone');
  assert.strictEqual(v.name, 'iPhone');
  assert.strictEqual(v.named, false);
  r.update(v.id, { name: 'הטלפון של דביר' });
  t += 5 * MIN;
  r.applyScan({ devices: [d('aa:00:00:00:00:01', '10.0.0.7'), d('da:00:00:00:00:30', '10.0.0.30')] });
  assert.strictEqual(r.list().length, 2, 'no duplicate');
  assert.strictEqual(r.get('mac:da:00:00:00:00:30').name, 'הטלפון של דביר');
});

test('a known device that opens the hub from a new IP keeps its identity', () => {
  let t = 0;
  const r = new Registry(tmp(), { now: () => t, startedAt: 0 });
  r.applyScan({ devices: [d('aa:00:00:00:00:01', '10.0.0.7'), d('bb:00:00:00:00:02', '10.0.0.8')] });
  const v = r.sighting({ ip: '10.0.0.8', mac: 'aa:00:00:00:00:01' }); // IP reassigned to the phone
  assert.strictEqual(v.id, 'mac:aa:00:00:00:00:01');
  assert.strictEqual(r.byIp('10.0.0.8').id, 'mac:aa:00:00:00:00:01');
});

test('a tablet the user marked as "טאבלט": no arrive / leave messages, and a short sleep does not count as offline', () => {
  let t = 0;
  const r = new Registry(tmp(), { now: () => t, startedAt: 0 });
  const tab = d('aa:00:00:00:00:05', '10.0.0.11');
  r.applyScan({ devices: [tab] });
  r.update('mac:aa:00:00:00:00:05', { type: 'tablet', name: 'טאבלט חדר תופים' });
  t += 10 * MIN;
  const events = [];
  for (let i = 0; i < 5; i++) { t += 5 * MIN; events.push(...r.applyScan({ devices: [] })); }
  assert.strictEqual(r.get('mac:aa:00:00:00:00:05').online, true, '25 minutes asleep is still "at home"');
  for (let i = 0; i < 3; i++) { t += 5 * MIN; events.push(...r.applyScan({ devices: [] })); }
  t += 5 * MIN; events.push(...r.applyScan({ devices: [tab] }));
  assert.deepStrictEqual(events.filter((e) => e.kind === 'left' || e.kind === 'arrived'), []);
});
