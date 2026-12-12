'use strict';
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { InternetMonitor, cgnatStatus } = require('../lib/internet');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-net-'));
  const clock = { t: Date.UTC(2026, 0, 1, 8) };
  const net = { up: true, gw: true };
  const events = [];
  const m = new InternetMonitor(dir, {
    now: () => clock.t,
    gateway: () => '10.0.0.1',
    probe: async (ip) => (ip === '10.0.0.1' ? (net.gw ? 1 : null) : net.up ? 20 : null),
    onEvent: (e) => events.push(e),
  });
  const step = async (n = 1) => { for (let i = 0; i < n; i++) { clock.t += 60000; await m.check(); } };
  return { dir, clock, net, events, m, step };
}

test('one lost check is not an outage; two are, and the end is logged with its duration', async () => {
  const { net, events, m, step } = setup();
  await step(5);
  assert.strictEqual(m.summary().status, 'up');
  net.up = false; await step(1);
  assert.strictEqual(events.length, 0);
  net.up = true; await step(1);
  net.up = false; await step(3);
  assert.strictEqual(events[0].kind, 'internet-down');
  assert.strictEqual(events[0].cause, 'isp');
  assert.strictEqual(m.summary().status, 'down');
  net.up = true; await step(1);
  assert.strictEqual(events[1].kind, 'internet-up');
  assert.strictEqual(events[1].durationMs, 3 * 60000);
  const s = m.summary();
  assert.strictEqual(s.status, 'flaky'); // it just came back after dropping: unstable for the next 10 minutes
  assert.strictEqual(s.outages.length, 1);
  assert.strictEqual(s.timeline.length, 96);
  assert.ok(s.timeline.includes('d') || s.timeline.includes('p'));
  assert.ok(s.uptime24 < 100 && s.uptime24 > 50);
});

test('router not answering = a problem at home, not the ISP', async () => {
  const { net, events, step } = setup();
  await step(2);
  net.up = false; net.gw = false; await step(2);
  assert.strictEqual(events[0].cause, 'home');
});

test('hub switched off during an outage: the outage ends where the data stops', async () => {
  const { clock, net, events, m, step } = setup();
  await step(2);
  net.up = false; await step(2);
  const lastT = clock.t;
  clock.t += 3600000; net.up = true; await m.check();
  assert.strictEqual(events[1].kind, 'internet-up');
  assert.strictEqual(events[1].unknownEnd, true);
  assert.strictEqual(m.summary().outages[0].end, lastT);
});

test('history survives a restart', async () => {
  const { dir, clock, m, step } = setup();
  await step(3);
  m.addSpeedtest({ t: clock.t, down: 900, up: 90 });
  m.store.saveNow();
  const m2 = new InternetMonitor(dir, { now: () => clock.t, probe: async () => 20 });
  const s = m2.summary();
  assert.strictEqual(s.checks24, 3);
  assert.strictEqual(s.speedtests[0].down, 900);
});

test('CGNAT detection', () => {
  assert.strictEqual(cgnatStatus({ wanIp: '100.72.13.5' }).state, 'cgnat');
  assert.strictEqual(cgnatStatus({ wanIp: '85.1.2.3', publicIp: '85.1.2.3' }).state, 'public');
  assert.strictEqual(cgnatStatus({ wanIp: '85.1.2.3', publicIp: '93.4.5.6' }).state, 'cgnat');
  assert.strictEqual(cgnatStatus({ publicIp: '93.4.5.6' }).state, 'unknown');
  assert.strictEqual(cgnatStatus({ hop2: '100.64.0.1' }).certain, false);
});
