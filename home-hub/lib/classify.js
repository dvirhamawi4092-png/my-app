'use strict';
// Rule-based device classification. Every rule adds points to a type and records the reason,
// so the UI can say *why* we think a device is, say, a printer.
const { TYPES } = require('./types');

// Mac model identifiers (Mac13,1 …) don't say laptop or desktop; these are the laptops.
const MAC_LAPTOPS = new Set(['Mac14,2', 'Mac14,5', 'Mac14,6', 'Mac14,7', 'Mac14,9', 'Mac14,10', 'Mac14,15', 'Mac15,3',
  'Mac15,6', 'Mac15,7', 'Mac15,8', 'Mac15,9', 'Mac15,10', 'Mac15,11', 'Mac15,12', 'Mac15,13', 'Mac16,1', 'Mac16,5',
  'Mac16,6', 'Mac16,7', 'Mac16,8', 'Mac16,12', 'Mac16,13']);

/** Apple model string from mDNS TXT records (device-info, AirPlay, RAOP, companion-link, HomeKit). */
function appleModel(mdns) {
  const s = (mdns && mdns.services) || {};
  const pick = (svc, key) => ((s[svc] || []).map((x) => x.txt && x.txt[key]).find((v) => typeof v === 'string' && v) || null);
  return pick('_device-info._tcp', 'model') || pick('_airplay._tcp', 'model') || pick('_raop._tcp', 'am')
    || pick('_companion-link._tcp', 'rpmd') || null;
}

function appleModelType(model) {
  if (!model) return null;
  if (/^iPhone/i.test(model)) return { type: 'phone', label: 'iPhone' };
  if (/^iPad/i.test(model)) return { type: 'tablet', label: 'iPad' };
  if (/^iPod/i.test(model)) return { type: 'phone', label: 'iPod' };
  if (/^AppleTV/i.test(model)) return { type: 'streamer', label: 'Apple TV' };
  if (/^AudioAccessory/i.test(model)) return { type: 'speaker', label: 'HomePod' };
  if (/^MacBook/i.test(model)) return { type: 'laptop', label: 'MacBook' };
  if (/^(iMac|Macmini|MacPro)/i.test(model)) return { type: 'computer', label: model.replace(/[\d,]+$/, '') };
  if (/^Mac\d+,\d+$/i.test(model)) return MAC_LAPTOPS.has(model) ? { type: 'laptop', label: 'MacBook' } : { type: 'computer', label: 'Mac' };
  if (/^Watch/i.test(model)) return { type: 'phone', label: 'Apple Watch', sub: 'שעון' };
  return null;
}

function castInfo(mdns) {
  const c = ((mdns && mdns.services) || {})['_googlecast._tcp'];
  if (!c || !c.length) return null;
  const t = c[0].txt || {};
  return { model: typeof t.md === 'string' ? t.md : null, name: typeof t.fn === 'string' ? t.fn : null };
}

const NET_GEAR = /tp-?link|netgear|asustek|d-link|linksys|tenda|mercusys|eero|ubiquiti|google|amazon|plume|zyxel|huawei|xiaomi|cudy|mikrotik|aruba|ruckus|sagemcom|technicolor|arris|askey|sercomm|zte|nokia|arcadyan/i;

const VENDOR_RULES = [
  [/hikvision|dahua|reolink|imou|ezviz|wyze|amcrest|hanwha|uniview|vivotek|axis communications/i, 'camera', 8, 'יצרן מצלמות'],
  [/sony interactive|nintendo/i, 'console', 10, 'יצרן קונסולות'],
  [/roborock|irobot|ecovacs|dreame|neato|roidmi|narwal/i, 'vacuum', 10, 'יצרן שואבים רובוטיים'],
  [/espressif|tuya|allterco|shelly|itead|sonoff|broadlink|signify|philips lighting|lifx|nanoleaf|meross|switchbot|wiz connected|ring llc|nest labs|ecobee|aqara|lumi united|yeelight|govee|tado|netatmo/i, 'smart', 6, 'יצרן מכשירי בית חכם'],
  [/sonos|bose|harman|bang & olufsen|denon|yamaha|marantz|bluesound/i, 'speaker', 8, 'יצרן רמקולים'],
  [/synology|qnap|western digital|buffalo|asustor|terramaster|drobo/i, 'nas', 8, 'יצרן כונני רשת'],
  [/brother|seiko epson|xerox|kyocera|ricoh|lexmark|konica|oki data|zebra/i, 'printer', 6, 'יצרן מדפסות'],
  [/canon/i, 'printer', 3, 'Canon מייצרת בעיקר מדפסות ומצלמות'],
  [/roku/i, 'streamer', 7, 'Roku'],
  [/ubiquiti|eero|ruckus|aruba|cambium|engenius|plume/i, 'ap', 6, 'יצרן ציוד Wi-Fi'],
  [/sagemcom|technicolor|arris|commscope|askey|sercomm|zte|nokia|arcadyan|huawei technologies|mitrastar|zyxel|actiontec|calix/i, 'router', 3, 'יצרן ציוד של ספקי אינטרנט'],
  [/tp-?link|netgear|asustek|d-link|mikrotik|linksys|tenda|mercusys|cudy|totolink|gl technologies/i, 'ap', 2, 'יצרן ציוד רשת'],
  [/intel corporate|azurewave|liteon|lite-on|hon hai|murata|universal global|rivet networks|killer/i, 'laptop', 3, 'כרטיס Wi-Fi של מחשב'],
  [/dell|lenovo|hewlett|hp inc|asustek|acer|micro-star|gigabyte|realtek|super micro|framework/i, 'computer', 2, 'יצרן מחשבים'],
  [/raspberry pi/i, 'computer', 4, 'Raspberry Pi'],
  [/tcl|hisense|vizio|panasonic|sharp|funai|skyworth|vestel|tpvision|tp vision/i, 'tv', 5, 'יצרן טלוויזיות'],
  [/samsung|lg electronics|sony corporation|sony$|philips/i, 'tv', 2, 'מייצר גם טלוויזיות'],
  [/samsung|xiaomi|oneplus|oppo|vivo mobile|motorola|google|huawei device|honor|realme|nothing tech/i, 'phone', 2, 'מייצר גם טלפונים'],
  [/amazon/i, 'speaker', 2, 'Amazon (Echo / Fire TV)'],
  [/garmin|fitbit|polar electro|suunto|huami|zepp|coros|withings/i, 'watch', 8, 'יצרן שעונים חכמים'],
  [/nvidia/i, 'streamer', 3, 'NVIDIA (Shield)'],
];

// Name / hostname / title patterns.
const NAME_RULES = [
  [/\biphone\b/i, 'phone', 10], [/\bipad\b/i, 'tablet', 9], [/\b(android|galaxy|pixel|redmi|poco|oneplus|huawei-p|oppo|vivo|xperia|moto ?g)\b/i, 'phone', 6],
  [/macbook/i, 'laptop', 10], [/\b(imac|mac-?mini|mac-?studio|mac-?pro)\b/i, 'computer', 9],
  [/^laptop-|notebook|thinkpad|\bxps\b|zenbook|vivobook|ideapad|surface|chromebook/i, 'laptop', 8], [/^desktop-|\bpc\b|workstation/i, 'computer', 7],
  [/printer|deskjet|officejet|laserjet|envy|pixma|ecotank|^brn[0-9a-f]{6}|^epson|mfc-|hl-l|dcp-/i, 'printer', 9],
  [/\[tv\]|\btv\b|bravia|webos|tizen|smart ?tv|android ?tv|google ?tv|-tv$/i, 'tv', 8],
  [/chromecast|fire ?tv|firetv|apple ?tv|appletv|\broku\b|shield|mi ?box|mibox|onn/i, 'streamer', 9],
  [/\b(ipc|ipcam|nvr|dvr|camera|cam)\b|tapo[-_ ]?c\d|c\d{3}\b.*tapo/i, 'camera', 7],
  [/playstation|\bps[345]\b|xbox|nintendo|switch-console/i, 'console', 9],
  [/\becho\b|homepod|sonos|nest ?mini|nest ?audio|google ?home|home ?mini|soundbar/i, 'speaker', 8],
  [/diskstation|rackstation|\bnas\b|qnap|synology|\bts-\d{3}|mycloud/i, 'nas', 9],
  [/roborock|rockrobo|vacuum|roomba|deebot|dreame|xiaomi-vacuum|viomi/i, 'vacuum', 10],
  [/^esp[_-]|tasmota|shelly|sonoff|tuya|wled|hue ?bridge|philips-hue|smart ?plug|\bplug\b|\bbulb\b|nest ?hub|thermostat|doorbell|ring-/i, 'smart', 7],
  [/\b(router|gateway|modem)\b|archer|deco\b|\bbe\b.*bezeq|bezeq|\bhot\b|partner|cellcom|fritz!?box|livebox|\bvdsl\b/i, 'router', 4],
  [/access ?point|\bap\b|unifi|mesh|extender|repeater|\bdeco\b/i, 'ap', 5],
];

function classify(dev) {
  const scores = {};
  const reasons = [];
  const add = (type, pts, why) => { scores[type] = (scores[type] || 0) + pts; reasons.push({ type, pts, why }); };
  let model = null;
  let sub = null;

  const services = (dev.mdns && dev.mdns.services) || {};
  const svc = (name) => !!services[name];
  const ports = new Set(dev.ports || []);
  const vendor = dev.vendor || '';
  const descs = (dev.ssdp && dev.ssdp.descriptions) || [];

  if (dev.isGateway) add('router', 50, 'זו הכתובת של הנתב (שער ברירת המחדל)');
  if (dev.routerUplinkOf) add('router', 40, 'זה הצד השני של אחד הנתבים בבית (היציאה שמחוברת לנתב הראשי)');
  // Extra units of a mesh system: same maker as this network's router, and that maker builds network gear.
  let meshUnit = false;
  if (!dev.isGateway && !dev.routerUplinkOf && dev.vendor && dev.gatewayVendor && dev.vendor === dev.gatewayVendor && NET_GEAR.test(dev.vendor)
      && !(dev.ports || []).some((p) => [554, 2020, 9100, 631, 8008, 5555].includes(p))) {
    add('ap', 22, `אותו יצרן כמו הנתב (${dev.vendorShort || dev.vendor}) – כנראה יחידה נוספת של מערכת ה-Wi-Fi`);
    meshUnit = true;
  }
  if (dev.isSelf) add(/^laptop-/i.test(dev.selfHostname || '') || dev.selfHasBattery ? 'laptop' : 'computer', 40, 'זה המחשב שעליו רץ מרכז הבית');

  // Apple devices: the TXT "model" field is decisive. AirPlay alone would make a Mac look like a speaker.
  const am = appleModel(dev.mdns);
  const at = appleModelType(am);
  if (at) { add(at.type, 30, `דגם Apple מהשידור ברשת: ${am}`); model = `${at.label} (${am})`; sub = at.sub || null; }

  const cast = castInfo(dev.mdns);
  if (cast) {
    const md = cast.model || '';
    model = model || md || null;
    if (/chromecast|google tv streamer/i.test(md)) add('streamer', 20, `Chromecast (${md})`);
    else if (/google home|nest mini|nest audio|home mini|home max|nest wifi point/i.test(md)) add('speaker', 20, `רמקול חכם של Google (${md})`);
    else if (/nest hub|home hub/i.test(md)) add('smart', 20, `מסך חכם של Google (${md})`);
    else if (/shield|mibox|mi box|fire/i.test(md)) add('streamer', 15, `סטרימר (${md})`);
    else if (/speaker|audio|soundbar|sonos|jbl|bose/i.test(md)) add('speaker', 12, `רמקול עם Chromecast (${md})`);
    else add('tv', 8, `מקבל שידור Chromecast${md ? ` (${md})` : ''}`);
  }
  if (svc('_androidtvremote2._tcp')) add('tv', 6, 'שלט Android TV'), add('streamer', 5, 'שלט Android TV');
  if (svc('_amzn-wplay._tcp')) add('streamer', 12, 'Amazon Fire TV');
  if (svc('_ipp._tcp') || svc('_ipps._tcp') || svc('_printer._tcp') || svc('_pdl-datastream._tcp') || svc('_uscan._tcp')) add('printer', 25, 'מפרסם שירות הדפסה');
  if (svc('_rtsp._tcp') || svc('_onvif._tcp')) add('camera', 12, 'מפרסם שירות וידאו');
  if (svc('_sonos._tcp')) add('speaker', 20, 'Sonos');
  if (svc('_spotify-connect._tcp') && !at && !cast) add('speaker', 4, 'Spotify Connect');
  if (svc('_raop._tcp') && !at && !cast) add('speaker', 3, 'AirPlay לשמע');
  if (svc('_hue._tcp') || svc('_esphomelib._tcp') || svc('_shelly._tcp') || svc('_matter._tcp') || svc('_hap._tcp') || svc('_miio._udp')) add('smart', 8, 'מפרסם שירות בית חכם');
  if (svc('_xbox._tcp')) add('console', 20, 'Xbox');
  if (svc('_nvstream._tcp') || svc('_workstation._tcp') || svc('_rfb._tcp')) add('computer', 5, 'שירות של מחשב');
  if (svc('_afpovertcp._tcp') || svc('_smb._tcp')) add('computer', 2, 'שיתוף קבצים'), add('nas', 2, 'שיתוף קבצים');
  if (svc('_apple-mobdev2._tcp')) add('phone', 6, 'שירות סנכרון של iPhone / iPad');

  // UPnP descriptions.
  for (const d of descs) {
    const types = (d.deviceTypes || []).join(' ');
    const txt = [d.friendlyName, d.manufacturer, d.modelName, d.modelDescription].filter(Boolean).join(' ');
    model = model || [d.manufacturer, d.modelName, d.modelNumber].filter(Boolean).join(' ') || null;
    if (/InternetGatewayDevice/i.test(types)) dev.isGateway ? add('router', 5, 'מפרסם UPnP של נתב') : add('ap', 6, 'נתב נוסף / מגדיל טווח');
    if (/WLANAccessPoint/i.test(types)) add('ap', 10, 'נקודת גישה אלחוטית (UPnP)');
    if (/MediaRenderer/i.test(types)) add('tv', 3, 'מנגן מדיה (UPnP)'), add('speaker', 2, 'מנגן מדיה (UPnP)');
    if (/MediaServer/i.test(types) && !/MediaRenderer/i.test(types)) add('nas', 3, 'שרת מדיה (UPnP)'), add('computer', 1, 'שרת מדיה');
    if (/Printer/i.test(types)) add('printer', 15, 'מדפסת (UPnP)');
    if (/DigitalSecurityCamera|NetworkCamera|Basic:1.*camera/i.test(types + txt)) add('camera', 8, 'מצלמה (UPnP)');
    if (/\[TV\]|television|smart ?tv|bravia|webos|tizen/i.test(txt)) add('tv', 15, `טלוויזיה (${d.friendlyName || d.modelName})`);
    if (/roku/i.test(txt)) /tv/i.test(txt) ? add('tv', 12, 'Roku TV') : add('streamer', 12, 'Roku');
    if (/xbox/i.test(txt)) add('console', 15, 'Xbox');
    if (/sonos/i.test(txt)) add('speaker', 15, 'Sonos');
    if (/synology|qnap|diskstation/i.test(txt)) add('nas', 15, 'כונן רשת');
    if (/windows media player|windows/i.test(txt)) add('computer', 3, 'מחשב Windows');
  }
  if (dev.ssdp && (dev.ssdp.st || []).some((s) => /dial-multiscreen/i.test(s))) add('tv', 3, 'תומך בהעברת תוכן מהטלפון (DIAL)'), add('streamer', 2, 'DIAL');

  // NetBIOS: a Windows-style computer name.
  if (dev.netbios && dev.netbios.name) {
    if (/^LAPTOP-/i.test(dev.netbios.name)) add('laptop', 12, `שם מחשב נייד של Windows: ${dev.netbios.name}`);
    else if (/^DESKTOP-/i.test(dev.netbios.name)) add('computer', 12, `שם מחשב של Windows: ${dev.netbios.name}`);
    else add('computer', 5, `יש לו שם מחשב ברשת: ${dev.netbios.name}`);
  }

  // Ports.
  if (ports.has(62078)) add('phone', 12, 'פורט 62078 – iPhone / iPad');
  if (ports.has(9100) || ports.has(631) || ports.has(515)) add('printer', 12, 'פורט הדפסה פתוח');
  if (ports.has(554) || ports.has(8554)) add('camera', 8, 'פורט וידאו (RTSP) פתוח');
  if (ports.has(2020) && (ports.has(554) || /tp-?link/i.test(vendor))) add('camera', 10, 'ONVIF של מצלמת Tapo');
  if (ports.has(34567) || ports.has(37777)) add('camera', 10, 'פורט של מקליט / מצלמה');
  if (ports.has(8000) && /hikvision/i.test(vendor)) add('camera', 5, 'פורט Hikvision');
  if (ports.has(3389)) add('computer', 8, 'שולחן עבודה מרוחק של Windows');
  if (ports.has(445) && ports.has(139)) add('computer', 4, 'שיתוף קבצים של Windows');
  if ((ports.has(5000) || ports.has(5001)) && ports.has(445) && !svc('_airplay._tcp')) add('nas', 6, 'דף ניהול + שיתוף קבצים (אופייני ל-NAS)');
  if (ports.has(8008) || ports.has(8009)) add('tv', 3, 'Chromecast מובנה'), add('streamer', 3, 'Chromecast מובנה');
  if (ports.has(6466) || ports.has(6467)) add('tv', 4, 'שלט Android TV'), add('streamer', 4, 'שלט Android TV');
  if (ports.has(5555)) add('tv', 3, 'ADB פתוח (Android)'), add('streamer', 3, 'ADB פתוח (Android)');
  if (ports.has(8060)) add('streamer', 8, 'Roku');
  if ((ports.has(8001) || ports.has(8002)) && /samsung/i.test(vendor)) add('tv', 12, 'טלוויזיית Samsung');
  if ((ports.has(3000) || ports.has(3001)) && /lg/i.test(vendor)) add('tv', 10, 'טלוויזיית LG');
  if (ports.has(32400)) add('computer', 2, 'שרת Plex'), add('nas', 2, 'שרת Plex');
  if (ports.has(1883)) add('smart', 3, 'MQTT (בית חכם)');
  if (ports.has(10001) && /ubiquiti/i.test(vendor)) add('ap', 6, 'Ubiquiti');
  if (ports.has(53) && ports.has(80) && !dev.isGateway) add('ap', 3, 'DNS + דף ניהול (נתב / מגדיל טווח)');
  if (ports.has(22) && ports.size <= 2) add('computer', 2, 'SSH בלבד');

  // Vendor.
  for (const [re, type, pts, why] of VENDOR_RULES) if (re.test(vendor)) add(type, pts, `${why} (${dev.vendorShort || vendor})`);
  // Network-gear maker, a management page, and none of the signs of a camera / plug / printer:
  // a mesh unit or access point (e.g. a Deco in access-point mode, which gets its address from the ISP router).
  const gearOnly = [...ports].every((p) => [22, 53, 80, 443, 1900, 8080, 8443, 20001, 20002].includes(p));
  if (!dev.isGateway && !meshUnit && /tp-?link|netgear|asustek|linksys|tenda|mercusys|eero|ubiquiti|plume|cudy|d-link|zyxel|mikrotik/i.test(vendor)
      && (ports.has(80) || ports.has(443)) && gearOnly && !Object.keys(services).length) {
    add('ap', 8, `ציוד רשת של ${dev.vendorShort || vendor} עם דף ניהול, בלי סימנים של מצלמה או שקע חכם`);
  }
  for (const h of dev.http || []) if (/\bdeco\b/i.test(`${h.title} ${h.realm}`)) add('ap', 15, 'דף הניהול של Deco');

  // A phone/tablet maker's device with nothing open and nothing advertised: almost always a phone or tablet
  // (Samsung TVs, fridges and soundbars all expose services).
  const silent = ports.size === 0 && !Object.keys(services).length && !descs.length;
  if (silent && /samsung|xiaomi|oneplus|oppo|vivo mobile|motorola|huawei device|honor|realme|lenovo mobile|nothing tech/i.test(vendor)) add('phone', 5, 'יצרן טלפונים, ואין במכשיר שום שירות פתוח – אופייני לטלפון או טאבלט (או לטלוויזיה כבויה – כשהיא דלוקה היא נחשפת)'), sub = sub || 'טלפון / טאבלט';
  if (/apple/i.test(vendor) && !at) add('phone', 2, 'Apple'), add('laptop', 2, 'Apple');
  if (/microsoft/i.test(vendor) && !(dev.netbios && dev.netbios.name)) add('console', 4, 'Microsoft (Xbox?)');
  if (dev.randomMac) {
    if (dev.netbios && dev.netbios.name) add('laptop', 3, 'כתובת MAC פרטית במחשב');
    else add('phone', 6, 'כתובת MAC אקראית – אופייני לטלפונים');
  }

  // Names, titles, banners.
  const nameText = [
    ...(dev.mdns ? [...(dev.mdns.hostnames || [])] : []),
    ...Object.values(services).flat().map((s) => s.instance),
    dev.netbios && dev.netbios.name,
    ...descs.map((d) => [d.friendlyName, d.modelName, d.modelDescription].join(' ')),
    ...(dev.http || []).map((h) => [h.title, h.realm].join(' ')),
    cast && cast.name,
  ].filter(Boolean).join(' | ');
  for (const [re, type, pts] of NAME_RULES) {
    const m = nameText.match(re);
    if (m) add(type, pts, `השם או הדף שלו מכילים "${m[0].trim()}"`);
  }
  for (const h of dev.http || []) {
    const blob = `${h.server || ''} ${h.title || ''} ${h.realm || ''} ${(h.hints || '').slice(0, 4000)}`;
    if (/hikvision|dnvrs-webs|web ?components|\bnvr\b|ipcam|net ?video|web service|xmeye/i.test(blob)) add('camera', 6, `דף הניהול נראה כמו של מצלמה`);
    if (/embedded web server|\bews\b|laserjet|officejet|deskjet|epson|brother|printer|toner|ink/i.test(blob)) add('printer', 6, 'דף הניהול נראה כמו של מדפסת');
    if (/diskstation|synology|qnap|\bqts\b|truenas|openmediavault|unraid/i.test(blob)) add('nas', 10, 'דף הניהול נראה כמו של NAS');
    if (/router|gateway|wireless|wi-?fi|\bwan\b|\blan\b|mesh|archer|deco/i.test(blob)) add(dev.isGateway ? 'router' : 'ap', 3, 'דף הניהול נראה כמו של ציוד רשת');
    if (/home ?assistant|hubitat|homey/i.test(blob)) add('smart', 8, 'מרכז בית חכם');
  }

  let best = 'unknown';
  let bestScore = 0;
  for (const [type, s] of Object.entries(scores)) if (s > bestScore) { best = type; bestScore = s; }
  if (bestScore < 4) best = 'unknown';
  const confidence = bestScore >= 20 ? 'high' : bestScore >= 8 ? 'medium' : bestScore >= 4 ? 'low' : 'none';
  return {
    type: best,
    typeHe: TYPES[best].he,
    icon: TYPES[best].icon,
    sub,
    model,
    confidence,
    reasons: reasons.filter((r) => r.type === best).sort((a, b) => b.pts - a.pts).map((r) => r.why),
    scores,
    meshUnit: meshUnit && best === 'ap',
  };
}

module.exports = { classify, appleModel, appleModelType, castInfo };
