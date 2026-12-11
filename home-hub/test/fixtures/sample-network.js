'use strict';
// A made-up home network (no real addresses) used to develop and test the UI without a real scan.
const { classify } = require('../../lib/classify');
const { autoName } = require('../../lib/naming');
const { shortVendor } = require('../../lib/oui');
const { isRandomMac } = require('../../lib/util');

const s = (type, instance, txt = {}, port = null) => ({ [type]: [{ instance, txt, port }] });
const raw = [
  { ip: '192.168.1.1', mac: '00:1e:80:aa:00:01', isGateway: true, vendor: 'Sagemcom Broadband SAS', ports: [23, 53, 80, 443, 1900].filter((p) => p !== 1900), http: [{ port: 80, url: 'http://192.168.1.1/', title: 'Be Router', status: 200 }],
    ssdp: { st: ['urn:schemas-upnp-org:device:InternetGatewayDevice:1'], descriptions: [{ friendlyName: 'InternetGatewayDevice', manufacturer: 'Sagemcom', modelName: 'F@st 5670', deviceTypes: ['urn:schemas-upnp-org:device:InternetGatewayDevice:1'], services: [] }] } },
  { ip: '192.168.1.10', mac: '3c:7c:3f:00:00:10', isSelf: true, selfHostname: 'DESKTOP-DEMO', vendor: 'ASUSTek COMPUTER INC.', ports: [], netbios: { name: 'DESKTOP-DEMO' } },
  { ip: '192.168.1.20', mac: 'f0:18:98:00:00:20', vendor: 'Apple, Inc.', ports: [5000, 7000], mdns: { hostnames: ['Danas-MacBook-Air'], services: { ...s('_airplay._tcp', 'MacBook Air של דנה', { model: 'Mac14,2' }, 7000), ...s('_companion-link._tcp', 'MacBook Air של דנה', { rpmd: 'Mac14,2' }) } } },
  { ip: '192.168.1.21', mac: 'da:a1:19:00:00:21', ports: [62078], mdns: { hostnames: ['iPhone'], services: s('_companion-link._tcp', 'iPhone של דנה', { rpmd: 'iPhone15,3' }) } },
  { ip: '192.168.1.22', mac: '7a:11:22:00:00:22', ports: [] },
  { ip: '192.168.1.30', mac: 'a4:77:33:00:00:30', vendor: 'Google, Inc.', ports: [8008, 8009], mdns: { hostnames: [], services: s('_googlecast._tcp', 'Chromecast-HD-0f1e2d3c', { md: 'Chromecast HD', fn: 'סלון' }) } },
  { ip: '192.168.1.31', mac: '8c:79:f5:00:00:31', vendor: 'Samsung Electronics Co.,Ltd', ports: [8001, 8002, 9197],
    ssdp: { st: ['urn:dial-multiscreen-org:service:dial:1'], descriptions: [{ friendlyName: '[TV] Samsung Q60 Series (55)', manufacturer: 'Samsung Electronics', modelName: 'QE55Q60B', deviceTypes: ['urn:schemas-upnp-org:device:MediaRenderer:1'], services: [] }] } },
  { ip: '192.168.1.32', mac: '48:b0:2d:00:00:32', vendor: 'NVIDIA', ports: [5555, 6466, 6467, 8008, 8009], mdns: { hostnames: [], services: s('_googlecast._tcp', 'SHIELD-abc', { md: 'SHIELD Android TV', fn: 'שילד חדר שינה' }) } },
  { ip: '192.168.1.40', mac: 'bc:5f:f4:00:00:40', vendor: 'Hangzhou Hikvision Digital Technology Co.,Ltd.', ports: [80, 554, 8000], http: [{ port: 80, url: 'http://192.168.1.40/', title: null, realm: 'DS-2CD1043G0-I', status: 401 }], rtsp: { state: 'open', path: '/Streaming/Channels/101' } },
  { ip: '192.168.1.41', mac: '5c:e9:31:00:00:41', vendor: 'TP-LINK TECHNOLOGIES CO.,LTD.', ports: [554, 2020, 443], rtsp: { state: 'auth' } },
  { ip: '192.168.1.50', mac: '3c:2a:f4:00:00:50', vendor: 'Brother Industries, LTD.', ports: [80, 443, 515, 631, 9100], mdns: { hostnames: ['BRN3C2AF4000050'], services: s('_ipp._tcp', 'Brother HL-L2350DW series') }, http: [{ port: 80, url: 'http://192.168.1.50/', title: 'Brother HL-L2350DW series', status: 200 }] },
  { ip: '192.168.1.60', mac: '00:11:32:00:00:60', vendor: 'Synology Incorporated', ports: [80, 139, 443, 445, 5000, 5001], netbios: { name: 'HOMENAS' }, http: [{ port: 5000, url: 'http://192.168.1.60:5000/', title: 'HomeNAS - Synology DiskStation', status: 200 }] },
  { ip: '192.168.1.70', mac: '48:a6:b8:00:00:70', vendor: 'Sonos, Inc.', ports: [1400], mdns: { hostnames: [], services: s('_sonos._tcp', 'מטבח') } },
  { ip: '192.168.1.80', mac: '00:d9:d1:00:00:80', vendor: 'Sony Interactive Entertainment Inc.', ports: [] },
  { ip: '192.168.1.90', mac: 'b0:4a:39:00:00:90', vendor: 'Beijing Roborock Technology Co., Ltd.', ports: [], mdns: { hostnames: ['roborock-vacuum-a15'], services: {} } },
  { ip: '192.168.1.91', mac: 'c8:2b:96:00:00:91', vendor: 'Espressif Inc.', ports: [80], mdns: { hostnames: ['shellyplug-s-C82B96'], services: s('_shelly._tcp', 'shellyplug-s-C82B96') } },
  { ip: '192.168.1.92', mac: '68:57:2d:00:00:92', vendor: 'Tuya Smart Inc.', ports: [6668] },
  { ip: '192.168.1.95', mac: '00:0c:43:00:00:95', vendor: 'Ralink Technology, Corp.', ports: [] },
  { ip: '192.168.1.100', mac: '9c:b6:d0:00:01:00', vendor: 'Rivet Networks', ports: [139, 445], netbios: { name: 'LAPTOP-YOSSI' } },
];

function sampleScan() {
  const devices = raw.map((r) => {
    const d = { id: `mac:${r.mac}`, rtt: 3, seenVia: ['ping', 'arp'], mdns: null, ssdp: null, netbios: null, http: [], ...r };
    d.randomMac = isRandomMac(d.mac);
    d.vendorShort = shortVendor(d.vendor);
    const c = classify(d);
    const n = autoName(d, c);
    Object.assign(d, { type: c.type, typeHe: c.typeHe, icon: c.icon, sub: c.sub, model: c.model, confidence: c.confidence, reasons: c.reasons, name: n.name, nameSource: n.source });
    return d;
  });
  return {
    scannedAt: new Date().toISOString(), durationMs: 48000, usedPing: true, ouiSource: 'ieee',
    network: { ip: '192.168.1.10', gateway: '192.168.1.1', range: '192.168.1.0/24', hostname: 'DESKTOP-DEMO' },
    upnp: { externalIp: '100.72.13.5', mappings: [
      { external: 3478, protocol: 'UDP', internalIp: '192.168.1.80', internalPort: 3478, description: 'PS5', enabled: true },
      { external: 8000, protocol: 'TCP', internalIp: '192.168.1.40', internalPort: 8000, description: 'Hik-Connect', enabled: true },
    ] },
    devices,
  };
}

module.exports = { sampleScan };
