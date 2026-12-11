'use strict';
// Does a camera's RTSP stream open without a password? We only send DESCRIBE with no credentials.
const net = require('net');

const COMMON_PATHS = ['/', '/stream1', '/h264Preview_01_main', '/Streaming/Channels/101', '/cam/realmonitor?channel=1&subtype=0', '/live/ch00_0', '/onvif1', '/live', '/11'];

function describe(ip, port, path, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const s = net.connect(port, ip);
    let buf = '';
    const done = (v) => { s.destroy(); resolve(v); };
    s.setTimeout(timeoutMs, () => done(null));
    s.on('error', () => done(null));
    s.on('connect', () => s.write(`DESCRIBE rtsp://${ip}:${port}${path} RTSP/1.0\r\nCSeq: 2\r\nAccept: application/sdp\r\nUser-Agent: HomeHub\r\n\r\n`));
    s.on('data', (d) => {
      buf += d.toString('latin1');
      const m = buf.match(/^RTSP\/1\.0 (\d{3})/);
      if (m && buf.includes('\r\n\r\n')) done({ status: Number(m[1]), server: (buf.match(/\r\nServer:\s*([^\r\n]+)/i) || [])[1] || null });
    });
  });
}

/** 'open' = video without a password, 'auth' = password required, 'unknown' = could not tell. */
async function check(ip, port = 554) {
  let sawAuth = false;
  let server = null;
  for (const p of COMMON_PATHS) {
    const r = await describe(ip, port, p);
    if (!r) continue;
    server = server || r.server;
    if (r.status === 200) return { state: 'open', path: p, server };
    if (r.status === 401) sawAuth = true;
  }
  return { state: sawAuth ? 'auth' : 'unknown', server };
}

module.exports = { check, describe, COMMON_PATHS };
