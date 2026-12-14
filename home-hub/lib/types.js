'use strict';
// Device types: Hebrew label + icon. The single source for every screen.
const TYPES = {
  router:   { he: 'נתב',             icon: '🛜' },
  ap:       { he: 'נקודת גישה',       icon: '📡' },
  computer: { he: 'מחשב',            icon: '🖥️' },
  laptop:   { he: 'מחשב נייד',        icon: '💻' },
  phone:    { he: 'טלפון',            icon: '📱' },
  tablet:   { he: 'טאבלט',            icon: '📲' },
  watch:    { he: 'שעון חכם',          icon: '⌚' },
  tv:       { he: 'טלוויזיה',          icon: '📺' },
  streamer: { he: 'סטרימר',           icon: '📦' },
  camera:   { he: 'מצלמה',            icon: '📷' },
  printer:  { he: 'מדפסת',            icon: '🖨️' },
  nas:      { he: 'NAS (כונן רשת)',    icon: '🗄️' },
  speaker:  { he: 'רמקול',            icon: '🔊' },
  console:  { he: 'קונסולת משחקים',    icon: '🎮' },
  vacuum:   { he: 'שואב רובוטי',       icon: '🧹' },
  smart:    { he: 'מכשיר חכם',         icon: '💡' },
  unknown:  { he: 'לא מזוהה',          icon: '❔' },
};

// What an open port usually means, in plain Hebrew.
const PORT_INFO = {
  21: 'FTP – העברת קבצים (לא מוצפן)', 22: 'SSH – גישה מרחוק מאובטחת', 23: 'Telnet – גישה מרחוק לא מוצפנת',
  53: 'DNS – שרת שמות', 80: 'דף ניהול (HTTP)', 81: 'דף ניהול (HTTP)', 139: 'שיתוף קבצים של Windows (ישן)',
  443: 'דף ניהול מאובטח (HTTPS)', 445: 'שיתוף קבצים (SMB)', 515: 'הדפסה (LPD)', 548: 'שיתוף קבצים של Apple',
  554: 'שידור וידאו (RTSP)', 631: 'הדפסה (IPP)', 1883: 'MQTT – בית חכם', 2020: 'ONVIF – שליטה במצלמה',
  3000: 'שירות של טלוויזיית LG / אפליקציה', 3001: 'שירות של טלוויזיית LG', 3389: 'שולחן עבודה מרוחק של Windows',
  5000: 'דף ניהול / AirPlay', 5001: 'דף ניהול מאובטח', 5555: 'ADB – ניפוי באגים של Android', 5900: 'VNC – שליטה במסך מרחוק',
  6466: 'שלט Android TV', 6467: 'שלט Android TV', 7000: 'AirPlay', 7100: 'שירות מסך', 8000: 'שירות מצלמה / דף ניהול',
  8001: 'שירות טלוויזיית Samsung', 8002: 'שירות טלוויזיית Samsung', 8008: 'Chromecast', 8009: 'Chromecast',
  8060: 'Roku', 8080: 'דף ניהול חלופי', 8081: 'דף ניהול חלופי', 8443: 'דף ניהול מאובטח חלופי', 8554: 'שידור וידאו (RTSP)',
  8888: 'דף ניהול חלופי', 9000: 'שירות מצלמה / ניהול', 9100: 'הדפסה ישירה', 9197: 'שירות מדיה', 10001: 'גילוי מכשירי Ubiquiti', 20001: 'ניהול Deco / מערכת Wi-Fi',
  32400: 'שרת Plex', 34567: 'מקליט וידאו (DVR)', 37777: 'מצלמת Dahua', 49152: 'UPnP', 62078: 'סנכרון iPhone / iPad',
};

module.exports = { TYPES, PORT_INFO };
