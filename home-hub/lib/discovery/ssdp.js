'use strict';
// SSDP / UPnP discovery: TVs, media renderers, routers (IGD), NAS, printers...
const dgram = require('dgram');
const { fetchText } = require('./http');
const { decodeEntities } = require('../util');

function parseHeaders(text) {
  const out = {};
  for (const line of text.split(/\r?\n/).slice(1)) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return out;
}

function tag(xml, name) {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i'));
  return m ? decodeEntities(m[1]).trim() : null;
}

/** Parse a UPnP device description XML. Exported for tests. */
function parseDescription(xml) {
  const desc = {
    friendlyName: tag(xml, 'friendlyName'),
    manufacturer: tag(xml, 'manufacturer'),
    modelName: tag(xml, 'modelName'),
    modelNumber: tag(xml, 'modelNumber'),
    modelDescription: tag(xml, 'modelDescription'),
    deviceType: tag(xml, 'deviceType'),
    serialNumber: tag(xml, 'serialNumber'),
    presentationURL: tag(xml, 'presentationURL'),
    deviceTypes: [...xml.matchAll(/<deviceType>([^<]+)<\/deviceType>/gi)].map((m) => m[1].trim()),
    services: [],
  };
  for (const m of xml.matchAll(/<service>([\s\S]*?)<\/service>/gi)) {
    desc.services.push({ serviceType: tag(m[1], 'serviceType'), controlURL: tag(m[1], 'controlURL') });
  }
  return desc;
}

async function discover({ localIp, durationMs = 4000 } = {}) {
  const found = new Map(); // ip -> { server, locations:Set, st:Set, usn:Set }
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('error', () => {});
  sock.on('message', (msg, rinfo) => {
    const text = msg.toString('utf8');
    if (!/^HTTP\/1\.\d 200|^NOTIFY/i.test(text)) return;
    const h = parseHeaders(text);
    if (!found.has(rinfo.address)) found.set(rinfo.address, { server: null, locations: new Set(), st: new Set(), usn: new Set() });
    const d = found.get(rinfo.address);
    if (h.server) d.server = h.server;
    if (h.location) d.locations.add(h.location);
    if (h.st || h.nt) d.st.add(h.st || h.nt);
    if (h.usn) d.usn.add(h.usn);
  });
  await new Promise((res) => sock.bind(0, res));
  try { if (localIp) sock.setMulticastInterface(localIp); } catch (e) { /* ignore */ }
  const search = (st) => Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`);
  const targets = ['ssdp:all', 'upnp:rootdevice', 'urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:dial-multiscreen-org:service:dial:1'];
  for (let round = 0; round < 2; round++) {
    for (const st of targets) sock.send(search(st), 1900, '239.255.255.250', () => {});
    await new Promise((r) => setTimeout(r, durationMs / 2));
  }
  try { sock.close(); } catch (e) { /* ignore */ }

  // Fetch each device's description (only from the device itself, on the local network).
  const result = new Map();
  await Promise.all([...found.entries()].map(async ([ip, d]) => {
    const entry = { server: d.server, st: [...d.st], descriptions: [] };
    const locs = [...d.locations].filter((l) => { try { return new URL(l).hostname === ip; } catch (e) { return false; } }).slice(0, 4);
    for (const loc of locs) {
      const r = await fetchText(loc, { timeout: 3000 });
      if (r.ok && r.body && /<root|<device/i.test(r.body)) entry.descriptions.push({ location: loc, ...parseDescription(r.body) });
    }
    result.set(ip, entry);
  }));
  return result;
}

module.exports = { discover, parseDescription, parseHeaders };
