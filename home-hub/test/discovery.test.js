'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { encodeQuery, encodeResponse, decode } = require('../lib/discovery/dns-packet');
const { assemble } = require('../lib/discovery/mdns');
const { parseResponse, buildQuery } = require('../lib/discovery/netbios');
const { parseDescription } = require('../lib/discovery/ssdp');
const { parseIeeeCsv, shortVendor } = require('../lib/oui');
const { normMac, isRandomMac, hostsInSubnet } = require('../lib/util');
const { extractTitle } = require('../lib/discovery/http');

test('DNS query encodes and decodes', () => {
  const p = decode(encodeQuery([{ name: '_airplay._tcp.local', type: 'PTR' }]));
  assert.strictEqual(p.questions[0].name, '_airplay._tcp.local');
  assert.strictEqual(p.questions[0].type, 12);
});

test('mDNS response is assembled into a device with services, TXT and hostname', () => {
  const pkt = encodeResponse([
    { type: 'PTR', name: '_airplay._tcp.local', data: 'Dana’s MacBook Air._airplay._tcp.local' },
    { type: 'SRV', name: 'Dana’s MacBook Air._airplay._tcp.local', data: { port: 7000, target: 'Danas-MacBook-Air.local' } },
    { type: 'TXT', name: 'Dana’s MacBook Air._airplay._tcp.local', data: ['model=Mac14,2', 'features=0x4A7FCA00'] },
    { type: 'A', name: 'Danas-MacBook-Air.local', data: '192.168.1.40' },
  ]);
  const recs = decode(pkt).records.map((rec) => ({ rec, from: '192.168.1.40' }));
  const map = assemble(recs);
  const d = map.get('192.168.1.40');
  assert.ok(d);
  assert.ok(d.hostnames.has('Danas-MacBook-Air'));
  assert.strictEqual(d.services['_airplay._tcp'][0].instance, 'Dana’s MacBook Air');
  assert.strictEqual(d.services['_airplay._tcp'][0].txt.model, 'Mac14,2');
  assert.strictEqual(d.services['_airplay._tcp'][0].port, 7000);
});

test('NetBIOS node status response parses computer name and MAC', () => {
  const head = Buffer.alloc(12); head.writeUInt16BE(0x8400, 2); head.writeUInt16BE(1, 6);
  const q = buildQuery(1).slice(12, 46); // encoded name
  const meta = Buffer.alloc(10); meta.writeUInt16BE(0x21, 0); meta.writeUInt16BE(1, 2);
  const entry = (name, suffix, group) => { const b = Buffer.alloc(18); b.write(name.padEnd(15), 0, 'latin1'); b[15] = suffix; b.writeUInt16BE(group ? 0x8400 : 0x0400, 16); return b; };
  const body = Buffer.concat([Buffer.from([3]), entry('DESKTOP-ABC123', 0, false), entry('WORKGROUP', 0, true), entry('DESKTOP-ABC123', 0x20, false), Buffer.from([0x3c, 0x52, 0x82, 0x11, 0x22, 0x33])]);
  meta.writeUInt16BE(body.length, 8);
  const r = parseResponse(Buffer.concat([head, q, meta, body]));
  assert.strictEqual(r.name, 'DESKTOP-ABC123');
  assert.strictEqual(r.workgroup, 'WORKGROUP');
  assert.strictEqual(r.fileServer, true);
  assert.strictEqual(r.mac, '3c:52:82:11:22:33');
});

test('UPnP description parses names and services', () => {
  const xml = `<root><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>[TV] Samsung Q60 Series (55)</friendlyName>
  <manufacturer>Samsung Electronics</manufacturer><modelName>QE55Q60B</modelName><serviceList><service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/rc</controlURL></service></serviceList></device></root>`;
  const d = parseDescription(xml);
  assert.strictEqual(d.friendlyName, '[TV] Samsung Q60 Series (55)');
  assert.strictEqual(d.modelName, 'QE55Q60B');
  assert.strictEqual(d.services[0].controlURL, '/rc');
});

test('IEEE OUI csv parsing and short names', () => {
  const csv = 'Registry,Assignment,Organization Name,Organization Address\nMA-L,BC5FF4,"Hangzhou Hikvision Digital Technology Co.,Ltd.",Hangzhou CN\nMA-L,3C5282,Hewlett Packard,US\n';
  const v = parseIeeeCsv(csv);
  assert.strictEqual(v.BC5FF4, 'Hangzhou Hikvision Digital Technology Co.,Ltd.');
  assert.strictEqual(shortVendor(v.BC5FF4), 'Hikvision');
  assert.strictEqual(shortVendor('Some Widget Company Co., Ltd.'), 'Some Widget Company');
});

test('MAC helpers', () => {
  assert.strictEqual(normMac('AA-BB-CC-1-2-3'.replace(/-(\w)(?=-|$)/g, '-0$1')), 'aa:bb:cc:01:02:03');
  assert.strictEqual(normMac('ff:ff:ff:ff:ff:ff'), null);
  assert.strictEqual(normMac('01:00:5e:00:00:fb'), null); // multicast
  assert.ok(isRandomMac('da:a1:19:00:00:01'));
  assert.ok(!isRandomMac('bc:5f:f4:00:00:01'));
  assert.strictEqual(hostsInSubnet('192.168.1.23', 24).length, 254);
});

test('HTML title extraction', () => {
  assert.strictEqual(extractTitle('<html><TITLE> HP LaserJet&nbsp;M15w &amp; co </TITLE>'), 'HP LaserJet&nbsp;M15w & co');
});
