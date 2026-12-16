'use strict';
// The home map (data/map.json): rooms drawn by the user, where each device sits, and Wi-Fi measurements.
// Coordinates are in a fixed 100 x 70 space, so the map looks the same on a phone and on a computer.
const path = require('path');
const { JsonStore } = require('./store');

const W = 100;
const H = 70;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v)));
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

class FloorMap {
  constructor(dataDir) {
    this.store = new JsonStore(path.join(dataDir, 'map.json'), { version: 1, rooms: [], devices: {}, wifi: [] });
  }

  get data() { return this.store.data; }

  /** Replace rooms and device positions (the whole layout is sent at once). Throws on bad input. */
  setLayout({ rooms, devices }) {
    if (!Array.isArray(rooms) || rooms.length > 40) throw Object.assign(new Error('רשימת חדרים לא חוקית'), { status: 400 });
    const clean = [];
    for (const r of rooms) {
      if (!r || ![r.x, r.y, r.w, r.h].every(num)) throw Object.assign(new Error('חדר לא חוקי'), { status: 400 });
      const w = clamp(r.w, 4, W);
      const h = clamp(r.h, 4, H);
      clean.push({ id: text(r.id, 24) || `r${Date.now().toString(36)}${clean.length}`, name: text(r.name, 32) || 'חדר', x: clamp(r.x, 0, W - w), y: clamp(r.y, 0, H - h), w, h });
    }
    const pos = {};
    for (const [id, p] of Object.entries(devices || {}).slice(0, 500)) {
      if (!p || !num(p.x) || !num(p.y)) continue;
      pos[text(id, 64)] = { x: clamp(p.x, 0, W), y: clamp(p.y, 0, H) };
    }
    this.data.rooms = clean;
    this.data.devices = pos;
    this.store.save();
  }

  addWifi({ x, y, mbps, ms }) {
    if (![x, y, mbps].every(num)) throw Object.assign(new Error('מדידה לא חוקית'), { status: 400 });
    this.data.wifi.push({ x: clamp(x, 0, W), y: clamp(y, 0, H), mbps: clamp(mbps, 0, 10000), ms: num(ms) ? clamp(ms, 0, 10000) : null, t: Date.now() });
    this.data.wifi = this.data.wifi.slice(-200);
    this.store.save();
  }

  /** Remove one measurement, found by its time stamp. Returns true if it was there. */
  removeWifi(t) {
    const n = this.data.wifi.length;
    this.data.wifi = this.data.wifi.filter((p) => p.t !== t);
    if (this.data.wifi.length === n) return false;
    this.store.save();
    return true;
  }

  clearWifi() { this.data.wifi = []; this.store.save(); }

  /** Which room contains a point (smallest room wins, for a room drawn inside another). */
  roomAt(x, y) {
    const hits = this.data.rooms.filter((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    hits.sort((a, b) => a.w * a.h - b.w * b.h);
    return hits[0] || null;
  }

  forget(deviceId) { if (this.data.devices[deviceId]) { delete this.data.devices[deviceId]; this.store.save(); } }
}

module.exports = { FloorMap, W, H };
