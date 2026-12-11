'use strict';
// Minimal DNS / mDNS packet encoder & decoder (with name compression). No dependencies.

const TYPES = { A: 1, PTR: 12, TXT: 16, AAAA: 28, SRV: 33, NSEC: 47, ANY: 255 };
const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));

function encodeName(name) {
  const parts = name.replace(/\.$/, '').split('.');
  const bufs = [];
  for (const p of parts) {
    const b = Buffer.from(p, 'utf8');
    bufs.push(Buffer.from([b.length]), b);
  }
  bufs.push(Buffer.from([0]));
  return Buffer.concat(bufs);
}

/** questions: [{name, type, qu}] ; qu = ask for unicast response. */
function encodeQuery(questions, id = 0) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(id, 0);
  header.writeUInt16BE(0, 2);
  header.writeUInt16BE(questions.length, 4);
  const qs = questions.map((q) => {
    const tail = Buffer.alloc(4);
    tail.writeUInt16BE(typeof q.type === 'number' ? q.type : TYPES[q.type], 0);
    tail.writeUInt16BE((q.qu ? 0x8000 : 0) | 1, 2);
    return Buffer.concat([encodeName(q.name), tail]);
  });
  return Buffer.concat([header, ...qs]);
}

function readName(buf, offset) {
  const labels = [];
  let jumped = false;
  let end = offset;
  let guard = 0;
  while (guard++ < 128) {
    if (offset >= buf.length) throw new Error('name out of range');
    const len = buf[offset];
    if (len === 0) { offset += 1; if (!jumped) end = offset; break; }
    if ((len & 0xc0) === 0xc0) {
      const ptr = buf.readUInt16BE(offset) & 0x3fff;
      if (!jumped) end = offset + 2;
      jumped = true;
      offset = ptr;
      continue;
    }
    labels.push(buf.toString('utf8', offset + 1, offset + 1 + len));
    offset += 1 + len;
  }
  return { name: labels.join('.'), end };
}

function parseTxt(buf, start, len) {
  const out = {};
  const raw = [];
  let o = start;
  while (o < start + len) {
    const l = buf[o];
    const s = buf.toString('utf8', o + 1, o + 1 + l);
    o += 1 + l;
    if (!s) continue;
    raw.push(s);
    const eq = s.indexOf('=');
    if (eq === -1) out[s.toLowerCase()] = true;
    else out[s.slice(0, eq).toLowerCase()] = s.slice(eq + 1);
  }
  return { txt: out, raw };
}

function decode(buf) {
  const id = buf.readUInt16BE(0);
  const flags = buf.readUInt16BE(2);
  const counts = [4, 6, 8, 10].map((o) => buf.readUInt16BE(o));
  let o = 12;
  const questions = [];
  for (let i = 0; i < counts[0]; i++) {
    const n = readName(buf, o);
    o = n.end;
    questions.push({ name: n.name, type: buf.readUInt16BE(o) });
    o += 4;
  }
  const records = [];
  const total = counts[1] + counts[2] + counts[3];
  for (let i = 0; i < total; i++) {
    const n = readName(buf, o);
    o = n.end;
    const type = buf.readUInt16BE(o);
    const ttl = buf.readUInt32BE(o + 4);
    const rdlen = buf.readUInt16BE(o + 8);
    const rd = o + 10;
    const rec = { name: n.name, type: TYPE_NAMES[type] || type, ttl };
    try {
      if (type === TYPES.A) rec.data = [buf[rd], buf[rd + 1], buf[rd + 2], buf[rd + 3]].join('.');
      else if (type === TYPES.PTR) rec.data = readName(buf, rd).name;
      else if (type === TYPES.SRV) {
        rec.data = { priority: buf.readUInt16BE(rd), weight: buf.readUInt16BE(rd + 2), port: buf.readUInt16BE(rd + 4), target: readName(buf, rd + 6).name };
      } else if (type === TYPES.TXT) Object.assign(rec, parseTxt(buf, rd, rdlen), { data: undefined });
      else if (type === TYPES.AAAA) {
        const parts = [];
        for (let k = 0; k < 16; k += 2) parts.push(buf.readUInt16BE(rd + k).toString(16));
        rec.data = parts.join(':');
      }
    } catch (e) { rec.error = true; }
    records.push(rec);
    o = rd + rdlen;
  }
  return { id, flags, isResponse: (flags & 0x8000) !== 0, questions, records };
}

/** Build a response packet (used by tests to simulate devices). */
function encodeResponse(records) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x8400, 2);
  header.writeUInt16BE(records.length, 6);
  const parts = records.map((r) => {
    let rdata;
    if (r.type === 'A') rdata = Buffer.from(r.data.split('.').map(Number));
    else if (r.type === 'PTR') rdata = encodeName(r.data);
    else if (r.type === 'SRV') {
      const h = Buffer.alloc(6);
      h.writeUInt16BE(0, 0); h.writeUInt16BE(0, 2); h.writeUInt16BE(r.data.port, 4);
      rdata = Buffer.concat([h, encodeName(r.data.target)]);
    } else if (r.type === 'TXT') {
      rdata = Buffer.concat(r.data.map((s) => { const b = Buffer.from(s); return Buffer.concat([Buffer.from([b.length]), b]); }));
    }
    const meta = Buffer.alloc(10);
    meta.writeUInt16BE(TYPES[r.type], 0);
    meta.writeUInt16BE(1, 2);
    meta.writeUInt32BE(120, 4);
    meta.writeUInt16BE(rdata.length, 8);
    return Buffer.concat([encodeName(r.name), meta, rdata]);
  });
  return Buffer.concat([header, ...parts]);
}

module.exports = { TYPES, encodeQuery, encodeResponse, decode, readName };
