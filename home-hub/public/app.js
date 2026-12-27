'use strict';
/* מרכז הבית – front end. Plain JS, no build step. Renders HTML strings and patches the page with morph(). */

const NAV = [
  { id: 'home', he: 'בית', icon: '🏠' },
  { id: 'todo', he: 'לטיפול', icon: '🧰' },
  { id: 'cameras', he: 'מצלמות', icon: '📷' },
  { id: 'devices', he: 'מכשירים', icon: '📱' },
  { id: 'map', he: 'מפה', icon: '🗺️' },
  { id: 'internet', he: 'אינטרנט', icon: '🌐' },
  { id: 'security', he: 'אבטחה', icon: '🛡️' },
  { id: 'settings', he: 'הגדרות', icon: '⚙️' },
];
const TABS = ['home', 'todo', 'cameras', 'devices'];
const PRESENCE = new Set(['phone', 'laptop']);

const S = { data: null, error: null };
const ui = {
  route: (location.hash.replace(/^#\/?/, '') || 'home').split('?')[0],
  search: '', group: 'type', show: 'all', typeFilter: null,
  drawer: null, draft: null, modal: null, toast: null, more: false,
  photo: localStorage.getItem('hub.photo') === '1',
  plan: null, // the plan form while it is being filled: { down, up }
  tgToken: '', busy: false,
  mapMode: null, mapSel: null, placing: null, roomName: '', drag: null, measuring: false,
};

// ---------- helpers ----------
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const attr = esc;
function ago(t) {
  if (!t) return 'אף פעם';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'עכשיו';
  if (s < 3600) return `לפני ${Math.round(s / 60)} דק׳`;
  if (s < 86400) return `לפני ${Math.round(s / 3600)} שע׳`;
  return `לפני ${Math.round(s / 86400)} ימים`;
}
function clock(t) { return new Date(t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }); }
function dayTime(t) {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  return today ? clock(t) : `${d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })} ${clock(t)}`;
}
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב';
}
const pii = (s) => `<span class="pii ltr">${esc(s)}</span>`;
const devById = (id) => S.data && S.data.devices.find((d) => d.id === id);

async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(j.error || `שגיאה ${r.status}`);
  return j;
}
function toast(text) { ui.toast = text; render(); clearTimeout(toast.t); toast.t = setTimeout(() => { ui.toast = null; render(); }, 3200); }

// ---------- data ----------
async function refresh() {
  try {
    S.data = await api(`/api/state${location.search}`);
    S.error = null;
  } catch (e) {
    S.error = 'אין חיבור למרכז הבית. בודק שוב…';
  }
  render();
}
setInterval(() => { if (!document.hidden) refresh(); }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

// ---------- shell ----------
function nav() {
  const badge = (id) => {
    if (!S.data) return '';
    if (id === 'devices') return `<span class="badge">${S.data.devices.filter((d) => d.online).length}</span>`;
    if (id === 'todo') {
      const its = S.data.todo.items;
      const n = its.filter((i) => i.level !== 'info').length;
      return n ? `<span class="badge ${its.some((i) => i.level === 'urgent') ? 'red' : 'orange'}">${n}</span>` : '';
    }
    return '';
  };
  const side = NAV.map((n) => `<button class="nav ${ui.route === n.id ? 'on' : ''}" data-go="${n.id}" data-key="n-${n.id}"><span class="ni">${n.icon}</span>${n.he}${badge(n.id)}</button>`).join('');
  const tabs = TABS.map((id) => NAV.find((n) => n.id === id)).map((n) => `<button class="${ui.route === n.id ? 'on' : ''}" data-go="${n.id}" data-key="t-${n.id}"><span class="ni">${n.icon}</span>${n.he}${n.id === 'todo' ? badge('todo') : ''}</button>`).join('')
    + `<button class="${!TABS.includes(ui.route) ? 'on' : ''}" data-act="more" data-key="t-more"><span class="ni">☰</span>עוד</button>`;
  return { side, tabs };
}

function render() {
  if (ui.drag) return; // never redraw under a finger that is dragging something on the map
  const app = document.getElementById('app');
  document.body.classList.toggle('photo', ui.photo);
  if (!S.data) { morph(app, `<div class="boot">${S.error ? esc(S.error) : 'טוען את מרכז הבית…'}</div>`); return; }
  const { side, tabs } = nav();
  const screen = (SCREENS[ui.route] || SCREENS.home)();
  morph(app, `<div class="shell">
  <aside class="side"><div class="brand"><img src="/icon.svg" alt=""><span>מרכז הבית</span></div>${side}
    <div class="foot"><button class="btn sm ghost" data-act="photo">${ui.photo ? '📷 מצב צילום פעיל' : '📷 מצב צילום'}</button><div>גרסה ${esc(S.data.version)}${S.data.demo ? ' · מצב הדגמה' : ''}</div></div></aside>
  <main>${S.error ? `<div class="card hint" style="margin-bottom:12px">${esc(S.error)}</div>` : ''}${screen}</main>
  <nav class="tabs">${tabs}</nav>
</div>
${ui.more ? moreSheet() : ''}
${ui.drawer ? drawer() : ''}
${ui.modal ? modal() : ''}
${ui.photo ? '<button class="btn sm photo-pill" data-act="photo">📷 מצב צילום פעיל · כבה</button>' : ''}
${ui.toast ? `<div class="toast" role="status">${esc(ui.toast)}</div>` : ''}`);
}

function moreSheet() {
  return `<div class="scrim" data-act="close-more"></div><div class="drawer more-sheet" role="dialog" aria-label="עוד">
  <div class="dh"><h2>עוד</h2><button class="btn sm ghost x" data-act="close-more" aria-label="סגור">✕</button></div>
  ${NAV.filter((n) => !TABS.includes(n.id)).map((n) => `<button class="nav ${ui.route === n.id ? 'on' : ''}" data-go="${n.id}"><span class="ni">${n.icon}</span>${n.he}</button>`).join('')}
  <button class="nav" data-act="photo"><span class="ni">📷</span>${ui.photo ? 'כבה מצב צילום' : 'מצב צילום (מטשטש כתובות)'}</button></div>`;
}

// ---------- screens ----------
const SCREENS = {};

function meBanner() {
  const me = S.data.me;
  if (!me || me.named) return '';
  const typeHe = S.data.types[me.type] ? S.data.types[me.type].he : 'מכשיר';
  return `<div class="card banner" data-key="me-banner"><div class="bi">👋</div><div class="bt"><b>את המכשיר הזה עוד לא זיהינו בשם.</b><div class="mut small">מרכז הבית רואה שאתה גולש מ"${esc(me.name)}" (${esc(typeHe)}). תן לו שם, למשל "הטלפון של דנה", וכך תדע תמיד מי בבית.</div></div>
  <button class="btn pri" data-act="open" data-id="${attr(me.id)}" data-focus="name">זה המכשיר שלי – תן שם</button></div>`;
}

SCREENS.home = () => {
  const d = S.data;
  const online = d.devices.filter((x) => x.online);
  const people = d.devices.filter((x) => PRESENCE.has(x.type)).sort((a, b) => b.online - a.online || a.name.localeCompare(b.name, 'he'));
  const newToday = d.events.filter((e) => e.kind === 'joined' && Date.now() - e.t < 86400000).length;
  const summary = d.scan.lastAt
    ? `${online.length} מכשירים מחוברים עכשיו${newToday ? `, ${newToday} חדשים היום` : ''}.`
    : 'סורק את הרשת בפעם הראשונה…';
  return `<div class="stack">
  <div class="head"><div><p class="hello">${greeting()}, <span>הבית שלך</span></p><div class="mut">${esc(summary)}</div></div>
    <button class="btn" data-act="scan" ${d.scan.running ? 'disabled' : ''}>${d.scan.running ? '⏳ סורק…' : '🔄 סרוק עכשיו'}</button></div>
  ${meBanner()}
  ${todoHome()}
  <div class="stats">
    <div class="card stat"><span class="mut">מחוברים עכשיו</span><b>${online.length}</b><span class="dim small">מתוך ${d.devices.length} מוכרים</span></div>
    <div class="card stat"><span class="mut">בבית עכשיו</span><b>${people.filter((p) => p.online).length}</b><span class="dim small">טלפונים ומחשבים ניידים</span></div>
    ${netStat()}
    <div class="card stat"><span class="mut">סריקה אחרונה</span><b style="font-size:20px">${d.scan.lastAt ? ago(d.scan.lastAt) : '—'}</b><span class="dim small">כל ${d.scan.intervalMin} דקות</span></div>
  </div>
  <div class="grid g2">
    <div class="card"><h2>מי בבית</h2>${people.length ? `<div class="people">${people.map((p) => `<button class="person btn ${p.online ? '' : 'away'}" data-act="open" data-id="${attr(p.id)}" data-key="p-${attr(p.id)}"><span>${p.icon}</span><span>${esc(p.name)}</span><span class="dot ${p.online ? 'on' : ''}"></span></button>`).join('')}</div>
      ${people.some((p) => !p.named) ? '<p class="mut small">טיפ: תן לכל טלפון את השם של בעליו, ויומן האירועים יכתוב "הטלפון של דנה הגיע הביתה".</p>' : ''}` : '<p class="mut">עוד לא נמצאו טלפונים.</p>'}</div>
    <div class="card"><h2>מה קורה עכשיו</h2>${d.scan.running ? `<p>⏳ ${esc(d.scan.progress || 'סורק…')}</p>` : `<p class="mut">הסריקה הבאה בעוד כמה דקות. הסריקה האחרונה: ${d.scan.lastAt ? `${clock(d.scan.lastAt)} (${Math.round((d.scan.lastDurationMs || 0) / 1000)} שניות)` : '—'}.</p>`}
      ${d.scan.lastError ? `<p class="lv-bad">הסריקה האחרונה נכשלה: ${esc(d.scan.lastError)}</p>` : ''}
      <p class="mut small">לפתיחה מהטלפון (באותה רשת): ${d.host.urls.map((u) => `<b class="pii ltr">${esc(u)}</b>`).join(' או ')}</p></div>
  </div>
  <div class="card"><h2>יומן אירועים</h2>${eventsList(d.events.slice(0, 12))}</div>
</div>`;
};

function eventsList(evs) {
  if (!evs.length) return '<p class="mut">עוד אין אירועים. הם יופיעו כאן כשמכשירים יצטרפו, ייכנסו או ייצאו.</p>';
  return `<ul class="events">${evs.map((e) => `<li data-key="e${e.seq}"><span class="et">${dayTime(e.t)}</span><span class="lv-${e.level}">${esc(e.text)}</span></li>`).join('')}</ul>`;
}

SCREENS.devices = () => {
  const d = S.data;
  const q = ui.search.trim().toLowerCase();
  const counts = {};
  for (const x of d.devices) counts[x.type] = (counts[x.type] || 0) + 1;
  let list = d.devices.filter((x) => (!ui.typeFilter || x.type === ui.typeFilter)
    && (ui.show === 'all' || (ui.show === 'on' ? x.online : !x.online))
    && (!q || [x.name, x.typeHe, x.vendorShort, x.vendor, x.ip, x.mac, x.room, x.model].some((v) => v && String(v).toLowerCase().includes(q))));
  const groups = new Map();
  const keyOf = (x) => (ui.group === 'room' ? x.room || 'ללא חדר' : x.type);
  for (const x of list.sort((a, b) => b.online - a.online || a.name.localeCompare(b.name, 'he'))) {
    const k = keyOf(x);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  const typeOrder = Object.keys(d.types);
  const keys = [...groups.keys()].sort((a, b) => (ui.group === 'room' ? (a === 'ללא חדר') - (b === 'ללא חדר') || a.localeCompare(b, 'he') : typeOrder.indexOf(a) - typeOrder.indexOf(b)));
  const title = (k) => (ui.group === 'room' ? `🚪 ${esc(k)}` : `${d.types[k].icon} ${esc(d.types[k].he)}`);
  return `<div class="head"><div><h1>מכשירים</h1><div class="mut">${d.devices.filter((x) => x.online).length} מחוברים מתוך ${d.devices.length}</div></div>
    <button class="btn" data-act="scan" ${d.scan.running ? 'disabled' : ''}>${d.scan.running ? '⏳ סורק…' : '🔄 סרוק עכשיו'}</button></div>
  ${meBanner()}
  <div class="toolbar">
    <div class="search"><input type="search" placeholder="חיפוש לפי שם, יצרן, חדר או כתובת" value="${attr(ui.search)}" data-model="search" aria-label="חיפוש"></div>
    <div class="seg" role="group" aria-label="קיבוץ"><button class="${ui.group === 'type' ? 'on' : ''}" data-set="group" data-val="type">לפי סוג</button><button class="${ui.group === 'room' ? 'on' : ''}" data-set="group" data-val="room">לפי חדר</button></div>
    <div class="seg" role="group" aria-label="מצב"><button class="${ui.show === 'all' ? 'on' : ''}" data-set="show" data-val="all">הכל</button><button class="${ui.show === 'on' ? 'on' : ''}" data-set="show" data-val="on">מחוברים</button><button class="${ui.show === 'off' ? 'on' : ''}" data-set="show" data-val="off">לא מחוברים</button></div>
  </div>
  <div class="filters"><button class="${!ui.typeFilter ? 'on' : ''}" data-set="typeFilter" data-val="">הכל · ${d.devices.length}</button>${typeOrder.filter((t) => counts[t]).map((t) => `<button class="${ui.typeFilter === t ? 'on' : ''}" data-set="typeFilter" data-val="${t}">${d.types[t].icon} ${esc(d.types[t].he)} · ${counts[t]}</button>`).join('')}</div>
  ${list.length ? keys.map((k) => `<div data-key="g-${attr(k)}"><div class="group-title">${title(k)} <span class="badge">${groups.get(k).length}</span></div>
    <div class="devs">${groups.get(k).map(devCard).join('')}</div></div>`).join('') : `<div class="card empty">${d.devices.length ? 'לא נמצאו מכשירים שמתאימים לחיפוש.' : 'עוד לא נמצאו מכשירים. הסריקה הראשונה רצה עכשיו…'}</div>`}`;
};

function devCard(x) {
  const sub = [x.typeHe, x.vendorShort, x.room].filter(Boolean).join(' · ');
  return `<button class="card dev ${x.online ? '' : 'offline'}" data-act="open" data-id="${attr(x.id)}" data-key="d-${attr(x.id)}">
    <span class="ico">${x.icon}<span class="dot ${x.online ? 'on' : ''}"></span></span>
    <span class="nm"><b>${esc(x.name)}</b><small>${esc(sub)}${x.online ? '' : ` · נראה ${ago(x.lastSeen)}`}</small></span>
    <span class="dim small pii ltr">${esc(x.ip || '')}</span></button>`;
}

function soon(title, icon, items) {
  return () => `<div class="head"><h1>${icon} ${title}</h1></div><div class="card soon"><div class="big">${icon}</div><h2>המסך הזה בבנייה</h2><p class="mut">הוא יגיע בשלבים הבאים, ויכלול:</p><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul></div>`;
}
SCREENS.cameras = soon('מצלמות', '📷', ['הוספת מצלמה לפי יצרן או כתובת RTSP', 'בדיקת חיבור עם הודעות שגיאה ברורות', 'שידור חי']);

// ---------- internet ----------
const NET_STATUS = {
  up: { icon: '✅', cls: 'ok', title: 'האינטרנט עובד תקין' },
  slow: { icon: '🐢', cls: 'warn', title: 'האינטרנט איטי עכשיו' },
  flaky: { icon: '⚠️', cls: 'warn', title: 'האינטרנט לא יציב' },
  down: { icon: '⛔', cls: 'bad', title: 'אין אינטרנט' },
  unknown: { icon: '⏳', cls: '', title: 'בודק את החיבור…' },
};
const mbps = (x) => (x == null ? '—' : x >= 100 ? Math.round(x) : Math.round(x * 10) / 10);
function hDur(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return m === 1 ? 'דקה' : `${m} דקות`;
  const h = Math.floor(m / 60); const r = m % 60;
  const hs = h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`;
  return r ? `${hs} ו-${r} דק׳` : hs;
}
function pctOfPlan(v, plan) { return plan && v != null ? Math.round((v / plan) * 100) : null; }
const pctCls = (p) => (p == null ? '' : p >= 80 ? 'ok' : p >= 50 ? 'warn' : 'bad');

function netHero(n) {
  const st = NET_STATUS[n.status] || NET_STATUS.unknown;
  let text = '';
  if (n.status === 'down') {
    text = `מאז ${clock(n.since)} (${hDur(Date.now() - n.since)}). ${n.cause === 'home'
      ? 'גם הנתב לא עונה, אז הבעיה כנראה בבית: בדוק שהנתב דלוק, ואם כן כבה אותו לחצי דקה והדלק שוב.'
      : 'הנתב עונה, אז הבעיה כנראה אצל ספק האינטרנט. אם זה נמשך יותר מ-15 דקות, אפשר להתקשר לספק.'}`;
  } else if (n.status === 'slow') text = `זמן התגובה עכשיו ${n.latencyNow} אלפיות שנייה, בדרך כלל ${n.latency24 || '—'}. גלישה ווידאו יכולים להיתקע.`;
  else if (n.status === 'flaky') text = 'החיבור נפל לרגע ב-10 הדקות האחרונות. אם זה חוזר, יופיע כאן ביומן הנפילות.';
  else if (n.status === 'up') text = `זמן תגובה ${n.latencyNow != null ? `${n.latencyNow} אלפיות שנייה` : '—'} · נבדק ${ago(n.lastCheck)}`;
  else text = 'הבדיקה הראשונה תסתיים בתוך דקה.';
  return `<div class="card net-hero ${st.cls}" data-key="net-hero"><div class="nh-i">${st.icon}</div><div class="nh-t"><h2>${st.title}</h2><div class="mut">${esc(text)}</div></div>
    <div class="nh-s"><div><b>${n.uptime24 == null ? '—' : `${n.uptime24}%`}</b><span class="mut small">זמינות ב-24 שעות</span></div><div><b>${n.outages24}</b><span class="mut small">נפילות היום</span></div></div></div>`;
}

function speedCard(n) {
  const plan = n.plan && n.plan.down;
  const last = n.speedtests[0];
  const sp = n.speed;
  const PH = { start: 'מתחיל…', ping: 'בודק זמן תגובה…', download: 'מודד הורדה…', upload: 'מודד העלאה…' };
  let body;
  if (sp.running) {
    body = `<div class="sp-live"><div class="sp-big">${sp.mbps != null ? `${mbps(sp.mbps)}<small> מגה</small>` : '…'}</div><div class="mut">${PH[sp.phase] || 'בודק…'}</div>
      <div class="mut small">הבדיקה לוקחת בערך 20 שניות. בזמן הבדיקה הגלישה בבית תהיה איטית יותר.</div></div>`;
  } else if (last) {
    const p = pctOfPlan(last.down, plan);
    const pu = pctOfPlan(last.up, n.plan && n.plan.up);
    body = `<div class="sp-row">
      <div class="sp-m"><span class="mut small">⬇️ הורדה</span><div class="sp-big">${mbps(last.down)}<small> מגה</small></div>${p != null ? `<div class="bar"><i class="${pctCls(p)}" style="width:${Math.min(100, p)}%"></i></div><span class="small ${pctCls(p)}t">${p}% מ-${plan} שהספק מבטיח</span>` : ''}</div>
      <div class="sp-m"><span class="mut small">⬆️ העלאה</span><div class="sp-big sm">${mbps(last.up)}<small> מגה</small></div>${pu != null ? `<span class="small ${pctCls(pu)}t">${pu}% מ-${n.plan.up}</span>` : ''}</div>
      <div class="sp-m"><span class="mut small">⏱️ זמן תגובה</span><div class="sp-big sm">${last.ping != null ? Math.round(last.ping) : '—'}<small> אלפיות שנייה</small></div></div></div>
      ${linkRow(n)}
      <p class="mut small">נבדק ${dayTime(last.t)}${last.auto ? ' (אוטומטית)' : ''} · ${last.method === 'ookla' ? `Speedtest של Ookla${last.server ? `, שרת ${esc(last.server)}` : ''}` : `Cloudflare${last.server ? `, ${esc(last.server.replace('Cloudflare ', ''))}` : ''}`}</p>
      ${speedAdvice(n, last, p)}`;
  } else body = '<p class="mut">עוד לא נבדקה מהירות. לחץ "בדוק מהירות עכשיו". הבדיקה לוקחת בערך 20 שניות.</p>';
  return `<div class="card" data-key="speed"><div class="ch"><h2>מהירות</h2><button class="btn pri" data-act="speedtest" ${sp.running ? 'disabled' : ''}>${sp.running ? '⏳ בודק…' : '⚡ בדוק מהירות עכשיו'}</button></div>
    ${sp.error ? `<p class="lv-bad">${esc(sp.error)}</p>` : ''}${body}</div>`;
}

function linkRow(n) {
  const l = n.link;
  if (!l || (!l.wifi && !l.mbps)) return '';
  if (l.wifi) return `<p class="small link-row">🔌 המחשב מחובר ב-<b>Wi-Fi</b>${l.mbps ? ` (${Math.round(l.mbps)} מגה)` : ''}</p>`;
  const ok = l.mbps >= 1000;
  return `<p class="small link-row ${ok ? 'lv-good' : 'lv-warn'}">🔌 המחשב מחובר בכבל במהירות <b class="ltr">${l.mbps >= 1000 ? `${l.mbps / 1000} Gbps` : `${l.mbps} Mbps`}</b>${ok ? ' ✅' : ' ⚠️ (צריך 1000. ראה ב"לטיפול" מה עושים)'}</p>`;
}

function speedAdvice(n, last, p) {
  const tips = [];
  if (n.link && !n.link.wifi && n.link.mbps && n.link.mbps < 1000) tips.push(`החיבור בכבל בין המחשב לנתב הוא רק ${n.link.mbps} מגה, ולכן הבדיקה לא יכולה לעלות על כ-${Math.round(n.link.mbps * 0.94)}. זה לא האינטרנט: בדרך כלל זה כבל פגום או תקע רופף. במסך "לטיפול" יש את השלבים לתיקון.`);
  if (n.connection === 'wifi') tips.push('המחשב הזה מחובר ב-Wi-Fi, ולכן הבדיקה מודדת גם את ה-Wi-Fi. כדי לבדוק את החבילה עצמה, חבר את המחשב לנתב בכבל.');
  if (p != null && p < 50) tips.push('המהירות נמוכה מחצי ממה שמשלמים עליו. כדאי לבדוק שוב בכבל, בשעה שקטה. אם זה חוזר כמה פעמים, אפשר לפנות לספק עם התוצאות מהיסטוריית הבדיקות למטה.');
  if (last.method !== 'ookla') tips.push('לבדיקה מדויקת יותר, כמו באתר speedtest.net: פתח PowerShell, כתוב <code>winget install Ookla.Speedtest.CLI</code> ולחץ Enter. מרכז הבית ימצא אותו לבד בבדיקה הבאה. (כשמרכז הבית מריץ את הבדיקה של Ookla, הוא מאשר את תנאי השימוש שלה בשמך.)');
  return tips.length ? `<div class="hint"><ul class="tips">${tips.map((t) => `<li>${t}</li>`).join('')}</ul></div>` : '';
}

function planCard(n) {
  if (n.plan && !ui.plan) return '';
  const d = ui.plan || { down: '', up: '' };
  return `<div class="card banner" data-key="plan"><div class="bi">📶</div><div class="bt"><b>כמה מהירות הספק מבטיח לך?</b><div class="mut small">כך נדע אם המהירות שנמדדת היא מה שאתה משלם עליו. המספר מופיע בחשבונית או באתר של הספק, למשל 1000 מגה.</div></div>
    <form class="plan-form" data-form="plan"><label>הורדה (מגה)<input class="inp" inputmode="numeric" data-plan="down" value="${attr(d.down)}" placeholder="1000"></label>
    <label>העלאה (לא חובה)<input class="inp" inputmode="numeric" data-plan="up" value="${attr(d.up)}" placeholder="100"></label>
    <button class="btn pri" type="submit">שמור</button>${n.plan ? '<button class="btn ghost" type="button" data-act="plan-cancel">ביטול</button>' : ''}</form></div>`;
}

function netTimeline(n) {
  const LBL = { u: 'תקין', s: 'איטי', p: 'נפילה קצרה', d: 'אין אינטרנט', n: 'אין מידע' };
  const slots = n.timeline.map((c, i) => ({ c, i })).reverse(); // newest first: in RTL "now" is on the right
  return `<div class="timeline net" aria-label="האינטרנט ב-24 השעות האחרונות">${slots.map(({ c, i }) => `<i class="${c}" title="${clock(Date.now() - (95 - i) * 900000)} · ${LBL[c]}"></i>`).join('')}</div>
    <div class="tl-axis"><span>עכשיו</span><span>לפני 6 שעות</span><span>לפני 12 שעות</span><span>לפני 18 שעות</span><span>לפני 24 שעות</span></div>
    <div class="legend"><span><i class="u"></i>תקין</span><span><i class="s"></i>איטי</span><span><i class="p"></i>נפילה קצרה</span><span><i class="d"></i>אין אינטרנט</span><span><i class="n"></i>המחשב כבוי / אין מידע</span></div>`;
}

function outagesList(n) {
  if (!n.outages.length) return '<p class="mut">לא היו נפילות מאז שמרכז הבית התחיל לעקוב. 🎉</p>';
  return `<ul class="events">${n.outages.slice(0, 20).map((o) => `<li data-key="o${o.start}"><span class="et">${dayTime(o.start)}</span><span>${o.end ? (o.unknownEnd ? 'נפילה, משך לא ידוע (המחשב כבה בזמן הנפילה)' : `נפל ל-${hDur(o.end - o.start)}`) : `<b class="lv-bad">נפל, עדיין אין אינטרנט</b>`}
    <span class="chip">${o.cause === 'home' ? '🏠 בעיה בבית (הנתב לא ענה)' : '🏢 אצל הספק'}</span></span></li>`).join('')}</ul>`;
}

function speedHistory(n) {
  const list = n.speedtests;
  if (list.length < 2) return '';
  const plan = n.plan && n.plan.down;
  const max = Math.max(plan || 0, ...list.map((x) => x.down || 0)) || 1;
  return `<div class="card" data-key="sp-hist"><h2>היסטוריית בדיקות מהירות</h2><div class="sp-hist">${list.slice(0, 14).map((x) => {
    const p = pctOfPlan(x.down, plan);
    return `<div class="sh" data-key="sh${x.t}"><span class="et">${dayTime(x.t)}</span><span class="shb"><i class="${pctCls(p)}" style="width:${Math.round(((x.down || 0) / max) * 100)}%"></i></span><span class="shv"><b>${mbps(x.down)}</b> / ${mbps(x.up)} מגה${p != null ? ` · ${p}%` : ''}</span></div>`;
  }).join('')}</div><p class="mut small">הפס מראה את מהירות ההורדה, המספר השני הוא ההעלאה.</p></div>`;
}

function cgnatCard(n) {
  const c = n.cgnat;
  if (c.state === 'cgnat') {
    return `<div class="card" data-key="cgnat"><h2>כתובת אינטרנט משותפת (CGNAT)${c.certain ? '' : ' – כנראה'}</h2>
      <p>ספק האינטרנט נותן לנתב שלך כתובת ${c.wanIp ? `${pii(c.wanIp)} ` : ''}שמשותפת לעוד לקוחות, ולא כתובת משלך.</p>
      <p class="mut">לגלישה, נטפליקס ושיחות וידאו זה לא משנה כלום. זה משנה רק אם רוצים לגשת מבחוץ למשהו בבית (מצלמה בלי אפליקציה של יצרן, שרת משחק, גישה מרחוק למחשב): זה לא יעבוד דרך "פתיחת פורטים" בנתב.</p>
      <p class="mut small">אם צריך גישה כזו: אפשר לבקש מהספק "כתובת IP ציבורית" (לפעמים בתשלום קטן).</p></div>`;
  }
  if (c.state === 'public') return `<div class="card" data-key="cgnat"><h2>כתובת אינטרנט</h2><p class="mut">לנתב יש כתובת ציבורית משלו (${pii(c.wanIp)}). אין כאן מה לעשות.</p></div>`;
  return '';
}

function speedSettings(n) {
  const opts = [[0, 'כבוי'], [3, 'כל 3 שעות'], [6, 'כל 6 שעות'], [12, 'כל 12 שעות'], [24, 'פעם ביום']];
  return `<div class="card" data-key="net-set"><h2>הגדרות</h2>
    <div class="set-row"><span>בדיקת מהירות אוטומטית</span><div class="seg wrap" role="group" aria-label="בדיקת מהירות אוטומטית">${opts.map(([h, l]) => `<button class="${n.speedIntervalHours === h ? 'on' : ''}" data-act="speed-every" data-val="${h}">${l}</button>`).join('')}</div></div>
    <div class="set-row"><span>החבילה שלך</span><span>${n.plan ? `<b>${n.plan.down} מגה</b>${n.plan.up ? ` הורדה, ${n.plan.up} העלאה` : ''}` : 'לא הוגדרה'} <button class="btn sm ghost" data-act="plan-edit">שנה</button></span></div>
    <details><summary class="mut" style="cursor:pointer">מה בדיוק נבדק?</summary><div class="mut small" style="margin-top:8px">
      <p>מרכז הבית בודק את <b>החיבור לאינטרנט</b>, לא אתרים מסוימים: פעם בדקה הוא שולח "פינג" (בקשה ריקה, בלי שום מידע) ל-${n.targets.map((t) => esc(t.name)).join(', ')} ולנתב. אם אף אחד מהם לא עונה פעמיים ברצף, זו נפילה. אם גם הנתב לא עונה, הבעיה בבית.</p>
      <p>בדיקת המהירות מורידה ומעלה קבצים ריקים מ-Cloudflare (או מ-Ookla, אם הותקן). שום מידע על הרשת או על המכשירים שלך לא נשלח.</p></div></details></div>`;
}

SCREENS.internet = () => {
  const n = S.data.internet;
  return `<div class="head"><div><h1>🌐 אינטרנט</h1><div class="mut">החיבור של הבית לאינטרנט, 24 שעות ביממה</div></div></div>
  <div class="stack">${planCard(n)}${netHero(n)}
  <div class="grid g2">${speedCard(n)}<div class="card" data-key="tl"><h2>24 השעות האחרונות</h2>${netTimeline(n)}</div></div>
  <div class="grid g2"><div class="card" data-key="outages"><h2>יומן נפילות</h2>${outagesList(n)}</div>${speedHistory(n) || cgnatCard(n) || ''}</div>
  ${speedHistory(n) ? cgnatCard(n) : ''}${speedSettings(n)}</div>`;
};

function netStat() {
  const n = S.data.internet;
  const st = NET_STATUS[n.status] || NET_STATUS.unknown;
  const last = n.speedtests[0];
  const p = last && n.plan ? pctOfPlan(last.down, n.plan.down) : null;
  return `<button class="card stat net-stat ${st.cls}" data-go="internet" data-key="net-stat"><span class="mut">אינטרנט</span><b style="font-size:20px">${st.icon} ${n.status === 'down' ? 'אין אינטרנט' : n.status === 'up' ? 'תקין' : n.status === 'slow' ? 'איטי' : n.status === 'flaky' ? 'לא יציב' : 'בודק…'}</b>
    <span class="dim small">${last ? `${mbps(last.down)} מגה${p != null ? ` · ${p}% מהחבילה` : ''}` : n.uptime24 != null ? `זמינות ${n.uptime24}%` : 'עוד לא נמדד'}</span></button>`;
}

// ---------- לטיפול ----------
const LEVELS = {
  urgent: { he: 'דחוף', icon: '🔴', cls: 'urgent' },
  recommended: { he: 'כדאי לטפל', icon: '🟠', cls: 'rec' },
  info: { he: 'לידיעתך', icon: '🔵', cls: 'info' },
};

function todoCard(it) {
  const L = LEVELS[it.level];
  const dev = it.deviceId && devById(it.deviceId);
  return `<div class="card todo ${L.cls}" data-key="todo-${attr(it.id)}">
    <div class="th"><span class="lvl ${L.cls}">${L.icon} ${L.he}</span>${dev ? `<button class="btn sm ghost" data-act="open" data-id="${attr(dev.id)}">${dev.icon} ${esc(dev.name)}</button>` : ''}</div>
    <h2>${esc(it.title)}</h2>
    <p><b>מה קרה:</b> ${esc(it.what)}</p>
    <p class="mut"><b>למה זה חשוב:</b> ${esc(it.why)}</p>
    ${it.details && it.details.length ? `<ul class="details pii">${it.details.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
    <div class="sub-h">מה עושים:</div>
    <ol class="steps">${it.steps.map((st) => `<li>${esc(st)}</li>`).join('')}</ol>
    <div class="row-btns">${(it.actions || []).map((a, i) => `<button class="btn ${i === 0 ? 'pri' : ''}" data-act="fix" data-id="${attr(it.id)}" data-i="${i}" ${ui.busy ? 'disabled' : ''}>${esc(a.label)}</button>`).join('')}</div>
    <div class="row-btns quiet"><button class="btn sm ghost" data-act="fix-snooze" data-id="${attr(it.id)}">⏰ תזכיר לי בעוד שבוע</button><button class="btn sm ghost" data-act="fix-mute" data-id="${attr(it.id)}">✓ זה בסדר, אל תציג שוב</button></div>
  </div>`;
}

SCREENS.todo = () => {
  const { items, hidden } = S.data.todo;
  const n = items.length;
  const groups = ['urgent', 'recommended', 'info'].map((lv) => [lv, items.filter((i) => i.level === lv)]).filter(([, l]) => l.length);
  return `<div class="head"><div><h1>🧰 לטיפול</h1><div class="mut">${n ? `${n === 1 ? 'דבר אחד' : `${n} דברים`} שכדאי לבדוק, מהדחוף ביותר` : 'אין כרגע שום דבר לטפל בו'}</div></div>
    <button class="btn" data-act="scan" ${S.data.scan.running ? 'disabled' : ''}>${S.data.scan.running ? '⏳ בודק…' : '🔄 בדוק הכל שוב'}</button></div>
  ${n ? groups.map(([lv, list]) => `<div data-key="tg-${lv}"><div class="group-title">${LEVELS[lv].icon} ${LEVELS[lv].he} <span class="badge">${list.length}</span></div><div class="stack">${list.map(todoCard).join('')}</div></div>`).join('')
    : `<div class="card empty" data-key="todo-empty"><div style="font-size:44px">🎉</div><h2>הכל תקין</h2><p class="mut">מרכז הבית בודק את הרשת כל ${S.data.scan.intervalMin} דקות. אם יימצא משהו, הוא יופיע כאן${S.data.telegram.stage === 'ready' ? ', ובעיה דחופה תגיע גם לטלגרם' : ''}.</p></div>`}
  ${hidden.length ? `<details class="card hidden-list" data-key="todo-hidden"><summary class="mut">הוסתרו (${hidden.length})</summary>
    ${hidden.map((h) => `<div class="hid" data-key="h-${attr(h.id)}"><span>${LEVELS[h.level].icon} ${esc(h.title)} <small class="mut">${h.muted ? '· סומן "זה בסדר"' : `· יחזור ב-${new Date(h.until).toLocaleDateString('he-IL')}`}</small></span><button class="btn sm ghost" data-act="fix-unhide" data-id="${attr(h.id)}">החזר לרשימה</button></div>`).join('')}</details>` : ''}`;
};

function todoHome() {
  const its = S.data.todo.items.filter((i) => i.level !== 'info');
  if (!its.length) return '';
  const urgent = its.some((i) => i.level === 'urgent');
  return `<div class="card banner todo-banner ${urgent ? 'urgent' : 'rec'}" data-key="todo-home"><div class="bi">${urgent ? '🔴' : '🟠'}</div>
    <div class="bt"><b>${its.length === 1 ? 'יש דבר אחד לטיפול' : `יש ${its.length} דברים לטיפול`}</b><div class="mut small">${its.slice(0, 3).map((i) => esc(i.title)).join(' · ')}</div></div>
    <button class="btn pri" data-go="todo">לטיפול</button></div>`;
}

function copyText(text) {
  // navigator.clipboard works only on https or localhost; on the home address (http://10.x) fall back to the old way.
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, () => false);
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  return Promise.resolve(ok);
}

async function fixCall(id, action, extra = {}) {
  ui.busy = true; render();
  try { const r = await api('/api/fix', { id, action, ...extra }); if (r.message) toast(r.message); } catch (err) { toast(err.message); } finally { ui.busy = false; await refresh(); }
}

async function runFix(it, a) {
  if (a.action === 'copy-isp-message') {
    if (await copyText(a.text)) toast('ההודעה הועתקה. הדבק אותה בצ\'אט או במייל של הספק.');
    else { ui.modal = { title: 'העתק את ההודעה', text: a.text, ok: 'סגור', run: async () => {} }; render(); }
    return;
  }
  if (a.action === 'open-url') { window.open(a.url, '_blank', 'noopener'); return; }
  if (a.action === 'identify') { openDevice(it.deviceId, 'name'); return; }
  if (a.action === 'go-internet') { go('internet'); return; }
  if (a.confirm) {
    ui.modal = { title: a.label, text: a.confirm, ok: 'כן, ' + a.label, danger: true, run: () => fixCall(it.id, a.action, { confirm: true }) };
    render();
    return;
  }
  await fixCall(it.id, a.action);
  if (a.action === 'speedtest') go('internet');
}

// ---------- אבטחה ----------
const RISK = { danger: { he: 'מסוכן', cls: 'bad' }, attention: { he: 'כדאי לדעת', cls: 'warn' }, ok: { he: 'תקין', cls: 'ok' } };

SCREENS.security = () => {
  const r = S.data.security;
  const g = r.grade;
  const devs = r.devices;
  return `<div class="head"><div><h1>🛡️ אבטחה</h1><div class="mut">עד כמה הרשת הביתית שלך מוגנת, ומה פתוח בכל מכשיר</div></div></div>
  <div class="stack">
  <div class="card sec-hero ${g.cls}" data-key="sec-hero">
    <div class="ring ${g.cls}" style="--p:${r.score}"><div><b>${r.score}</b><small>מתוך 100</small></div></div>
    <div class="sh-t"><h2>${g.he}</h2><p class="mut">${esc(g.text)}</p>
      ${r.lost.length ? `<details><summary class="mut small" style="cursor:pointer">למה לא 100?</summary><ul class="lost">${r.lost.map((l) => `<li><b>−${l.points}</b> ${esc(l.why)}</li>`).join('')}</ul></details>` : ''}</div>
  </div>
  <div class="card" data-key="sec-checks"><h2>בדיקות</h2><div class="checks">${r.checks.map((c) => `<div class="chk ${c.ok ? 'ok' : 'no'}" data-key="c-${c.id}"><span class="ci">${c.ok ? '✅' : '⚠️'}</span>
    <span class="ct"><b>${esc(c.title)}</b><small class="mut">${esc(c.ok ? c.detail : c.bad)}</small></span>${!c.ok && c.go ? `<button class="btn sm" data-go="${c.go}">${c.go === 'todo' ? 'לטיפול' : 'להגדרות'}</button>` : ''}</div>`).join('')}</div></div>
  <div class="card" data-key="sec-ports"><h2>מה פתוח בכל מכשיר</h2>
    <p class="mut small">"פורט" הוא שירות שהמכשיר מציע לשאר הרשת, למשל דף ניהול או שיתוף קבצים. רוב השירותים תקינים ונחוצים. כאן מסומן מה כדאי להכיר.</p>
    ${devs.length ? `<div class="sec-devs">${devs.map((d) => `<details class="sec-dev ${RISK[d.worst].cls}" data-key="sd-${attr(d.id)}" ${d.worst === 'danger' ? 'open' : ''}>
      <summary><span class="sd-i">${d.icon}</span><span class="sd-n"><b>${esc(d.name)}</b><small class="mut">${esc(d.typeHe)} · ${d.ports.length === 1 ? 'שירות אחד' : `${d.ports.length} שירותים`}</small></span><span class="chip ${RISK[d.worst].cls}">${RISK[d.worst].he}</span></summary>
      <div class="sd-ports">${d.ports.map((p) => `<div class="sp"><code>${p.port}</code><span>${esc(p.info)}${p.why ? `<small class="mut"> – ${esc(p.why)}</small>` : ''}</span><span class="chip ${RISK[p.risk].cls}">${RISK[p.risk].he}</span></div>`).join('')}
      <button class="btn sm ghost" data-act="open" data-id="${attr(d.id)}">פתח את המכשיר</button></div></details>`).join('')}</div>`
      : '<p class="mut">אף מכשיר לא מציע שירותים לרשת.</p>'}
    <p class="mut small">${r.counts.devices - r.counts.withPorts} מכשירים נוספים לא מציעים שום שירות לרשת (טלפונים, למשל). זה הכי בטוח.</p></div>
  <div class="card" data-key="sec-tips"><h2>עוד דרכים לשמור על הרשת</h2><ul class="tips">
    <li><b>רשת נפרדת למכשירים חכמים:</b> ב-Deco יש "רשת IoT". אם תחבר אליה את המכשירים החכמים (שקעים, תמי 4, מזגן), מכשיר חכם פרוץ יתקשה יותר להגיע למחשבים ולטלפונים.</li>
    <li><b>רשת אורחים:</b> באפליקציית Deco ← Wi-Fi ← "רשת אורחים". תן לאורחים אותה, במקום את הסיסמה של הבית.</li>
    <li><b>עדכונים:</b> פעם בכמה חודשים בדוק באפליקציית Deco ובטלוויזיות שיש עדכון תוכנה, והתקן.</li>
  </ul><p class="mut small">את הסיסמאות של הרשת ושל הנתב מרכז הבית לא בודק, כי הוא לא מבקש ולא שומר אותן.</p></div>
  </div>`;
};

// ---------- מפה ----------
const MW = 100, MH = 70;
const MAP = { local: null, src: null, saveT: null, pendingUntil: 0 };
// A local copy of the layout that we edit; it follows the server only while nothing is being dragged or saved.
function mapData() {
  if (!MAP.local || (MAP.src !== S.data.map && !ui.drag && Date.now() > MAP.pendingUntil)) {
    MAP.local = JSON.parse(JSON.stringify(S.data.map));
    MAP.src = S.data.map;
  }
  return MAP.local;
}
function saveLayout(msg) {
  MAP.pendingUntil = Date.now() + 5000;
  clearTimeout(MAP.saveT);
  MAP.saveT = setTimeout(async () => {
    try {
      const r = await api('/api/map', { rooms: MAP.local.rooms, devices: MAP.local.devices });
      if (msg) toast(msg); else if (r.moved) toast('החדר של המכשיר עודכן');
    } catch (err) { toast(err.message); }
    await refresh();
    MAP.pendingUntil = 0;
  }, 250);
}
const TEMPLATE = [['סלון', 2, 2, 38, 30], ['מטבח', 40, 2, 22, 20], ['חדר שינה', 64, 2, 34, 24], ['חדר ילדים', 64, 28, 34, 22], ['חדר עבודה', 2, 34, 26, 22], ['אמבטיה', 40, 24, 22, 14], ['מרפסת', 2, 58, 40, 10]];

function heatColor(m) { return m >= 150 ? '#34d399' : m >= 60 ? '#a3e635' : m >= 20 ? '#ffa94d' : '#ff5d6c'; }
function heatLayer(points) {
  if (!points.length) return '';
  const cells = [];
  const S2 = 2.5;
  for (let y = 0; y < MH; y += S2) {
    for (let x = 0; x < MW; x += S2) {
      const cx = x + S2 / 2, cy = y + S2 / 2;
      let num = 0, den = 0, near = Infinity;
      for (const p of points) {
        const d2 = (p.x - cx) ** 2 + (p.y - cy) ** 2;
        near = Math.min(near, d2);
        const w = 1 / Math.max(1, d2);
        num += w * p.mbps; den += w;
      }
      if (near > 22 * 22) continue; // too far from any measurement: show nothing rather than guess
      cells.push(`<rect x="${x}" y="${y}" width="${S2}" height="${S2}" fill="${heatColor(num / den)}"/>`);
    }
  }
  return `<g class="heat" filter="url(#soft)">${cells.join('')}</g>`;
}

function planSvg(m, mode) {
  const devs = S.data.devices;
  const pins = Object.entries(m.devices).map(([id, p]) => [devById(id), p]).filter(([d]) => d);
  const wifi = S.data.map.wifi || [];
  return `<svg class="plan mode-${mode}" viewBox="0 0 ${MW} ${MH}" data-key="plan" role="img" aria-label="מפת הבית">
    <defs><filter id="soft" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="1.4"/></filter><pattern id="grid" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" fill="none" stroke="rgba(255,255,255,.05)" stroke-width=".2"/></pattern></defs>
    <rect class="floor" x="0" y="0" width="${MW}" height="${MH}" fill="url(#grid)"/>
    ${mode === 'wifi' ? heatLayer(wifi) : ''}
    ${m.rooms.map((r) => `<g class="room ${ui.mapSel === r.id ? 'sel' : ''}" data-room="${attr(r.id)}" data-key="r-${attr(r.id)}" transform="translate(${r.x} ${r.y})">
      <rect class="rb" width="${r.w}" height="${r.h}" rx="1.2"/><text class="rn" x="${r.w / 2}" y="3.6">${esc(r.name)}</text>
      ${mode === 'rooms' ? `<rect class="rz" data-rz="${attr(r.id)}" x="${r.w - 3.4}" y="${r.h - 3.4}" width="3.4" height="3.4" rx=".6"/>` : ''}</g>`).join('')}
    ${mode === 'wifi' ? wifi.map((p) => {
      // The number goes above the dot, or below it when that would cover a room's name.
      const below = m.rooms.some((r) => p.x >= r.x && p.x <= r.x + r.w && p.y - r.y < 7 && p.y >= r.y);
      return `<g class="wp" data-wp="${p.t}" data-key="w${p.t}" transform="translate(${p.x} ${p.y})"><circle class="hit" r="3.2"/><circle r="1.6" fill="${heatColor(p.mbps)}"/><text y="${below ? 4.2 : -2.4}">${Math.round(p.mbps)}</text></g>`;
    }).join('') : ''}
    ${pins.map(([d, p]) => `<g class="pin ${d.online ? 'on' : 'off'}" data-dev="${attr(d.id)}" data-key="p-${attr(d.id)}" transform="translate(${p.x} ${p.y})">
      <circle class="pb" r="2.7"/><text class="pi" y="1.1">${d.icon}</text><circle class="pd" cx="2" cy="-2" r=".8"/><title>${esc(d.name)}</title></g>`).join('')}
  </svg>`;
}

SCREENS.map = () => {
  const m = mapData();
  const mode = ui.mapMode || (m.rooms.length ? 'devices' : 'rooms');
  const placed = new Set(Object.keys(m.devices));
  const tray = S.data.devices.filter((d) => !placed.has(d.id)).sort((a, b) => b.online - a.online || a.name.localeCompare(b.name, 'he'));
  const sel = m.rooms.find((r) => r.id === ui.mapSel);
  const placingDev = mode === 'devices' && ui.placing && devById(ui.placing);
  const knownRooms = S.data.rooms.filter((n) => !m.rooms.some((r) => r.name === n));
  const wifi = S.data.map.wifi || [];
  let panel = '';
  if (mode === 'rooms') {
    panel = m.rooms.length ? `<div class="card" data-key="rooms-panel">
      ${sel ? `<form class="room-form" data-form="room"><label>שם החדר<input class="inp" data-roomname value="${attr(ui.roomName)}" maxlength="32"></label><button class="btn pri" type="submit">שמור שם</button><button class="btn danger" type="button" data-act="room-del">מחק חדר</button><button class="btn ghost" type="button" data-act="room-unsel">סגור</button></form>`
        : '<p class="mut small">גרור חדר כדי להזיז אותו, ואת הריבוע בפינה כדי לשנות גודל. לחיצה על חדר: שינוי שם או מחיקה.</p>'}
      <div class="row-btns"><button class="btn" data-act="room-add">➕ הוסף חדר</button>${knownRooms.map((n) => `<button class="btn sm ghost" data-act="room-add" data-name="${attr(n)}">➕ ${esc(n)}</button>`).join('')}</div></div>`
      : `<div class="card" data-key="rooms-empty"><h2>בוא נצייר את הבית</h2><p class="mut">אפשר להתחיל מתבנית של דירה ולשנות אותה (להזיז, לשנות גודל ושמות), או להוסיף חדרים אחד-אחד.</p>
        <div class="row-btns"><button class="btn pri" data-act="room-template">התחל מתבנית</button><button class="btn" data-act="room-add">➕ הוסף חדר</button></div></div>`;
  } else if (mode === 'devices') {
    panel = `<div class="card" data-key="tray"><h2>מכשירים שעוד לא על המפה <span class="badge">${tray.length}</span></h2>
      ${placingDev ? `<div class="hint place">👇 עכשיו לחץ במפה על המקום של <b>${esc(placingDev.name)}</b> <button class="btn sm ghost" data-act="place-cancel">ביטול</button></div>`
        : '<p class="mut small">לחץ על מכשיר ואז על המקום שלו במפה (במחשב אפשר גם לגרור). החדר יירשם גם במסך "מכשירים". כדי להזיז מכשיר, גרור אותו במפה. כדי להוריד אותו, גרור אותו אל מחוץ למפה. לחיצה על מכשיר במפה פותחת אותו.</p>'}
      ${tray.length ? `<div class="tray">${tray.map((d) => `<button class="chip-dev ${d.online ? '' : 'off'} ${ui.placing === d.id ? 'sel' : ''}" data-tray="${attr(d.id)}" data-key="t-${attr(d.id)}"><span>${d.icon}</span>${esc(d.name)}</button>`).join('')}</div>` : '<p class="mut">כל המכשירים על המפה. 🎉</p>'}</div>`;
  } else {
    panel = `<div class="card" data-key="wifi-panel"><h2>📶 מפת Wi-Fi</h2>
      ${S.data.viaLocalhost ? '<div class="hint warn">את המדידה עושים <b>מהטלפון</b>: פתח את מרכז הבית בטלפון, עבור למסך "מפה" ← "Wi-Fi".</div>' : ''}
      <ol class="steps"><li>עמוד עם הטלפון במקום כלשהו בבית.</li><li>לחץ על המקום הזה במפה. הטלפון ימדוד כמה מהר הוא מקבל מידע מהמחשב (3 שניות).</li><li>חזור על זה בכמה מקומות. כל חדר, ובמיוחד מקומות שבהם האינטרנט מרגיש איטי.</li><li>מדידה שנראית לא נכונה? לחץ על העיגול שלה כדי למחוק אותה, ומדוד שוב.</li></ol>
      <div class="legend"><span><i style="background:#34d399"></i>מצוין (150+ מגה)</span><span><i style="background:#a3e635"></i>טוב</span><span><i style="background:#ffa94d"></i>חלש</span><span><i style="background:#ff5d6c"></i>גרוע (פחות מ-20)</span></div>
      <p class="mut small">המדידה היא בין הטלפון למחשב שבו רץ מרכז הבית, בתוך הבית בלבד. היא לא משתמשת באינטרנט. כדי שהתוצאה תשקף את ה-Wi-Fi, עדיף שהמחשב יהיה מחובר לנתב בכבל.</p>
      ${ui.measuring ? '<p class="lv-good">⏳ מודד… אל תזוז</p>' : ''}
      ${wifi.length ? `<div class="row-btns"><span class="mut small">${wifi.length} מדידות</span><button class="btn sm danger" data-act="wifi-clear">מחק את כל המדידות</button></div>` : ''}</div>`;
  }
  return `<div class="head"><div><h1>🗺️ מפה</h1><div class="mut">הבית שלך, החדרים, ואיפה ה-Wi-Fi חזק</div></div></div>
  <div class="seg map-seg" role="group" aria-label="מצב"><button class="${mode === 'devices' ? 'on' : ''}" data-act="map-mode" data-val="devices">📱 מכשירים</button><button class="${mode === 'rooms' ? 'on' : ''}" data-act="map-mode" data-val="rooms">✏️ חדרים</button><button class="${mode === 'wifi' ? 'on' : ''}" data-act="map-mode" data-val="wifi">📶 Wi-Fi</button></div>
  ${mode === 'devices' ? panel : ''}
  <div class="plan-wrap">${planSvg(m, mode)}</div>
  ${mode === 'devices' ? '' : panel}`;
};

// --- map pointer handling (works with a mouse and with a finger) ---
function svgPoint(svg, e) {
  const pt = svg.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}
document.addEventListener('pointerdown', (e) => {
  if (ui.route !== 'map' || e.button > 0) return;
  const svg = document.querySelector('svg.plan');
  const mode = ui.mapMode || (mapData().rooms.length ? 'devices' : 'rooms');
  const m = mapData();
  const tray = e.target.closest('[data-tray]');
  const rz = e.target.closest('[data-rz]');
  const room = e.target.closest('[data-room]');
  const pin = e.target.closest('[data-dev]');
  if (tray && mode === 'devices') {
    if (e.pointerType !== 'mouse') return; // a finger taps: choose the device, then tap its place on the map
    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost'; ghost.textContent = tray.textContent;
    document.body.appendChild(ghost);
    ui.drag = { kind: 'tray', id: tray.dataset.tray, ghost, sx: e.clientX, sy: e.clientY, moved: false };
  } else if (svg && svg.contains(e.target)) {
    const p = svgPoint(svg, e);
    if (mode === 'rooms' && rz) { const r = m.rooms.find((x) => x.id === rz.dataset.rz); ui.drag = { kind: 'resize', r, p0: p, w0: r.w, h0: r.h, el: rz.closest('[data-room]') }; }
    else if (mode === 'rooms' && room) { const r = m.rooms.find((x) => x.id === room.dataset.room); ui.drag = { kind: 'room', r, p0: p, x0: r.x, y0: r.y, el: room, moved: false }; }
    else if (mode === 'devices' && ui.placing && !pin) {
      m.devices[ui.placing] = { x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 };
      ui.placing = null; saveLayout(); render(); return;
    }
    else if (mode === 'devices' && pin) { const id = pin.dataset.dev; ui.drag = { kind: 'pin', id, p0: p, o: { ...m.devices[id] }, el: pin, moved: false }; }
    else if (mode === 'wifi' && e.target.closest('[data-wp]')) { askDeleteWifi(Number(e.target.closest('[data-wp]').dataset.wp)); return; }
    else if (mode === 'wifi') { measureAt(p); return; }
    else return;
  } else return;
  e.preventDefault();
  try { e.target.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
});
document.addEventListener('pointermove', (e) => {
  const d = ui.drag;
  if (!d) return;
  e.preventDefault();
  if (d.kind === 'tray') {
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 6) d.moved = true;
    d.ghost.style.left = `${e.clientX}px`; d.ghost.style.top = `${e.clientY}px`;
    return;
  }
  const svg = document.querySelector('svg.plan');
  const p = svgPoint(svg, e);
  const dx = p.x - d.p0.x, dy = p.y - d.p0.y;
  if (Math.hypot(dx, dy) > 0.8) d.moved = true;
  if (d.kind === 'room') {
    d.r.x = Math.round(Math.min(MW - d.r.w, Math.max(0, d.x0 + dx)) * 2) / 2;
    d.r.y = Math.round(Math.min(MH - d.r.h, Math.max(0, d.y0 + dy)) * 2) / 2;
    d.el.setAttribute('transform', `translate(${d.r.x} ${d.r.y})`);
  } else if (d.kind === 'resize') {
    d.r.w = Math.round(Math.min(MW - d.r.x, Math.max(6, d.w0 + dx)) * 2) / 2;
    d.r.h = Math.round(Math.min(MH - d.r.y, Math.max(6, d.h0 + dy)) * 2) / 2;
    d.el.querySelector('.rb').setAttribute('width', d.r.w); d.el.querySelector('.rb').setAttribute('height', d.r.h);
    d.el.querySelector('.rn').setAttribute('x', d.r.w / 2);
    const h = d.el.querySelector('.rz'); h.setAttribute('x', d.r.w - 3.4); h.setAttribute('y', d.r.h - 3.4);
  } else if (d.kind === 'pin') {
    d.x = d.o.x + dx; d.y = d.o.y + dy;
    d.el.setAttribute('transform', `translate(${d.x} ${d.y})`);
  }
}, { passive: false });
function endDrag(e) {
  const d = ui.drag;
  if (!d) return;
  const m = mapData(); // still the copy that was being dragged (ui.drag is set)
  ui.drag = null;
  if (d.kind === 'tray') {
    d.ghost.remove();
    const svg = document.querySelector('svg.plan');
    const box = svg && svg.getBoundingClientRect();
    if (d.moved && box && e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom) {
      const p = svgPoint(svg, e);
      m.devices[d.id] = { x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 };
      saveLayout();
    } else if (!d.moved) ui.placing = ui.placing === d.id ? null : d.id;
  } else if (d.kind === 'pin') {
    if (!d.moved) { render(); openDevice(d.id); return; }
    if (d.x < -1 || d.y < -1 || d.x > MW + 1 || d.y > MH + 1) { delete m.devices[d.id]; saveLayout('המכשיר הורד מהמפה'); }
    else { m.devices[d.id] = { x: Math.round(Math.min(MW, Math.max(0, d.x)) * 2) / 2, y: Math.round(Math.min(MH, Math.max(0, d.y)) * 2) / 2 }; saveLayout(); }
  } else if (d.kind === 'room' && !d.moved) {
    ui.mapSel = d.r.id; ui.roomName = d.r.name;
  } else saveLayout();
  render();
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', (e) => { if (ui.drag && ui.drag.ghost) ui.drag.ghost.remove(); ui.drag = null; MAP.pendingUntil = 0; render(); });

function askDeleteWifi(t) {
  const p = (S.data.map.wifi || []).find((x) => x.t === t);
  if (!p || ui.measuring) return;
  ui.modal = { title: `למחוק את המדידה הזו (${Math.round(p.mbps)} מגה)?`,
    text: `נמדדה ${dayTime(p.t)}${p.ms != null ? `, זמן תגובה ${p.ms} מילישניות` : ''}. אחרי המחיקה אפשר ללחוץ שוב על אותו מקום ולמדוד מחדש.`,
    ok: 'כן, מחק', danger: true,
    run: async () => { await api('/api/map', { action: 'wifi-del', t, confirm: true }); toast('המדידה נמחקה'); await refresh(); } };
  render();
}

async function measureAt(p) {
  if (ui.measuring) return;
  if (S.data.viaLocalhost) { toast('את המדידה עושים מהטלפון, לא מהמחשב עצמו'); return; }
  ui.measuring = true; render();
  try {
    const lat = [];
    for (let i = 0; i < 4; i++) { const t = performance.now(); await fetch('/api/wifitest?bytes=0', { cache: 'no-store' }); lat.push(performance.now() - t); }
    let bytes = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 3000) {
      const r = await fetch(`/api/wifitest?bytes=${2 * 1024 * 1024}&r=${Math.random()}`, { cache: 'no-store' });
      bytes += (await r.arrayBuffer()).byteLength;
    }
    const mbps = (bytes * 8) / ((performance.now() - t0) / 1000) / 1e6;
    lat.sort((a, b) => a - b);
    await api('/api/map', { action: 'wifi', point: { x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2, mbps: Math.round(mbps * 10) / 10, ms: Math.round(lat[1]) } });
    toast(`נמדד כאן: ${Math.round(mbps)} מגה${mbps < 20 ? ' – חלש' : mbps < 60 ? ' – בינוני' : ''}`);
  } catch (err) { toast('המדידה נכשלה. בדוק שהטלפון מחובר ל-Wi-Fi של הבית'); }
  ui.measuring = false;
  await refresh();
}

// ---------- settings ----------
const PREFS = [
  ['urgent', 'נמצאה בעיה דחופה', 'למשל מצלמה בלי סיסמה, או מכשיר שאפשר להשתלט עליו מהרשת'],
  ['newDevice', 'מכשיר חדש הצטרף לרשת', 'הכי חשוב: כך תדע אם מישהו זר התחבר'],
  ['internet', 'האינטרנט נפל וחזר', 'ההודעה נשלחת כשהאינטרנט חוזר, עם משך הנפילה'],
  ['speedLow', 'המהירות נמוכה מחצי מהחבילה', 'רק בבדיקה האוטומטית'],
  ['presence', 'מישהו הגיע הביתה או יצא', 'רק לטלפונים שנתת להם שם'],
  ['link', 'החיבור בכבל של המחשב ירד ל-100', 'וגם כשהוא חוזר ל-1000. כך תדע מתי הכבל "משתגע"'],
  ['names', 'לכלול שמות מכשירים בהודעה', 'בלי זה ההודעה כללית, למשל "מכשיר חדש הצטרף"'],
  ['commands', 'לענות לשאלות שלי בטלגרם', 'שלח לבוט "מצב", "מהירות", "מי בבית" או "לטיפול", מכל מקום, ותקבל תשובה מהבית'],
];

function telegramCard() {
  const t = S.data.telegram;
  const head = `<div class="ch"><h2>✈️ התראות לטלגרם</h2>${t.stage === 'ready' ? '<span class="chip on">● מחובר</span>' : ''}</div>`;
  if (t.stage === 'none') {
    return `<div class="card" data-key="tg">${head}
    <p class="mut">מרכז הבית ישלח לך הודעה בטלגרם כשמכשיר חדש מצטרף לרשת, כשהאינטרנט נופל, ועוד. לשם כך יוצרים "בוט" – חשבון טלגרם קטן שרק שולח לך הודעות. זה לוקח 2 דקות.</p>
    <div class="hint">💡 הכי נוח לעשות את זה <b>מהטלפון</b>: פתח בו את מרכז הבית (כשאתה בבית), ואז תוכל להעתיק ולהדביק בין טלגרם לכאן.</div>
    <ol class="steps">
      <li>בטלגרם, פתח את <a href="https://t.me/BotFather" target="_blank" rel="noopener"><b>@BotFather</b></a> (עם וי כחול) ולחץ <b>Start</b> (התחל).</li>
      <li>שלח לו: <code>/newbot</code></li>
      <li>הוא ישאל איך לקרוא לבוט. כתוב למשל: <b>מרכז הבית</b></li>
      <li>הוא ישאל שם משתמש באנגלית שנגמר ב-bot. כתוב משהו ייחודי, למשל <code>myhome_hub_2026_bot</code> (אם תפוס, נסה שם אחר).</li>
      <li>הוא ישלח הודעה עם <b>טוקן</b>: שורה ארוכה שנראית כך <code>1234567890:AAH…</code>. לחץ עליה כדי להעתיק, והדבק כאן:</li>
    </ol>
    <form class="tg-form" data-form="tg-token"><input class="inp" type="password" data-tg="token" value="${attr(ui.tgToken)}" placeholder="הדבק כאן את הטוקן" autocomplete="off" spellcheck="false" aria-label="טוקן הבוט">
      <button class="btn pri" type="submit" ${ui.busy ? 'disabled' : ''}>${ui.busy ? '⏳ בודק…' : 'חבר'}</button></form>
    <p class="mut small">🔒 הטוקן הוא כמו סיסמה של הבוט. הוא נשמר רק במחשב שלך ולא מוצג שוב. ההודעות עוברות דרך טלגרם, ולכן טלגרם יכול לראות את הטקסט שלהן.</p></div>`;
  }
  if (t.stage === 'chat') {
    const link = `https://t.me/${encodeURIComponent(t.botUsername)}`;
    return `<div class="card" data-key="tg">${head}
    <p>✅ הבוט <b class="ltr">@${esc(t.botUsername)}</b> מוכן. נשאר צעד אחד, כדי שהבוט יידע לאן לשלוח:</p>
    <ol class="steps">
      <li><a class="btn sm" href="${attr(link)}" target="_blank" rel="noopener">פתח את הבוט בטלגרם</a></li>
      <li>לחץ למטה <b>Start</b> (התחל).</li>
      <li>חזור לכאן ולחץ:</li></ol>
    <div class="row-btns"><button class="btn pri" data-act="tg-find" ${ui.busy ? 'disabled' : ''}>${ui.busy ? '⏳ מחפש…' : 'לחצתי Start'}</button><button class="btn ghost" data-act="tg-reset">התחל מחדש עם בוט אחר</button></div></div>`;
  }
  return `<div class="card" data-key="tg">${head}
    <p class="mut">ההודעות נשלחות ל<b>${esc(t.chatName || 'טלגרם שלך')}</b> דרך הבוט <b class="ltr">@${esc(t.botUsername)}</b>.</p>
    ${t.lastError ? `<div class="hint warn">⚠️ השליחה האחרונה נכשלה: ${esc(t.lastError)}${t.waiting ? ` (${t.waiting} הודעות ממתינות וישלחו כשיהיה חיבור)` : ''}</div>` : ''}
    <h3 class="sub">על מה לשלוח הודעה?</h3>
    <div class="prefs">${PREFS.map(([k, he, sub]) => `<label class="pref"><input type="checkbox" data-pref="${k}" ${t.prefs[k] ? 'checked' : ''}><span><b>${he}</b><small class="mut">${sub}</small></span></label>`).join('')}</div>
    ${t.prefs.commands ? `<div class="hint"><b>💬 אפשר גם לשאול את הבוט, מכל מקום:</b> שלח לו <b>מצב</b>, <b>מהירות</b>, <b>מי בבית</b>, <b>מכשירים</b> או <b>לטיפול</b>, והוא יענה מהבית תוך כמה שניות. הוא עונה רק לך${t.chatName ? ` (${esc(t.chatName)})` : ''}, ולא לאף אחד אחר.${t.botError ? `<br>⚠️ ${esc(t.botError)}` : ''}</div>` : ''}
    <div class="row-btns"><button class="btn" data-act="tg-test" ${ui.busy ? 'disabled' : ''}>🔔 שלח הודעת בדיקה</button><button class="btn danger" data-act="tg-disconnect">נתק את טלגרם</button></div></div>`;
}

SCREENS.settings = () => `<div class="head"><div><h1>⚙️ הגדרות</h1></div></div>
  <div class="stack">${telegramCard()}
  <div class="card soon-list" data-key="soon"><h2>בקרוב כאן</h2><ul class="mut"><li>קוד PIN לפתיחה מהטלפון</li><li>תדירות הסריקה</li></ul>
    <p class="mut small">את תדירות בדיקת המהירות ואת החבילה שלך מגדירים במסך <a href="#/internet" data-go="internet">אינטרנט</a>.</p></div></div>`;

async function tgCall(body, okMsg) {
  ui.busy = true; render();
  try {
    const r = await api('/api/telegram', body);
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg);
    return r;
  } catch (err) { toast(err.message); return null; } finally { ui.busy = false; await refresh(); }
}

// ---------- device drawer ----------
function timeline(av) {
  const now = Date.now();
  const SLOT = 30 * 60 * 1000;
  const slots = Array.from({ length: 48 }, () => null);
  for (const [t, up] of av || []) {
    const i = 47 - Math.floor((now - t) / SLOT);
    if (i >= 0 && i < 48) slots[i] = slots[i] === 1 || up ? 1 : 0;
  }
  const upCount = (av || []).filter((x) => x[1]).length;
  const pct = av && av.length ? Math.round((upCount / av.length) * 100) : null;
  return `<div class="timeline" aria-label="זמינות ב-24 השעות האחרונות">${slots.slice().reverse().map((s) => `<i class="${s === 1 ? 'u' : s === 0 ? 'd' : 'n'}"></i>`).join('')}</div>
  <div class="tl-axis"><span>עכשיו</span><span>לפני 12 שעות</span><span>לפני 24 שעות</span></div>
  <p class="mut small">${pct == null ? 'עוד אין מספיק מידע.' : `מחובר ב-${pct}% מהבדיקות. ירוק = מחובר, אדום = לא נמצא, ריק = מרכז הבית לא פעל.`}</p>`;
}

function drawer() {
  const x = devById(ui.drawer);
  if (!x) return '';
  const dft = ui.draft || {};
  const types = S.data.types;
  const ports = x.ports || [];
  const services = x.mdns ? Object.keys(x.mdns.services || {}) : [];
  const isPhone = x.type === 'phone' || x.type === 'laptop' || x.type === 'tablet';
  const isMe = S.data.me && S.data.me.id === x.id;
  const rows = [
    ['מצב', x.online ? '<span class="chip on">● מחובר</span>' : `<span class="chip off">לא מחובר · נראה ${ago(x.lastSeen)}</span>`],
    ['כתובת IP', pii(x.ip)],
    ['כתובת MAC', x.mac ? `${pii(x.mac)}${x.randomMac ? ' <span class="chip">פרטית</span>' : ''}` : 'לא ידועה'],
    ['יצרן', x.vendor ? esc(x.vendor) : x.randomMac ? 'לא ידוע (כתובת פרטית)' : 'לא ידוע'],
    x.model && ['דגם', esc(x.model)],
    ['נראה לראשונה', dayTime(x.firstSeen)],
    x.ipHistory && x.ipHistory.length && ['כתובות קודמות', x.ipHistory.map((h) => pii(h.ip)).join(', ')],
    x.network && ['רשת', pii(x.network)],
  ].filter(Boolean);
  return `<div class="scrim" data-act="close"></div>
<div class="drawer" role="dialog" aria-modal="true" aria-label="${attr(x.name)}" data-key="drawer-${attr(x.id)}">
  <div class="dh"><div class="ico">${x.icon}</div><div><h2>${esc(x.name)}</h2><div class="mut small">${esc([x.typeHe, x.vendorShort, x.room].filter(Boolean).join(' · '))}</div></div>
    <button class="btn sm ghost x" data-act="close" aria-label="סגור">✕</button></div>

  ${isPhone && !x.named ? `<div class="hint">${isMe
    ? '👋 זה המכשיר שממנו אתה גולש עכשיו. כתוב למטה של מי הוא.'
    : `<b>איך יודעים של מי ${x.type === 'phone' ? 'הטלפון' : x.type === 'tablet' ? 'הטאבלט' : 'המחשב'} הזה?</b><ol>
      <li>הכי קל: פתח את מרכז הבית <b>מהטלפון עצמו</b>, בכתובת ${S.data.host.urls.map((u) => `<b class="pii ltr">${esc(u)}</b>`).join(' או ')} – ויופיע כפתור "זה המכשיר שלי".</li>
      <li>או: בטלפון, הגדרות ← Wi-Fi ← ⓘ ליד הרשת. אם "כתובת Wi-Fi" היא ${pii(x.mac || '')}, או כתובת ה-IP היא ${pii(x.ip)} – זה הוא.</li></ol>`}</div>` : ''}

  <section><h3>זיהוי</h3>
    <form class="form" data-form="identify" data-id="${attr(x.id)}">
      <label>שם<input class="inp" name="name" data-draft="name" value="${attr(dft.name)}" placeholder="${attr(x.autoName || 'למשל: הטלפון של דנה')}" maxlength="48" autocomplete="off"></label>
      <div class="row">
        <label style="flex:1">סוג<select class="inp" name="type" data-draft="type">${Object.entries(types).map(([k, v]) => `<option value="${k}" ${dft.type === k ? 'selected' : ''}>${v.icon} ${esc(v.he)}${k === x.autoType ? ' (זיהוי אוטומטי)' : ''}</option>`).join('')}</select></label>
        <label style="flex:1">חדר<input class="inp" name="room" data-draft="room" list="rooms" value="${attr(dft.room)}" placeholder="סלון, מטבח…" maxlength="32" autocomplete="off"></label>
      </div>
      <datalist id="rooms">${[...new Set([...S.data.rooms, 'סלון', 'מטבח', 'חדר שינה', 'חדר ילדים', 'חדר עבודה', 'מרפסת'])].map((r) => `<option value="${attr(r)}">`).join('')}</datalist>
      <div class="row"><button class="btn pri" type="submit">שמור</button>${x.named || x.room || x.type !== x.autoType ? '<button class="btn ghost" type="button" data-act="reset-id">חזור לזיהוי האוטומטי</button>' : ''}</div>
    </form></section>

  <section><h3>זמינות ב-24 השעות האחרונות</h3>${timeline(x.availability)}</section>
  <section><h3>מידע</h3><table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table></section>
  ${x.reasons && x.reasons.length ? `<section><h3>למה חשבנו שזה ${esc(types[x.autoType] ? types[x.autoType].he : '')}</h3><ul class="reasons">${x.reasons.slice(0, 5).map((r) => `<li>${esc(r)}</li>`).join('')}</ul></section>` : ''}
  <details><summary class="mut" style="cursor:pointer;margin-top:18px">פרטים טכניים</summary>
    ${ports.length ? `<h3 style="margin-top:10px">פורטים פתוחים</h3><div class="ports">${ports.map((p) => `<div><code>${p}</code> <span class="mut">${esc(S.data.portInfo[p] || '')}</span></div>`).join('')}</div>` : '<p class="mut">אין פורטים פתוחים מהרשימה שנבדקה.</p>'}
    ${services.length ? `<h3>שירותים (Bonjour)</h3><p>${services.map((s) => `<code>${esc(s)}</code>`).join(' ')}</p>` : ''}
    ${x.netbios && x.netbios.name ? `<p class="mut">שם ברשת: ${pii(x.netbios.name)}</p>` : ''}
    <p class="mut small">מקור השם: ${esc(x.nameSource || '')} · נמצא דרך: ${esc((x.seenVia || []).join(', '))}</p>
  </details>
  <section><button class="btn danger" data-act="forget">🗑️ שכח את המכשיר</button></section>
</div>`;
}

function modal() {
  const m = ui.modal;
  return `<div class="scrim modal-scrim" data-act="modal-cancel"></div><div class="modal" role="alertdialog" aria-modal="true"><div class="card">
  <h2>${esc(m.title)}</h2><p class="mut">${esc(m.text)}</p>
  <div class="row" style="display:flex;gap:8px;justify-content:flex-start"><button class="btn ${m.danger ? 'danger' : 'pri'}" data-act="modal-ok">${esc(m.ok)}</button><button class="btn ghost" data-act="modal-cancel">ביטול</button></div></div></div>`;
}

// ---------- actions ----------
function openDevice(id, focus) {
  const x = devById(id);
  if (!x) return;
  ui.drawer = id;
  ui.more = false;
  ui.draft = { name: x.named ? x.name : '', type: x.type, room: x.room || '' };
  render();
  if (focus) setTimeout(() => { const el = document.querySelector(`[data-draft="${focus}"]`); if (el) el.focus(); }, 60);
}

function go(route) {
  ui.route = route; ui.more = false; ui.drawer = null;
  history.replaceState(null, '', `#/${route}`);
  render();
  window.scrollTo(0, 0);
}

document.addEventListener('click', async (e) => {
  const chip = e.target.closest('[data-tray]');
  if (chip && e.pointerType !== 'mouse') { ui.placing = ui.placing === chip.dataset.tray ? null : chip.dataset.tray; return render(); } // finger or keyboard; a mouse is handled by the drag code
  const el = e.target.closest('[data-go],[data-act],[data-set]');
  if (!el) return;
  if (el.dataset.go) return go(el.dataset.go);
  if (el.dataset.set) { ui[el.dataset.set] = el.dataset.val || null; if (el.dataset.set === 'typeFilter' && !el.dataset.val) ui.typeFilter = null; return render(); }
  const act = el.dataset.act;
  if (act === 'open') return openDevice(el.dataset.id, el.dataset.focus);
  if (act === 'close') { ui.drawer = null; ui.draft = null; return render(); }
  if (act === 'more') { ui.more = true; return render(); }
  if (act === 'close-more') { ui.more = false; return render(); }
  if (act === 'photo') { ui.photo = !ui.photo; localStorage.setItem('hub.photo', ui.photo ? '1' : '0'); ui.more = false; return render(); }
  if (act === 'scan') {
    try { const r = await api('/api/scan', {}); toast(r.started ? 'הסריקה התחילה. התוצאות יתעדכנו כאן לבד.' : 'כבר יש סריקה שרצה עכשיו.'); } catch (err) { toast(err.message); }
    return refresh();
  }
  if (act === 'speedtest') {
    try { const r = await api('/api/speedtest', {}); toast(r.started ? 'בדיקת המהירות התחילה. זה לוקח בערך 20 שניות.' : 'כבר יש בדיקה שרצה עכשיו.'); } catch (err) { toast(err.message); }
    return refresh();
  }
  if (act === 'speed-every') {
    try { await api('/api/settings', { speedIntervalHours: Number(el.dataset.val) }); toast('נשמר'); } catch (err) { toast(err.message); }
    return refresh();
  }
  if (act === 'map-mode') { ui.mapMode = el.dataset.val; ui.mapSel = null; ui.placing = null; return render(); }
  if (act === 'place-cancel') { ui.placing = null; return render(); }
  if (act === 'room-add' || act === 'room-template') {
    const m = mapData();
    if (act === 'room-template') m.rooms = TEMPLATE.map(([name, x, y, w, h], i) => ({ id: `r${Date.now().toString(36)}${i}`, name, x, y, w, h }));
    else {
      const n = m.rooms.length;
      const name = el.dataset.name || `חדר ${n + 1}`;
      m.rooms.push({ id: `r${Date.now().toString(36)}`, name, x: 4 + (n % 4) * 6, y: 4 + (n % 4) * 4, w: 24, h: 18 });
      ui.mapSel = m.rooms[m.rooms.length - 1].id; ui.roomName = name;
    }
    ui.mapMode = 'rooms';
    saveLayout(act === 'room-template' ? 'נוצרה תבנית. עכשיו התאם אותה לבית שלך' : null);
    return render();
  }
  if (act === 'room-unsel') { ui.mapSel = null; return render(); }
  if (act === 'room-del') {
    const m = mapData();
    const r = m.rooms.find((x) => x.id === ui.mapSel);
    if (!r) return;
    ui.modal = { title: `למחוק את "${r.name}" מהמפה?`, text: 'החדר יימחק מהציור. המכשירים יישארו במקומם על המפה, ושם החדר שלהם לא ישתנה.', ok: 'כן, מחק', danger: true,
      run: async () => { m.rooms = m.rooms.filter((x) => x.id !== r.id); ui.mapSel = null; saveLayout('החדר נמחק'); render(); } };
    return render();
  }
  if (act === 'wifi-clear') {
    ui.modal = { title: 'למחוק את כל מדידות ה-Wi-Fi?', text: 'מפת ה-Wi-Fi תתרוקן, ואפשר יהיה למדוד מחדש.', ok: 'כן, מחק', danger: true,
      run: async () => { await api('/api/map', { action: 'wifi-clear', confirm: true }); toast('המדידות נמחקו'); await refresh(); } };
    return render();
  }
  if (act === 'fix') {
    const it = S.data.todo.items.find((x) => x.id === el.dataset.id);
    if (it) await runFix(it, it.actions[Number(el.dataset.i)]);
    return;
  }
  if (act === 'fix-snooze') return fixCall(el.dataset.id, 'snooze');
  if (act === 'fix-mute') return fixCall(el.dataset.id, 'mute');
  if (act === 'fix-unhide') return fixCall(el.dataset.id, 'unhide');
  if (act === 'tg-find') {
    await tgCall({ action: 'find' }, (r) => (r.found ? `מחובר! שלחנו לך הודעה בטלגרם, ${r.chatName}.` : 'עוד לא קיבלנו ממך Start. פתח את הבוט בטלגרם, לחץ Start, ונסה שוב.'));
    return;
  }
  if (act === 'tg-test') { await tgCall({ action: 'test' }, 'נשלחה הודעת בדיקה. בדוק בטלגרם.'); return; }
  if (act === 'tg-reset' || act === 'tg-disconnect') {
    ui.modal = { title: act === 'tg-reset' ? 'להתחיל מחדש?' : 'לנתק את טלגרם?', text: 'מרכז הבית ישכח את הבוט ויפסיק לשלוח הודעות. אפשר לחבר שוב בכל רגע. (כדי למחוק את הבוט עצמו: ב-BotFather שלח /deletebot.)', ok: 'כן, נתק', danger: true,
      run: async () => { await api('/api/telegram', { action: 'disconnect', confirm: true }); toast('טלגרם נותק'); await refresh(); } };
    return render();
  }
  if (act === 'plan-edit') { const p = S.data.internet.plan || {}; ui.plan = { down: p.down || '', up: p.up || '' }; render(); window.scrollTo(0, 0); return; }
  if (act === 'plan-cancel') { ui.plan = null; return render(); }
  if (act === 'reset-id') {
    try { await api(`/api/devices/${encodeURIComponent(ui.drawer)}`, { name: '', type: devById(ui.drawer).autoType, room: '' }); toast('חזרנו לזיהוי האוטומטי'); await refresh(); openDevice(ui.drawer); } catch (err) { toast(err.message); }
    return;
  }
  if (act === 'forget') {
    const x = devById(ui.drawer);
    ui.modal = { title: `לשכוח את "${x.name}"?`, text: 'המכשיר יוסר מהרשימה, יחד עם השם, החדר וההיסטוריה שלו. אם הוא יתחבר שוב לרשת, הוא יופיע כמכשיר חדש.', ok: 'כן, שכח אותו', danger: true,
      run: async () => { await api(`/api/devices/${encodeURIComponent(x.id)}/forget`, { confirm: true }); ui.drawer = null; toast('המכשיר נשכח'); await refresh(); } };
    return render();
  }
  if (act === 'modal-cancel') { ui.modal = null; return render(); }
  if (act === 'modal-ok') {
    const m = ui.modal; ui.modal = null; render();
    try { await m.run(); } catch (err) { toast(err.message); }
  }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.model) { ui[el.dataset.model] = el.value; render(); }
  if (el.dataset.draft && ui.draft) ui.draft[el.dataset.draft] = el.value;
  if (el.dataset.tg) ui.tgToken = el.value;
  if ('roomname' in el.dataset) ui.roomName = el.value;
  if (el.dataset.plan) { ui.plan = ui.plan || { down: '', up: '' }; ui.plan[el.dataset.plan] = el.value; }
});
document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.draft && ui.draft) ui.draft[el.dataset.draft] = el.value;
  if (el.dataset.pref) {
    try { await api('/api/telegram', { action: 'prefs', prefs: { [el.dataset.pref]: el.checked } }); toast('נשמר'); } catch (err) { toast(err.message); }
    refresh();
  }
});

document.addEventListener('submit', async (e) => {
  if (e.target.closest('[data-form="room"]')) {
    e.preventDefault();
    const m = mapData();
    const r = m.rooms.find((x) => x.id === ui.mapSel);
    const name = ui.roomName.trim();
    if (!r || !name) return toast('כתוב שם לחדר');
    r.name = name; ui.mapSel = null;
    saveLayout(`נשמר: ${name}`);
    return render();
  }
  if (e.target.closest('[data-form="tg-token"]')) {
    e.preventDefault();
    const token = ui.tgToken.trim();
    if (!token) return toast('הדבק את הטוקן ש-BotFather שלח לך');
    const r = await tgCall({ action: 'token', token }, (x) => `הבוט @${x.botUsername} חובר. עכשיו הצעד האחרון.`);
    if (r) ui.tgToken = '';
    return;
  }
  if (e.target.closest('[data-form="plan"]')) {
    e.preventDefault();
    const p = ui.plan || {};
    const down = Number(String(p.down || '').replace(/[^\d.]/g, ''));
    const up = Number(String(p.up || '').replace(/[^\d.]/g, ''));
    if (!down) return toast('כתוב את מהירות ההורדה במגה, למשל 1000');
    try { await api('/api/settings', { plan: { down, up: up || null } }); ui.plan = null; toast(`נשמר: חבילה של ${down} מגה`); await refresh(); } catch (err) { toast(err.message); }
    return;
  }
  const f = e.target.closest('[data-form="identify"]');
  if (!f) return;
  e.preventDefault();
  try {
    const { device } = await api(`/api/devices/${encodeURIComponent(f.dataset.id)}`, { ...ui.draft });
    toast(`נשמר: ${device.name}`);
    await refresh();
    openDevice(device.id);
  } catch (err) { toast(`השמירה נכשלה: ${err.message}`); }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (ui.modal) ui.modal = null; else if (ui.drawer) { ui.drawer = null; ui.draft = null; } else if (ui.more) ui.more = false; else return;
  render();
});
window.addEventListener('hashchange', () => { const r = location.hash.replace(/^#\/?/, '') || 'home'; if (r !== ui.route) go(r); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
refresh();
