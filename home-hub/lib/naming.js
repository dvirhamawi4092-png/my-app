'use strict';
// Pick a human name for a device. Never show names that are just numbers, IDs or JSON.
const { TYPES } = require('./types');

const GENERIC = /^(localhost|unknown|android|esp|device|host|client|default|router|gateway|internetgatewaydevice|wan(ip|ppp)?connection|lan|wlan|upnp|dlna|mediarenderer|mediaserver|basic|linux|ubuntu|raspberrypi|rootdevice|wireless broadband router|wireless router|home|homepage|login|index|web|web ?server|welcome|http server|device name|null|undefined)$/i;

function cleanName(raw) {
  if (raw == null) return null;
  let s = String(raw).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  s = s.replace(/\.local\.?$/i, '').replace(/^\[(tv|av|lg|mobile|monitor)\]\s*/i, '').trim();
  if (!s || s.length < 2) return null;
  if (/^[{[]/.test(s) || /[{}]/.test(s) && /"/.test(s)) return null; // JSON
  if (/^[\d\s.:_\-/]+$/.test(s)) return null; // only digits / punctuation / IP
  if (/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(s)) return null; // UUID
  if (/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(s)) return null; // MAC
  if (/^[0-9a-f]{10,}$/i.test(s.replace(/[-_:]/g, ''))) return null; // hex blob / serial
  if (/^(android|amazon|lgwebostv|esp|wlan|ip|host|dhcp|client|unknown|galaxy|mi|redmi)[-_]?[0-9a-f]{6,}$/i.test(s)) return null; // auto hostnames
  if (/^[a-z]{0,3}\d{6,}$/i.test(s)) return null;
  if ((s.match(/\d/g) || []).length > s.length * 0.6) return null;
  if (GENERIC.test(s)) return null;
  // Trailing serial numbers / IDs in brackets: "Samsung M2070 Series (SEC84251910C091)" -> "Samsung M2070 Series"
  s = s.replace(/\s*[([]\s*(?=[A-Za-z0-9:-]*\d)[A-Za-z0-9:-]{8,}\s*[)\]]$/, '').trim();
  if (s.length > 48) s = s.slice(0, 46) + '…';
  return s;
}

/** A bare model code ("S7") says nothing. Add the maker: "Deco S7" (TP-Link mesh models) or "TP-Link S7". */
function withMaker(name, dev) {
  if (!name || name.length > 6 || /\s/.test(name)) return name;
  if (/tp-?link/i.test(dev.vendor || '') && /^(X|XE|M|S|P|E|W|BE|HX|HC)\d{1,4}[A-Z]?$/i.test(name)) return `Deco ${name}`;
  return dev.vendorShort && !name.toLowerCase().includes(dev.vendorShort.toLowerCase()) ? `${dev.vendorShort} ${name}` : name;
}

/** Several devices with the same automatic name get a number: "טלפון (כתובת פרטית) 2". */
function dedupeNames(devices) {
  const groups = new Map();
  for (const d of devices) { const k = d.name; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d); }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.forEach((d, i) => { d.name = `${d.name} ${i + 1}`; });
  }
}

/** Hostnames like "Danas-MacBook-Air" read better as "Danas MacBook Air". */
function prettyHost(h) {
  // Android's default network name is "android-" + a random code: say what it is instead of showing the code.
  const raw = String(h || '').replace(/\.local\.?$/i, '').trim();
  if (/^android[-_ ]?[0-9a-z]{6,}$/i.test(raw) && /\d/.test(raw)) return 'מכשיר Android';
  const c = cleanName(h);
  if (!c) return null;
  if (/^[A-Za-z0-9-_]+$/.test(c) && /[-_]/.test(c) && !/^(DESKTOP|LAPTOP)-/i.test(c)) {
    // Drop trailing serial / MAC-like tokens: "shellyplug-s-C82B96" -> "shellyplug s"
    const parts = c.split(/[-_]/).filter(Boolean);
    while (parts.length > 1 && /^(?=.*\d)[0-9a-f]{6,}$/i.test(parts[parts.length - 1])) parts.pop();
    return parts.join(' ');
  }
  return c;
}

function autoName(dev, cls) {
  const s = (dev.mdns && dev.mdns.services) || {};
  const inst = (svc) => (s[svc] || []).map((x) => x.instance);
  const candidates = [];
  const push = (v, source) => { const c = cleanName(v); if (c) candidates.push({ name: c, source }); };

  for (const c of s['_googlecast._tcp'] || []) push(c.txt && c.txt.fn, 'Chromecast');
  for (const svc of ['_companion-link._tcp', '_device-info._tcp', '_airplay._tcp', '_sonos._tcp', '_spotify-connect._tcp', '_amzn-wplay._tcp', '_ipp._tcp', '_printer._tcp', '_pdl-datastream._tcp', '_hap._tcp', '_hue._tcp', '_smb._tcp', '_afpovertcp._tcp', '_workstation._tcp']) {
    for (const i of inst(svc)) push(String(i).replace(/\s*\[[0-9a-f:]{17}\]$/i, ''), 'Bonjour');
  }
  for (const i of inst('_raop._tcp')) push(String(i).replace(/^[0-9A-F]{12}@/i, ''), 'AirPlay');
  for (const d of (dev.ssdp && dev.ssdp.descriptions) || []) push(d.friendlyName, 'UPnP');
  for (const d of (dev.ssdp && dev.ssdp.descriptions) || []) push([d.manufacturer && !String(d.modelName || '').includes(d.manufacturer) ? d.manufacturer : '', d.modelName].join(' ').trim(), 'UPnP');
  if (dev.netbios) push(dev.netbios.name, 'NetBIOS');
  for (const h of (dev.mdns && dev.mdns.hostnames) || []) { const p = prettyHost(h); if (p) candidates.push({ name: p, source: 'mDNS' }); }
  for (const h of dev.http || []) if (h.title && !/login|log in|sign in|כניסה|index|welcome|redirect|loading|error|not found|unauthorized|forbidden/i.test(h.title)) push(h.title, 'דף ניהול');

  if (candidates.length) return { ...candidates[0], name: withMaker(candidates[0].name, dev) };
  const t = TYPES[cls.type] || TYPES.unknown;
  if (dev.isSelf) return { name: 'המחשב הזה', source: 'זיהוי' };
  if (dev.isGateway) return { name: dev.vendorShort ? `הנתב (${dev.vendorShort})` : 'הנתב', source: 'זיהוי' };
  if (cls.type === 'phone' && dev.randomMac && !dev.vendorShort) return { name: 'טלפון (כתובת פרטית)', source: 'זיהוי' };
  if (cls.type === 'unknown') return { name: dev.vendorShort ? `מכשיר ${dev.vendorShort}` : 'מכשיר לא מזוהה', source: 'זיהוי' };
  return { name: dev.vendorShort ? `${t.he} ${dev.vendorShort}` : t.he, source: 'זיהוי' };
}

module.exports = { autoName, cleanName, prettyHost, withMaker, dedupeNames };
