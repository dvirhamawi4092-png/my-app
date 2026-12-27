'use strict';
// Answers commands sent to the Telegram bot: מצב, מהירות, מי בבית, מכשירים, לטיפול.
// It asks Telegram for new messages (long polling), so no port is opened at home,
// and it answers only the owner's own chat (the one connected in Settings).
const COMMANDS = [
  ['status', 'מצב', 'מצב הבית: אינטרנט, מי בבית, מה לטיפול'],
  ['speed', 'מהירות', 'בדיקת מהירות עכשיו'],
  ['who', 'מי בבית', 'אילו טלפונים בבית עכשיו'],
  ['devices', 'מכשירים', 'המכשירים שמחוברים עכשיו'],
  ['todo', 'לטיפול', 'מה כדאי לטפל בו'],
  ['help', 'עזרה', 'רשימת הפקודות'],
];
const MAX_AGE_MS = 10 * 60000; // messages older than this (sent while the computer was off) are not answered

function parse(text, botUsername) {
  let t = String(text || '').trim().replace(/^\//, '');
  t = t.replace(/@\w+/, '').replace(/[?!.,]+$/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!t) return null;
  if (['start', 'תפריט', 'פקודות', 'help', 'עזרה'].includes(t)) return 'help';
  if (/^מי( נמצא| נמצאים)? בבית$|^מי בבית עכשיו$|^מי$/.test(t)) return 'who';
  for (const [en, he] of COMMANDS) if (t === en || t === he || t.split(' ')[0] === en) return en;
  return null;
}

function helpText() {
  return ['אפשר לשלוח לי:', ...COMMANDS.map(([en, he, d]) => `• ${he} (או /${en}): ${d}`), '', 'אני עונה מהמחשב בבית, כל עוד הוא דלוק ומרכז הבית פועל.'].join('\n');
}

const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });

class Bot {
  constructor({ settings, telegram, handlers, log = { info() {}, warn() {} }, now = () => Date.now(), idleMs = 30000 }) {
    this.settings = settings;
    this.tg = telegram;
    this.handlers = handlers; // { status(), speed(say), who(), devices(), todo() } -> reply text
    this.log = log;
    this.now = now;
    this.idleMs = idleMs;
    this.offset = 0;
    this.running = false;
    this.menuFor = null;
    this.lastError = null;
  }

  get cfg() { return this.settings.data.telegram || null; }
  get ready() {
    const c = this.cfg;
    return !!(c && c.token && c.chatId && !(c.prefs && c.prefs.commands === false));
  }

  start() { if (!this.running) { this.running = true; this.loop(); } }
  stop() { this.running = false; }

  async loop() {
    while (this.running) {
      if (!this.ready) { await sleep(this.idleMs); continue; }
      const token = this.cfg.token;
      try {
        if (this.menuFor !== token) {
          await this.tg.setCommands(token, COMMANDS.map(([command, , description]) => ({ command, description })));
          this.menuFor = token;
        }
        const ups = await this.tg.updates(token, this.offset, 50);
        this.lastError = null;
        for (const u of ups) {
          this.offset = u.update_id + 1;
          await this.handle(u);
        }
      } catch (e) {
        this.lastError = e.message;
        this.log.warn('telegram bot', e.code || '', e.message);
        await sleep(e.code === 'bad-token' || e.code === 'blocked' ? this.idleMs * 10 : this.idleMs);
      }
    }
  }

  /** One update from Telegram. Returns the reply sent, or null. */
  async handle(u) {
    const m = u && u.message;
    const c = this.cfg;
    if (!m || !m.chat || typeof m.text !== 'string' || !c) return null;
    if (String(m.chat.id) !== String(c.chatId)) { this.log.warn('telegram bot: ignored a message from another chat'); return null; }
    if (m.date && this.now() - m.date * 1000 > MAX_AGE_MS) return null;
    const cmd = parse(m.text, c.botUsername);
    let reply;
    try {
      if (!cmd) reply = `לא הבנתי 🙂\n\n${helpText()}`;
      else if (cmd === 'help') reply = helpText();
      else if (cmd === 'speed') reply = await this.handlers.speed((t) => this.say(t));
      else reply = await this.handlers[cmd]();
    } catch (e) {
      reply = `משהו השתבש: ${e.message}`;
    }
    if (reply) await this.say(reply);
    return reply || null;
  }

  async say(text) { await this.tg.send(this.cfg.token, this.cfg.chatId, String(text).slice(0, 4000)); }
}

module.exports = { Bot, COMMANDS, parse, helpText };
