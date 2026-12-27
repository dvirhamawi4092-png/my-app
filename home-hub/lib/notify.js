'use strict';
// Decides which events become a Telegram message, groups bursts into one message,
// and keeps messages that could not be sent (no internet) to send them later.
const DEFAULT_PREFS = { urgent: true, newDevice: true, internet: true, speedLow: true, presence: false, names: true, commands: true, link: true };
const MAX_QUEUE = 30;
const MAX_PER_HOUR = 30;

class Notifier {
  constructor({ settings, telegram, log = { info() {}, warn() {} }, now = () => Date.now(), debounceMs = 3000 }) {
    this.settings = settings; // JsonStore; uses settings.data.telegram = { token, chatId, chatName, botName, botUsername, prefs }
    this.tg = telegram;
    this.log = log;
    this.now = now;
    this.debounceMs = debounceMs;
    this.pending = [];   // { t, text } waiting to be sent
    this.timer = null;
    this.sent = [];      // send times, for the hourly limit
    this.lastError = null;
    this.retry = setInterval(() => { if (this.pending.length) this.flush(); }, 60000);
    if (this.retry.unref) this.retry.unref();
  }

  get cfg() { return this.settings.data.telegram || null; }
  get prefs() { return { ...DEFAULT_PREFS, ...((this.cfg && this.cfg.prefs) || {}) }; }
  get ready() { return !!(this.cfg && this.cfg.token && this.cfg.chatId); }

  /** ev: { kind, ... } with the fields described below. Returns the text queued, or null. */
  onEvent(ev) {
    if (!this.ready) return null;
    const text = this.textFor(ev);
    if (!text) return null;
    this.queue(text);
    return text;
  }

  textFor(ev) {
    const p = this.prefs;
    const name = (n, fallback) => (p.names && n ? n : fallback);
    switch (ev.kind) {
      case 'joined':
        if (!p.newDevice) return null;
        return `🆕 מכשיר חדש הצטרף לרשת הביתית: ${name(ev.name, 'מכשיר')}${p.names && ev.vendor ? ` (${ev.vendor})` : ''}.\nאם אתה לא מכיר אותו: פתח את מרכז הבית ← מכשירים, ותן לו שם או בדוק מה הוא.`;
      case 'internet-up':
        if (!p.internet) return null;
        return ev.unknownEnd
          ? `🌐 האינטרנט בבית חזר. הוא נפל ב-${hhmm(ev.start)}, ומשך הנפילה לא ידוע (המחשב היה כבוי חלק מהזמן).`
          : `🌐 האינטרנט בבית נפל ב-${hhmm(ev.start)} וחזר אחרי ${ev.durationText}. ${ev.cause === 'home' ? 'גם הנתב לא ענה, אז הבעיה הייתה כנראה בבית (חשמל או נתב).' : 'הנתב ענה, אז הבעיה הייתה כנראה אצל הספק.'}`;
      case 'speed-low':
        if (!p.speedLow) return null;
        return `🐢 בדיקת מהירות אוטומטית: ${ev.down} מגה, רק ${ev.pct}% מה-${ev.plan} שהספק מבטיח.\nאם זה חוזר בכמה בדיקות, כדאי לבדוק עם מחשב בכבל ולפנות לספק עם ההיסטוריה ממסך "אינטרנט".`;
      case 'urgent':
        if (!p.urgent) return null;
        return `🔴 נמצאה בעיה דחופה ברשת הביתית: ${ev.title}.\nפתח את מרכז הבית ← לטיפול, ושם כתוב מה עושים.`;
      case 'link-slow':
        if (!p.link) return null;
        return `🔌 החיבור בכבל של המחשב ירד ל-${ev.mbps} מגה, במקום 1000.\nלכן כל בדיקת מהירות תיעצר על כ-${Math.round(ev.mbps * 0.94)} מגה. זה לא האינטרנט, זה החיבור בין המחשב לנתב.\nמה עושים: שלח "לטיפול" לשלבים. הכי מהיר: ⊞ + R ← ncpa.cpl ← לחצן ימני על Ethernet ← השבת ואז הפעל.`;
      case 'link-ok':
        if (!p.link) return null;
        return `✅ החיבור בכבל של המחשב חזר ל-${ev.mbps >= 1000 ? '1000' : ev.mbps} מגה${ev.sinceMs ? `, אחרי ${dur(ev.sinceMs)}` : ''}.`;
      case 'arrived':
      case 'left':
        if (!p.presence || !ev.name) return null;
        return ev.kind === 'arrived' ? `🏠 ${name(ev.name, 'מכשיר')} הגיע הביתה` : `👋 ${name(ev.name, 'מכשיר')} יצא מהבית`;
      default: return null;
    }
  }

  queue(text) {
    this.pending.push({ t: this.now(), text });
    if (this.pending.length > MAX_QUEUE) this.pending.splice(0, this.pending.length - MAX_QUEUE);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.debounceMs);
  }

  /** Send everything waiting as one message. */
  async flush() {
    if (!this.ready || !this.pending.length || this.flushing) return false;
    const now = this.now();
    this.sent = this.sent.filter((t) => now - t < 3600000);
    if (this.sent.length >= MAX_PER_HOUR) return false; // try again in a minute
    this.flushing = true;
    const batch = this.pending.slice();
    const text = batch.map((m) => (now - m.t > 3 * 60000 ? `(${hhmm(m.t)}) ${m.text}` : m.text)).join('\n\n');
    try {
      await this.tg.send(this.cfg.token, this.cfg.chatId, text.slice(0, 4000));
      this.pending.splice(0, batch.length);
      this.sent.push(now);
      this.lastError = null;
      this.log.info(`telegram: sent ${batch.length} message(s)`);
      return true;
    } catch (e) {
      this.lastError = e.message;
      if (e.code === 'bad-token' || e.code === 'blocked' || e.code === 'no-chat') this.pending = []; // will not fix itself
      this.log.warn('telegram send failed', e.code || '', e.message);
      return false;
    } finally {
      this.flushing = false;
    }
  }

  stop() { clearInterval(this.retry); clearTimeout(this.timer); }
}

function dur(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return "פחות מדקה";
  if (m === 1) return "דקה";
  if (m < 60) return `${m} דקות`;
  if (m < 1440) return `${Math.round(m / 60)} שעות`;
  return `${Math.round(m / 1440)} ימים`;
}

function hhmm(t) {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

module.exports = { Notifier, DEFAULT_PREFS };
