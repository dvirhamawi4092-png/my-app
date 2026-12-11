'use strict';
const { execFile } = require('child_process');

/** Run a command, resolve with stdout (never rejects; returns '' on failure). */
function run(cmd, args, { timeout = 15000, encoding = 'utf8' } = {}) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout, encoding, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
        resolve({ ok: !err, code: err ? err.code : 0, out: String(stdout || '') });
      });
    } catch (e) {
      resolve({ ok: false, code: -1, out: '' });
    }
  });
}

/** Map over items with at most `limit` running at once. */
async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try { results[i] = await fn(items[i], i); } catch (e) { results[i] = undefined; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ipToInt(ip) {
  return ip.split('.').reduce((a, o) => ((a << 8) + Number(o)) >>> 0, 0) >>> 0;
}
function intToIp(n) {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}
function maskToPrefix(mask) {
  return ipToInt(mask).toString(2).split('').filter((b) => b === '1').length;
}
function prefixToMask(prefix) {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}
function sameSubnet(a, b, prefix) {
  const m = prefixToMask(prefix);
  return ((ipToInt(a) & m) >>> 0) === ((ipToInt(b) & m) >>> 0);
}
/** All usable host addresses of ip/prefix. */
function hostsInSubnet(ip, prefix) {
  const m = prefixToMask(prefix);
  const net = (ipToInt(ip) & m) >>> 0;
  const size = 2 ** (32 - prefix);
  const out = [];
  for (let i = 1; i < size - 1; i++) out.push(intToIp(net + i));
  return out;
}
function sortIps(a, b) { return ipToInt(a) - ipToInt(b); }

/** Normalize a MAC to aa:bb:cc:dd:ee:ff, or null if invalid / broadcast / multicast-only. */
function normMac(mac) {
  if (!mac) return null;
  const hex = String(mac).toLowerCase().replace(/[^0-9a-f]/g, '');
  if (hex.length !== 12) return null;
  if (hex === '000000000000' || hex === 'ffffffffffff') return null;
  const first = parseInt(hex.slice(0, 2), 16);
  if (first & 1) return null; // multicast
  return hex.match(/../g).join(':');
}
/** Locally administered bit set => randomized / private address (phones, modern laptops). */
function isRandomMac(mac) {
  const m = normMac(mac);
  if (!m) return false;
  return (parseInt(m.slice(0, 2), 16) & 2) === 2;
}

function decodeEntities(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

module.exports = {
  run, pool, sleep, ipToInt, intToIp, maskToPrefix, prefixToMask, sameSubnet, hostsInSubnet, sortIps,
  normMac, isRandomMac, decodeEntities,
};
