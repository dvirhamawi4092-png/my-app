'use strict';
// Find live hosts: ping sweep + quick TCP knocks (which also fill the ARP table), then read ARP.
const net = require('net');
const fs = require('fs');
const { run, pool, normMac } = require('../util');

let pingAvailable = null;
async function hasPing() {
  if (pingAvailable === null) {
    const r = process.platform === 'win32' ? await run('ping', ['-n', '1', '-w', '200', '127.0.0.1']) : await run('ping', ['-c', '1', '-W', '1', '127.0.0.1']);
    pingAvailable = r.ok || /ttl=/i.test(r.out);
  }
  return pingAvailable;
}

async function ping(ip, timeoutMs = 700) {
  const r = process.platform === 'win32'
    ? await run('ping', ['-n', '1', '-w', String(timeoutMs), ip], { timeout: timeoutMs + 3000 })
    : process.platform === 'darwin'
      ? await run('ping', ['-c', '1', '-t', '1', ip], { timeout: timeoutMs + 3000 })
      : await run('ping', ['-c', '1', '-W', '1', ip], { timeout: timeoutMs + 3000 });
  return parsePing(r.out);
}

/** "TTL=" appears only in real echo replies, in every Windows language; the time is the number before "ms" on that line. */
function parsePing(out) {
  const line = String(out).split(/\r?\n/).find((l) => /ttl[=\s]/i.test(l));
  if (!line) return { alive: false, rtt: null };
  const m = line.match(/[=<]\s*([\d.]+)\s*ms/i);
  return { alive: true, rtt: m ? Number(m[1]) : null };
}

/** TCP connect. 'open' = connected, 'closed' = refused (host is up), 'none' = no answer. */
function tcpProbe(ip, port, timeoutMs = 700) {
  return new Promise((resolve) => {
    const s = new net.Socket();
    let done = false;
    const finish = (state) => { if (done) return; done = true; s.destroy(); resolve(state); };
    s.setTimeout(timeoutMs);
    s.once('connect', () => finish('open'));
    s.once('timeout', () => finish('none'));
    s.once('error', (e) => finish(e.code === 'ECONNREFUSED' ? 'closed' : 'none'));
    s.connect(port, ip);
  });
}

async function readArp() {
  const table = new Map();
  if (process.platform === 'linux') {
    try {
      for (const l of fs.readFileSync('/proc/net/arp', 'utf8').trim().split('\n').slice(1)) {
        const [ip, , flags, mac] = l.trim().split(/\s+/);
        const m = normMac(mac);
        if (m && flags !== '0x0') table.set(ip, m);
      }
    } catch (e) { /* ignore */ }
    if (table.size) return table;
  }
  const { out } = await run('arp', ['-a']);
  for (const line of out.split(/\r?\n/)) {
    // Windows: "  192.168.1.1     aa-bb-cc-dd-ee-ff     dynamic"   mac/linux: "? (192.168.1.1) at aa:bb:... on en0"
    const m = line.match(/(\d+\.\d+\.\d+\.\d+)\)?\s+(?:at\s+)?([0-9a-f]{1,2}[:-][0-9a-f]{1,2}[:-][0-9a-f]{1,2}[:-][0-9a-f]{1,2}[:-][0-9a-f]{1,2}[:-][0-9a-f]{1,2})/i);
    if (!m) continue;
    const mac = normMac(m[2].split(/[:-]/).map((x) => x.padStart(2, '0')).join(':'));
    if (mac) table.set(m[1], mac);
  }
  return table;
}

const KNOCK_PORTS = [80, 443, 445, 62078, 8008, 554];

/**
 * Sweep every address. Returns Map ip -> { alive, rtt, via:Set }.
 */
async function sweep(ips, { onProgress } = {}) {
  const alive = new Map();
  const mark = (ip, via, rtt) => {
    if (!alive.has(ip)) alive.set(ip, { rtt: null, via: new Set() });
    const e = alive.get(ip);
    e.via.add(via);
    if (rtt != null && (e.rtt == null || rtt < e.rtt)) e.rtt = rtt;
  };
  const usePing = await hasPing();
  let done = 0;
  await pool(ips, 64, async (ip) => {
    if (usePing) {
      const p = await ping(ip);
      if (p.alive) mark(ip, 'ping', p.rtt);
    }
    if (!alive.has(ip)) {
      // Many devices (Windows PCs, phones) ignore ping. A refused TCP connection still proves the host is there.
      for (const port of KNOCK_PORTS) {
        const t0 = Date.now();
        const st = await tcpProbe(ip, port, 400);
        if (st !== 'none') { mark(ip, 'tcp', Date.now() - t0); break; }
      }
    }
    done++;
    if (onProgress && done % 16 === 0) onProgress(done, ips.length);
  });
  const arp = await readArp();
  for (const [ip] of arp) if (ips.includes(ip)) mark(ip, 'arp', null);
  return { alive, arp, usedPing: usePing };
}

// Ports we check on every live device, with what they usually mean.
const PORTS = [21, 22, 23, 53, 80, 81, 139, 443, 445, 515, 548, 554, 631, 1883, 2020, 3000, 3001, 3389, 5000, 5001,
  5555, 5900, 6466, 6467, 7000, 7100, 8000, 8001, 8002, 8008, 8009, 8060, 8080, 8081, 8443, 8554, 8888, 9000, 9100, 9197,
  10001, 20001, 32400, 34567, 37777, 49152, 62078];

async function scanPorts(ips, { ports = PORTS, timeoutMs = 800 } = {}) {
  const jobs = [];
  for (const ip of ips) for (const port of ports) jobs.push({ ip, port });
  const open = new Map(ips.map((ip) => [ip, []]));
  await pool(jobs, 256, async ({ ip, port }) => {
    if ((await tcpProbe(ip, port, timeoutMs)) === 'open') open.get(ip).push(port);
  });
  for (const list of open.values()) list.sort((a, b) => a - b);
  return open;
}

module.exports = { sweep, scanPorts, readArp, tcpProbe, ping, parsePing, hasPing, PORTS };
