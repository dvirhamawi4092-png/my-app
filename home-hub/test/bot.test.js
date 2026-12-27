'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Bot, parse } = require('../lib/bot');
const { parseSpeed, parseWindows, pick } = require('../lib/linkspeed');
const { evaluateHome } = require('../lib/rules');

const NOW = 1_800_000_000_000;
function make(prefs = {}) {
  const sent = [];
  const settings = { data: { telegram: { token: 't', chatId: 42, chatName: 'דביר', botUsername: 'home_bot', prefs } } };
  const telegram = { async send(token, chatId, text) { sent.push({ chatId, text }); } };
  const handlers = {
    async status() { return 'STATUS'; },
    async who() { return 'WHO'; },
    async devices() { return 'DEVICES'; },
    async todo() { return 'TODO'; },
    async speed(say) { await say('⏳'); return 'SPEED'; },
  };
  return { bot: new Bot({ settings, telegram, handlers, now: () => NOW }), sent, settings };
}
const msg = (text, chatId = 42, ageMs = 0) => ({ update_id: 1, message: { chat: { id: chatId, type: 'private' }, date: Math.floor((NOW - ageMs) / 1000), text } });

test('commands are understood in Hebrew and English, with or without a slash', () => {
  assert.strictEqual(parse('מצב'), 'status');
  assert.strictEqual(parse('/status@home_bot'), 'status');
  assert.strictEqual(parse('מהירות?'), 'speed');
  assert.strictEqual(parse('מי בבית'), 'who');
  assert.strictEqual(parse('מי נמצא בבית?'), 'who');
  assert.strictEqual(parse('/start'), 'help');
  assert.strictEqual(parse('לטיפול'), 'todo');
  assert.strictEqual(parse('מכשירים'), 'devices');
  assert.strictEqual(parse('שלום'), null);
});

test('the bot answers only the owner, and not old messages', async () => {
  const { bot, sent } = make();
  assert.strictEqual(await bot.handle(msg('מצב')), 'STATUS');
  assert.strictEqual(await bot.handle(msg('מצב', 999)), null); // a stranger who found the bot
  assert.strictEqual(await bot.handle(msg('מצב', 42, 20 * 60000)), null); // sent while the computer was off
  assert.deepStrictEqual(sent.map((s) => s.text), ['STATUS']);
  assert.ok(sent.every((s) => s.chatId === 42));
});

test('speed says it started, then sends the result; unknown text gets the help', async () => {
  const { bot, sent } = make();
  await bot.handle(msg('מהירות'));
  assert.deepStrictEqual(sent.map((s) => s.text), ['⏳', 'SPEED']);
  const r = await bot.handle(msg('מה נשמע'));
  assert.match(r, /לא הבנתי/);
  assert.match(r, /מי בבית/);
});

test('the user can turn the commands off', () => {
  assert.strictEqual(make().bot.ready, true);
  assert.strictEqual(make({ commands: false }).bot.ready, false);
});

test('link speed is read from Windows and the cable is preferred', () => {
  assert.strictEqual(parseSpeed('100 Mbps'), 100);
  assert.strictEqual(parseSpeed('1 Gbps'), 1000);
  assert.strictEqual(parseSpeed('866.7 Mbps'), 866.7);
  assert.strictEqual(parseSpeed(''), null);
  const list = parseWindows(JSON.stringify([
    { Name: 'Wi-Fi', InterfaceDescription: 'Intel(R) Dual Band Wireless-AC 3165', Status: 'Disconnected', LinkSpeed: '6 Mbps', PhysicalMediaType: 'Native 802.11' },
    { Name: 'Ethernet', InterfaceDescription: 'Realtek Gaming GbE Family Controller', Status: 'Up', LinkSpeed: '100 Mbps', PhysicalMediaType: '802.3' },
  ]));
  assert.deepStrictEqual(pick(list, 'Ethernet'), { name: 'Ethernet', desc: 'Realtek Gaming GbE Family Controller', up: true, mbps: 100, wifi: false });
  assert.strictEqual(pick(list, null).name, 'Ethernet');
  assert.strictEqual(parseWindows(JSON.stringify({ Name: 'Ethernet', Status: 'Up', LinkSpeed: '1 Gbps' }))[0].mbps, 1000);
});

test('a cable stuck at 100 becomes a "to handle" item, 1000 does not', () => {
  const base = { outages: [], speedtests: [], checks24: 10 };
  const plan = { down: 1000 };
  const slow = evaluateHome({ internet: { ...base, link: { mbps: 100, wifi: false, desc: 'Realtek' } }, plan, now: NOW });
  const item = slow.find((i) => i.id === 'link-slow');
  assert.ok(item);
  assert.strictEqual(item.level, 'recommended');
  assert.ok(item.steps.length >= 3);
  assert.ok(!evaluateHome({ internet: { ...base, link: { mbps: 1000, wifi: false } }, plan, now: NOW }).some((i) => i.id === 'link-slow'));
  assert.ok(!evaluateHome({ internet: { ...base, link: { mbps: 300, wifi: true } }, plan, now: NOW }).some((i) => i.id === 'link-slow'));
  assert.ok(!evaluateHome({ internet: { ...base, link: { mbps: 100, wifi: false } }, plan: { down: 100 }, now: NOW }).some((i) => i.id === 'link-slow'));
});

test('a speed test that measures ~0 is not recorded as a speed', async () => {
  const { speedtest } = require('../lib/speedtest');
  const http = require('https');
  // Cloudflare stand-in that answers but sends no bytes for the download.
  const orig = http.request;
  http.request = (url, opts, cb) => { const { EventEmitter } = require('events'); const req = new EventEmitter(); req.write = () => true; req.end = () => setImmediate(() => { const res = new EventEmitter(); res.statusCode = 200; res.headers = {}; cb(res); setImmediate(() => res.emit('end')); }); req.destroy = () => {}; return req; };
  try {
    await assert.rejects(speedtest({ prefer: 'cloudflare', cloudflare: { seconds: 1, skip: 0, streams: 1 } }), /0|נתונים/);
  } finally { http.request = orig; }
});
