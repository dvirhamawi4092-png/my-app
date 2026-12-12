'use strict';
// Runs one full discovery pass over every home network this computer is on,
// and merges everything into one record per physical device.
const path = require('path');
const netinfo = require('./netinfo');
const mdns = require('./discovery/mdns');
const ssdp = require('./discovery/ssdp');
const netbios = require('./discovery/netbios');
const sweepMod = require('./discovery/sweep');
const { probePage } = require('./discovery/http');
const igd = require('./discovery/upnp-igd');
const rtsp = require('./discovery/rtsp');
const { OuiDb, shortVendor } = require('./oui');
const { classify } = require('./classify');
const { TYPES } = require('./types');
const { autoName, dedupeNames } = require('./naming');
const { run, pool, hostsInSubnet, sortIps, isRandomMac, normMac, sameSubnet } = require('./util');

const HTTP_PORTS = [80, 8080, 443, 8443, 81, 8000, 5000, 8888, 8081];
const PRIVATE = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;

async function selfHasBattery() {
  if (process.platform !== 'win32') return false;
  const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_Battery | Measure-Object).Count'], { timeout: 8000 });
  return Number(r.out.trim()) > 0;
}

/**
 * The router *behind* our router: a ping with TTL=2 expires at the second hop, which answers with its address.
 * The probe dies inside the house (or at the ISP's first router); nothing about the network is sent anywhere.
 */
async function secondHop() {
  const r = process.platform === 'win32'
    ? await run('ping', ['-n', '1', '-i', '2', '-w', '1500', '1.1.1.1'], { timeout: 5000 })
    : await run('ping', ['-c', '1', '-t', '2', '-W', '2', '1.1.1.1'], { timeout: 5000 });
  const ips = (r.out.match(/\d+\.\d+\.\d+\.\d+/g) || []).filter((ip) => ip !== '1.1.1.1');
  return ips[0] || null;
}

async function scanNetwork(info, { log, isPrimary }) {
  const ips = hostsInSubnet(info.ip, info.scanPrefix);
  log(`רשת ${info.range}: המחשב ${info.ip}, נתב ${info.gateway || 'לא נמצא'}`);
  log('מחפש מכשירים (ping + ARP), mDNS ו-SSDP במקביל…');
  const [sw, mdnsMap, ssdpMap] = await Promise.all([
    sweepMod.sweep(ips, { onProgress: (d, n) => log(`  ping: ${d}/${n}`, true) }),
    mdns.discover({ localIp: info.ip, durationMs: 7000 }).catch(() => new Map()),
    ssdp.discover({ localIp: info.ip, durationMs: 5000 }).catch(() => new Map()),
  ]);
  const live = new Set([...sw.alive.keys()]);
  for (const ip of [...mdnsMap.keys(), ...ssdpMap.keys()]) if (sameSubnet(ip, info.ip, info.scanPrefix)) live.add(ip);
  live.add(info.ip);
  if (info.gateway) live.add(info.gateway);
  const liveIps = [...live].sort(sortIps);
  log(`נמצאו ${liveIps.length} כתובות פעילות. בודק שמות (NetBIOS) ופורטים…`);

  const others = liveIps.filter((ip) => ip !== info.ip);
  const nb = await netbios.query(others);
  for (const [ip, mac] of await sweepMod.readArp()) sw.arp.set(ip, mac); // ARP fills up as we talk to devices
  const openPorts = await sweepMod.scanPorts(others);

  log('קורא את דפי הניהול של המכשירים…');
  const httpInfo = new Map();
  await pool(others, 24, async (ip) => {
    const ports = (openPorts.get(ip) || []).filter((p) => HTTP_PORTS.includes(p)).slice(0, 2);
    const pages = [];
    for (const p of ports) { const r = await probePage(ip, p); if (r) pages.push(r); }
    httpInfo.set(ip, pages);
  });

  const devices = [];
  for (const ip of liveIps) {
    const isSelf = ip === info.ip;
    let mac = isSelf ? info.mac : sw.arp.get(ip) || null;
    if (!mac && nb.get(ip)) mac = normMac(nb.get(ip).mac);
    const m = mdnsMap.get(ip);
    devices.push({
      id: mac ? `mac:${mac}` : `ip:${ip}`,
      ip, mac, randomMac: isRandomMac(mac), network: info.range,
      isSelf, isGateway: ip === info.gateway,
      selfHostname: isSelf ? info.hostname : undefined,
      rtt: sw.alive.get(ip) ? sw.alive.get(ip).rtt : null,
      seenVia: [...((sw.alive.get(ip) || {}).via || [])].concat(m ? ['mdns'] : [], ssdpMap.has(ip) ? ['ssdp'] : [], nb.has(ip) ? ['netbios'] : []),
      ports: openPorts.get(ip) || [],
      mdns: m ? { hostnames: [...m.hostnames], services: m.services } : null,
      ssdp: ssdpMap.get(ip) || null,
      netbios: nb.get(ip) ? { name: nb.get(ip).name, workgroup: nb.get(ip).workgroup, fileServer: nb.get(ip).fileServer } : (isSelf ? { name: info.hostname.toUpperCase() } : null),
      http: httpInfo.get(ip) || [],
    });
  }

  // Router extras: UPnP port mappings and its own internet-side address.
  let upnp = null;
  const gwSsdp = info.gateway && ssdpMap.get(info.gateway);
  if (gwSsdp) upnp = await igd.inspect(gwSsdp).catch(() => null);
  const hop2 = isPrimary ? await secondHop().catch(() => null) : null;
  return { info, devices, upnp, hop2, usedPing: sw.usedPing };
}

/** Same hardware, different port: MACs that differ only slightly (a router's LAN and WAN side). */
function macNear(a, b) {
  if (!a || !b || a.slice(0, 8) !== b.slice(0, 8)) return false;
  const n = (m) => parseInt(m.replace(/:/g, '').slice(6), 16);
  return Math.abs(n(a) - n(b)) <= 4;
}

async function merge(results, { battery = false, lookupVendors }) {
  // This computer appears once, on the main network.
  let devices = results.flatMap((r, i) => r.devices.filter((d) => !(d.isSelf && i > 0)));
  for (const d of devices) if (d.isSelf) d.selfHasBattery = battery;
  // A device seen on two networks (same MAC) is one device.
  const byId = new Map();
  for (const d of devices) if (!byId.has(d.id)) byId.set(d.id, d); else byId.get(d.id).otherIps = [...(byId.get(d.id).otherIps || []), d.ip];
  devices = [...byId.values()];

  const vendors = await lookupVendors(devices.map((d) => d.mac).filter(Boolean));
  for (const d of devices) {
    d.vendor = d.mac ? vendors.get(d.mac) || null : null;
    d.vendorShort = shortVendor(d.vendor);
  }

  // Context: who is the router of each network, and which device is a router's other side.
  const gateways = devices.filter((d) => d.isGateway);
  for (const d of devices) {
    const gw = gateways.find((g) => g.network === d.network);
    if (gw && gw !== d) { d.gatewayVendor = gw.vendor; d.gatewayMac = gw.mac; }
    const twin = gateways.find((g) => g !== d && g.network !== d.network && macNear(g.mac, d.mac));
    if (twin) d.routerUplinkOf = twin.id;
  }

  for (const d of devices) {
    const cls = classify(d);
    d.type = cls.type; d.typeHe = cls.typeHe; d.icon = cls.icon; d.sub = cls.sub; d.model = cls.model;
    d.confidence = cls.confidence; d.reasons = cls.reasons; d.meshUnit = cls.meshUnit;
  }
  // Siblings: an unidentified device from the same maker as access points we did identify, with only
  // network-gear ports (or none), is one more unit of the same Wi-Fi system.
  const GEAR_PORTS = [22, 53, 80, 443, 1900, 8080, 8443, 20001, 20002];
  const apVendors = new Set(devices.filter((d) => d.type === 'ap' || d.meshUnit).map((d) => d.vendor).filter(Boolean));
  for (const d of devices) {
    if (d.type === 'unknown' && d.vendor && apVendors.has(d.vendor) && d.ports.every((p) => GEAR_PORTS.includes(p)) && !d.mdns) {
      Object.assign(d, { type: 'ap', typeHe: TYPES.ap.he, icon: TYPES.ap.icon, confidence: 'medium' });
      d.reasons = [`אותו יצרן כמו נקודות הגישה האחרות בבית (${d.vendorShort}), ואין בו שום שירות אחר – כנראה עוד יחידה של אותה מערכת Wi-Fi`];
    }
  }
  for (const d of devices) { const nm = autoName(d, d); d.name = nm.name; d.nameSource = nm.source; }
  // Name extra mesh units and router uplinks after their main router.
  for (const d of devices) {
    const gw = gateways.find((g) => g.id === d.routerUplinkOf);
    if (gw) { d.name = `${gw.name} (החיבור לנתב הראשי)`; d.nameSource = 'זיהוי'; }
    else if (d.meshUnit && d.nameSource === 'זיהוי') {
      const main = gateways.find((g) => g.network === d.network);
      if (main) { d.name = `${main.name} – יחידה נוספת`; }
    }
  }
  dedupeNames(devices);

  const networks = results.map((r) => ({ ...r.info, upnp: r.upnp, wanIp: (r.upnp && r.upnp.externalIp) || null }));
  const doubleNat = detectDoubleNat(networks, devices, results[0]);
  return { devices, networks, doubleNat };
}

async function scan({ dataDir = path.join(__dirname, '..', 'data'), log = () => {} } = {}) {
  const t0 = Date.now();
  const all = await netinfo.detectAll();
  if (!all.ok) throw new Error(all.error);
  if (all.networks.length > 1) log(`המחשב מחובר ל-${all.networks.length} רשתות. סורק את כולן.`);

  const battery = await selfHasBattery().catch(() => false);
  const results = [];
  for (let i = 0; i < all.networks.length; i++) results.push(await scanNetwork(all.networks[i], { log, isPrimary: i === 0 }));

  log('מזהה יצרנים לפי כתובת MAC…');
  const oui = new OuiDb(dataDir);
  const { devices, networks, doubleNat } = await merge(results, { battery, lookupVendors: (macs) => oui.lookupAll(macs) });

  // Cameras: does RTSP open without a password?
  await pool(devices.filter((d) => d.ports.includes(554)), 4, async (d) => { d.rtsp = await rtsp.check(d.ip, 554); });
  for (const d of devices) for (const h of d.http) delete h.hints; // raw page text is not kept

  const primary = results[0];
  return {
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    network: networks[0],
    networks,
    usedPing: results.every((r) => r.usedPing),
    hop2: results[0].hop2 || null,
    ouiSource: oui.db ? 'ieee' : Object.keys(oui.cache).length ? 'macvendors' : 'none',
    ouiError: oui.downloadError || null,
    upnp: primary.upnp,
    doubleNat,
    devices: devices.sort((a, b) => (a.network === networks[0].range ? 0 : 1) - (b.network === networks[0].range ? 0 : 1)
      || (b.isGateway - a.isGateway) || (b.isSelf - a.isSelf) || sortIps(a.ip, b.ip)),
  };
}

const ISP_VENDOR = /sagemcom|technicolor|arris|commscope|askey|sercomm|zte|nokia|arcadyan|huawei|mitrastar|zyxel|actiontec|calix/i;
const HOME_PRIVATE = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;

/**
 * Signals, strongest first:
 *  1. Our router told us (UPnP) that its own internet address is a private one.
 *  2. We see the router's other side (its WAN port, near-identical MAC) inside another home network.
 *  3. The second hop is private and our router is a consumer/mesh router, not an ISP box
 *     (ISP networks also use 10.x internally, so a private hop behind an ISP box proves nothing).
 */
function detectDoubleNat(networks, devices, primary) {
  let found = null;
  for (const n of networks) {
    if (n.wanIp && HOME_PRIVATE.test(n.wanIp)) { found = { network: n.range, router: n.gateway, upstreamIp: n.wanIp, certain: true }; break; }
  }
  if (!found) {
    const uplink = devices.find((d) => d.routerUplinkOf);
    if (uplink) {
      const router = devices.find((d) => d.id === uplink.routerUplinkOf);
      const upstream = devices.find((d) => d.isGateway && d.network === uplink.network);
      found = { network: router.network, router: router.ip, upstreamIp: upstream ? upstream.ip : null, certain: true };
    }
  }
  if (!found && primary.hop2 && HOME_PRIVATE.test(primary.hop2) && primary.hop2 !== primary.info.gateway) {
    const gw = devices.find((d) => d.isGateway && d.network === primary.info.range);
    if (gw && gw.vendor && !ISP_VENDOR.test(gw.vendor)) found = { network: primary.info.range, router: primary.info.gateway, upstreamIp: primary.hop2, certain: false };
  }
  if (!found && networks.length > 1) {
    // 4. Our second network's router is consumer gear, and a device of the same maker sits in the first network.
    for (const n of networks.slice(1)) {
      const gw = devices.find((d) => d.isGateway && d.network === n.range);
      if (!gw || !gw.vendor || ISP_VENDOR.test(gw.vendor)) continue;
      const twin = devices.find((d) => d.network === networks[0].range && !d.isGateway && !d.isSelf && d.vendor === gw.vendor);
      if (twin) { found = { network: n.range, router: n.gateway, upstreamIp: networks[0].gateway, certain: false }; break; }
    }
  }
  if (!found) return null;
  const up = devices.find((d) => d.ip === found.upstreamIp && d.isGateway);
  const r = devices.find((d) => d.isGateway && d.network === found.network);
  return { ...found, upstreamName: up ? up.name : null, upstreamVisible: !!up, routerName: r ? r.name : null, routerVendor: r ? r.vendorShort : null };
}

module.exports = { scan, merge, macNear, detectDoubleNat };
