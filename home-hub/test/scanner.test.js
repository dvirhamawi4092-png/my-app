'use strict';
// Reconstruction of a real home: ISP router (Sagemcom) + TP-Link Deco mesh in router mode behind it.
// The computer is on both: cable to the ISP router, Wi-Fi to the Deco. Addresses are illustrative.
const test = require('node:test');
const assert = require('node:assert');
const { merge, macNear } = require('../lib/scanner');
const { evaluate } = require('../lib/rules');

const dev = (o) => ({ id: `mac:${o.mac}`, randomMac: false, isSelf: false, isGateway: false, rtt: 2, seenVia: ['ping'], ports: [], mdns: null, ssdp: null, netbios: null, http: [], ...o });
const VENDORS = {
  '34:57:60': 'Sagemcom Broadband SAS', '50:91:e3': 'TP-LINK TECHNOLOGIES CO.,LTD.', '8c:1d:96': 'Intel Corporate',
  'f4:7b:09': 'Samsung Electronics Co.,Ltd', '30:cd:a7': 'Samsung Electronics Co.,Ltd', 'c8:2b:96': 'Espressif Inc.', 'd8:1f:12': 'Tuya Smart Inc.',
};
const lookupVendors = async (macs) => new Map(macs.map((m) => [m, VENDORS[m.slice(0, 8)] || null]));
const IA = { range: '10.100.102.0/24', ip: '10.100.102.4', gateway: '10.100.102.1', hostname: 'DESKTOP-TEST', mac: '8c:1d:96:00:00:04' };
const IB = { range: '192.168.68.0/22', ip: '192.168.68.111', gateway: '192.168.68.1', hostname: 'DESKTOP-TEST', mac: '8c:1d:96:00:00:05' };

const results = () => [
  { info: IA, hop2: null, upnp: null, devices: [
    dev({ ip: '10.100.102.1', mac: '34:57:60:00:00:01', network: IA.range, isGateway: true, ports: [53, 80, 443], ssdp: { st: [], descriptions: [{ friendlyName: 'F@ST 5670', manufacturer: 'Sagemcom', modelName: 'F@ST 5670', deviceTypes: ['urn:schemas-upnp-org:device:InternetGatewayDevice:1'], services: [] }] } }),
    dev({ ip: '10.100.102.4', mac: IA.mac, network: IA.range, isSelf: true, selfHostname: 'DESKTOP-TEST', netbios: { name: 'DESKTOP-TEST' } }),
    dev({ ip: '10.100.102.2', mac: '50:91:e3:00:10:21', network: IA.range, ports: [80, 443] }),
  ] },
  { info: IB, hop2: null, upnp: null, devices: [
    dev({ ip: '192.168.68.1', mac: '50:91:e3:00:10:20', network: IB.range, isGateway: true, ports: [53, 80, 443], ssdp: { st: [], descriptions: [{ friendlyName: 'S7', manufacturer: 'TP-Link', modelName: 'S7', deviceTypes: ['urn:schemas-upnp-org:device:InternetGatewayDevice:1'], services: [] }] } }),
    dev({ ip: '192.168.68.111', mac: IB.mac, network: IB.range, isSelf: true }),
    dev({ ip: '192.168.68.100', mac: 'f4:7b:09:00:00:64', network: IB.range, ports: [8001, 8002, 9197], ssdp: { st: [], descriptions: [{ friendlyName: '[TV] 50" Neo QLED', manufacturer: 'Samsung Electronics', modelName: 'QE50QN90', deviceTypes: ['urn:schemas-upnp-org:device:MediaRenderer:1'], services: [] }] } }),
    dev({ ip: '192.168.68.101', mac: '30:cd:a7:00:00:65', network: IB.range }),
    dev({ ip: '192.168.68.102', mac: 'aa:00:00:00:00:66', randomMac: true, network: IB.range }),
    dev({ ip: '192.168.68.103', mac: 'ba:00:00:00:00:67', randomMac: true, network: IB.range }),
    dev({ ip: '192.168.68.106', mac: 'ca:00:00:00:00:6a', randomMac: true, network: IB.range }),
    dev({ ip: '192.168.68.104', mac: 'c8:2b:96:00:00:68', network: IB.range }),
    dev({ ip: '192.168.68.107', mac: '30:cd:a7:00:00:6b', network: IB.range, ports: [80, 515, 631, 9100], mdns: { hostnames: ['SEC30CDA700006B'], services: { '_ipp._tcp': [{ instance: 'Samsung M2070 Series (SEC84251910C091)', txt: {} }] } } }),
    dev({ ip: '192.168.68.108', mac: 'd8:1f:12:00:00:6c', network: IB.range }),
    dev({ ip: '192.168.68.249', mac: '50:91:e3:00:20:30', network: IB.range, ports: [80, 443] }),
    dev({ ip: '192.168.68.250', mac: '50:91:e3:00:30:40', network: IB.range, ports: [80, 443] }),
  ] },
];

test('macNear spots two ports of one router', () => {
  assert.ok(macNear('50:91:e3:00:10:20', '50:91:e3:00:10:21'));
  assert.ok(!macNear('50:91:e3:00:10:20', '50:91:e3:00:20:30'));
});

test('two networks: names, mesh units, uplink, double NAT, quiet to-do list', async () => {
  const r = await merge(results(), { lookupVendors });
  const by = (ip) => r.devices.find((d) => d.ip === ip);
  assert.strictEqual(r.devices.filter((d) => d.isSelf).length, 1, 'this computer once');
  assert.strictEqual(by('192.168.68.1').name, 'Deco S7');
  assert.strictEqual(by('192.168.68.1').type, 'router');
  for (const ip of ['192.168.68.249', '192.168.68.250']) {
    assert.strictEqual(by(ip).type, 'ap', ip);
    assert.match(by(ip).name, /^Deco S7 – יחידה נוספת/);
  }
  assert.strictEqual(by('10.100.102.2').type, 'router');
  assert.strictEqual(by('10.100.102.2').name, 'Deco S7 (החיבור לנתב הראשי)');
  assert.strictEqual(by('192.168.68.107').name, 'Samsung M2070 Series');
  const phones = r.devices.filter((d) => d.type === 'phone').map((d) => d.name);
  assert.strictEqual(new Set(phones).size, 4, `distinct phone names: ${phones}`);
  assert.strictEqual(by('192.168.68.101').name, 'טלפון Samsung');
  assert.strictEqual(by('192.168.68.100').type, 'tv');

  assert.ok(r.doubleNat && r.doubleNat.certain);
  assert.strictEqual(r.doubleNat.router, '192.168.68.1');
  assert.strictEqual(r.doubleNat.upstreamIp, '10.100.102.1');

  const items = evaluate({ devices: r.devices, doubleNat: r.doubleNat, network: r.networks[0], upnp: null });
  const ids = items.map((i) => i.id);
  assert.ok(ids.includes('double-nat:192.168.68.1'));
  assert.ok(!ids.some((id) => id.startsWith('identify:mac:aa')), 'no to-do item for each private-MAC phone');
  assert.ok(items.length <= 3, `quiet list, got: ${ids}`);
});

test('Deco in access-point mode: three units, one without a management page', async () => {
  const net = { range: '10.100.102.0/24', ip: '10.100.102.4', gateway: '10.100.102.1', hostname: 'DESKTOP-TEST', mac: '8c:1d:96:00:00:04' };
  const r = await merge([{ info: net, hop2: null, upnp: null, devices: [
    dev({ ip: '10.100.102.1', mac: '34:57:60:00:00:01', network: net.range, isGateway: true, ports: [53, 80, 443] }),
    dev({ ip: '10.100.102.4', mac: net.mac, network: net.range, isSelf: true }),
    dev({ ip: '10.100.102.2', mac: '50:91:e3:00:10:21', network: net.range, ports: [80, 443] }),
    dev({ ip: '10.100.102.5', mac: '50:91:e3:00:20:31', network: net.range, ports: [] }),
    dev({ ip: '10.100.102.6', mac: '50:91:e3:00:30:41', network: net.range, ports: [80, 443] }),
  ] }], { lookupVendors });
  for (const ip of ['10.100.102.2', '10.100.102.5', '10.100.102.6']) assert.strictEqual(r.devices.find((d) => d.ip === ip).type, 'ap', ip);
  assert.strictEqual(r.doubleNat, null);
});
