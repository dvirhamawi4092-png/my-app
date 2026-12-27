'use strict';
// Speed test against a local fake of speed.cloudflare.com whose speed we control.
const test = require('node:test');
const assert = require('node:assert');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { runCloudflare } = require('../lib/speedtest');

function makeCert() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-cert-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-keyout', path.join(dir, 'k'), '-out', path.join(dir, 'c')], { stdio: 'ignore' });
    return { key: fs.readFileSync(path.join(dir, 'k')), cert: fs.readFileSync(path.join(dir, 'c')) };
  } catch (e) { return null; }
}

// Each download stream sends 64 KB every 10 ms (~52 Mbps), so 8 streams ≈ 420 Mbps.
const PIECE = Buffer.alloc(64 * 1024, 1);
function fakeCloudflare(tls, { limit = Infinity } = {}) {
  let maxSize = 0;
  const server = https.createServer(tls, (req, res) => {
    const u = new URL(req.url, 'https://x');
    if (u.pathname === '/__down') {
      const bytes = Number(u.searchParams.get('bytes'));
      if (bytes > limit) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('too big'); }
      maxSize = Math.max(maxSize, bytes);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes, 'server-timing': 'cfRequestDuration;dur=1', 'cf-meta-ip': '203.0.113.7', 'cf-meta-city': 'Tel Aviv' });
      let sent = 0;
      const tick = () => {
        if (sent >= bytes || res.destroyed) return res.end();
        const n = Math.min(PIECE.length, bytes - sent);
        sent += n;
        res.write(n === PIECE.length ? PIECE : PIECE.subarray(0, n));
        setTimeout(tick, 10);
      };
      tick();
    } else if (u.pathname === '/__up') {
      req.on('data', () => {});
      req.on('end', () => { res.writeHead(200); res.end('ok'); });
    } else { res.writeHead(404); res.end(); }
  });
  return { server, maxSize: () => maxSize };
}

test('Cloudflare method: parallel streams, ramp-up ignored, 25 MB pieces, sane numbers', { timeout: 30000 }, async (t) => {
  const tls = makeCert();
  if (!tls) return t.skip('openssl not available');
  const fake = fakeCloudflare(tls);
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const base = `https://127.0.0.1:${fake.server.address().port}`;
  const phases = new Set();
  try {
    const r = await runCloudflare((p) => phases.add(p.phase), { base, seconds: 4, skip: 1 });
    assert.strictEqual(r.method, 'cloudflare');
    assert.ok(r.down > 300 && r.down < 560, `download ≈ 420 Mbps, got ${r.down}`);
    assert.ok(r.up > 0, 'upload measured');
    assert.ok(r.ping >= 0 && r.ping < 100, `ping ${r.ping}`);
    assert.strictEqual(r.publicIp, '203.0.113.7');
    assert.strictEqual(fake.maxSize(), 25 * 1000 * 1000, 'pieces of 25 MB');
    assert.deepStrictEqual([...phases], ['ping', 'download', 'upload']);
  } finally {
    fake.server.closeAllConnections();
    fake.server.close();
  }
});

test('Cloudflare refusing 25 MB pieces: steps down to smaller pieces instead of measuring 0', { timeout: 30000 }, async (t) => {
  const tls = makeCert();
  if (!tls) return t.skip('openssl not available');
  const fake = fakeCloudflare(tls, { limit: 10e6 });
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const base = `https://127.0.0.1:${fake.server.address().port}`;
  try {
    const r = await runCloudflare(() => {}, { base, seconds: 4, skip: 1 });
    assert.ok(r.down > 250, `download measured despite the refusal, got ${r.down}`);
  } finally {
    fake.server.closeAllConnections();
    fake.server.close();
  }
});
