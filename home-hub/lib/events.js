'use strict';
// Event log (data/events.json): new devices, arrivals and departures, internet down/up, speed tests.
const path = require('path');
const { JsonStore } = require('./store');

const MAX = 3000;

class EventLog {
  constructor(dataDir, { now = () => Date.now() } = {}) {
    this.store = new JsonStore(path.join(dataDir, 'events.json'), { version: 1, events: [] });
    this.now = now;
    this.seq = this.store.data.events.reduce((m, e) => Math.max(m, e.seq || 0), 0);
  }

  /** e: { kind, text, deviceId?, level?: 'info'|'good'|'warn'|'bad' } */
  add(e) {
    const ev = { seq: ++this.seq, t: this.now(), level: 'info', ...e };
    this.store.data.events.push(ev);
    if (this.store.data.events.length > MAX) this.store.data.events.splice(0, this.store.data.events.length - MAX);
    this.store.save();
    return ev;
  }

  recent(limit = 50, filter = null) {
    const all = this.store.data.events;
    const out = [];
    for (let i = all.length - 1; i >= 0 && out.length < limit; i--) if (!filter || filter(all[i])) out.push(all[i]);
    return out;
  }
}

/** Turn registry events into Hebrew log lines. */
function describe(ev, dev) {
  const name = dev ? dev.name : 'מכשיר';
  switch (ev.kind) {
    case 'first-scan': return { text: `הסריקה הראשונה מצאה ${ev.count} מכשירים ברשת`, level: 'info' };
    case 'joined': return { text: `מכשיר חדש הצטרף לרשת: ${name}${dev && dev.vendorShort ? ` (${dev.vendorShort})` : ''}`, level: 'warn' };
    case 'arrived': return { text: `${name} הגיע הביתה`, level: 'good' };
    case 'left': return { text: `${name} יצא מהבית`, level: 'info' };
    default: return null;
  }
}

module.exports = { EventLog, describe };
