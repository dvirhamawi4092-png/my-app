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

const PRIVATE = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;

function describe(iface, gateway, hostname) {
  // Very large networks (/21 and bigger) are scanned only around this computer: the /24 it sits in.
  let scanPrefix = iface.prefix;
  let note = null;
  if (scanPrefix < 22) {
    scanPrefix = 24;
    note = `הרשת גדולה מאוד (/${iface.prefix}), לכן נסרק רק האזור של המחשב הזה (/24).`;
  }
  const mask = (0xffffffff << (32 - scanPrefix)) >>> 0;
  const net = intToIp((ipToInt(iface.ip) & mask) >>> 0);
  return {
    ok: true, hostname, platform: process.platform, ifaceName: iface.name, ip: iface.ip, mac: iface.mac,
    prefix: iface.prefix, scanPrefix, range: `${net}/${scanPrefix}`, gateway, note,
  };
}

/**
 * Every home network this computer is connected to (e.g. cable to the ISP router + Wi-Fi to a mesh),
 * primary (the one used for the internet) first.
 */
async function detectAll() {
  const ifaces = candidateInterfaces();
  const gws = await defaultGateways();
  const hostname = os.hostname();
  const networks = [];
  const used = new Set();
  for (const g of gws) {
    const onLink = (i) => sameSubnet(i.ip, g.gateway, i.prefix);
    const named = (i) => (g.iface ? i.ip === g.iface : g.ifname ? i.name === g.ifname : true);
    const match = ifaces.find((i) => !used.has(i) && named(i) && onLink(i)) || ifaces.find((i) => !used.has(i) && onLink(i));
    if (match && !networks.some((n) => sameSubnet(n.ip, match.ip, Math.min(n.prefix, match.prefix)))) {
      used.add(match);
      networks.push(describe(match, g.gateway, hostname));
    }
  }
  if (!networks.length) {
    const real = ifaces.filter((i) => !VIRTUAL.test(i.name));
    const chosen = real.find((i) => PRIVATE.test(i.ip)) || real[0] || ifaces[0];
    if (chosen) networks.push(describe(chosen, null, hostname));
  }
  if (!networks.length) return { ok: false, error: 'לא נמצא חיבור רשת פעיל במחשב הזה.' };
  // Only private home networks, never VPN / virtual adapters.
  const homes = networks.filter((n, i) => i === 0 || (PRIVATE.test(n.ip) && !VIRTUAL.test(n.ifaceName)));
  return { ok: true, networks: homes };
}

async function detect() {
  const all = await detectAll();
  if (!all.ok) return all;
  return { ...all.networks[0], otherNetworks: all.networks.slice(1).map((n) => ({ ip: n.ip, range: n.range, gateway: n.gateway })) };
}

module.exports = { detect, detectAll, candidateInterfaces, defaultGateways };
