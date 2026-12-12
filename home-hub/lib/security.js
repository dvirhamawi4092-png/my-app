'use strict';
// Security score and report. Built only from what the hub already knows (scans, the "לטיפול" items, settings).
// The score is simple on purpose, so it can be explained in one sentence per point lost.

// Risk of a port being open inside the home network.
//  danger    – lets anyone on the network take control, or shows private things without a password
//  attention – fine if you use it on purpose, worth knowing about
const PORT_RISK = {
  23: 'danger', 5555: 'danger',
  21: 'attention', 139: 'attention', 1883: 'attention', 3389: 'attention', 5900: 'attention', 554: 'attention', 8554: 'attention',
  34567: 'attention', 37777: 'attention',
};
const WHY = {
  23: 'גישה מרחוק בלי הצפנה: סיסמאות עוברות גלויות',
  5555: 'שליטה מלאה במכשיר בלי סיסמה',
  21: 'העברת קבצים בלי הצפנה',
  139: 'שיתוף קבצים בגרסה ישנה',
  1883: 'בית חכם: לפעמים בלי סיסמה',
  3389: 'כניסה מרחוק למחשב: תקין אם אתה משתמש בזה',
  5900: 'שליטה במסך מרחוק: תקין אם אתה משתמש בזה',
  554: 'שידור וידאו: חשוב שיהיה עם סיסמה',
  8554: 'שידור וידאו: חשוב שיהיה עם סיסמה',
  34567: 'מקליט וידאו: ידוע בפרצות',
  37777: 'מצלמה: ידוע בפרצות',
};

function grade(score) {
  if (score >= 90) return { he: 'מצוין', cls: 'ok', text: 'הרשת שלך מוגנת היטב. אין כרגע מה לשפר.' };
  if (score >= 75) return { he: 'טוב', cls: 'ok', text: 'הרשת מוגנת, ויש כמה דברים קטנים שאפשר לשפר.' };
  if (score >= 50) return { he: 'צריך שיפור', cls: 'warn', text: 'יש דברים שכדאי לטפל בהם בקרוב. הרשימה למטה.' };
  return { he: 'בסיכון', cls: 'bad', text: 'יש בעיות דחופות. כדאי לטפל בהן היום, לפי מסך "לטיפול".' };
}

/**
 * devices   – registry view list
 * items     – active "לטיפול" items (not muted)
 * muted     – ids the user marked "זה בסדר"
 * upnp      – the router's UPnP info from the last scan (null = no UPnP)
 * telegram  – { stage, prefs }
 * portInfo  – port meanings in Hebrew
 */
function securityReport({ devices = [], items = [], muted = {}, upnp = null, telegram = null, portInfo = {} }) {
  const lost = []; // { points, why }
  const lose = (points, why) => { if (points > 0) lost.push({ points, why }); };

  const urgent = items.filter((i) => i.level === 'urgent');
  urgent.forEach((i) => lose(25, i.title));
  items.filter((i) => i.id === 'upnp-mappings').forEach((i) => lose(10, i.title));

  const unknown = devices.filter((d) => d.type === 'unknown' && !d.named && !muted[`identify:${d.id}`]);
  lose(Math.min(15, unknown.length * 5), unknown.length === 1 ? 'מכשיר אחד לא מזוהה' : `${unknown.length} מכשירים לא מזוהים`);

  const report = [];
  let attention = 0;
  for (const d of devices) {
    if (d.isSelf || !d.ports || !d.ports.length) continue;
    const ports = d.ports.map((p) => ({ port: p, info: portInfo[p] || 'שירות', risk: PORT_RISK[p] || 'ok', why: WHY[p] || null }));
    attention += ports.filter((p) => p.risk === 'attention').length;
    report.push({ id: d.id, name: d.name, icon: d.icon, typeHe: d.typeHe, ip: d.ip, online: d.online, ports,
      worst: ports.some((p) => p.risk === 'danger') ? 'danger' : ports.some((p) => p.risk === 'attention') ? 'attention' : 'ok' });
  }
  lose(Math.min(10, attention * 2), `${attention} שירותים שכדאי להכיר (למשל שיתוף קבצים או שליטה מרחוק)`);

  const alertsOn = !!(telegram && telegram.stage === 'ready' && telegram.prefs && telegram.prefs.newDevice);
  if (!alertsOn) lose(5, 'אין התראה בטלגרם כשמכשיר חדש מתחבר');

  const score = Math.max(0, 100 - lost.reduce((a, l) => a + l.points, 0));
  const order = { danger: 0, attention: 1, ok: 2 };
  report.sort((a, b) => order[a.worst] - order[b.worst] || b.ports.length - a.ports.length);

  const has = (prefix) => items.some((i) => i.id.startsWith(prefix));
  const checks = [
    { id: 'dangerous', ok: !has('telnet:') && !has('adb:'), title: 'אין מכשיר שאפשר להשתלט עליו מהרשת', detail: 'Telnet ו-ADB סגורים בכל המכשירים.', bad: 'יש מכשיר עם Telnet או ADB פתוח. פרטים ופתרון במסך "לטיפול".', go: 'todo' },
    { id: 'cameras', ok: !has('rtsp-open:'), title: 'אין מצלמה שמשדרת בלי סיסמה', detail: 'לא נמצא שידור וידאו פתוח.', bad: 'יש מצלמה שכל אחד ברשת יכול לצפות בה. פרטים במסך "לטיפול".', go: 'todo' },
    { id: 'known', ok: unknown.length === 0, title: 'כל המכשירים ברשת מזוהים', detail: `${devices.length} מכשירים, לכולם יש שם וסוג.`, bad: 'יש מכשירים שלא ברור מה הם. תן להם שם, כדי לזהות מכשיר זר.', go: 'todo' },
    { id: 'upnp', ok: !has('upnp-mappings'), title: 'הנתב לא פותח פורטים לאינטרנט', detail: upnp ? 'UPnP פעיל בנתב, אבל אף מכשיר לא פתח דרכו פורט כרגע.' : 'לא נמצאו פורטים פתוחים לאינטרנט.', bad: 'מכשירים ביקשו מהנתב לפתוח דלת מהאינטרנט. פרטים במסך "לטיפול".', go: 'todo' },
    { id: 'alerts', ok: alertsOn, title: 'התראה על מכשיר חדש ברשת', detail: 'כל מכשיר שמתחבר לרשת בפעם הראשונה ישלח לך הודעה בטלגרם.', bad: 'חבר את טלגרם בהגדרות, כדי לדעת מיד כשמישהו זר מתחבר.', go: 'settings' },
    { id: 'local', ok: true, title: 'מרכז הבית פתוח רק מהבית', detail: 'אי אפשר לפתוח אותו מהאינטרנט, רק ממכשירים ברשת הביתית.' },
  ];

  return { score, grade: grade(score), lost, checks, devices: report, counts: { devices: devices.length, withPorts: report.length, attention, unknown: unknown.length } };
}

module.exports = { securityReport, PORT_RISK };
