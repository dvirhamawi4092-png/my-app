'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { classify } = require('../lib/classify');
const { autoName, cleanName } = require('../lib/naming');

const base = (o) => ({ ip: '192.168.1.50', mac: 'bc:5f:f4:00:00:01', ports: [], mdns: null, ssdp: null, netbios: null, http: [], vendor: null, vendorShort: null, randomMac: false, ...o });
const svc = (type, instance, txt = {}, port = null) => ({ hostnames: [], services: { [type]: [{ instance, txt, port }] } });
const both = (d) => { const c = classify(d); return { ...c, name: autoName(d, c).name }; };

test('Mac that advertises AirPlay is a laptop, not a speaker', () => {
  const m = svc('_airplay._tcp', 'Dana’s MacBook Air', { model: 'Mac14,2' });
  m.services['_raop._tcp'] = [{ instance: 'A1B2C3D4E5F6@Dana’s MacBook Air', txt: { am: 'Mac14,2' } }];
  m.hostnames = ['Danas-MacBook-Air'];
  const r = both(base({ mdns: m, vendor: 'Apple, Inc.', vendorShort: 'Apple' }));
  assert.strictEqual(r.type, 'laptop');
  assert.strictEqual(r.name, 'Dana’s MacBook Air');
});

test('Mac mini (desktop model id) is a computer', () => {
  assert.strictEqual(classify(base({ mdns: svc('_airplay._tcp', 'Office', { model: 'Mac14,3' }) })).type, 'computer');
});

test('iPhone with randomized MAC and companion-link name', () => {
  const m = svc('_companion-link._tcp', 'iPhone של דנה', { rpmd: 'iPhone15,3' });
  const r = both(base({ mac: 'da:a1:19:00:00:01', randomMac: true, ports: [62078], mdns: m }));
  assert.strictEqual(r.type, 'phone');
  assert.strictEqual(r.name, 'iPhone של דנה');
});

test('Apple TV is a streamer, HomePod a speaker', () => {
  assert.strictEqual(classify(base({ mdns: svc('_airplay._tcp', 'Living Room', { model: 'AppleTV11,1' }) })).type, 'streamer');
  assert.strictEqual(classify(base({ mdns: svc('_airplay._tcp', 'Kitchen', { model: 'AudioAccessory5,1' }) })).type, 'speaker');
});

test('Chromecast variants', () => {
  const cc = (md, fn) => both(base({ mdns: svc('_googlecast._tcp', `Chromecast-${'a'.repeat(32)}`, { md, fn, id: 'a'.repeat(32) }), ports: [8008, 8009] }));
  assert.deepStrictEqual([cc('Chromecast', 'סלון').type, cc('Chromecast', 'סלון').name], ['streamer', 'סלון']);
  assert.strictEqual(cc('Google Nest Mini', 'Kitchen speaker').type, 'speaker');
  assert.strictEqual(cc('BRAVIA 4K VH2', 'Sony TV').type, 'tv');
});

test('Printer by IPP service and port 9100', () => {
  const r = both(base({ ports: [80, 631, 9100], mdns: svc('_ipp._tcp', 'HP LaserJet M110w (A1B2C3)'), vendor: 'HP Inc.', vendorShort: 'HP' }));
  assert.strictEqual(r.type, 'printer');
  assert.strictEqual(r.name, 'HP LaserJet M110w (A1B2C3)');
});

test('Hikvision camera with RTSP', () => {
  const r = both(base({ ports: [80, 554, 8000], vendor: 'Hangzhou Hikvision Digital Technology Co.,Ltd.', vendorShort: 'Hikvision' }));
  assert.strictEqual(r.type, 'camera');
  assert.strictEqual(r.name, 'מצלמה Hikvision');
});

test('Windows laptop and desktop by NetBIOS', () => {
  assert.strictEqual(classify(base({ ports: [135, 139, 445], netbios: { name: 'LAPTOP-7Q2K9P' }, vendor: 'Intel Corporate' })).type, 'laptop');
  assert.strictEqual(classify(base({ ports: [139, 445, 3389], netbios: { name: 'DESKTOP-2S6MTDT' }, vendor: 'Micro-Star INTL CO., LTD.' })).type, 'computer');
});

test('Samsung TV via UPnP', () => {
  const ssdp = { st: [], descriptions: [{ friendlyName: '[TV] Samsung Q60 Series (55)', manufacturer: 'Samsung Electronics', modelName: 'QE55Q60B', deviceTypes: ['urn:schemas-upnp-org:device:MediaRenderer:1'], services: [] }] };
  const r = both(base({ ports: [8001, 8002, 9197], ssdp, vendor: 'Samsung Electronics Co.,Ltd', vendorShort: 'Samsung' }));
  assert.strictEqual(r.type, 'tv');
  assert.strictEqual(r.name, 'Samsung Q60 Series (55)');
});

test('Gateway is the router; unknown random MAC is a phone', () => {
  assert.strictEqual(classify(base({ isGateway: true, ports: [53, 80, 443], vendor: 'Sagemcom Broadband SAS' })).type, 'router');
  const r = both(base({ mac: 'aa:bb:cc:00:00:01', randomMac: true }));
  assert.strictEqual(r.type, 'phone');
  assert.strictEqual(r.name, 'טלפון (כתובת פרטית)');
});

test('Console, vacuum, smart plug, NAS', () => {
  assert.strictEqual(classify(base({ vendor: 'Sony Interactive Entertainment Inc.' })).type, 'console');
  assert.strictEqual(classify(base({ mdns: { hostnames: ['roborock-vacuum-a15_miio123'], services: {} }, vendor: 'Beijing Roborock Technology Co., Ltd.' })).type, 'vacuum');
  assert.strictEqual(classify(base({ vendor: 'Espressif Inc.', mdns: { hostnames: ['shellyplug-s-ABC123'], services: {} } })).type, 'smart');
  assert.strictEqual(classify(base({ vendor: 'Synology Incorporated', ports: [80, 139, 445, 5000, 5001] })).type, 'nas');
});

test('Names that are numbers, IDs or JSON are rejected', () => {
  for (const bad of ['12345', '192.168.1.5', '{"a":1}', 'a1b2c3d4e5f6a7b8', '3f2a1b4c-1d2e-4f5a-9b8c-7d6e5f4a3b2c', 'android-3f2a9c8b1d4e', 'aa:bb:cc:dd:ee:ff', 'localhost', ' ']) {
    assert.strictEqual(cleanName(bad), null, bad);
  }
  assert.strictEqual(cleanName('Living Room TV'), 'Living Room TV');
  assert.strictEqual(cleanName('[TV] Samsung 7 Series'), 'Samsung 7 Series');
});

test('Silent Samsung device is a phone/tablet, Samsung with TV ports stays a TV', () => {
  const r = both(base({ vendor: 'Samsung Electronics Co.,Ltd', vendorShort: 'Samsung' }));
  assert.strictEqual(r.type, 'phone');
  assert.strictEqual(r.name, 'טלפון Samsung');
  assert.strictEqual(classify(base({ vendor: 'Samsung Electronics Co.,Ltd', ports: [8001, 8002] })).type, 'tv');
});

test('Deco in access-point mode (address from the ISP router) is an access point; Tapo camera is not', () => {
  const r = both(base({ vendor: 'TP-LINK TECHNOLOGIES CO.,LTD.', vendorShort: 'TP-Link', gatewayVendor: 'Sagemcom Broadband SAS', ports: [80, 443] }));
  assert.strictEqual(r.type, 'ap');
  assert.strictEqual(r.name, 'נקודת גישה TP-Link');
  assert.strictEqual(classify(base({ vendor: 'TP-LINK TECHNOLOGIES CO.,LTD.', ports: [443, 554, 2020] })).type, 'camera');
});

test('a Garmin watch is a smart watch, not a phone or an unknown device', () => {
  const { classify } = require('../lib/classify');
  const r = classify({ ip: '10.0.0.30', mac: 'c8:3e:99:00:00:01', vendor: 'Garmin International', ports: [] }, {});
  assert.strictEqual(r.type, 'watch');
});

test('Android\'s random network name becomes "מכשיר Android"', () => {
  const { prettyHost } = require('../lib/naming');
  assert.strictEqual(prettyHost('android-1x0ad42a'), 'מכשיר Android');
  assert.strictEqual(prettyHost('android-3f9c2b7a1d4e5f60'), 'מכשיר Android');
  assert.notStrictEqual(prettyHost('Android_TV'), 'מכשיר Android');
});
