#!/usr/bin/env node
'use strict';
// מרכז הבית – the local server. http://localhost:8787 (and http://<this-computer>:8787 from phones at home).
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const log = require('./lib/log');
const { JsonStore } = require('./lib/store');
const { Registry } = require('./lib/registry');
const { EventLog, describe } = require('./lib/events');
const { TYPES, PORT_INFO } = require('./lib/types');

// Always resolve data next to this file, whatever folder the server was started from (history must survive restarts).
const ROOT = __dirname;
const DEMO = process.argv.includes('--demo');
const DATA = path.join(ROOT, DEMO ? 'data-demo' : 'data'); // demo never touches real data
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.HUB_PORT) || 8787;
const VERSION = require('./package.json').version;
fs.mkdirSync(DATA, { recursive: true });

const settings = new JsonStore(path.join(DATA, 'settings.json'), {
  version: 1,
  scanIntervalMin: 5,
  lanAccess: true, // phones and computers on the home network may open the hub
  plan: null,              // what the ISP promises: { down, up } in Mbps (asked once in the Internet screen)
  speedIntervalHours: 6,   // automatic speed test; 0 = only when asked
});
const registry = new Registry(DATA);
const floor = new (require('./lib/floormap').FloorMap)(DATA);
const events = new EventLog(DATA);

// ---------- Telegram notifications ----------
const { Notifier, DEFAULT_PREFS } = require('./lib/notify');
const telegram = DEMO ? require('./lib/internet-demo').fakeTelegram : require('./lib/telegram').client();
const notifier = new Notifier({ settings, telegram, log });

// ---------- scanning ----------
const scanState = { running: false, progress: null, lastAt: null, lastDurationMs: null, lastError: null, networks: [], doubleNat: null };
let scanTimer = null;

async function runScan(reason = 'schedule') {
  if (scanState.running) return false;
  scanState.running = true;
  scanState.progress = 'מתחיל סריקה…';
  log.info('scan start', reason);
  try {
    const result = DEMO
      ? require('./test/fixtures/sample-network').sampleScan()
      : await require('./lib/scanner').scan({ dataDir: DATA, log: (m) => { scanState.progress = m; } });
    const evs = registry.applyScan(result);
    for (const ev of evs) {
      const text = describe(ev, ev.deviceId && registry.get(ev.deviceId));
      if (text && !ev.silent) {
        events.add({ kind: ev.kind, deviceId: ev.deviceId, ...text });
        const dev = ev.deviceId && registry.get(ev.deviceId);
        if (dev) notifier.onEvent({ kind: ev.kind, name: ev.kind === 'joined' || dev.named ? dev.name : null, vendor: dev.vendorShort });
      }
    }
    scanState.lastAt = Date.now();
    scanState.lastDurationMs = result.durationMs;
    scanState.networks = result.networks || [result.network];
    scanState.doubleNat = result.doubleNat || null;
    scanState.lastError = null;
    fs.writeFileSync(path.join(DATA, 'last-scan.json'), JSON.stringify(result));
    try { todoNotify(); } catch (e) { log.warn('todo notify failed', e.message); }
    log.info(`scan done: ${result.devices.length} devices in ${Math.round(result.durationMs / 1000)}s`);
  } catch (e) {
    scanState.lastError = e.message;
    log.error('scan failed', e);
  } finally {
    scanState.running = false;
    scanState.progress = null;
  }
  return true;
}

function scheduleScans() {
  clearTimeout(scanTimer);
  const every = Math.max(2, Number(settings.data.scanIntervalMin) || 5) * 60 * 1000;
  scanTimer = setTimeout(async () => { await runScan(); scheduleScans(); }, every);
}

// ---------- internet ----------
const { InternetMonitor, cgnatStatus } = require('./lib/internet');
const STARTED = Date.now();

function duration(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return m === 1 ? 'דקה' : `${m} דקות`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  const hs = h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`;
  return r ? `${hs} ו-${r === 1 ? 'דקה' : `${r} דקות`}` : hs;
}

const internet = new InternetMonitor(DATA, {
  gateway: () => (scanState.networks[0] && scanState.networks[0].gateway) || null,
  probe: DEMO ? require('./lib/internet-demo').probe : undefined,
  onEvent(ev) {
    if (ev.kind === 'internet-down') {
      events.add({ kind: ev.kind, level: 'bad', text: ev.cause === 'home' ? 'האינטרנט נפל – גם הנתב לא עונה, כך שהבעיה כנראה בבית' : 'האינטרנט נפל – הנתב עונה, כך שהבעיה כנראה אצל הספק' });
      log.warn('internet down', ev.cause);
    }
    if (ev.kind === 'internet-up') {
      events.add({ kind: ev.kind, level: 'good', text: ev.unknownEnd ? 'האינטרנט חזר (מרכז הבית לא פעל חלק מהזמן, אז משך הנפילה לא ידוע)' : `האינטרנט חזר אחרי ${duration(ev.durationMs)}` });
      log.info('internet up after', Math.round(ev.durationMs / 1000), 's');
      notifier.onEvent({ ...ev, durationText: duration(ev.durationMs) });
    }
  },
});
if (DEMO) require('./lib/internet-demo').seed(internet);

const speed = { running: false, phase: null, mbps: null, startedAt: null, error: null };
async function runSpeedtest(reason) {
  if (speed.running) return false;
  Object.assign(speed, { running: true, phase: 'start', mbps: null, startedAt: Date.now(), error: null });
  log.info('speed test start', reason);
  try {
    const onProgress = (p) => { speed.phase = p.phase; if (p.mbps != null) speed.mbps = Math.round(p.mbps); };
    const r = DEMO ? await require('./lib/internet-demo').speedtest(onProgress) : await require('./lib/speedtest').speedtest({ onProgress });
    const rec = { t: r.t, durationMs: r.durationMs, method: r.method, down: r.down, up: r.up, ping: r.ping, jitter: r.jitter, server: r.server, isp: r.isp, publicIp: r.publicIp, ooklaAvailable: r.ooklaAvailable, auto: reason === 'auto' };
    internet.addSpeedtest(rec);
    const plan = settings.data.plan && settings.data.plan.down;
    const pct = plan ? ` (${Math.round((r.down / plan) * 100)}% מהחבילה)` : '';
    events.add({ kind: 'speedtest', level: 'info', text: `בדיקת מהירות${reason === 'auto' ? ' אוטומטית' : ''}: ${Math.round(r.down)} מגה הורדה${pct}, ${Math.round(r.up)} מגה העלאה` });
    log.info(`speed test done: ${r.method} down ${r.down} up ${r.up} ping ${r.ping}`);
    if (reason === 'auto' && plan && r.down / plan < 0.5) notifier.onEvent({ kind: 'speed-low', down: Math.round(r.down), plan, pct: Math.round((r.down / plan) * 100) });
  } catch (e) {
    speed.error = e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN' ? 'אין חיבור לאינטרנט, לכן הבדיקה לא רצה.' : `הבדיקה נכשלה: ${e.message}`;
    log.error('speed test failed', e);
  } finally {
    speed.running = false;
    speed.phase = null;
  }
  return true;
}

// Automatic speed test: not in the first 10 minutes (startup is busy), not while the internet is down.
setInterval(() => {
  const every = Number(settings.data.speedIntervalHours) || 0;
  if (!every || speed.running || Date.now() - STARTED < 10 * 60000) return;
  const last = internet.data.speedtests[internet.data.speedtests.length - 1];
  if (last && Date.now() - last.t < every * 3600000) return;
  if (internet.summary().status === 'down') return;
  runSpeedtest('auto');
}, 5 * 60000).unref();

// ---------- this computer's own link speed (cable 100 / 1000, or Wi-Fi) ----------
const linkspeed = require('./lib/linkspeed');
let link = null;
const linkWatch = new (require('./lib/linkwatch').LinkWatch)({ settings, notify: (ev) => notifier.onEvent(ev), addEvent: (e) => events.add(e) });
async function refreshLink() {
  const list = DEMO ? [{ name: 'Ethernet', desc: 'Demo GbE', up: true, mbps: refreshLink.demoMbps || Number(process.env.HUB_DEMO_LINK) || 1000, wifi: false }] : await linkspeed.adapters();
  const a = linkspeed.pick(list, (scanState.networks[0] || {}).ifaceName);
  link = a ? { name: a.name, desc: a.desc, mbps: a.mbps, wifi: a.wifi, at: Date.now() } : null;
  try { linkWatch.check(link); } catch (e) { log.warn('link watch', e.message); }
  return link;
}
refreshLink();
setInterval(refreshLink, 2 * 60000).unref();

function internetState() {
  const sum = internet.summary();
  const lastSpeed = sum.speedtests[0] || null;
  const scan = DEMO ? { upnp: { externalIp: '100.72.13.5' } } : lastScan();
  const net0 = scanState.networks[0] || {};
  return {
    ...sum,
    speed: { ...speed },
    plan: settings.data.plan,
    speedIntervalHours: settings.data.speedIntervalHours,
    cgnat: cgnatStatus({ wanIp: scan && scan.upnp ? scan.upnp.externalIp : null, publicIp: lastSpeed ? lastSpeed.publicIp : null, hop2: scan ? scan.hop2 : null }),
    connection: link ? (link.wifi ? 'wifi' : 'wired') : net0.ifaceName ? (/wi-?fi|wlan|wireless|אלחוט/i.test(net0.ifaceName) ? 'wifi' : 'wired') : null,
    link,
  };
}
let lastScanCache = { at: 0, data: null };
function lastScan() {
  if (lastScanCache.at === scanState.lastAt && lastScanCache.data) return lastScanCache.data;
  try { lastScanCache = { at: scanState.lastAt, data: JSON.parse(fs.readFileSync(path.join(DATA, 'last-scan.json'), 'utf8')) }; } catch (e) { return null; }
  return lastScanCache.data;
}

// ---------- "לטיפול" (things to take care of) ----------
const rules = require('./lib/rules');
const WEEK = 7 * 24 * 3600 * 1000;

function todoAll() {
  const scan = DEMO ? (todoAll.demo = todoAll.demo || require('./test/fixtures/sample-network').sampleScan()) : lastScan();
  const devices = registry.list();
  return rules.evaluate({
    devices,
    doubleNat: scanState.doubleNat || (scan && scan.doubleNat) || null,
    upnp: scan && scan.upnp,
    network: scanState.networks[0] || (scan && scan.network) || null,
    internet: { ...internet.summary(), connection: internetState().connection, link },
    plan: settings.data.plan,
    now: Date.now(),
  });
}

function todoState() {
  const t = settings.data.todo || {};
  const now = Date.now();
  const items = [];
  const hidden = [];
  for (const it of todoAll()) {
    if (t.muted && t.muted[it.id]) hidden.push({ id: it.id, title: it.title, level: it.level, muted: true });
    else if (t.snoozed && t.snoozed[it.id] > now) hidden.push({ id: it.id, title: it.title, level: it.level, until: t.snoozed[it.id] });
    else items.push(it);
  }
  return { items, hidden };
}

function securityState() {
  const muted = (settings.data.todo && settings.data.todo.muted) || {};
  const scan = DEMO ? todoAll.demo : lastScan();
  return require('./lib/security').securityReport({
    devices: registry.list(),
    items: todoAll().filter((i) => !muted[i.id]), // a snoozed problem still counts; one marked "זה בסדר" does not
    muted,
    upnp: scan ? scan.upnp : null,
    telegram: telegramState(),
    portInfo: PORT_INFO,
  });
}

/** After each scan: tell the user (Telegram) about new urgent problems, once each. */
function todoNotify() {
  const t = settings.data.todo || (settings.data.todo = {});
  const items = todoState().items.filter((i) => i.level === 'urgent');
  const first = !t.seen;
  t.seen = t.seen || {};
  for (const it of items) {
    if (t.seen[it.id]) continue;
    t.seen[it.id] = Date.now();
    if (!first) notifier.onEvent({ kind: 'urgent', title: it.title });
  }
  settings.save();
}

async function fix(body) {
  const id = String(body.id || '');
  const action = String(body.action || '');
  const t = settings.data.todo || (settings.data.todo = {});
  t.muted = t.muted || {};
  t.snoozed = t.snoozed || {};
  if (action === 'snooze') { t.snoozed[id] = Date.now() + WEEK; settings.save(); return { ok: true, message: 'נזכיר לך בעוד שבוע' }; }
  if (action === 'mute') { t.muted[id] = Date.now(); settings.save(); return { ok: true, message: 'לא נציג את זה שוב' }; }
  if (action === 'unhide') { delete t.muted[id]; delete t.snoozed[id]; settings.save(); return { ok: true, message: 'הוחזר לרשימה' }; }
  if (action === 'recheck') {
    const started = !scanState.running;
    if (started) runScan('recheck').then(scheduleScans);
    return { ok: true, message: started ? 'בודק שוב… התוצאה תתעדכן כאן בעוד כדקה.' : 'כבר יש סריקה שרצה עכשיו.' };
  }
  if (action === 'recheck-link') {
    const l = await refreshLink();
    return { ok: true, message: !l ? 'לא הצלחתי לקרוא את מהירות החיבור' : l.wifi ? 'המחשב מחובר עכשיו ב-Wi-Fi' : `החיבור עכשיו: ${l.mbps} מגה${l.mbps >= 1000 ? ' ✅' : ''}` };
  }
  if (action === 'speedtest') {
    const started = !speed.running;
    if (started) runSpeedtest('manual');
    return { ok: true, message: started ? 'בדיקת המהירות התחילה. זה לוקח בערך 20 שניות.' : 'כבר יש בדיקה שרצה עכשיו.' };
  }
  if (action === 'adb-usb') {
    if (body.confirm !== true) return { ok: false, error: 'נדרש אישור' };
    const item = todoAll().find((i) => i.id === id);
    const dev = item && item.deviceId && registry.get(item.deviceId);
    if (!dev || !dev.ip) return { ok: false, error: 'המכשיר לא נמצא' };
    log.info('fix: adb usb', dev.ip);
    if (DEMO) return { ok: true, message: 'נשלחה פקודה לסגור את ADB ברשת (מצב הדגמה).' };
    return { ok: true, message: await require('./lib/adb').closeAdb(dev.ip) };
  }
  return { ok: false, error: 'פעולה לא מוכרת' };
}

// ---------- access control ----------
const PRIVATE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|fe80:|fc|fd)/i;
function clientIp(req) { return String(req.socket.remoteAddress || '').replace(/^::ffff:/, ''); }
function isLocal(ip) { return ip === '127.0.0.1' || ip === '::1'; }
function myAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter(Boolean).map((a) => a.address);
}
/** Only answer for our own names/addresses (stops "DNS rebinding" tricks by web pages). */
function hostAllowed(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === os.hostname().toLowerCase() || `${os.hostname().toLowerCase()}.local` === host || myAddresses().includes(host);
}
function allowed(req) {
  const ip = clientIp(req);
  if (!hostAllowed(req)) return false;
  if (isLocal(ip)) return true;
  return !!settings.data.lanAccess && PRIVATE.test(ip);
}

// ---------- helpers ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...headers,
  });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    // Requiring JSON means another website cannot post to us from a visitor's browser without a CORS preflight (which we never allow).
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return reject(Object.assign(new Error('json required'), { status: 415 }));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 64 * 1024) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(Object.assign(new Error('bad json'), { status: 400 })); } });
    req.on('error', reject);
  });
}

function serveStatic(req, res, urlPath) {
  let p = decodeURIComponent(urlPath);
  if (p === '/' || !path.extname(p)) p = '/index.html'; // single-page app
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'forbidden');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'not found');
    send(res, 200, buf, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': p === '/sw.js' ? 'no-cache' : 'no-cache',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    });
  });
}

// ---------- who is this visitor? ----------
const { readArp } = require('./lib/discovery/sweep');
const { OuiDb, shortVendor } = require('./lib/oui');
const { isRandomMac } = require('./lib/util');
let arpCache = { at: 0, table: new Map() };
async function macOf(ip) {
  if (Date.now() - arpCache.at > 15000 || !arpCache.table.has(ip)) arpCache = { at: Date.now(), table: await readArp().catch(() => new Map()) };
  return arpCache.table.get(ip) || null;
}

/** What the browser says about itself: enough to tell a phone from a computer. */
function uaHint(ua = '') {
  if (/iPhone/i.test(ua)) return { type: 'phone', label: 'iPhone' };
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && /Mobile\//.test(ua))) return { type: 'tablet', label: 'iPad' };
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? { type: 'phone', label: 'טלפון Android' } : { type: 'tablet', label: 'טאבלט Android' };
  if (/Windows NT|Macintosh|CrOS|Linux x86/i.test(ua)) return { type: 'computer', label: 'מחשב' };
  return {};
}

const ouiDb = new OuiDb(DATA);
async function whoIs(req, url) {
  // Demo only: ?as=<ip> pretends the page was opened from that device (to try "this is my phone").
  const ip = (DEMO && url && url.searchParams.get('as')) || clientIp(req);
  if (isLocal(ip) || myAddresses().includes(ip)) return null; // this computer
  const mac = DEMO ? null : await macOf(ip);
  const known = mac ? registry.get(`mac:${mac}`) : registry.byIp(ip);
  if (known && known.ip === ip) return known;
  if (!mac && known) return known;
  let vendor = null;
  if (mac && !isRandomMac(mac)) { try { vendor = (await ouiDb.lookupAll([mac])).get(mac) || null; } catch (e) { /* offline */ } }
  const v = registry.sighting({ ip, mac, randomMac: isRandomMac(mac), vendor, vendorShort: shortVendor(vendor), hint: uaHint(req.headers['user-agent']) });
  log.info('visitor recorded', ip, mac || '(no mac)', v.type);
  return v;
}

async function state(req, url) {
  const me = await whoIs(req, url).catch((e) => { log.warn('whoIs failed', e.message); return null; });
  const devices = registry.list();
  return {
    version: VERSION,
    demo: DEMO,
    now: Date.now(),
    host: { name: os.hostname(), urls: phoneUrls() },
    scan: { running: scanState.running, progress: scanState.progress, lastAt: scanState.lastAt, lastDurationMs: scanState.lastDurationMs, lastError: scanState.lastError, intervalMin: settings.data.scanIntervalMin },
    networks: scanState.networks.map((n) => ({ range: n.range, gateway: n.gateway, ip: n.ip })),
    internet: internetState(),
    telegram: telegramState(),
    todo: todoState(),
    security: securityState(),
    map: floor.data,
    doubleNat: scanState.doubleNat,
    devices,
    rooms: registry.rooms(),
    types: TYPES,
    portInfo: PORT_INFO,
    events: events.recent(60).map((e) => ({ ...e, deviceName: e.deviceId && registry.get(e.deviceId) ? registry.get(e.deviceId).name : null })),
    me: me && !me.isSelf ? { id: me.id, name: me.name, named: me.named, type: me.type } : null,
    clientIp: clientIp(req),
    viaLocalhost: isLocal(clientIp(req)),
  };
}

function telegramState() {
  const c = settings.data.telegram;
  // Never the token: only whether one is set.
  return {
    stage: !c || !c.token ? 'none' : !c.chatId ? 'chat' : 'ready',
    botName: c ? c.botName : null,
    botUsername: c ? c.botUsername : null,
    chatName: c ? c.chatName : null,
    prefs: notifier.prefs,
    lastError: notifier.lastError,
    botError: bot.lastError ? `הבוט לא מצליח לקבל הודעות כרגע: ${bot.lastError}` : null,
    waiting: notifier.pending.length,
  };
}

async function telegramApi(body) {
  const c = settings.data.telegram;
  switch (body.action) {
    case 'token': {
      const token = String(body.token || '').trim();
      const me = await telegram.getMe(token);
      settings.data.telegram = { token, botName: me.name, botUsername: me.username, chatId: null, chatName: null, prefs: (c && c.prefs) || {} };
      settings.saveNow();
      log.info('telegram: bot connected', me.username);
      return { ok: true, botUsername: me.username };
    }
    case 'find': {
      if (!c || !c.token) return { ok: false, error: 'קודם צריך להדביק את הטוקן של הבוט' };
      const chat = await telegram.findChat(c.token);
      if (!chat) return { ok: true, found: false };
      c.chatId = chat.chatId;
      c.chatName = chat.name;
      settings.saveNow();
      await telegram.send(c.token, c.chatId, '✅ מרכז הבית מחובר!\nמעכשיו תקבל כאן הודעה כשמכשיר חדש מצטרף לרשת הביתית, כשהאינטרנט נופל וחוזר, וכשהמהירות נמוכה מדי.\n\nאפשר גם לשאול אותי מכל מקום: שלח "מצב", "מהירות", "מי בבית" או "לטיפול".');
      log.info('telegram: chat connected');
      return { ok: true, found: true, chatName: chat.name };
    }
    case 'test':
      if (!c || !c.chatId) return { ok: false, error: 'טלגרם עוד לא מחובר' };
      await telegram.send(c.token, c.chatId, `🔔 הודעת בדיקה ממרכז הבית (${new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}). הכל עובד.`);
      return { ok: true };
    case 'prefs': {
      if (!c) return { ok: false, error: 'טלגרם עוד לא מחובר' };
      const prefs = { ...notifier.prefs };
      for (const k of Object.keys(DEFAULT_PREFS)) if (typeof (body.prefs || {})[k] === 'boolean') prefs[k] = body.prefs[k];
      c.prefs = prefs;
      settings.save();
      return { ok: true };
    }
    case 'disconnect':
      if (body.confirm !== true) return { ok: false, error: 'נדרש אישור' };
      delete settings.data.telegram;
      notifier.pending = [];
      settings.saveNow();
      log.info('telegram: disconnected');
      return { ok: true };
    default:
      return { ok: false, error: 'פעולה לא מוכרת' };
  }
}

function phoneUrls() {
  const nets = scanState.networks.length ? scanState.networks.map((n) => n.ip) : myAddresses().filter((a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a));
  return nets.map((ip) => `http://${ip}:${PORT}`);
}

// ---------- routes ----------
async function api(req, res, url) {
  const m = url.pathname.match(/^\/api\/devices\/([^/]+)(\/forget)?$/);
  if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, await state(req, url));
  if (req.method === 'GET' && url.pathname === '/api/whoami') {
    return send(res, 200, { ip: clientIp(req), device: await whoIs(req, url) });
  }
  // Used by the install / update script to stop the hub before replacing its files. This computer only.
  if (req.method === 'POST' && url.pathname === '/api/shutdown') {
    const body = await readJson(req);
    if (!isLocal(clientIp(req)) || body.confirm !== true) return send(res, 403, { error: 'forbidden' });
    send(res, 200, { ok: true });
    log.info('shutdown requested (install / update)');
    try { registry.store.saveNow(); events.store.saveNow(); settings.saveNow(); internet.store.saveNow(); floor.store.saveNow(); } catch (e) { /* ignore */ }
    setTimeout(() => process.exit(0), 200);
    return undefined;
  }
  if (req.method === 'POST' && url.pathname === '/api/scan') {
    await readJson(req);
    const started = !scanState.running;
    if (started) runScan('manual').then(scheduleScans);
    return send(res, 202, { started });
  }
  if (req.method === 'POST' && url.pathname === '/api/speedtest') {
    await readJson(req);
    const started = !speed.running;
    if (started) runSpeedtest('manual');
    return send(res, 202, { started });
  }
  // Home map: rooms and device positions. Putting a device inside a room also sets its room.
  if (DEMO && req.method === 'POST' && url.pathname === '/api/demo/telegram') {
    // Demo only: pretend the owner wrote to the bot, and show what the bot sent back.
    const body = await readJson(req);
    const ft = require('./lib/internet-demo').fakeTelegram;
    if (body.text) ft.inbox.push({ update_id: ft.inbox.length + 1, message: { chat: { id: (settings.data.telegram || {}).chatId, type: 'private' }, date: Math.floor(Date.now() / 1000), text: String(body.text) } });
    if (body.linkMbps) { refreshLink.demoMbps = Number(body.linkMbps); await refreshLink(); }
    return send(res, 200, { ok: true, sent: ft.sent });
  }
  if (req.method === 'POST' && url.pathname === '/api/map') {
    const body = await readJson(req);
    if (body.action === 'wifi') { floor.addWifi(body.point || {}); return send(res, 200, { ok: true }); }
    if (body.action === 'wifi-del') {
      if (body.confirm !== true) return send(res, 200, { ok: false, error: 'נדרש אישור' });
      return send(res, 200, floor.removeWifi(Number(body.t)) ? { ok: true } : { ok: false, error: 'המדידה כבר לא קיימת' });
    }
    if (body.action === 'wifi-clear') {
      if (body.confirm !== true) return send(res, 200, { ok: false, error: 'נדרש אישור' });
      floor.clearWifi(); return send(res, 200, { ok: true });
    }
    try { floor.setLayout(body); } catch (e) { return send(res, 200, { ok: false, error: e.message }); }
    let moved = 0;
    for (const [id, p] of Object.entries(floor.data.devices)) {
      const dev = registry.get(id);
      const room = floor.roomAt(p.x, p.y);
      if (dev && room && dev.room !== room.name) { registry.update(id, { room: room.name }); moved++; }
    }
    return send(res, 200, { ok: true, moved });
  }
  // Local Wi-Fi test: the phone downloads filler bytes from this computer. Nothing leaves the home network.
  if (req.method === 'GET' && url.pathname === '/api/wifitest') {
    const bytes = Math.min(8 * 1024 * 1024, Math.max(0, Number(url.searchParams.get('bytes')) || 0));
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes, 'Cache-Control': 'no-store' });
    const chunk = Buffer.alloc(64 * 1024, 0x5a);
    let left = bytes;
    const pump = () => {
      while (left > 0) {
        const n = Math.min(left, chunk.length);
        left -= n;
        if (!res.write(n === chunk.length ? chunk : chunk.subarray(0, n))) { res.once('drain', pump); return; }
      }
      res.end();
    };
    pump();
    return undefined;
  }
  if (req.method === 'POST' && url.pathname === '/api/fix') {
    const body = await readJson(req);
    try {
      return send(res, 200, await fix(body));
    } catch (e) {
      log.warn('fix failed', body.action, e.message);
      return send(res, 200, { ok: false, error: e.message });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/telegram') {
    const body = await readJson(req);
    try {
      const r = await telegramApi(body);
      return send(res, 200, r); // a wrong token is an answer, not an HTTP error
    } catch (e) {
      return send(res, 200, { ok: false, error: e.message });
    }
  }
  if (req.method === 'POST' && url.pathname === '/api/settings') {
    const body = await readJson(req);
    if ('plan' in body) {
      const down = Number(body.plan && body.plan.down);
      const up = Number(body.plan && body.plan.up);
      if (body.plan === null) settings.data.plan = null;
      else if (down > 0 && down <= 100000) settings.data.plan = { down: Math.round(down), up: up > 0 && up <= 100000 ? Math.round(up) : null };
      else return send(res, 400, { error: 'מהירות החבילה צריכה להיות מספר במגה, למשל 1000' });
    }
    if ('speedIntervalHours' in body) {
      const h = Number(body.speedIntervalHours);
      if (![0, 1, 3, 6, 12, 24].includes(h)) return send(res, 400, { error: 'תדירות לא חוקית' });
      settings.data.speedIntervalHours = h;
    }
    settings.save();
    log.info('settings updated', Object.keys(body).join(','));
    return send(res, 200, { ok: true });
  }
  if (req.method === 'POST' && m) {
    const id = decodeURIComponent(m[1]);
    const body = await readJson(req);
    if (m[2]) {
      if (body.confirm !== true) return send(res, 400, { error: 'confirmation required' });
      const ok = registry.forget(id);
      if (ok) floor.forget(id);
      if (ok) log.info('forgot device', id);
      return send(res, ok ? 200 : 404, { ok });
    }
    const v = registry.update(id, body);
    if (!v) return send(res, 404, { error: 'not found' });
    log.info('device updated', id, { name: v.name, type: v.type, room: v.room });
    return send(res, 200, { device: v });
  }
  return send(res, 404, { error: 'not found' });
}

const server = http.createServer(async (req, res) => {
  if (!allowed(req)) {
    log.warn('refused', clientIp(req), req.headers.host);
    return send(res, 403, 'גישה נחסמה. אפשר לאפשר גישה מהרשת הביתית בהגדרות של מרכז הבית במחשב.');
  }
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    if (!e.status) log.error('request failed', req.method, url.pathname, e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'שגיאה פנימית' });
  }
});

function onListening() {
  log.info(`home hub ${VERSION} listening on :${PORT}${DEMO ? ' (demo)' : ''}, data in ${DATA}`);
  console.log(`מרכז הבית פועל: http://localhost:${PORT}`);
  runScan('startup').then(scheduleScans);
  internet.start(DEMO ? 10000 : 60000);
  bot.start();
}

// ---------- Telegram commands: the owner asks, the hub answers from home ----------
const { Bot } = require('./lib/bot');
const LEVEL_ICON = { urgent: '🔴', recommended: '🟠', info: '🔵' };
const STATUS_HE = { up: '✅ עובד תקין', slow: '🐢 איטי', flaky: '⚠️ לא יציב', down: '❌ לא עובד', unknown: '❔ עוד לא ידוע' };
const showNames = () => notifier.prefs.names !== false;
function linkLine() {
  if (!link) return null;
  if (link.wifi) return `🔌 המחשב מחובר ב-Wi-Fi${link.mbps ? ` (${Math.round(link.mbps)} מגה)` : ''}. בכבל הבדיקה מדויקת יותר.`;
  if (!link.mbps) return null;
  return link.mbps >= 1000 ? '🔌 המחשב מחובר בכבל במהירות מלאה (1000) ✅' : `🔌 המחשב מחובר בכבל במהירות ${link.mbps} בלבד ⚠️ (צריך 1000). שלח "לטיפול" כדי לראות מה עושים.`;
}
function speedLine(t) {
  if (!t) return 'עוד לא נעשתה בדיקת מהירות.';
  const plan = settings.data.plan && settings.data.plan.down;
  return `⚡ ${Math.round(t.down)} מגה הורדה, ${Math.round(t.up)} העלאה${t.ping != null ? `, זמן תגובה ${Math.round(t.ping)} אלפיות` : ''}${plan ? ` (${Math.round((t.down / plan) * 100)}% מהחבילה)` : ''}`;
}
function presence() {
  return registry.list().filter((d) => PRESENCE_BOT.has(d.type) && d.named && !d.isSelf);
}
const PRESENCE_BOT = new Set(['phone', 'laptop']);
const botHandlers = {
  async status() {
    const sum = internet.summary();
    const devs = registry.list();
    const people = presence();
    const home = people.filter((d) => d.online);
    const todo = todoState().items;
    const last = sum.speedtests[0];
    const lines = [`🏠 מרכז הבית, ${new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}`, '',
      `🌐 אינטרנט: ${STATUS_HE[sum.status] || sum.status}${sum.uptime24 != null ? ` · זמינות ${sum.uptime24}% ב-24 שעות` : ''}`];
    lines.push(last ? `${speedLine(last)} · נבדק ${new Date(last.t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}` : speedLine(null));
    const ll = linkLine(); if (ll) lines.push(ll);
    lines.push('', `📱 ${devs.filter((d) => d.online).length} מכשירים מחוברים עכשיו (מתוך ${devs.length} מוכרים)`);
    if (people.length) lines.push(showNames() ? `🏡 בבית: ${home.length ? home.map((d) => d.name).join(', ') : 'אף אחד מהטלפונים'}` : `🏡 בבית: ${home.length} מתוך ${people.length} טלפונים`);
    lines.push('', todo.length ? `🧰 לטיפול: ${todo.map((i) => `${LEVEL_ICON[i.level] || ''}`).join('')} ${todo.length} דברים. שלח "לטיפול" לפרטים.` : '🧰 אין שום דבר לטיפול 👍');
    return lines.join('\n');
  },
  async who() {
    const people = presence();
    if (!people.length) return 'עוד לא נתת שמות לטלפונים. במרכז הבית ← מכשירים, תן לכל טלפון את השם של בעליו, ואז אדע מי בבית.';
    const home = people.filter((d) => d.online);
    const away = people.filter((d) => !d.online);
    if (!showNames()) return `🏡 בבית: ${home.length} מתוך ${people.length} טלפונים.\n(השמות מוסתרים, כי כיבית בהגדרות את "לכלול שמות מכשירים בהודעה".)`;
    return [`🏡 בבית עכשיו: ${home.length ? home.map((d) => `${d.icon} ${d.name}`).join(', ') : 'אף אחד'}`,
      away.length ? `👋 לא בבית: ${away.map((d) => `${d.name} (${agoHe(d.lastSeen)})`).join(', ')}` : ''].filter(Boolean).join('\n');
  },
  async devices() {
    const on = registry.list().filter((d) => d.online);
    if (!showNames()) return `📱 ${on.length} מכשירים מחוברים עכשיו. (השמות מוסתרים לפי ההגדרות.)`;
    const groups = new Map();
    for (const d of on) { const k = `${d.icon} ${d.typeHe || ''}`.trim(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d.name); }
    return [`📱 ${on.length} מכשירים מחוברים עכשיו:`, ...[...groups].map(([k, names]) => `${k}: ${names.join(', ')}`)].join('\n');
  },
  async todo() {
    const items = todoState().items;
    if (!items.length) return '🧰 אין שום דבר לטיפול. הכל תקין 👍';
    return ['🧰 לטיפול:', ...items.slice(0, 10).map((i) => `${LEVEL_ICON[i.level] || '•'} ${i.title}${i.steps && i.steps[0] ? `\n   ← ${i.steps[0]}` : ''}`), '', 'את כל הפרטים והכפתורים תמצא במרכז הבית ← לטיפול.'].join('\n');
  },
  async speed(say) {
    if (speed.running) return '⏳ כבר רצה בדיקת מהירות. אשלח את התוצאה כשהיא תסתיים... (שלח "מהירות" שוב בעוד חצי דקה)';
    if (internet.summary().status === 'down') return '❌ כרגע אין אינטרנט בבית, אז אי אפשר לבדוק מהירות.';
    await say('⏳ בודק מהירות מהמחשב בבית... זה לוקח כחצי דקה.');
    await refreshLink();
    await runSpeedtest('telegram');
    if (speed.error) return `❌ ${speed.error}`;
    const t = internet.summary().speedtests[0];
    const ll = linkLine();
    return [speedLine(t), ll].filter(Boolean).join('\n');
  },
};
function agoHe(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 60) return `לפני ${m} דק׳`;
  if (m < 1440) return `לפני ${Math.round(m / 60)} שע׳`;
  return `לפני ${Math.round(m / 1440)} ימים`;
}
const bot = new Bot({ settings, telegram, handlers: botHandlers, log, idleMs: DEMO ? 2000 : 30000 });

// Listen on IPv6 + IPv4 together ('::'), so "localhost" works whichever one Windows tries first.
// Where IPv6 is turned off, fall back to IPv4 only.
let triedDualStack = false;
server.on('error', (e) => {
  if (!triedDualStack && ['EAFNOSUPPORT', 'EADDRNOTAVAIL', 'EINVAL'].includes(e.code)) {
    triedDualStack = true;
    log.warn('IPv6 not available, listening on IPv4 only');
    server.listen(PORT, '0.0.0.0');
    return;
  }
  if (e.code === 'EADDRINUSE') { log.error(`port ${PORT} is busy – is the hub already running?`); console.error(`הפורט ${PORT} תפוס. כנראה מרכז הבית כבר פועל: http://localhost:${PORT}`); process.exit(2); }
  log.error('server error', e);
  process.exit(1);
});
server.once('listening', onListening);
server.listen({ port: PORT, host: '::', ipv6Only: false });

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { try { registry.store.saveNow(); events.store.saveNow(); settings.saveNow(); internet.store.saveNow(); floor.store.saveNow(); } catch (e) { /* ignore */ } process.exit(0); });
process.on('uncaughtException', (e) => log.error('uncaught', e));
process.on('unhandledRejection', (e) => log.error('unhandled', e));
