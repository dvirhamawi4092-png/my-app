'use strict';
// Speed test that shows the truth on a fast line.
//  1. Ookla Speedtest CLI, if installed (the same number people see on speedtest.net).
//  2. Otherwise Cloudflare: 8 downloads in parallel for 8 seconds, ignoring the first 2 seconds (TCP ramp-up),
//     in 25 MB pieces (bigger requests are refused). One small file shows a tenth of the real speed on a 1 Gb line.
// This is one of the two allowed outbound connections.
const https = require('https');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { run } = require('./util');

const CF = 'https://speed.cloudflare.com';
const CHUNK = 25 * 1000 * 1000;

// ---------- Ookla ----------
async function findOokla() {
  const candidates = [];
  const where = process.platform === 'win32' ? await run('where', ['speedtest']) : await run('which', ['speedtest']);
  candidates.push(...where.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    // winget installs it here; the hub may have started before PATH was updated.
    const winget = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet');
    candidates.push(path.join(winget, 'Links', 'speedtest.exe'));
    try {
      for (const d of fs.readdirSync(path.join(winget, 'Packages'))) if (/^Ookla\.Speedtest/i.test(d)) candidates.push(path.join(winget, 'Packages', d, 'speedtest.exe'));
    } catch (e) { /* no winget packages */ }
  }
  for (const c of candidates) {
    if (!fs.existsSync(c) && !/^[a-z]+$/i.test(c)) continue;
    const v = await run(c, ['--version'], { timeout: 8000 });
    if (/Speedtest by Ookla/i.test(v.out)) return c; // not the unrelated python "speedtest-cli"
  }
  return null;
}

function runOokla(exe, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    // Accepting Ookla's license / GDPR notice is required to run it unattended.
    const p = spawn(exe, ['--accept-license', '--accept-gdpr', '-f', 'jsonl', '-p', 'yes'], { windowsHide: true });
    let buf = '';
    let result = null;
    let err = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error('הבדיקה של Ookla לא הסתיימה בזמן')); }, 120000);
    p.stdout.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) {
        let j;
        try { j = JSON.parse(l); } catch (e) { continue; }
        if (j.type === 'ping') onProgress({ phase: 'ping' });
        if (j.type === 'download' && j.download) onProgress({ phase: 'download', mbps: (j.download.bandwidth * 8) / 1e6 });
        if (j.type === 'upload' && j.upload) onProgress({ phase: 'upload', mbps: (j.upload.bandwidth * 8) / 1e6 });
        if (j.type === 'result') result = j;
        if (j.type === 'log' && j.level === 'error') err = j.message;
      }
    });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', () => {
      clearTimeout(timer);
      if (!result) return reject(new Error(err.trim() || 'Ookla לא החזיר תוצאה'));
      resolve({
        method: 'ookla',
        down: round((result.download.bandwidth * 8) / 1e6),
        up: round((result.upload.bandwidth * 8) / 1e6),
        ping: round(result.ping && result.ping.latency),
        jitter: round(result.ping && result.ping.jitter),
        server: result.server ? `${result.server.name}, ${result.server.location}` : null,
        isp: result.isp || null,
        publicIp: result.interface && result.interface.externalIp || null,
        url: result.result && result.result.url || null,
      });
    });
  });
}

// ---------- Cloudflare ----------
const round = (x) => (x == null || Number.isNaN(x) ? null : Math.round(x * 10) / 10);

function request(url, { method = 'GET', agent, body = null, bodyBytes = 0, onBytes = () => {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, agent, headers: { 'User-Agent': 'HomeHub', ...(bodyBytes ? { 'Content-Type': 'application/octet-stream', 'Content-Length': bodyBytes } : {}) } }, (res) => {
      const t = Date.now();
      res.on('data', (c) => { if (res.statusCode < 300) onBytes(c.length, Date.now()); }); // an error page is not speed
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, firstByte: t }));
      res.on('error', reject);
    });
    req.on('error', reject);
    if (signal) {
      if (signal.aborted) { req.destroy(); return; }
      signal.addEventListener('abort', () => { req.destroy(); resolve({ aborted: true }); }, { once: true });
    }
    if (body) {
      // Write the body piece by piece; count bytes as the socket accepts them.
      let sent = 0;
      const write = () => {
        while (sent < bodyBytes) {
          const piece = body.length <= bodyBytes - sent ? body : body.subarray(0, bodyBytes - sent);
          sent += piece.length;
          const n = piece.length;
          const ok = req.write(piece, () => onBytes(n, Date.now()));
          if (!ok) { req.once('drain', write); return; }
        }
        req.end();
      };
      write();
    } else req.end();
  });
}

/** Run `streams` parallel workers for `seconds`; count bytes after `skip` seconds. Returns Mbps. */
async function measure({ streams, seconds, skip, job, onProgress }) {
  const start = Date.now();
  const deadline = start + seconds * 1000;
  const countFrom = start + skip * 1000;
  const ctrl = new AbortController();
  let counted = 0;
  let lastReport = 0;
  const onBytes = (n, t) => {
    if (t >= countFrom && t <= deadline) counted += n;
    if (onProgress && t - lastReport > 500 && t > countFrom) { lastReport = t; onProgress((counted * 8) / ((t - countFrom) / 1000) / 1e6); }
  };
  const timer = setTimeout(() => ctrl.abort(), seconds * 1000 + 50);
  let errors = 0;
  await Promise.all(Array.from({ length: streams }, async () => {
    while (Date.now() < deadline && !ctrl.signal.aborted) {
      try { await job(onBytes, ctrl.signal); } catch (e) { if (++errors > streams * 3) break; await new Promise((r) => setTimeout(r, 200)); }
    }
  }));
  clearTimeout(timer);
  const window = (Math.min(Date.now(), deadline) - countFrom) / 1000;
  if (counted === 0 || window <= 0) throw new Error('לא הצלחנו להעביר נתונים בבדיקת המהירות');
  return (counted * 8) / window / 1e6;
}

async function runCloudflare(onProgress = () => {}, { base = CF, seconds = 8, skip = 2, streams = 8 } = {}) {
  const agent = new https.Agent({ keepAlive: true, maxSockets: streams + 2, rejectUnauthorized: !/localhost|127\.0\.0\.1/.test(base) });
  try {
    onProgress({ phase: 'ping' });
    const rtts = [];
    let meta = {};
    for (let i = 0; i < 8; i++) {
      const t0 = Date.now();
      const r = await request(`${base}/__down?bytes=0`, { agent });
      const server = Number((String(r.headers['server-timing'] || '').match(/dur=([\d.]+)/) || [])[1] || 0);
      rtts.push(Math.max(0, r.firstByte - t0 - server));
      if (i === 0) meta = { publicIp: r.headers['cf-meta-ip'] || null, colo: r.headers['cf-meta-colo'] || null, city: r.headers['cf-meta-city'] || null, asn: r.headers['cf-meta-asn'] || null };
    }
    const sorted = rtts.slice(1).sort((a, b) => a - b); // first request includes the TLS handshake
    const ping = sorted[Math.floor(sorted.length / 2)];
    const jitter = sorted.length > 1 ? sorted.slice(1).reduce((s, x, i) => s + Math.abs(x - sorted[i]), 0) / (sorted.length - 1) : 0;

    onProgress({ phase: 'download' });
    // If Cloudflare refuses the big piece (it has changed its limits before), step down to smaller pieces,
    // so the test still measures instead of showing 0. The refusal code goes into the error for the log.
    const sizes = [CHUNK, 10e6, 2e6];
    let size = 0;
    let refused = null;
    const down = await measure({
      streams, seconds, skip,
      job: async (onBytes, signal) => {
        const r = await request(`${base}/__down?bytes=${sizes[size]}`, { agent, onBytes, signal });
        if (r.status && r.status !== 200) {
          refused = r.status;
          if (size < sizes.length - 1) size++;
          throw new Error(`HTTP ${r.status}`);
        }
      },
      onProgress: (mbps) => onProgress({ phase: 'download', mbps }),
    }).catch((e) => { throw new Error(`ההורדה מ-Cloudflare נכשלה${refused ? ` (השרת ענה ${refused})` : ''}: ${e.message}`); });

    onProgress({ phase: 'upload' });
    const piece = Buffer.alloc(256 * 1024, 7);
    const up = await measure({
      streams: Math.max(2, Math.round(streams / 2)), seconds, skip,
      job: (onBytes, signal) => request(`${base}/__up`, { method: 'POST', agent, body: piece, bodyBytes: CHUNK, onBytes, signal }),
      onProgress: (mbps) => onProgress({ phase: 'upload', mbps }),
    });

    return {
      method: 'cloudflare', down: round(down), up: round(up), ping: round(ping), jitter: round(jitter),
      server: meta.city ? `Cloudflare ${meta.city}` : meta.colo ? `Cloudflare ${meta.colo}` : 'Cloudflare',
      isp: meta.asn ? `AS${meta.asn}` : null, publicIp: meta.publicIp, url: null,
    };
  } finally {
    agent.destroy();
  }
}

/** Run the best available test. */
async function speedtest({ onProgress = () => {}, prefer = 'auto', cloudflare = {} } = {}) {
  const t = Date.now();
  let r;
  let ooklaError = null;
  const exe = prefer === 'cloudflare' ? null : await findOokla().catch(() => null);
  if (exe) {
    try { r = await runOokla(exe, onProgress); } catch (e) { ooklaError = e.message; }
    // A result of ~0 while the internet works is a failed measurement, not a speed: try Cloudflare instead.
    if (r && !(r.down >= 1)) { ooklaError = `Ookla החזיר ${r.down} מגה`; r = null; }
  }
  if (!r) r = await runCloudflare(onProgress, cloudflare);
  if (!(r.down >= 1)) throw new Error('הבדיקה לא הצליחה למדוד מהירות (יצא כמעט 0). זו תקלה במדידה, לא באינטרנט. נסה שוב בעוד דקה.');
  return { t, durationMs: Date.now() - t, ooklaAvailable: !!exe, ooklaError, ...r };
}

module.exports = { speedtest, runCloudflare, findOokla, measure };
