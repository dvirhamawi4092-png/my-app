'use strict';
// Demo mode only: a made-up day of internet history, so the Internet screen can be tried without a real network.
const MIN = 60000;

async function probe(ip) {
  if (/^(10\.|192\.168\.)/.test(ip)) return 1;
  return 14 + Math.round(Math.random() * 8);
}

function seed(monitor) {
  const now = Date.now();
  const d = monitor.store.data;
  d.samples = [];
  d.outages = [];
  d.speedtests = [];
  const downFrom = now - 5 * 60 * MIN;
  const downTo = downFrom + 12 * MIN;
  for (let t = now - 24 * 60 * MIN + MIN; t < now; t += MIN) {
    if (t > now - 15 * 60 * MIN && t < now - 13 * 60 * MIN) continue; // the computer was asleep
    const down = t >= downFrom && t < downTo;
    const slow = t > now - 9 * 60 * MIN && t < now - 8.5 * 60 * MIN;
    d.samples.push({ t, lat: down ? null : slow ? 210 + Math.round(Math.random() * 60) : 15 + Math.round(Math.random() * 7), loss: down ? 100 : 0, gw: 1 });
  }
  d.outages.push({ start: downFrom, end: downTo, cause: 'isp' });
  d.outages.push({ start: now - 3 * 24 * 60 * MIN, end: now - 3 * 24 * 60 * MIN + 3 * MIN, cause: 'home' });
  d.outages.sort((a, b) => a.start - b.start);
  for (let i = 6; i >= 1; i--) {
    d.speedtests.push({ t: now - i * 6 * 60 * MIN, method: 'cloudflare', down: 880 + Math.round(Math.random() * 60) - (i === 3 ? 520 : 0), up: 92 + Math.round(Math.random() * 6), ping: 6 + Math.round(Math.random() * 3), jitter: 1, server: 'Cloudflare Tel Aviv', publicIp: '203.0.113.7', ooklaAvailable: false, auto: true });
  }
  monitor.store.saveNow();
}

async function speedtest(onProgress) {
  const t = Date.now();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  onProgress({ phase: 'ping' }); await wait(800);
  for (let i = 1; i <= 6; i++) { onProgress({ phase: 'download', mbps: 150 * i + Math.random() * 30 }); await wait(500); }
  for (let i = 1; i <= 4; i++) { onProgress({ phase: 'upload', mbps: 24 * i }); await wait(400); }
  return { t, durationMs: Date.now() - t, method: 'cloudflare', down: 912.4, up: 96.1, ping: 7, jitter: 1.2, server: 'Cloudflare Tel Aviv', isp: null, publicIp: '203.0.113.7', ooklaAvailable: false, ooklaError: null };
}

// A pretend Telegram, so the setup steps can be tried in demo mode without sending anything.
const { TOKEN_RE, TelegramError } = require('./telegram');
const fakeTelegram = {
  sent: [],
  async getMe(token) { if (!TOKEN_RE.test(token || '')) throw new TelegramError('זה לא נראה כמו טוקן של בוט. הוא נראה בערך כך: 1234567890:AAH…', 'bad-token'); return { name: 'מרכז הבית', username: 'my_home_hub_bot' }; },
  async findChat() { return { chatId: 1, name: 'דנה' }; },
  async send(token, chatId, text) { fakeTelegram.sent.push(text); },
  async setCommands() {},
  inbox: [],
  async updates(token, offset) {
    await new Promise((r) => setTimeout(r, 300));
    return fakeTelegram.inbox.filter((u) => u.update_id >= offset);
  },
};

module.exports = { probe, seed, speedtest, fakeTelegram };
