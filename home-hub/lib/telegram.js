'use strict';
// Telegram notifications: a bot the user creates (with @BotFather) sends messages to the user's own Telegram.
// Talks only to api.telegram.org. The token is a secret: it is stored in data/settings.json on this computer,
// never sent back to the browser and never written to the log.
const https = require('https');
const http = require('http');

const TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/;

class TelegramError extends Error {
  constructor(msg, code) { super(msg); this.code = code; }
}

function call(base, token, method, body, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${base}/bot${token}/${method}`);
    const data = Buffer.from(JSON.stringify(body || {}));
    const lib = url.protocol === 'http:' ? http : https;
    const req = lib.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length }, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { /* not json */ }
        if (j && j.ok) return resolve(j.result);
        const code = (j && j.error_code) || res.statusCode;
        // Never include the URL in errors: it contains the token.
        if (code === 401 || code === 404) return reject(new TelegramError('הטוקן לא נכון. העתק אותו שוב מההודעה של BotFather.', 'bad-token'));
        if (code === 403) return reject(new TelegramError('הבוט נחסם בטלגרם. פתח את הבוט בטלגרם, לחץ "בטל חסימה" ו-Start.', 'blocked'));
        if (code === 400 && j && /chat not found/i.test(j.description || '')) return reject(new TelegramError('הצ\'אט לא נמצא. פתח את הבוט בטלגרם ולחץ Start.', 'no-chat'));
        reject(new TelegramError(`טלגרם החזיר שגיאה ${code}`, 'api'));
      });
    });
    req.on('timeout', () => req.destroy(new TelegramError('אין תשובה מטלגרם', 'net')));
    req.on('error', (e) => reject(e instanceof TelegramError ? e : new TelegramError('אין חיבור לטלגרם (אולי אין אינטרנט כרגע)', 'net')));
    req.end(data);
  });
}

function client({ base = 'https://api.telegram.org' } = {}) {
  return {
    async getMe(token) {
      if (!TOKEN_RE.test(token || '')) throw new TelegramError('זה לא נראה כמו טוקן של בוט. הוא נראה בערך כך: 1234567890:AAH…', 'bad-token');
      const me = await call(base, token, 'getMe');
      return { name: me.first_name, username: me.username };
    },
    /** The most recent private chat that wrote to the bot (the user after pressing Start). */
    async findChat(token) {
      const ups = await call(base, token, 'getUpdates', { timeout: 0, allowed_updates: ['message'] });
      for (let i = ups.length - 1; i >= 0; i--) {
        const m = ups[i].message;
        if (m && m.chat && m.chat.type === 'private') return { chatId: m.chat.id, name: [m.chat.first_name, m.chat.last_name].filter(Boolean).join(' ') || m.chat.username || 'אתה' };
      }
      return null;
    },
    /** New messages sent to the bot (long polling: waits up to timeoutSec for one). */
    async updates(token, offset, timeoutSec = 50) {
      return call(base, token, 'getUpdates', { offset, timeout: timeoutSec, allowed_updates: ['message'] }, (timeoutSec + 15) * 1000);
    },
    async setCommands(token, commands) {
      await call(base, token, 'setMyCommands', { commands });
    },
    async send(token, chatId, text) {
      await call(base, token, 'sendMessage', { chat_id: chatId, text, disable_web_page_preview: true });
    },
  };
}

module.exports = { client, TelegramError, TOKEN_RE };
