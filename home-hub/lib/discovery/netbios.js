'use strict';
// NetBIOS node-status query (UDP 137): Windows computer names, workgroups, NAS names.
const dgram = require('dgram');

function buildQuery(id) {
  const b = Buffer.alloc(50);
  b.writeUInt16BE(id, 0);
  b.writeUInt16BE(0x0000, 2);
  b.writeUInt16BE(1, 4);
  b[12] = 0x20;
  const name = Buffer.alloc(16, 0);
  name[0] = 0x2a; // '*'
  for (let i = 0; i < 16; i++) {
    b[13 + i * 2] = 0x41 + (name[i] >> 4);
    b[14 + i * 2] = 0x41 + (name[i] & 0x0f);
  }
  b[45] = 0;
  b.writeUInt16BE(0x0021, 46); // NBSTAT
  b.writeUInt16BE(0x0001, 48);
  return b;
}

/** Parse a node-status response. Exported for tests. */
function parseResponse(buf) {
  let o = 12;
  // Skip answer name (usually 34 bytes, but walk labels to be safe).
  while (o < buf.length && buf[o] !== 0) { if ((buf[o] & 0xc0) === 0xc0) { o += 1; break; } o += buf[o] + 1; }
  o += 1;
  o += 10; // type, class, ttl, rdlength
  if (o >= buf.length) return null;
  const count = buf[o++];
  const names = [];
  for (let i = 0; i < count && o + 18 <= buf.length; i++) {
    const name = buf.toString('latin1', o, o + 15).replace(/[\s\0]+$/, '');
    const suffix = buf[o + 15];
    const flags = buf.readUInt16BE(o + 16);
    names.push({ name, suffix, group: (flags & 0x8000) !== 0 });
    o += 18;
  }
  let mac = null;
  if (o + 6 <= buf.length) mac = [...buf.slice(o, o + 6)].map((x) => x.toString(16).padStart(2, '0')).join(':');
  const computer = names.find((n) => !n.group && n.suffix === 0x00 && !/^__MSBROWSE__/.test(n.name));
  const workgroup = names.find((n) => n.group && n.suffix === 0x00);
  const fileServer = names.some((n) => n.suffix === 0x20);
  return { name: computer ? computer.name : null, workgroup: workgroup ? workgroup.name : null, fileServer, mac, names };
}

async function query(ips, { timeoutMs = 2500 } = {}) {
  const out = new Map();
  if (!ips.length) return out;
  const sock = dgram.createSocket('udp4');
  sock.on('error', () => {});
  sock.on('message', (msg, rinfo) => {
    try { const r = parseResponse(msg); if (r && r.name) out.set(rinfo.address, r); } catch (e) { /* ignore */ }
  });
  await new Promise((res) => sock.bind(0, res));
  let id = 1;
  for (const ip of ips) {
    sock.send(buildQuery(id++ & 0xffff), 137, ip, () => {});
    await new Promise((r) => setImmediate(r));
  }
  await new Promise((r) => setTimeout(r, timeoutMs));
  try { sock.close(); } catch (e) { /* ignore */ }
  return out;
}

module.exports = { query, parseResponse, buildQuery };
