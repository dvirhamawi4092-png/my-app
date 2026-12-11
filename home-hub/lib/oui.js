'use strict';
// Manufacturer by MAC prefix (OUI). This is one of only two allowed outbound connections:
//  1) Preferred: download the full public IEEE list once and look everything up locally (no MAC leaves the house).
//  2) Fallback, if that download fails: ask api.macvendors.com for the 3-byte prefix only (never the full MAC).
// Results are cached in data/.
const fs = require('fs');
const path = require('path');
const https = require('https');
const { normMac, isRandomMac, sleep } = require('./util');

const IEEE_URL = 'https://standards-oui.ieee.org/oui/oui.csv';
const REFRESH_DAYS = 90;

class OuiDb {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.dbFile = path.join(dataDir, 'oui-db.json');
    this.cacheFile = path.join(dataDir, 'oui-lookups.json');
    this.db = null;
    this.cache = {};
    try { this.cache = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8')); } catch (e) { /* first run */ }
  }

  loadDb() {
    if (this.db) return this.db;
    try {
      const j = JSON.parse(fs.readFileSync(this.dbFile, 'utf8'));
      this.db = j.vendors;
      this.dbDate = j.updated;
    } catch (e) { this.db = null; }
    return this.db;
  }

  dbAgeDays() {
    try { return (Date.now() - fs.statSync(this.dbFile).mtimeMs) / 86400000; } catch (e) { return Infinity; }
  }

  /** Download the IEEE list (once, then every 90 days). Returns true if a usable DB exists afterwards. */
  async ensureDb() {
    if (this.dbAgeDays() < REFRESH_DAYS && this.loadDb()) return true;
    try {
      const csv = await download(IEEE_URL, 30000);
      const vendors = parseIeeeCsv(csv);
      if (Object.keys(vendors).length < 10000) throw new Error('list too short');
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.dbFile, JSON.stringify({ updated: new Date().toISOString(), vendors }));
      this.db = vendors;
      return true;
    } catch (e) {
      this.downloadError = e.message;
      return !!this.loadDb(); // keep using an older copy if there is one
    }
  }

  /** Look up many MACs. Returns Map mac -> vendor name | null. */
  async lookupAll(macs) {
    const out = new Map();
    const hasDb = await this.ensureDb();
    const missing = [];
    for (const raw of macs) {
      const mac = normMac(raw);
      if (!mac) continue;
      if (isRandomMac(mac)) { out.set(mac, null); continue; }
      const prefix = mac.slice(0, 8).replace(/:/g, '').toUpperCase();
      if (hasDb && this.db[prefix]) out.set(mac, this.db[prefix]);
      else if (prefix in this.cache) out.set(mac, this.cache[prefix]);
      else if (!hasDb) missing.push({ mac, prefix });
      else out.set(mac, null);
    }
    // Fallback: online lookup of the prefix only, slowly (the free API allows ~1 request per second).
    const seen = new Set();
    for (const { mac, prefix } of missing) {
      if (!seen.has(prefix)) {
        seen.add(prefix);
        try {
          const name = await download(`https://api.macvendors.com/${prefix.match(/../g).join(':')}`, 5000);
          this.cache[prefix] = name && !/errors/.test(name) ? name.trim() : null;
        } catch (e) {
          this.cache[prefix] = e.status === 404 ? null : undefined;
        }
        await sleep(1100);
      }
      out.set(mac, this.cache[prefix] || null);
    }
    for (const k of Object.keys(this.cache)) if (this.cache[k] === undefined) delete this.cache[k];
    try { fs.mkdirSync(this.dataDir, { recursive: true }); fs.writeFileSync(this.cacheFile, JSON.stringify(this.cache, null, 1)); } catch (e) { /* ignore */ }
    return out;
  }
}

function download(url, timeout) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout, headers: { 'User-Agent': 'HomeHub/0.1' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return download(new URL(res.headers.location, url).href, timeout).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); const e = new Error(`HTTP ${res.statusCode}`); e.status = res.statusCode; return reject(e); }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

/** Parse IEEE oui.csv: Registry,Assignment,Organization Name,Organization Address */
function parseIeeeCsv(csv) {
  const vendors = {};
  for (const line of csv.split(/\r?\n/)) {
    const cells = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { cells.push(cur); cur = ''; } else cur += c;
    }
    cells.push(cur);
    if (cells[0] === 'MA-L' && /^[0-9A-F]{6}$/i.test(cells[1])) vendors[cells[1].toUpperCase()] = cells[2].trim();
  }
  return vendors;
}

/** Short, friendly vendor name: "Hangzhou Hikvision Digital Technology Co.,Ltd." -> "Hikvision". */
function shortVendor(name) {
  if (!name) return null;
  const known = [
    [/apple/i, 'Apple'], [/samsung/i, 'Samsung'], [/hikvision/i, 'Hikvision'], [/dahua/i, 'Dahua'], [/tp-?link/i, 'TP-Link'],
    [/espressif/i, 'Espressif'], [/xiaomi/i, 'Xiaomi'], [/roborock/i, 'Roborock'], [/google/i, 'Google'], [/amazon/i, 'Amazon'],
    [/sony interactive/i, 'Sony PlayStation'], [/sony/i, 'Sony'], [/\blg electronics|lg innotek/i, 'LG'], [/nintendo/i, 'Nintendo'],
    [/microsoft/i, 'Microsoft'], [/intel/i, 'Intel'], [/hon hai|foxconn/i, 'Foxconn'], [/huawei/i, 'Huawei'], [/synology/i, 'Synology'],
    [/qnap/i, 'QNAP'], [/hewlett|hp inc/i, 'HP'], [/brother/i, 'Brother'], [/canon/i, 'Canon'], [/epson/i, 'Epson'],
    [/ubiquiti/i, 'Ubiquiti'], [/sagemcom/i, 'Sagemcom'], [/technicolor/i, 'Technicolor'], [/arris|commscope/i, 'Arris'],
    [/askey/i, 'Askey'], [/sercomm/i, 'Sercomm'], [/zte/i, 'ZTE'], [/nokia/i, 'Nokia'], [/arcadyan/i, 'Arcadyan'],
    [/reolink/i, 'Reolink'], [/tuya/i, 'Tuya'], [/allterco|shelly/i, 'Shelly'], [/signify|philips lighting/i, 'Philips Hue'],
    [/sonos/i, 'Sonos'], [/roku/i, 'Roku'], [/irobot/i, 'iRobot'], [/ecovacs/i, 'Ecovacs'], [/dreame/i, 'Dreame'],
    [/realtek/i, 'Realtek'], [/azurewave/i, 'AzureWave'], [/liteon|lite-on/i, 'Lite-On'], [/murata/i, 'Murata'],
    [/raspberry/i, 'Raspberry Pi'], [/netgear/i, 'Netgear'], [/asustek|asus/i, 'ASUS'], [/d-link/i, 'D-Link'], [/mikrotik/i, 'MikroTik'],
    [/eero/i, 'eero'], [/nvidia/i, 'NVIDIA'], [/oneplus/i, 'OnePlus'], [/oppo/i, 'OPPO'], [/vivo mobile/i, 'vivo'], [/motorola/i, 'Motorola'],
    [/dell/i, 'Dell'], [/lenovo/i, 'Lenovo'], [/western digital/i, 'Western Digital'], [/imou/i, 'Imou'], [/ezviz/i, 'EZVIZ'],
    [/wyze/i, 'Wyze'], [/tcl/i, 'TCL'], [/hisense/i, 'Hisense'], [/vizio/i, 'Vizio'], [/panasonic/i, 'Panasonic'], [/sharp/i, 'Sharp'],
    [/xerox/i, 'Xerox'], [/kyocera/i, 'Kyocera'], [/ricoh/i, 'Ricoh'], [/lexmark/i, 'Lexmark'], [/broadlink/i, 'Broadlink'],
    [/itead|sonoff/i, 'Sonoff'], [/ring llc/i, 'Ring'], [/nest labs/i, 'Google Nest'], [/bose/i, 'Bose'], [/zyxel/i, 'Zyxel'],
  ];
  for (const [re, n] of known) if (re.test(name)) return n;
  return name.replace(/[,.]?\s*(co\.?,?\s*ltd\.?|inc\.?|corp(oration)?\.?|limited|ltd\.?|gmbh|llc|s\.?a\.?|technologies|technology|electronics|communications?)\b.*$/i, '').trim() || name;
}

module.exports = { OuiDb, parseIeeeCsv, shortVendor };
