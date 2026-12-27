'use strict';
// Watches this computer's cable link: tells the user (event log + Telegram) when it drops to 100
// instead of 1000, and when it is back. Two checks in a row are needed, so a short blip while
// Windows starts up or the cable is re-plugged is not reported.
const CONFIRM = 2;
const DAY = 24 * 3600 * 1000;
const MAX_PER_DAY = 6; // if the cable flaps all day, stop messaging (the event log still records it)

class LinkWatch {
  constructor({ settings, notify, addEvent = () => {}, now = () => Date.now() }) {
    this.settings = settings;
    this.notify = notify; // (ev) => void, ev = { kind: 'link-slow' | 'link-ok', ... }
    this.addEvent = addEvent;
    this.now = now;
    this.slowCount = 0;
    this.okCount = 0;
  }

  get st() { return this.settings.data.linkAlert || (this.settings.data.linkAlert = { slow: false, since: null, sent: [] }); }

  /** Called after every link check. Returns the event it raised, or null. */
  check(link) {
    if (!link || link.wifi || !link.mbps) return null; // on Wi-Fi or unplugged: nothing to judge here
    const plan = this.settings.data.plan && this.settings.data.plan.down;
    const slow = link.mbps < 1000 && (!plan || plan > link.mbps);
    const st = this.st;
    const now = this.now();
    let ev = null;
    if (slow) {
      this.okCount = 0;
      if (++this.slowCount < CONFIRM || st.slow) return null;
      st.slow = true;
      st.since = now;
      st.mbps = link.mbps;
      ev = { kind: 'link-slow', mbps: link.mbps, desc: link.desc || '' };
      this.addEvent({ kind: 'link-slow', level: 'warn', text: `החיבור בכבל של המחשב ירד ל-${link.mbps} מגה (במקום 1000)` });
    } else {
      this.slowCount = 0;
      if (!st.slow || ++this.okCount < CONFIRM) return null;
      ev = { kind: 'link-ok', mbps: link.mbps, sinceMs: st.since ? now - st.since : null };
      st.slow = false;
      st.since = null;
      this.addEvent({ kind: 'link-ok', level: 'good', text: `החיבור בכבל של המחשב חזר ל-${link.mbps >= 1000 ? '1000' : link.mbps} מגה` });
    }
    st.sent = (st.sent || []).filter((t) => now - t < DAY);
    if (st.sent.length < MAX_PER_DAY) { st.sent.push(now); this.notify(ev); }
    this.settings.save();
    return ev;
  }
}

module.exports = { LinkWatch, CONFIRM };
