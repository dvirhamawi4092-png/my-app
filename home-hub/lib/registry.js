'use strict';
// The list of known devices, kept across restarts (data/devices.json).
// A device is identified by its MAC address: when it gets a new IP it is the same device, never a duplicate.
// What the user set (name, type, room) always wins over what the scanner guessed.
const path = require('path');
const { JsonStore } = require('./store');
const { TYPES } = require('./types');

const DAY = 24 * 3600 * 1000;
const PRESENCE_TYPES = new Set(['phone', 'laptop']); // "arrived home / left" is logged for these
// Devices that sleep and stop answering while they stay at home (a tablet on a shelf): wait longer before calling them offline.
const MISS_LIMIT = { phone: 3, laptop: 3, tablet: 6 };
const STARTUP_QUIET_MS = 3 * 60 * 1000; // no arrive/leave events right after start-up: avoids noise

// Fields copied from each scan (everything the scanner learned), the rest is ours.
const SCAN_FIELDS = ['ip', 'mac', 'randomMac', 'network', 'isGateway', 'isSelf', 'rtt', 'seenVia', 'ports', 'mdns', 'ssdp', 'netbios', 'http',
  'rtsp', 'vendor', 'vendorShort', 'type', 'typeHe', 'icon', 'sub', 'model', 'confidence', 'reasons', 'name', 'nameSource', 'meshUnit', 'routerUplinkOf'];

class Registry {
  constructor(dataDir, { now = () => Date.now(), startedAt = Date.now() } = {}) {
    this.store = new JsonStore(path.join(dataDir, 'devices.json'), { version: 1, devices: {} });
    this.now = now;
    this.startedAt = startedAt;
  }

  get devices() { return this.store.data.devices; }

  /** The device as the UI should show it: user choices applied on top of the scanner's guess. */
  view(rec) {
    const type = (rec.user && rec.user.type) || rec.auto.type || 'unknown';
    const t = TYPES[type] || TYPES.unknown;
    return {
      id: rec.id,
      name: (rec.user && rec.user.name) || rec.auto.name || t.he,
      autoName: rec.auto.name,
      type, typeHe: t.he, icon: t.icon,
      room: (rec.user && rec.user.room) || null,
      named: !!(rec.user && rec.user.name),
      online: rec.online,
      firstSeen: rec.firstSeen, lastSeen: rec.lastSeen,
      ipHistory: rec.ipHistory || [],
      availability: rec.availability || [],
      ...Object.fromEntries(SCAN_FIELDS.filter((f) => !['name', 'type', 'typeHe', 'icon'].includes(f)).map((f) => [f, rec.auto[f]])),
      autoType: rec.auto.type,
    };
  }

  list() {
    return Object.values(this.devices).filter((r) => !r.forgotten).map((r) => this.view(r));
  }

  get(id) { const r = this.devices[id]; return r && !r.forgotten ? this.view(r) : null; }

  /** Find the record for a scanned device: by id (MAC), or an IP-only sighting of a device we know by MAC. */
  match(d) {
    if (this.devices[d.id]) return this.devices[d.id];
    if (d.id.startsWith('ip:')) {
      const recent = Object.values(this.devices).find((r) => r.auto.ip === d.ip && r.mac && this.now() - r.lastSeen < 30 * 60 * 1000);
      if (recent) return recent;
    }
    return null;
  }

  /**
   * Apply one scan. Returns the events it caused:
   *  { kind: 'first-scan' | 'joined' | 'arrived' | 'left' | 'ip-changed', deviceId, ... }
   */
  applyScan(scan) {
    const now = this.now();
    const events = [];
    const firstEver = Object.keys(this.devices).length === 0;
    const quiet = now - this.startedAt < STARTUP_QUIET_MS;
    const seen = new Set();

    for (const d of scan.devices) {
      let rec = this.match(d);
      if (rec && rec.forgotten) { delete this.devices[rec.id]; rec = null; } // forgotten devices come back as new
      if (!rec) {
        rec = { id: d.id, mac: d.mac, firstSeen: now, lastSeen: now, online: true, missed: 0, auto: {}, user: {}, ipHistory: [], availability: [] };
        this.devices[d.id] = rec;
        if (!firstEver) events.push({ kind: 'joined', deviceId: rec.id });
      } else {
        if (rec.auto.ip && d.ip !== rec.auto.ip) {
          rec.ipHistory = [...(rec.ipHistory || []), { ip: rec.auto.ip, until: now }].slice(-10);
          events.push({ kind: 'ip-changed', deviceId: rec.id, from: rec.auto.ip, to: d.ip, silent: true });
        }
        if (!rec.online && !quiet && PRESENCE_TYPES.has((rec.user && rec.user.type) || d.type)) events.push({ kind: 'arrived', deviceId: rec.id });
        rec.online = true;
        rec.missed = 0;
        rec.lastSeen = now;
      }
      // Keep earlier knowledge when this scan learned less (e.g. a phone that did not answer mDNS this time).
      const prev = rec.auto || {};
      rec.auto = Object.fromEntries(SCAN_FIELDS.map((f) => [f, d[f]]));
      if (prev.nameSource && prev.nameSource !== 'זיהוי' && d.nameSource === 'זיהוי') { rec.auto.name = prev.name; rec.auto.nameSource = prev.nameSource; }
      if (prev.confidence === 'high' && d.confidence !== 'high' && prev.type) {
        Object.assign(rec.auto, { type: prev.type, typeHe: prev.typeHe, icon: prev.icon, reasons: prev.reasons, model: d.model || prev.model, confidence: 'high' });
      }
      if (!d.mdns && prev.mdns) rec.auto.mdns = prev.mdns;
      if (!d.ssdp && prev.ssdp) rec.auto.ssdp = prev.ssdp;
      if (!d.netbios && prev.netbios) rec.auto.netbios = prev.netbios;
      seen.add(rec.id);
    }

    for (const rec of Object.values(this.devices)) {
      if (rec.forgotten) continue;
      const up = seen.has(rec.id);
      if (!up) {
        rec.missed = (rec.missed || 0) + 1;
        const type = (rec.user && rec.user.type) || rec.auto.type;
        // Phones sleep and skip answers; call them gone only after several misses.
        const limit = MISS_LIMIT[type] || 2;
        if (rec.online && rec.missed >= limit) {
          rec.online = false;
          if (!quiet && PRESENCE_TYPES.has(type)) events.push({ kind: 'left', deviceId: rec.id });
        }
      }
      rec.availability = [...(rec.availability || []), [now, up ? 1 : 0]].filter(([t]) => now - t < DAY);
    }

    if (firstEver) events.push({ kind: 'first-scan', count: scan.devices.length });
    this.store.save();
    return events;
  }

  /** User edits: name, type, room. Empty string clears back to automatic. */
  update(id, { name, type, room } = {}) {
    const rec = this.devices[id];
    if (!rec || rec.forgotten) return null;
    rec.user = rec.user || {};
    const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : undefined);
    if (name !== undefined) { const v = clean(name, 48); if (v) rec.user.name = v; else delete rec.user.name; }
    if (type !== undefined) { if (TYPES[type] && type !== rec.auto.type) rec.user.type = type; else delete rec.user.type; }
    if (room !== undefined) { const v = clean(room, 32); if (v) rec.user.room = v; else delete rec.user.room; }
    this.store.save();
    return this.view(rec);
  }

  /** Forget: hidden now, and if it shows up again it is treated as a new device. */
  forget(id) {
    const rec = this.devices[id];
    if (!rec) return false;
    rec.forgotten = true;
    this.store.save();
    return true;
  }

  /**
   * A device is talking to us right now (it opened the hub). Record that it is here, even if the last scan
   * missed it (phones asleep during the scan). mac comes from the ARP table, hint from the browser (User-Agent).
   */
  sighting({ ip, mac, randomMac = false, vendor = null, vendorShort = null, hint = {} }) {
    const now = this.now();
    const id = mac ? `mac:${mac}` : `ip:${ip}`;
    let rec = this.devices[id];
    if (rec && rec.forgotten) { delete this.devices[id]; rec = null; }
    if (!rec) {
      const type = hint.type || (randomMac ? 'phone' : 'unknown');
      const t = TYPES[type];
      const name = hint.label || (type === 'phone' && randomMac ? 'טלפון (כתובת פרטית)' : vendorShort ? `${t.he} ${vendorShort}` : t.he);
      rec = { id, mac, firstSeen: now, lastSeen: now, online: true, missed: 0, user: {}, ipHistory: [], availability: [[now, 1]],
        auto: { ip, mac, randomMac, vendor, vendorShort, type, typeHe: t.he, icon: t.icon, name, nameSource: 'הדפדפן של המכשיר', confidence: hint.type ? 'medium' : 'low',
          reasons: hint.type ? [`נפתח ממנו מרכז הבית, והדפדפן שלו מזדהה כ-${hint.label || t.he}`] : ['נפתח ממנו מרכז הבית'], ports: [], seenVia: ['browser'] } };
      this.devices[id] = rec;
    } else {
      if (rec.auto.ip && rec.auto.ip !== ip) rec.ipHistory = [...(rec.ipHistory || []), { ip: rec.auto.ip, until: now }].slice(-10);
      rec.auto.ip = ip;
      rec.online = true; rec.missed = 0; rec.lastSeen = now;
      if (rec.auto.type === 'unknown' && hint.type) {
        const t = TYPES[hint.type];
        Object.assign(rec.auto, { type: hint.type, typeHe: t.he, icon: t.icon, confidence: 'medium', reasons: [`הדפדפן שלו מזדהה כ-${hint.label || t.he}`, ...(rec.auto.reasons || [])] });
      }
    }
    // Another (older) record that still claims this IP no longer has it.
    for (const other of Object.values(this.devices)) if (other !== rec && other.auto.ip === ip && rec.mac) other.auto.ip = null;
    this.store.save();
    return this.view(rec);
  }

  byIp(ip) {
    const r = Object.values(this.devices).find((x) => !x.forgotten && x.auto.ip === ip);
    return r ? this.view(r) : null;
  }

  rooms() {
    return [...new Set(Object.values(this.devices).filter((r) => !r.forgotten && r.user && r.user.room).map((r) => r.user.room))].sort();
  }
}

module.exports = { Registry, PRESENCE_TYPES, STARTUP_QUIET_MS };
