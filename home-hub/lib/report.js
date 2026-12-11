'use strict';
// Self-contained Hebrew (RTL) HTML report of a scan, to open in any browser.
const { TYPES, PORT_INFO } = require('./types');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LEVEL = { urgent: ['דחוף', '#ff5d6c'], recommended: ['כדאי לטפל', '#ffa94d'], info: ['לידיעתך', '#5ab0ff'] };
const CONF = { high: 'זיהוי בטוח', medium: 'זיהוי סביר', low: 'ניחוש', none: 'לא ידוע' };

function deviceCard(d) {
  const svc = d.mdns ? Object.keys(d.mdns.services) : [];
  const desc = (d.ssdp && d.ssdp.descriptions && d.ssdp.descriptions[0]) || null;
  const rows = [
    ['סוג', `${esc(d.typeHe)}${d.sub ? ` (${esc(d.sub)})` : ''} · ${CONF[d.confidence]}`],
    d.model && ['דגם', esc(d.model)],
    ['יצרן', d.vendor ? esc(d.vendor) : d.randomMac ? 'לא ידוע – המכשיר משתמש בכתובת MAC פרטית (אקראית)' : 'לא ידוע'],
    ['כתובת IP', `<span class="pii">${esc(d.ip)}</span>`],
    d.network && ['רשת', `<span class="pii">${esc(d.network)}</span>`],
    ['כתובת MAC', d.mac ? `<span class="pii">${esc(d.mac)}</span>${d.randomMac ? ' <span class="chip">פרטית / אקראית</span>' : ''}` : 'לא ידועה'],
    ['מקור השם', esc(d.nameSource)],
    d.rtt != null && ['זמן תגובה', `<span class="ltr">${d.rtt} ms</span>`],
    d.netbios && d.netbios.name && ['שם ברשת (NetBIOS)', `<span class="pii">${esc(d.netbios.name)}</span>${d.netbios.workgroup ? ` · ${esc(d.netbios.workgroup)}` : ''}`],
    d.mdns && d.mdns.hostnames.length && ['שם Bonjour', `<span class="pii">${d.mdns.hostnames.map(esc).join(', ')}</span>`],
    desc && ['UPnP', esc([desc.friendlyName, desc.manufacturer, desc.modelName].filter(Boolean).join(' · '))],
    d.http.length && ['דף ניהול', d.http.map((h) => `<a class="pii" href="${esc(h.url)}" target="_blank" rel="noopener">${esc(h.title || h.realm || h.url)}</a>`).join('<br>')],
    d.rtsp && ['וידאו (RTSP)', d.rtsp.state === 'open' ? '⚠️ פתוח בלי סיסמה' : d.rtsp.state === 'auth' ? '🔒 דורש סיסמה' : 'לא ברור'],
    ['נמצא דרך', esc(d.seenVia.join(', '))],
  ].filter(Boolean);
  return `<details class="dev card" data-type="${esc(d.type)}">
  <summary><span class="ico">${d.icon}</span><span class="nm"><b class="pii-name">${esc(d.name)}</b><small>${esc(d.typeHe)}${d.vendorShort ? ` · ${esc(d.vendorShort)}` : ''}${d.isGateway ? ' · הנתב' : ''}${d.isSelf ? ' · המחשב הזה' : ''}</small></span><span class="ip pii">${esc(d.ip)}</span></summary>
  <table>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
  ${d.ports.length ? `<h4>פורטים פתוחים</h4><ul class="ports">${d.ports.map((p) => `<li><code>${p}</code> ${esc(PORT_INFO[p] || '')}</li>`).join('')}</ul>` : ''}
  ${svc.length ? `<h4>שירותים שהוא מפרסם (Bonjour)</h4><p class="svc">${svc.map((s) => `<code>${esc(s)}</code>`).join(' ')}</p>` : ''}
  ${d.reasons.length ? `<h4>למה חשבנו שזה ${esc(d.typeHe)}</h4><ul>${d.reasons.slice(0, 5).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
</details>`;
}

function render(scan, items) {
  const n = scan.network;
  const groups = {};
  for (const d of scan.devices) (groups[d.type] = groups[d.type] || []).push(d);
  const typeOrder = Object.keys(TYPES).filter((t) => groups[t]);
  const counts = { urgent: 0, recommended: 0, info: 0 };
  items.forEach((i) => counts[i.level]++);
  return `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>מרכז הבית – תוצאות סריקה</title>
<style>
:root{--bg:#0b1020;--card:rgba(255,255,255,.06);--line:rgba(255,255,255,.12);--txt:#e8ecff;--mut:#9aa6c8;--a:#6366f1;--b:#22d3ee}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,"Segoe UI",Arial,sans-serif;background:radial-gradient(1200px 600px at 80% -10%,#312e81 0,transparent 60%),radial-gradient(900px 500px at 0% 0%,#164e63 0,transparent 55%),var(--bg);color:var(--txt);min-height:100vh}
main{max-width:980px;margin:auto;padding:24px 16px 80px}h1{margin:0 0 4px;font-size:28px;background:linear-gradient(90deg,var(--a),var(--b));-webkit-background-clip:text;background-clip:text;color:transparent}
.mut{color:var(--mut)}.card{background:var(--card);border:1px solid var(--line);border-radius:16px;backdrop-filter:blur(12px)}
.top{display:flex;gap:12px;flex-wrap:wrap;margin:18px 0}.stat{padding:14px 16px;flex:1;min-width:140px}.stat b{display:block;font-size:24px}
.item{padding:14px 16px;margin:10px 0;border-inline-start:4px solid var(--c)}.item .lvl{color:var(--c);font-weight:700;font-size:13px}.item h3{margin:4px 0 6px;font-size:17px}.item p{margin:4px 0}.item ol{margin:6px 0;padding-inline-start:20px}
.btn{display:inline-block;margin:6px 0 0 6px;padding:7px 12px;border-radius:10px;border:1px solid var(--line);background:linear-gradient(90deg,rgba(99,102,241,.35),rgba(34,211,238,.25));color:var(--txt);font:inherit;cursor:pointer;text-decoration:none}
h2{margin:28px 0 8px;font-size:20px}.dev{margin:8px 0;padding:0}.dev summary{display:flex;align-items:center;gap:12px;padding:12px 14px;cursor:pointer;list-style:none}.dev summary::-webkit-details-marker{display:none}
.ico{font-size:26px;width:40px;height:40px;display:grid;place-items:center;border-radius:12px;background:rgba(255,255,255,.07)}.nm{flex:1;display:flex;flex-direction:column}.nm small{color:var(--mut)}.ip{color:var(--mut);font-family:ui-monospace,Consolas,monospace;direction:ltr}
.dev table{width:100%;border-collapse:collapse;margin:0 14px;width:calc(100% - 28px)}.dev th{text-align:start;color:var(--mut);font-weight:400;width:150px;padding:5px 0;vertical-align:top}.dev td{padding:5px 0;word-break:break-word}
.dev h4{margin:12px 14px 4px;font-size:14px;color:var(--b)}.dev ul,.dev p.svc{margin:0 14px 12px}.dev ul{padding-inline-start:20px}code{font-family:ui-monospace,Consolas,monospace;background:rgba(255,255,255,.08);padding:1px 6px;border-radius:6px;direction:ltr;display:inline-block}
.chip{font-size:12px;padding:1px 8px;border-radius:99px;background:rgba(34,211,238,.18)}a{color:#9bd8ff}
.photo .pii,.photo .pii-name{filter:blur(6px)}#photo{position:fixed;bottom:16px;left:16px}
.pii,.ltr{direction:ltr;unicode-bidi:isolate}@media(max-width:600px){.dev th{width:96px}.dev summary{gap:8px}.ip{font-size:12px}}
</style></head><body><main>
<h1>מרכז הבית · תוצאות הסריקה הראשונה</h1>
<div class="mut">נסרק ב-${esc(new Date(scan.scannedAt).toLocaleString('he-IL'))} · נמשך ${Math.round(scan.durationMs / 1000)} שניות</div>
<div class="top">
 <div class="card stat"><span class="mut">מכשירים</span><b>${scan.devices.length}</b></div>
 <div class="card stat"><span class="mut">דחוף</span><b style="color:#ff5d6c">${counts.urgent}</b></div>
 <div class="card stat"><span class="mut">כדאי לטפל</span><b style="color:#ffa94d">${counts.recommended}</b></div>
 <div class="card stat"><span class="mut">המחשב · הנתב</span><b class="pii" style="font-size:16px;direction:ltr;text-align:right">${esc(n.ip)} · ${esc(n.gateway || '?')}</b><span class="mut pii" style="direction:ltr;display:block;text-align:right">${esc(n.range)}</span></div>
</div>
${(scan.networks || []).length > 1 ? `<p class="mut">המחשב מחובר ל-${scan.networks.length} רשתות, וכולן נסרקו: ${scan.networks.map((x) => `<span class="pii">${esc(x.range)}</span>`).join(' · ')}</p>` : ''}
${n.note ? `<p class="mut">${esc(n.note)}</p>` : ''}
${scan.ouiSource === 'none' ? '<p class="mut">⚠️ לא הצלחנו להוריד את רשימת היצרנים, לכן חלק מהמכשירים מוצגים בלי יצרן. זה יסתדר בסריקה הבאה כשיש אינטרנט.</p>' : ''}
${!scan.usedPing ? '<p class="mut">⚠️ פקודת ping לא זמינה במחשב הזה, השתמשנו בבדיקת חיבור במקום.</p>' : ''}
<h2>מה מצאנו שכדאי לדעת</h2>
${items.length ? items.map((i) => `<div class="card item" style="--c:${LEVEL[i.level][1]}"><span class="lvl">● ${LEVEL[i.level][0]}</span><h3>${esc(i.title)}</h3>
<p><b>מה קרה:</b> ${esc(i.what)}</p><p><b>למה זה חשוב:</b> ${esc(i.why)}</p><p><b>מה עושים:</b></p><ol>${i.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
${i.actions.filter((a) => a.action === 'copy-isp-message').map((a) => `<button class="btn" data-copy="${esc(a.text)}">${esc(a.label)}</button>`).join('')}
${i.actions.filter((a) => a.action === 'open-url').map((a) => `<a class="btn" href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.label)}</a>`).join('')}
<div class="mut" style="font-size:13px;margin-top:6px">שאר הכפתורים (סגירה, השתקה, "בדוק שוב") יעבדו בממשק המלא.</div></div>`).join('') : '<p>לא נמצא שום דבר שדורש טיפול. 🎉</p>'}
<h2>כל המכשירים (${scan.devices.length})</h2>
${typeOrder.map((t) => `<h3 class="mut" style="margin:18px 0 4px">${TYPES[t].icon} ${TYPES[t].he} · ${groups[t].length}</h3>${groups[t].map(deviceCard).join('')}`).join('')}
</main>
<button id="photo" class="btn" onclick="document.body.classList.toggle('photo');this.textContent=document.body.classList.contains('photo')?'📷 מצב צילום פעיל':'📷 מצב צילום'">📷 מצב צילום</button>
<script>document.querySelectorAll('[data-copy]').forEach(b=>b.onclick=()=>{navigator.clipboard.writeText(b.dataset.copy).then(()=>{b.textContent='✓ הועתק'})})</script>
</body></html>`;
}

module.exports = { render };
