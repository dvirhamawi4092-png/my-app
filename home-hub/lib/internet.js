'use strict';
// Internet monitoring: once a minute, ping a few well-known addresses (and the router, to tell a home
// problem from an ISP problem). Keeps 24 hours of samples, an outage log, and speed-test results.
// Nothing about the network or its users is sent: a ping carries no data.
const path = require('path');
const { JsonStore } = require('./store');
const sweep = require('./discovery/sweep');

const TARGETS = [
  { ip: '1.1.1.1', name: 'Cloudflare' },
  { ip: '8.8.8.8', name: 'Google' },
  { ip: '9.9.9.9', name: 'Quad9' },
];
const DAY = 24 * 3600 * 1000;
const MINUTE = 60 * 1000;
const DOWN_AFTER = 2;   // consecutive failed checks before we call it an outage (one lost check is noise)
const SLOW_MS = 150;    // median latency above this = slow
const GAP_MS = 3 * MINUTE; // no samples for this long = the hub (or the computer) was off, not an outage

/** Default probe: ping (or a TCP handshake to port 443 where ping is unavailable). */
async function defaultProbe(ip) {
  if (await sweep.hasPing()) {
    const r = await sweep.ping(ip, 1500);
    return r.alive ? (r.rtt == null ? 1 : r.rtt) : null;
  }
  const t0 = Date.now();
  const st = await sweep.tcpProbe(ip, 443, 1500);
  return st === 'none' ? null : Math.max(1, Date.now() - t0);
}

const median = (xs) => { const a = xs.filter((x) => x != null).sort((p, q) => p - q); return a.length ? a[Math.floor(a.length / 2)] : null; };

class InternetMonitor {
  constructor(dataDir, { now = () => Date.now(), probe = defaultProbe, gateway = () => null, onEvent = () => {} } = {}) {
    this.store = new JsonStore(path.join(dataDir, 'internet.json'), { version: 1, samples: [], outages: [], speedtests: [] });
    this.now = now;
    this.probe = probe;
    this.gateway = gateway;
    this.onEvent = onEvent;
    this.fails = 0;
    this.timer = null;
    const open = this.store.data.outages.find((o) => !o.end);
    this.currentOutage = open || null;
  }

  get data() { return this.store.data; }

  /** One check. Returns the sample. */
  async check() {
    const now = this.now();
    const gw = this.gateway();
    const [gwRtt, ...rtts] = await Promise.all([gw ? this.probe(gw) : Promise.resolve(undefined), ...TARGETS.map((t) => this.probe(t.ip))]);
    const ok = rtts.filter((r) => r != null).length;
    const sample = {
      t: now,
      lat: median(rtts),                       // ms, null = no answer at all
      loss: Math.round(((TARGETS.length - ok) / TARGETS.length) * 100), // % of targets that did not answer
      gw: gwRtt === undefined ? null : gwRtt != null ? 1 : 0,           // router answered? (null = unknown router)
    };
    const last = this.data.samples[this.data.samples.length - 1];
    this.data.samples.push(sample);
    this.data.samples = this.data.samples.filter((s) => now - s.t < DAY);

    // Coming back after the hub / computer was off: an open outage ends where the gap started.
    if (this.currentOutage && last && now - last.t > GAP_MS) this.closeOutage(last.t, true);

    if (ok === 0) {
      this.fails++;
      if (this.fails >= DOWN_AFTER && !this.currentOutage) {
        // Started at the first failed check of this run.
        const first = this.data.samples[this.data.samples.length - this.fails];
        this.currentOutage = { start: first ? first.t : now, end: null, cause: sample.gw === 0 ? 'home' : 'isp' };
        this.data.outages.push(this.currentOutage);
        this.onEvent({ kind: 'internet-down', cause: this.currentOutage.cause, start: this.currentOutage.start });
      } else if (this.currentOutage && sample.gw === 0) this.currentOutage.cause = 'home';
    } else {
      this.fails = 0;
      if (this.currentOutage) this.closeOutage(now, false);
    }
    this.data.outages = this.data.outages.filter((o) => !o.end || now - o.end < 90 * DAY);
    this.store.save();
    return sample;
  }

  closeOutage(end, unknownEnd) {
    const o = this.currentOutage;
    o.end = end;
    if (unknownEnd) o.unknownEnd = true;
    this.currentOutage = null;
    this.onEvent({ kind: 'internet-up', start: o.start, durationMs: o.end - o.start, cause: o.cause, unknownEnd: !!unknownEnd });
  }

  start(intervalMs = MINUTE) {
    const tick = async () => {
      try { await this.check(); } catch (e) { /* never stop monitoring */ }
      this.timer = setTimeout(tick, intervalMs);
    };
    tick();
  }

  stop() { clearTimeout(this.timer); }

  addSpeedtest(r) {
    this.data.speedtests.push(r);
    this.data.speedtests = this.data.speedtests.slice(-300);
    this.store.save();
  }

  /** Everything the UI needs, summarised. */
  summary() {
    const now = this.now();
    const s = this.data.samples;
    const last = s[s.length - 1] || null;
    const day = s.filter((x) => now - x.t < DAY);
    const up = day.filter((x) => x.loss < 100).length;
    const lat24 = median(day.map((x) => x.lat));
    const recent = s.filter((x) => now - x.t < 10 * MINUTE);
    const latNow = median(recent.map((x) => x.lat));
    let status = 'unknown';
    if (last && now - last.t < GAP_MS) {
      if (this.currentOutage) status = 'down';
      else if (last.loss === 100 || recent.filter((x) => x.loss === 100).length >= 2) status = 'flaky'; // dropping in and out
      else if (latNow != null && latNow > SLOW_MS) status = 'slow';
      else status = 'up';
    }
    // 96 slots of 15 minutes, oldest first.
    const SLOT = 15 * MINUTE;
    const slots = Array.from({ length: 96 }, () => ({ n: 0, down: 0, lat: [] }));
    for (const x of day) {
      const i = 95 - Math.floor((now - x.t) / SLOT);
      if (i < 0 || i > 95) continue;
      slots[i].n++;
      if (x.loss === 100) slots[i].down++;
      slots[i].lat.push(x.lat);
    }
    const timeline = slots.map((sl) => (sl.n === 0 ? 'n' : sl.down === 0 ? (median(sl.lat) > SLOW_MS ? 's' : 'u') : sl.down === sl.n ? 'd' : 'p'));
    const outages = this.data.outages.slice(-50).reverse();
    return {
      status,
      since: this.currentOutage ? this.currentOutage.start : null,
      cause: this.currentOutage ? this.currentOutage.cause : null,
      lastCheck: last ? last.t : null,
      latencyNow: latNow,
      latency24: lat24,
      uptime24: day.length ? Math.round((up / day.length) * 1000) / 10 : null,
      checks24: day.length,
      timeline,
      outages24: outages.filter((o) => now - (o.end || now) < DAY).length,
      outages,
      speedtests: this.data.speedtests.slice(-30).reverse(),
      targets: TARGETS,
    };
  }
}

/**
 * Carrier-grade NAT: the ISP shares one public address between many customers.
 *  wanIp    – the router's internet-side address (UPnP), if known
 *  publicIp – our address as the internet sees it (from the speed test), if known
 *  hop2     – the first router after ours
 */
function cgnatStatus({ wanIp, publicIp, hop2 } = {}) {
  const shared = (ip) => /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip || '');
  const priv = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip || '');
  if (shared(wanIp)) return { state: 'cgnat', certain: true, wanIp, publicIp };
  if (wanIp && publicIp && wanIp !== publicIp && !priv(wanIp)) return { state: 'cgnat', certain: true, wanIp, publicIp };
  if (wanIp && publicIp && wanIp === publicIp) return { state: 'public', certain: true, wanIp, publicIp };
  if (shared(hop2)) return { state: 'cgnat', certain: false, wanIp, publicIp };
  return { state: 'unknown', wanIp, publicIp };
}

module.exports = { InternetMonitor, cgnatStatus, TARGETS, DOWN_AFTER, median };
