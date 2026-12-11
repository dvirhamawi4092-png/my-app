'use strict';
// Small HTTP(S) helpers: fetch a device page with strict timeouts and size limits.
const http = require('http');
const https = require('https');
const { decodeEntities } = require('../util');

function fetchText(url, { timeout = 3000, maxBytes = 256 * 1024, method = 'GET', headers = {}, body = null, redirects = 2 } = {}) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ ok: false, error: 'bad-url' }); }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, {
      method,
      timeout,
      rejectUnauthorized: false, // home devices use self-signed certificates
      headers: { 'User-Agent': 'HomeHub/0.1', Accept: '*/*', Connection: 'close', ...headers },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, u); } catch (e) { return resolve({ ok: false, error: 'bad-redirect' }); }
        if (next.hostname !== u.hostname) return resolve({ ok: true, status: res.statusCode, headers: res.headers, body: '', redirectedOffHost: next.href });
        return fetchText(next.href, { timeout, maxBytes, method, headers, body, redirects: redirects - 1 }).then(resolve);
      }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size <= maxBytes) chunks.push(c); else res.destroy(); });
      const done = () => resolve({ ok: true, status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8'), url: u.href });
      res.on('end', done);
      res.on('close', done);
      res.on('error', done);
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
    req.on('error', (e) => resolve({ ok: false, error: e.code || e.message }));
    if (body) req.write(body);
    req.end();
  });
}

function extractTitle(html) {
  const m = String(html || '').match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i);
  if (!m) return null;
  const t = decodeEntities(m[1]).replace(/\s+/g, ' ').trim();
  return t || null;
}

/** GET / on a device and summarise what it says about itself. */
async function probePage(ip, port) {
  const scheme = [443, 8443, 5001].includes(port) ? 'https' : 'http';
  const url = `${scheme}://${ip}${(scheme === 'http' && port === 80) || (scheme === 'https' && port === 443) ? '' : ':' + port}/`;
  const r = await fetchText(url, { timeout: 3500, maxBytes: 96 * 1024 });
  if (!r.ok) return null;
  const realm = (String(r.headers['www-authenticate'] || '').match(/realm="?([^",]+)/i) || [])[1] || null;
  return {
    port,
    url,
    status: r.status,
    server: r.headers.server || null,
    title: extractTitle(r.body),
    realm,
    hints: (r.body || '').slice(0, 20000), // kept in memory only, used for classification
  };
}

module.exports = { fetchText, extractTitle, probePage };
