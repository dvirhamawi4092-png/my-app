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
  if (!r.ok) throw new Error(j.error || `שגיאה ${r.status}`);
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
  const badge = (id) => (id === 'devices' && S.data ? `<span class="badge">${S.data.devices.filter((d) => d.online).length}</span>` : '');
  const side = NAV.map((n) => `<button class="nav ${ui.route === n.id ? 'on' : ''}" data-go="${n.id}" data-key="n-${n.id}"><span class="ni">${n.icon}</span>${n.he}${badge(n.id)}</button>`).join('');
  const tabs = TABS.map((id) => NAV.find((n) => n.id === id)).map((n) => `<button class="${ui.route === n.id ? 'on' : ''}" data-go="${n.id}" data-key="t-${n.id}"><span class="ni">${n.icon}</span>${n.he}</button>`).join('')
    + `<button class="${!TABS.includes(ui.route) ? 'on' : ''}" data-act="more" data-key="t-more"><span class="ni">☰</span>עוד</button>`;
  return { side, tabs };
}

function render() {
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
  <div class="stats">
    <div class="card stat"><span class="mut">מחוברים עכשיו</span><b>${online.length}</b><span class="dim small">מתוך ${d.devices.length} מוכרים</span></div>
    <div class="card stat"><span class="mut">בבית עכשיו</span><b>${people.filter((p) => p.online).length}</b><span class="dim small">טלפונים ומחשבים ניידים</span></div>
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
SCREENS.todo = soon('לטיפול', '🧰', ['כל הבעיות שנמצאו, לפי דחיפות', 'מה קרה, למה זה חשוב ומה עושים', 'כפתורים שמתקנים בפועל, "תזכיר לי בעוד שבוע" ו"זה בסדר"']);
SCREENS.cameras = soon('מצלמות', '📷', ['הוספת מצלמה לפי יצרן או כתובת RTSP', 'בדיקת חיבור עם הודעות שגיאה ברורות', 'שידור חי']);
SCREENS.map = soon('מפה', '🗺️', ['תוכנית הדירה', 'גרירת מכשירים לחדרים', 'מפת חום של ה-Wi-Fi']);
SCREENS.internet = soon('אינטרנט', '🌐', ['זמינות ב-24 השעות האחרונות', 'יומן נפילות', 'בדיקת מהירות אמיתית ואחוז ממה שהספק מבטיח']);
SCREENS.security = soon('אבטחה', '🛡️', ['ציון בטיחות', 'דוח מלא של פורטים פתוחים, סיסמאות ועדכונים']);
SCREENS.settings = soon('הגדרות', '⚙️', ['גישה מהטלפון עם PIN', 'התראות (ntfy, טלגרם)', 'תדירות סריקה ובדיקת מהירות']);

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
  const isPhone = x.type === 'phone' || x.type === 'laptop';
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
    : `<b>איך יודעים של מי ${x.type === 'phone' ? 'הטלפון' : 'המחשב'} הזה?</b><ol>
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
});
document.addEventListener('change', (e) => { const el = e.target; if (el.dataset.draft && ui.draft) ui.draft[el.dataset.draft] = el.value; });

document.addEventListener('submit', async (e) => {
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
