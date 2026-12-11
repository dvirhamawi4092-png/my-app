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
    if (d.isSelf) continue;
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

  if (scan.upnp && scan.upnp.mappings.length) {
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
      actions: [{ action: 'open-url', label: 'פתח את דף הניהול של הנתב', url: `http://${scan.network.gateway}/` }, { action: 'recheck', label: 'בדוק שוב' }],
    });
  }

  const order = { urgent: 0, recommended: 1, info: 2 };
  return items.sort((a, b) => order[a.level] - order[b.level]);
}

module.exports = { evaluate, isIspDevice };
