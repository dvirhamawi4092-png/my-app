'use strict';
// How fast this computer's own connection to the home network is: a cable at 100 or 1000 Mbps, or Wi-Fi.
// Reads it from Windows (Get-NetAdapter) or Linux (/sys/class/net). Nothing leaves the computer.
const { execFile } = require('child_process');
const fs = require('fs');

/** "100 Mbps", "1 Gbps", "866.7 Mbps" -> Mbps */
function parseSpeed(s) {
  const m = String(s == null ? '' : s).match(/([\d.]+)\s*([KMG])bps/i);
  if (!m) return null;
  return Math.round(Number(m[1]) * { K: 0.001, M: 1, G: 1000 }[m[2].toUpperCase()] * 10) / 10;
}

function parseWindows(json) {
  let arr = JSON.parse(json);
  if (!Array.isArray(arr)) arr = [arr];
  return arr.filter(Boolean).map((a) => ({
    name: String(a.Name || ''),
    desc: String(a.InterfaceDescription || ''),
    up: String(a.Status) === 'Up',
    mbps: parseSpeed(a.LinkSpeed),
    wifi: /802\.11|wireless|wi-?fi|wlan|native 802/i.test(`${a.PhysicalMediaType} ${a.MediaType} ${a.InterfaceDescription} ${a.Name}`),
  }));
}

function windows() {
  return new Promise((resolve) => {
    const cmd = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-NetAdapter -Physical | Select-Object Name,InterfaceDescription,Status,LinkSpeed,MediaType,PhysicalMediaType | ConvertTo-Json -Compress';
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { timeout: 20000, windowsHide: true }, (err, out) => {
      if (err || !String(out).trim()) return resolve(null);
      try { resolve(parseWindows(out)); } catch (e) { resolve(null); }
    });
  });
}

function linux() {
  try {
    const read = (n, f) => { try { return fs.readFileSync(`/sys/class/net/${n}/${f}`, 'utf8').trim(); } catch (e) { return null; } };
    return fs.readdirSync('/sys/class/net')
      .filter((n) => fs.existsSync(`/sys/class/net/${n}/device`)) // physical adapters only
      .map((n) => {
        const sp = Number(read(n, 'speed'));
        return { name: n, desc: n, up: read(n, 'operstate') === 'up', mbps: sp > 0 ? sp : null, wifi: fs.existsSync(`/sys/class/net/${n}/wireless`) };
      });
  } catch (e) { return null; }
}

async function adapters() {
  if (process.platform === 'win32') return windows();
  if (process.platform === 'linux') return linux();
  return null;
}

const norm = (s) => String(s || '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

/** The adapter that carries the home network: the one the scanner uses, else a connected cable, else anything connected. */
function pick(list, ifaceName) {
  if (!list) return null;
  const up = list.filter((a) => a.up);
  return up.find((a) => ifaceName && norm(a.name) === norm(ifaceName)) || up.find((a) => !a.wifi) || up[0] || null;
}

module.exports = { adapters, pick, parseSpeed, parseWindows };
