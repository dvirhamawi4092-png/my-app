'use strict';
// mDNS / Bonjour discovery: which services each device advertises, its name and TXT data.
const dgram = require('dgram');
const { encodeQuery, decode } = require('./dns-packet');

const MDNS_ADDR = '224.0.0.251';
const MDNS_PORT = 5353;

// Service types worth asking about directly (many devices don't answer the generic enumeration).
const COMMON_SERVICES = [
  '_device-info._tcp', '_airplay._tcp', '_raop._tcp', '_companion-link._tcp', '_homekit._tcp', '_hap._tcp',
  '_googlecast._tcp', '_googlezone._tcp', '_spotify-connect._tcp', '_sonos._tcp', '_amzn-wplay._tcp',
  '_androidtvremote2._tcp', '_adb._tcp', '_adb-tls-connect._tcp', '_ipp._tcp', '_ipps._tcp', '_printer._tcp',
  '_pdl-datastream._tcp', '_scanner._tcp', '_uscan._tcp', '_smb._tcp', '_afpovertcp._tcp', '_nfs._tcp',
  '_workstation._tcp', '_ssh._tcp', '_sftp-ssh._tcp', '_http._tcp', '_https._tcp', '_rfb._tcp',
  '_apple-mobdev2._tcp', '_sleep-proxy._udp', '_miio._udp', '_matter._tcp', '_matterc._udp', '_hue._tcp',
  '_esphomelib._tcp', '_shelly._tcp', '_nvstream._tcp', '_rtsp._tcp', '_onvif._tcp', '_dosvc._tcp',
  '_xbox._tcp', '_meshcop._udp', '_trel._udp', '_home-assistant._tcp', '_mqtt._tcp', '_viziocast._tcp',
  '_roku._tcp', '_ewelink._tcp', '_dyson_mqtt._tcp', '_eppc._tcp',
].map((s) => `${s}.local`);

function stripLocal(name) { return String(name || '').replace(/\.local\.?$/i, ''); }

/** Instance "Dana's iPhone._companion-link._tcp.local" -> { instance, service } */
function splitInstance(full) {
  const m = String(full).match(/^(.*?)\.(_[^.]+\._(?:tcp|udp))\.local$/i);
  return m ? { instance: m[1], service: m[2].toLowerCase() } : null;
}

/**
 * Discover mDNS services on the local network.
 * @returns {Promise<Map<string, {hostnames:Set, services:Object}>>} keyed by IPv4 address
 */
async function discover({ localIp, durationMs = 6000 } = {}) {
  const records = []; // { rec, from }
  const sockets = [];

  function onMessage(msg, rinfo) {
    let p;
    try { p = decode(msg); } catch (e) { return; }
    if (!p.isResponse) return;
    for (const rec of p.records) records.push({ rec, from: rinfo.address });
  }

  // 1) Query socket on an ephemeral port: devices answer us directly (legacy unicast, RFC 6762 §6.7).
  const q = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sockets.push(q);
  q.on('message', onMessage);
  q.on('error', () => {});
  await new Promise((res) => q.bind(0, res));
  try { if (localIp) q.setMulticastInterface(localIp); } catch (e) { /* ignore */ }
  try { q.setMulticastTTL(255); } catch (e) { /* ignore */ }

  // 2) Passive listener on 5353 (shared with Bonjour/Chrome) to also catch multicast answers.
  try {
    const l = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    l.on('message', onMessage);
    l.on('error', () => {});
    await new Promise((res, rej) => { l.once('error', rej); l.bind(MDNS_PORT, () => { l.removeListener('error', rej); res(); }); });
    try { l.addMembership(MDNS_ADDR, localIp); } catch (e) { try { l.addMembership(MDNS_ADDR); } catch (e2) { /* ignore */ } }
    sockets.push(l);
  } catch (e) { /* port busy or not allowed: unicast replies are enough */ }

  const send = (questions) => {
    // Keep packets small: chunks of 12 questions.
    for (let i = 0; i < questions.length; i += 12) {
      const pkt = encodeQuery(questions.slice(i, i + 12).map((name) => ({ name: name.name || name, type: name.type || 'PTR' })));
      q.send(pkt, MDNS_PORT, MDNS_ADDR, () => {});
    }
  };

  const asked = new Set();
  const ask = (names) => { const fresh = names.filter((n) => !asked.has(`${n.name || n}|${n.type || 'PTR'}`)); fresh.forEach((n) => asked.add(`${n.name || n}|${n.type || 'PTR'}`)); if (fresh.length) send(fresh); };

  ask(['_services._dns-sd._udp.local', ...COMMON_SERVICES]);
  const steps = Math.max(3, Math.floor(durationMs / 1000));
  for (let s = 0; s < steps; s++) {
    await new Promise((r) => setTimeout(r, 1000));
    // Follow up: newly learned service types, then instances missing SRV/TXT.
    const types = new Set();
    const instances = new Set();
    const haveSrv = new Set(records.filter((r) => r.rec.type === 'SRV').map((r) => r.rec.name.toLowerCase()));
    for (const { rec } of records) {
      if (rec.type !== 'PTR') continue;
      if (rec.name.toLowerCase() === '_services._dns-sd._udp.local') types.add(rec.data);
      else if (splitInstance(rec.data) && !haveSrv.has(rec.data.toLowerCase())) instances.add(rec.data);
    }
    ask([...types]);
    if (s >= 1) ask([...instances].flatMap((n) => [{ name: n, type: 'SRV' }, { name: n, type: 'TXT' }]));
    if (s === 1) send(['_services._dns-sd._udp.local', ...COMMON_SERVICES]); // repeat once (UDP can drop)
  }
  sockets.forEach((s) => { try { s.close(); } catch (e) { /* ignore */ } });
  return assemble(records);
}

/** Turn a flat list of records into per-IP device info. Exported for tests. */
function assemble(records) {
  const hostToIp = new Map();
  for (const { rec } of records) if (rec.type === 'A') hostToIp.set(rec.name.toLowerCase(), rec.data);
  const srv = new Map();
  const txt = new Map();
  const instFrom = new Map();
  for (const { rec, from } of records) {
    const key = rec.name.toLowerCase();
    if (rec.type === 'SRV') { srv.set(key, rec.data); instFrom.set(key, from); }
    if (rec.type === 'TXT' && splitInstance(rec.name)) { txt.set(key, rec.txt); if (!instFrom.has(key)) instFrom.set(key, from); }
    if (rec.type === 'PTR' && splitInstance(rec.data) && !instFrom.has(rec.data.toLowerCase())) instFrom.set(rec.data.toLowerCase(), from);
  }
  const devices = new Map();
  const get = (ip) => {
    if (!devices.has(ip)) devices.set(ip, { hostnames: new Set(), services: {} });
    return devices.get(ip);
  };
  // Hostnames: A records whose address is the device.
  for (const [host, ip] of hostToIp) if (ip && !ip.startsWith('169.254.')) get(ip).hostnames.add(stripLocal(host));

  // Every instance name we have seen (PTR targets, SRV and TXT owners).
  const names = new Set([...srv.keys(), ...txt.keys(), ...instFrom.keys()]);
  const display = new Map();
  for (const { rec } of records) {
    if (rec.type === 'PTR' && splitInstance(rec.data)) display.set(rec.data.toLowerCase(), rec.data);
    if ((rec.type === 'SRV' || rec.type === 'TXT') && splitInstance(rec.name)) display.set(rec.name.toLowerCase(), rec.name);
  }
  for (const key of names) {
    const parts = splitInstance(display.get(key) || key);
    if (!parts) continue;
    const s = srv.get(key);
    const target = s && s.target ? s.target.toLowerCase() : null;
    const ip = (target && hostToIp.get(target)) || instFrom.get(key);
    if (!ip) continue;
    const d = get(ip);
    if (target) d.hostnames.add(stripLocal(s.target));
    (d.services[parts.service] = d.services[parts.service] || []).push({
      instance: parts.instance,
      port: s ? s.port : null,
      txt: txt.get(key) || {},
    });
  }
  return devices;
}

module.exports = { discover, assemble, splitInstance, COMMON_SERVICES };
