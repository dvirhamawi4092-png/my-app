'use strict';
// "לטיפול" rules engine. Every item: stable id, level (urgent|recommended|info), what / why / steps, and actions.
// An item with no possible action is not produced at all (rule 2: no dead ends).

const ISP_VENDOR = /sagemcom|technicolor|arris|commscope|askey|sercomm|zte|nokia|arcadyan|huawei|mitrastar|zyxel/i;
const ISP_TEXT = /bezeq|בזק|\bbe\b|\bhot\b|partner|פרטנר|cellcom|סלקום|hot ?net|triple ?c|019|012|xfone|golan/i;

function isIspDevice(d) {
  const text = [d.name, ...(d.http || []).map((h) => `${h.title} ${h.realm} ${h.server}`)].join(' ');
  return ISP_VENDOR.test(d.vendor || '') || ISP_TEXT.test(text);
}

function ispMessage(d) {
  return `שלום,\nבבדיקה של הרשת הביתית שלי גיליתי שבנתב / מכשיר שקיבלתי מכם (כתובת ${d.ip}${d.vendorShort ? `, ${d.vendorShort}` : ''}) פתוח שירות Telnet (פורט 23).\n` +
    'Telnet הוא שירות גישה מרחוק לא מוצפן שמאפשר שליטה במכשיר, ונחשב לפרצת אבטחה.\n' +
    'אבקש לסגור את השירות מרחוק, או להחליף לי את המכשיר בדגם מעודכן.\nתודה.';
}

function evaluate(scan) {
  const items = [];
  const byIp = new Map(scan.devices.map((d) => [d.ip, d]));

  for (const d of scan.devices) {
    if (d.isSelf || !d.ports) continue;
    const label = `${d.icon} ${d.name}`;

    if (d.ports.includes(23)) {
      const isp = isIspDevice(d);
      items.push({
        id: `telnet:${d.id}`, level: 'urgent', deviceId: d.id,
        title: `Telnet פתוח ב${d.isGateway ? 'נתב' : `"${d.name}"`}`,
        what: `${label} מאפשר כניסה מרחוק בשיטה ישנה ולא מוצפנת (Telnet, פורט 23).`,
        why: 'כל מי שנמצא ברשת (או וירוס במחשב אחר) יכול לנסות לנחש את הסיסמה ולהשתלט על המכשיר. סיסמאות שעוברות ב-Telnet גלויות לכל מי שמאזין.',
        steps: isp
          ? ['המכשיר שייך כנראה לספק האינטרנט, ולכן רק הם יכולים לסגור את זה.', 'לחץ "העתק הודעה מוכנה לספק" ושלח אותה בצ\'אט או במייל של הספק.', 'אחרי שהספק מאשר, לחץ "בדוק שוב".']
          : ['היכנס לדף הניהול של המכשיר (הכפתור למטה).', 'חפש הגדרה בשם Telnet (בדרך כלל תחת "ניהול", "מערכת" או "שירותים") וכבה אותה.', 'שמור, ואז לחץ "בדוק שוב".'],
        actions: [
          ...(isp ? [{ action: 'copy-isp-message', label: 'העתק הודעה מוכנה לספק', text: ispMessage(d) }] : []),
          ...(d.http && d.http[0] ? [{ action: 'open-url', label: 'פתח את דף הניהול', url: d.http[0].url }] : []),
          { action: 'recheck', label: 'בדוק שוב' },
        ],
      });
    }

    if (d.ports.includes(5555)) {
      items.push({
        id: `adb:${d.id}`, level: 'urgent', deviceId: d.id,
        title: `ניפוי באגים (ADB) פתוח ב"${d.name}"`,
        what: `${label} מקבל פקודות שליטה מלאות מכל מכשיר ברשת, בלי סיסמה (ADB, פורט 5555).`,
        why: 'דרך ADB אפשר להתקין אפליקציות, לצלם את המסך ולשלוט במכשיר. תוכנות זדוניות סורקות רשתות ביתיות בדיוק בשביל זה.',
        steps: ['לחץ "סגור עכשיו": מרכז הבית ישלח למכשיר פקודה לכבות את ADB ברשת (adb usb).', 'אם על המסך מופיעה שאלה "לאפשר ניפוי באגים?", אשר עם השלט פעם אחת.', 'כדי שזה לא יחזור: בהגדרות המכשיר ← אפשרויות למפתחים ← כבה "ניפוי באגים ברשת".'],
        actions: [{ action: 'adb-usb', label: 'סגור עכשיו', confirm: 'לסגור את ADB ברשת במכשיר הזה? אם השתמשת בו לשלט או לצילום מסך, הם יפסיקו לעבוד.' }, { action: 'recheck', label: 'בדוק שוב' }],
      });
    }

    if (d.rtsp && d.rtsp.state === 'open') {
      items.push({
        id: `rtsp-open:${d.id}`, level: 'urgent', deviceId: d.id,
        title: `המצלמה "${d.name}" משדרת בלי סיסמה`,
        what: `כל מכשיר ברשת יכול לצפות בווידאו של ${label} בלי להקליד סיסמה.`,
        why: 'אורחים, מכשיר חכם פרוץ או וירוס במחשב יכולים לראות מה קורה בבית.',
        steps: ['פתח את האפליקציה של יצרן המצלמה.', 'בהגדרות המצלמה חפש "חשבון מצלמה", "אימות RTSP" או "סיסמת וידאו", והגדר סיסמה.', 'בחזרה כאן, לחץ "בדוק שוב".'],
        actions: [...(d.http && d.http[0] ? [{ action: 'open-url', label: 'פתח את דף הניהול', url: d.http[0].url }] : []), { action: 'recheck', label: 'בדוק שוב' }],
      });
    }

    if (d.type === 'unknown') {
      items.push({
        id: `identify:${d.id}`, level: 'info', deviceId: d.id,
        title: 'מכשיר שלא הצלחנו לזהות',
        what: `ברשת יש מכשיר שלא ברור מה הוא: ${d.vendorShort ? `יצרן ${d.vendorShort}, ` : ''}כתובת ${d.ip}.`,
        why: 'כשכל מכשיר מזוהה, קל לשים לב למכשיר זר שהתחבר לרשת.',
        steps: ['נסה לנחש לפי היצרן ומה יש בבית.', 'אם לא בטוח: כבה מכשיר חשוד ובדוק אם הוא נעלם מהרשימה.', 'לחץ "תן שם וסוג".'],
        actions: [{ action: 'identify', label: 'תן שם וסוג' }],
      });
    }
  }

  const dn = scan.doubleNat;
  if (dn) {
    const routerName = dn.routerName || `הנתב ${dn.router}`;
    const upName = dn.upstreamName || 'הנתב של ספק האינטרנט';
    const isDeco = /deco/i.test(routerName);
    items.push({
      id: `double-nat:${dn.router}`, level: 'recommended',
      title: 'יש בבית שתי רשתות נפרדות',
      what: `${routerName} פועל כנתב נוסף מאחורי ${upName}, ולכן נוצרו שתי רשתות שלא רואות זו את זו.${dn.certain ? '' : ' (זיהוי סביר, לא ודאי.)'}`,
      why: 'מכשירים ברשת אחת לא מוצאים מכשירים ברשת השנייה (הדפסה, העברת מסך לטלוויזיה, מרכז הבית עצמו). משחקים ושיחות וידאו עלולים לסבול מ"NAT כפול", ופתיחת פורטים מסובכת פי שניים.',
      steps: isDeco
        ? ['פתח את אפליקציית Deco בטלפון.', 'לחץ "עוד" (More) ← "מתקדם" (Advanced) ← "מצב פעולה" (Operation Mode).', 'בחר "נקודת גישה" (Access Point) ואשר. כל המכשירים יתנתקו לדקה ויתחברו מחדש.', 'שים לב: במצב הזה חלק מתכונות האפליקציה (בקרת הורים, HomeShield) לא זמינות. אם הן חשובות לך, אפשר במקום זה לבקש מהספק להעביר את הנתב שלו ל"מצב גשר" (Bridge).', 'בסיום לחץ "בדוק שוב".']
        : ['היכנס להגדרות של הנתב הנוסף (הכפתור למטה).', 'חפש "מצב פעולה" / "Operation Mode" ובחר "נקודת גישה" (Access Point / AP / Bridge).', 'או: בקש מספק האינטרנט להעביר את הנתב שלו ל"מצב גשר" (Bridge).', 'בסיום לחץ "בדוק שוב".'],
      actions: [{ action: 'open-url', label: 'פתח את דף הניהול של הנתב הנוסף', url: `http://${dn.router}/` }, { action: 'recheck', label: 'בדוק שוב' }],
    });
  }

  if (scan.upnp && scan.upnp.mappings && scan.upnp.mappings.length) {
    const lines = scan.upnp.mappings.map((m) => {
      const target = byIp.get(m.internalIp);
      return `פורט ${m.external} (${m.protocol}) ← ${target ? target.name : m.internalIp}${m.description ? ` – "${m.description}"` : ''}`;
    });
    items.push({
      id: 'upnp-mappings', level: 'recommended',
      title: `הנתב פתח ${scan.upnp.mappings.length} פורטים לאינטרנט אוטומטית`,
      what: `מכשירים בבית ביקשו מהנתב (בעזרת UPnP) לפתוח בשבילם דלת מהאינטרנט: ${lines.join('; ')}.`,
      why: 'כל פורט פתוח הוא דלת שאנשים מבחוץ יכולים לדפוק עליה. בדרך כלל זה בסדר לקונסולות ותוכנות שיחה, אבל לא למצלמות ולמכשירים ישנים.',
      steps: ['עבור על הרשימה: אם אתה מזהה את כל המכשירים ומשתמש בהם (למשל קונסולה), לחץ "זה בסדר".', 'אם יש מכשיר שלא צריך גישה מבחוץ (מצלמה, NAS), כבה בו את "גישה מרחוק" או UPnP בהגדרות שלו.', 'אפשרות מחמירה: כבה UPnP בדף הניהול של הנתב (חלק מהקונסולות ישלימו על NAT מחמיר).'],
      details: lines,
      actions: [...(scan.network && scan.network.gateway ? [{ action: 'open-url', label: 'פתח את דף הניהול של הנתב', url: `http://${scan.network.gateway}/` }] : []), { action: 'recheck', label: 'בדוק שוב' }],
    });
  }

  items.push(...evaluateHome(scan));
  const order = { urgent: 0, recommended: 1, info: 2 };
  return items.sort((a, b) => order[a.level] - order[b.level]);
}

const DAY = 24 * 3600 * 1000;
const PRESENCE = new Set(['phone', 'laptop', 'tablet', 'watch']);
const SHORT_DROP_MS = 30 * 60 * 1000; // they sleep or leave on purpose: not "unstable"

function hDur(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return m === 1 ? 'דקה' : `${m} דקות`;
  const h = Math.round(m / 60);
  return h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`;
}

/** Rules that need the hub's history, not just one scan: unstable devices, internet outages, speed. */
function evaluateHome({ devices = [], internet = null, plan = null, now = Date.now() }) {
  const items = [];

  // A device that keeps dropping off the network (phones come and go on purpose, so they are left out).
  for (const d of devices) {
    if (PRESENCE.has(d.type) || d.isSelf || !d.availability) continue;
    const day = d.availability.filter(([t]) => now - t < DAY);
    // Count only short drops: offline for up to 30 minutes between two times it was online.
    // A computer that is used for an hour and then turned off is not "unstable".
    let drops = 0;
    let offStart = null;
    for (let i = 0; i < day.length; i++) {
      const [t, up] = day[i];
      if (!up) { if (offStart === null && i > 0 && day[i - 1][1]) offStart = t; continue; }
      if (offStart !== null && t - offStart <= SHORT_DROP_MS) drops++;
      offStart = null;
    }
    if (drops < 4) continue;
    const wired = d.isGateway || ['computer', 'nas', 'ap', 'router'].includes(d.type);
    items.push({
      id: `flapping:${d.id}`, level: 'recommended', deviceId: d.id,
      title: `"${d.name}" מתנתק ומתחבר שוב ושוב`,
      what: `${d.icon || ''} ${d.name} התנתק מהרשת לזמן קצר וחזר ${drops} פעמים ב-24 השעות האחרונות, בזמן שהיה אמור להיות מחובר.`.trim(),
      why: 'מכשיר שמתנתק כל הזמן לא עובד כמו שצריך: מצלמה מפספסת הקלטות, טלוויזיה נתקעת, מכשיר חכם לא מגיב מהאפליקציה.',
      steps: wired
        ? ['בדוק שהכבל של המכשיר מחובר היטב בשני הצדדים, ונסה כבל או שקע אחר בנתב.', 'כבה את המכשיר לחצי דקה והדלק שוב.', 'אם זה ממשיך, לחץ "תזכיר לי בעוד שבוע" ונבדוק שוב.']
        : ['המכשיר כנראה רחוק מה-Wi-Fi: אם אפשר, קרב אליו את יחידת ה-Deco הקרובה (או הוסף יחידה).', 'כבה את המכשיר לחצי דקה והדלק שוב.', 'אם הוא כבה מעצמו בלילה (מצב חיסכון), זה תקין: לחץ "זה בסדר, אל תציג שוב".'],
      actions: [{ action: 'identify', label: 'פתח את המכשיר' }],
    });
  }

  if (internet) {
    const out = (internet.outages || []).filter((o) => now - (o.end || now) < DAY);
    if (out.length >= 3) {
      const home = out.filter((o) => o.cause === 'home').length;
      const total = out.reduce((a, o) => a + ((o.end || now) - o.start), 0);
      items.push({
        id: 'outages-24h', level: 'recommended',
        title: `האינטרנט נפל ${out.length} פעמים ביממה האחרונה`,
        what: `בסך הכל ${hDur(total)} בלי אינטרנט. ${home > out.length / 2 ? 'ברוב הפעמים גם הנתב לא ענה, אז הבעיה כנראה בבית.' : 'ברוב הפעמים הנתב ענה, אז הבעיה כנראה אצל הספק.'}`,
        why: 'נפילות חוזרות פוגעות בשיחות וידאו, בעבודה מהבית ובמצלמות. ספק האינטרנט צריך לתקן את זה, ויומן הנפילות הוא ההוכחה.',
        steps: home > out.length / 2
          ? ['בדוק שהנתב מחובר לחשמל ישירות (לא דרך מפצל עמוס) ושכל הכבלים יושבים טוב.', 'כבה את הנתב לדקה והדלק שוב.', 'אם הנפילות ממשיכות: התקשר לספק ובקש בדיקה או החלפה של הנתב.']
          : ['פתח את יומן הנפילות במסך "אינטרנט" וצלם אותו.', 'התקשר לספק או כתוב להם בצ\'אט: "האינטרנט נופל כמה פעמים ביום", ושלח את הצילום.', 'בקש בדיקת קו. אם זה לא נפתר, זו סיבה טובה לבקש פיצוי.'],
        actions: [{ action: 'go-internet', label: 'פתח את יומן הנפילות' }],
      });
    }

    const tests = (internet.speedtests || []).filter((t) => now - t.t < 7 * DAY).slice(0, 3);
    if (plan && plan.down && tests.length >= 3 && tests.every((t) => t.down / plan.down < 0.5)) {
      const avg = Math.round(tests.reduce((a, t) => a + t.down, 0) / tests.length);
      items.push({
        id: 'speed-low', level: 'recommended',
        title: 'המהירות נמוכה ממה שאתה משלם עליו',
        what: `ב-3 הבדיקות האחרונות נמדדו בממוצע ${avg} מגה, ${Math.round((avg / plan.down) * 100)}% מה-${plan.down} שהספק מבטיח.`,
        why: 'אתה משלם על מהירות שלא מגיעה. לפעמים הסיבה בבית (Wi-Fi, כבל ישן, נתב), ולפעמים אצל הספק.',
        steps: [
          internet.connection === 'wifi' ? 'המחשב מחובר ב-Wi-Fi, וזה מגביל את הבדיקה. חבר אותו בכבל לנתב ובדוק שוב.' : 'בדוק שהכבל בין המחשב לנתב תקין (כבל ישן מגביל ל-100 מגה).',
          'הפעל מחדש את הנתב ובדוק שוב בשעה שקטה (לא בערב).',
          'אם המהירות עדיין נמוכה: פנה לספק עם היסטוריית הבדיקות ממסך "אינטרנט".',
        ],
        actions: [{ action: 'speedtest', label: 'בדוק מהירות עכשיו' }, { action: 'go-internet', label: 'פתח את ההיסטוריה' }],
      });
    }

    // The computer's own cable is connected at 100 instead of 1000: every speed test stops at about 94.
    const link = internet.link;
    if (link && !link.wifi && link.mbps && link.mbps < 1000 && plan && plan.down > link.mbps) {
      items.push({
        id: 'link-slow', level: 'recommended',
        title: `המחשב מחובר בכבל במהירות ${link.mbps} בלבד, במקום 1000`,
        what: `כרטיס הרשת של המחשב${link.desc ? ` (${link.desc})` : ''} התחבר לנתב ב-${link.mbps} מגה. לכן בדיקת המהירות לא תעלה על כ-${Math.round(link.mbps * 0.94)} מגה, למרות שהחבילה היא ${plan.down}.`,
        why: 'זה לא האינטרנט ולא הספק: החיבור בין המחשב לנתב איטי. בדרך כלל הסיבה היא כבל פגום, תקע רופף או שקע בעייתי, ולפעמים הכרטיס פשוט "נתקע" על 100.',
        steps: [
          'במחשב: ⊞ + R ← הקלד ncpa.cpl ← Enter ← לחצן ימני על Ethernet ← "השבת", חכה 5 שניות ← לחצן ימני ← "הפעל".',
          'אם זה לא עזר: הוצא את הכבל מהמחשב ומהנתב (או מהדקו) והכנס חזק עד "קליק". נסה גם שקע אחר בנתב.',
          'אם עדיין 100: החלף את הכבל בכבל רשת Cat6 (כ-20–30 ₪). חוט אחד פגום בכבל מספיק כדי להוריד ל-100.',
          'אחרי כל שלב לחץ "בדוק שוב". כשהחיבור חוזר ל-1000, ההודעה הזו תיעלם.',
        ],
        actions: [{ action: 'recheck-link', label: 'בדוק שוב' }, { action: 'speedtest', label: 'בדוק מהירות עכשיו' }],
      });
    }

    if (!plan && (internet.checks24 || 0) > 0) {
      items.push({
        id: 'plan-missing', level: 'info',
        title: 'לא הגדרת כמה מהירות הספק מבטיח',
        what: 'בלי זה אי אפשר לדעת אם המהירות שנמדדת היא מה שאתה משלם עליו.',
        why: 'כשהמהירות יורדת הרבה מתחת לחבילה, מרכז הבית יודיע לך, וזה הבסיס לבקש מהספק לתקן.',
        steps: ['מצא בחשבונית או באתר של הספק את מהירות החבילה (למשל 1000 מגה).', 'לחץ "הגדר עכשיו" והקלד אותה.'],
        actions: [{ action: 'go-internet', label: 'הגדר עכשיו' }],
      });
    }
  }
  return items;
}

module.exports = { evaluate, evaluateHome, isIspDevice };
