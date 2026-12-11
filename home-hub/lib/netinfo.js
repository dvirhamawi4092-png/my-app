'use strict';
// Detects this computer's address, the router (default gateway) and the network range.
const os = require('os');
const fs = require('fs');
const { run, sameSubnet, intToIp, ipToInt, normMac } = require('./util');

async function defaultGateways() {
  const gws = [];
  if (process.platform === 'win32') {
    const { out } = await run('route', ['print', '-4']);
    // "          0.0.0.0          0.0.0.0      192.168.1.1     192.168.1.23     25"
    for (const line of out.split(/\r?\n/)) {
      const m = line.trim().match(/^0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+)/);
      if (m) gws.push({ gateway: m[1], iface: m[2], metric: Number(m[3]) });
    }
    gws.sort((a, b) => a.metric - b.metric);
  } else if (process.platform === 'linux') {
    try {
      const lines = fs.readFileSync('/proc/net/route', 'utf8').trim().split('\n').slice(1);
      for (const l of lines) {
        const [ifname, dest, gw, , , , metric] = l.trim().split(/\s+/);
        if (dest === '00000000' && gw !== '00000000') {
          const n = parseInt(gw, 16); // little-endian hex
          const ip = [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24].join('.');
          gws.push({ gateway: ip, ifname, metric: Number(metric) });
        }
      }
      gws.sort((a, b) => a.metric - b.metric);
    } catch (e) { /* ignore */ }
  } else {
    const { out } = await run('route', ['-n', 'get', 'default']);
    const m = out.match(/gateway:\s*(\d+\.\d+\.\d+\.\d+)/);
    const i = out.match(/interface:\s*(\S+)/);
    if (m) gws.push({ gateway: m[1], ifname: i && i[1] });
  }
  return gws;
}

function candidateInterfaces() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      const prefix = Number((a.cidr || '').split('/')[1]) || 24;
      out.push({ name, ip: a.address, prefix, netmask: a.netmask, mac: normMac(a.mac) });
    }
  }
  return out;
}

// Virtual adapters (Hyper-V, WSL, VirtualBox, VMware, Docker, VPN) are skipped when a real one exists.
const VIRTUAL = /vethernet|wsl|hyper-v|virtualbox|vmware|vmnet|docker|br-|veth|tailscale|zerotier|tun|tap|utun|loopback|npcap/i;

async function detect() {
  const ifaces = candidateInterfaces();
  const gws = await defaultGateways();
  let chosen = null;
  let gateway = null;
  for (const g of gws) {
    const onLink = (i) => sameSubnet(i.ip, g.gateway, i.prefix);
    const named = (i) => (g.iface ? i.ip === g.iface : g.ifname ? i.name === g.ifname : true);
    const match = ifaces.find((i) => named(i) && onLink(i)) || ifaces.find(onLink);
    if (match) { chosen = match; gateway = g.gateway; break; }
  }
  if (!chosen) {
    const real = ifaces.filter((i) => !VIRTUAL.test(i.name));
    chosen = real.find((i) => /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(i.ip)) || real[0] || ifaces[0] || null;
  }
  if (!chosen) return { ok: false, error: 'לא נמצא חיבור רשת פעיל במחשב הזה.' };

  // Very large networks (/16 and up) are scanned only around this computer: the /24 it sits in.
  let scanPrefix = chosen.prefix;
  let note = null;
  if (scanPrefix < 22) {
    scanPrefix = 24;
    note = `הרשת גדולה מאוד (/${chosen.prefix}), לכן נסרק רק האזור של המחשב הזה (/24).`;
  }
  const mask = (0xffffffff << (32 - scanPrefix)) >>> 0;
  const net = intToIp((ipToInt(chosen.ip) & mask) >>> 0);
  return {
    ok: true,
    hostname: os.hostname(),
    platform: process.platform,
    ifaceName: chosen.name,
    ip: chosen.ip,
    mac: chosen.mac,
    prefix: chosen.prefix,
    scanPrefix,
    range: `${net}/${scanPrefix}`,
    gateway,
    note,
    otherInterfaces: ifaces.filter((i) => i !== chosen).map((i) => ({ name: i.name, ip: i.ip })),
  };
}

module.exports = { detect, candidateInterfaces, defaultGateways };
