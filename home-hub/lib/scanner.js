'use strict';
// Runs one full discovery pass and merges everything into one record per physical device.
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
const { autoName } = require('./naming');
const { run, pool, hostsInSubnet, sortIps, isRandomMac, normMac } = require('./util');

const HTTP_PORTS = [80, 8080, 443, 8443, 81, 8000, 5000, 8888, 8081];

async function selfHasBattery() {
  if (process.platform !== 'win32') return false;
  const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_Battery | Measure-Object).Count'], { timeout: 8000 });
  return Number(r.out.trim()) > 0;
}

async function scan({ dataDir = path.join(__dirname, '..', 'data'), log = () => {} } = {}) {
  const t0 = Date.now();
  const info = await netinfo.detect();
  if (!info.ok) throw new Error(info.error);
  log(`המחשב: ${info.ip}  |  נתב: ${info.gateway || 'לא נמצא'}  |  טווח: ${info.range}`);

  const ips = hostsInSubnet(info.ip, info.scanPrefix);
  log('מחפש מכשירים (ping + ARP), mDNS ו-SSDP במקביל…');
  const [sw, mdnsMap, ssdpMap, battery] = await Promise.all([
    sweepMod.sweep(ips, { onProgress: (d, n) => log(`  ping: ${d}/${n}`, true) }),
    mdns.discover({ localIp: info.ip, durationMs: 7000 }).catch(() => new Map()),
    ssdp.discover({ localIp: info.ip, durationMs: 5000 }).catch(() => new Map()),
    selfHasBattery().catch(() => false),
  ]);

  // Every IP we heard from in any way.
  const live = new Set([...sw.alive.keys()]);
  for (const ip of [...mdnsMap.keys(), ...ssdpMap.keys()]) if (ips.includes(ip)) live.add(ip);
  live.add(info.ip);
  if (info.gateway) live.add(info.gateway);
  const liveIps = [...live].sort(sortIps);
  log(`נמצאו ${liveIps.length} כתובות פעילות. בודק שמות (NetBIOS) ופורטים…`);

  const nb = await netbios.query(liveIps.filter((ip) => ip !== info.ip));
  const arpAfter = await sweepMod.readArp(); // ARP fills up as we talk to devices
  for (const [ip, mac] of arpAfter) sw.arp.set(ip, mac);
  const openPorts = await sweepMod.scanPorts(liveIps.filter((ip) => ip !== info.ip));

  log('קורא את דפי הניהול של המכשירים…');
  const httpInfo = new Map();
  await pool(liveIps, 24, async (ip) => {
    const ports = (openPorts.get(ip) || []).filter((p) => HTTP_PORTS.includes(p)).slice(0, 2);
    const pages = [];
    for (const p of ports) { const r = await probePage(ip, p); if (r) pages.push(r); }
    httpInfo.set(ip, pages);
  });

  // Merge into devices keyed by MAC (so a device that changed IP stays the same device).
  const devices = [];
  for (const ip of liveIps) {
    const isSelf = ip === info.ip;
    let mac = isSelf ? info.mac : sw.arp.get(ip) || null;
    if (!mac && nb.get(ip)) mac = normMac(nb.get(ip).mac);
    const m = mdnsMap.get(ip);
    devices.push({
      id: mac ? `mac:${mac}` : `ip:${ip}`,
      ip,
      mac,
      randomMac: isRandomMac(mac),
      isSelf,
      isGateway: ip === info.gateway,
      selfHostname: isSelf ? info.hostname : undefined,
      selfHasBattery: isSelf ? battery : undefined,
      rtt: sw.alive.get(ip) ? sw.alive.get(ip).rtt : null,
      seenVia: [...((sw.alive.get(ip) || {}).via || [])].concat(m ? ['mdns'] : [], ssdpMap.has(ip) ? ['ssdp'] : [], nb.has(ip) ? ['netbios'] : []),
      ports: openPorts.get(ip) || [],
      mdns: m ? { hostnames: [...m.hostnames], services: m.services } : null,
      ssdp: ssdpMap.get(ip) || null,
      netbios: nb.get(ip) ? { name: nb.get(ip).name, workgroup: nb.get(ip).workgroup, fileServer: nb.get(ip).fileServer } : (isSelf ? { name: info.hostname.toUpperCase() } : null),
      http: httpInfo.get(ip) || [],
    });
  }

  log('מזהה יצרנים לפי כתובת MAC…');
  const oui = new OuiDb(dataDir);
  const vendors = await oui.lookupAll(devices.map((d) => d.mac).filter(Boolean));
  for (const d of devices) {
    d.vendor = d.mac ? vendors.get(d.mac) || null : null;
    d.vendorShort = shortVendor(d.vendor);
  }

  for (const d of devices) {
    const cls = classify(d);
    const nm = autoName(d, cls);
    d.type = cls.type; d.typeHe = cls.typeHe; d.icon = cls.icon; d.sub = cls.sub; d.model = cls.model;
    d.confidence = cls.confidence; d.reasons = cls.reasons;
    d.name = nm.name; d.nameSource = nm.source;
  }

  // Router extras: UPnP port mappings.
  let upnp = null;
  const gwSsdp = info.gateway && ssdpMap.get(info.gateway);
  if (gwSsdp) upnp = await igd.inspect(gwSsdp).catch(() => null);

  // Cameras: does RTSP open without a password?
  await pool(devices.filter((d) => d.ports.includes(554)), 4, async (d) => { d.rtsp = await rtsp.check(d.ip, 554); });

  for (const d of devices) for (const h of d.http) delete h.hints; // raw page text is not kept
  return {
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    network: info,
    usedPing: sw.usedPing,
    ouiSource: oui.db ? 'ieee' : Object.keys(oui.cache).length ? 'macvendors' : 'none',
    ouiError: oui.downloadError || null,
    upnp,
    devices: devices.sort((a, b) => (b.isGateway - a.isGateway) || (b.isSelf - a.isSelf) || sortIps(a.ip, b.ip)),
  };
}

module.exports = { scan };
