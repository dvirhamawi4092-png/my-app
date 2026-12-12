'use strict';
const test = require('node:test');
const assert = require('assert');
const http = require('http');
const { Notifier } = require('../lib/notify');
const { client } = require('../lib/telegram');

const TOKEN = '1234567890:AAH_abcdefghijklmnopqrstuvwxyz012345';

function fakeApi() {
  const sent = [];
  let updates = [];
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => {
      const m = req.url.match(/^\/bot([^/]+)\/(\w+)$/);
      const reply = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (!m || m[1] !== TOKEN) return reply(401, { ok: false, error_code: 401, description: 'Unauthorized' });
      const body = JSON.parse(b || '{}');
      if (m[2] === 'getMe') return reply(200, { ok: true, result: { first_name: 'Home', username: 'home_bot' } });
      if (m[2] === 'getUpdates') return reply(200, { ok: true, result: updates });
      if (m[2] === 'sendMessage') { sent.push(body); return reply(200, { ok: true, result: {} }); }
      return reply(404, { ok: false, error_code: 404 });
    });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, sent, base: `http://127.0.0.1:${srv.address().port}`, setUpdates: (u) => { updates = u; } })));
}

test('telegram client: token check, finding the chat, sending; errors never contain the token', async () => {
  const f = await fakeApi();
  const tg = client({ base: f.base });
  await assert.rejects(tg.getMe('not a token'), /טוקן/);
  const wrong = '1234567890:AAH_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz';
  await assert.rejects(tg.getMe(wrong), (e) => e.code === 'bad-token' && !e.message.includes(wrong));
  assert.deepStrictEqual(await tg.getMe(TOKEN), { name: 'Home', username: 'home_bot' });
  assert.strictEqual(await tg.findChat(TOKEN), null);
  f.setUpdates([{ message: { chat: { id: 42, type: 'private', first_name: 'Dana' }, text: '/start' } }]);
  assert.deepStrictEqual(await tg.findChat(TOKEN), { chatId: 42, name: 'Dana' });
  await tg.send(TOKEN, 42, 'שלום');
  assert.strictEqual(f.sent[0].text, 'שלום');
  f.srv.close();
});

test('notifier: groups a burst into one message, respects preferences, retries after a failure', async () => {
  const sent = [];
  let fail = false;
  const settings = { data: { telegram: { token: TOKEN, chatId: 42, prefs: {} } } };
  const tg = { async send(t, c, text) { if (fail) { const e = new Error('no internet'); e.code = 'net'; throw e; } sent.push(text); } };
  const n = new Notifier({ settings, telegram: tg, debounceMs: 10 });
  n.onEvent({ kind: 'joined', name: 'Galaxy Tab', vendor: 'Samsung' });
  n.onEvent({ kind: 'joined', name: 'Espressif device', vendor: 'Espressif' });
  assert.strictEqual(n.onEvent({ kind: 'arrived', name: 'הטלפון של דנה' }), null, 'presence is off by default');
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(sent.length, 1);
  assert.match(sent[0], /Galaxy Tab[\s\S]*Espressif device/);

  fail = true;
  n.onEvent({ kind: 'internet-up', start: Date.now() - 600000, durationMs: 600000, durationText: '10 דקות', cause: 'isp' });
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(n.pending.length, 1, 'kept for later');
  fail = false;
  await n.flush();
  assert.match(sent[1], /חזר אחרי 10 דקות/);

  settings.data.telegram.prefs = { names: false };
  assert.doesNotMatch(n.textFor({ kind: 'joined', name: 'Galaxy Tab', vendor: 'Samsung' }), /Galaxy|Samsung/);
  settings.data.telegram.chatId = null;
  assert.strictEqual(n.onEvent({ kind: 'joined', name: 'x' }), null, 'nothing before setup is finished');
  n.stop();
});
