'use strict';
// Turns off "ADB over the network" on an Android device (TV, streamer) by sending it `adb usb`.
// Needs Google's adb tool on this computer (winget install Google.PlatformTools).
const fs = require('fs');
const path = require('path');
const { run } = require('./util');

async function findAdb() {
  const where = process.platform === 'win32' ? await run('where', ['adb']) : await run('which', ['adb']);
  const c = where.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const L = process.env.LOCALAPPDATA;
  if (L) {
    c.push(path.join(L, 'Microsoft', 'WinGet', 'Links', 'adb.exe'), path.join(L, 'Android', 'Sdk', 'platform-tools', 'adb.exe'));
    try {
      for (const d of fs.readdirSync(path.join(L, 'Microsoft', 'WinGet', 'Packages'))) if (/^Google\.PlatformTools/i.test(d)) c.push(path.join(L, 'Microsoft', 'WinGet', 'Packages', d, 'platform-tools', 'adb.exe'));
    } catch (e) { /* none */ }
  }
  return c.find((x) => fs.existsSync(x)) || null;
}

const NO_ADB = 'כדי שהכפתור יעבוד, צריך במחשב את הכלי adb של Google. פתח PowerShell, כתוב: winget install Google.PlatformTools ולחץ Enter. אחר כך נסה שוב. (או סגור ידנית לפי השלבים.)';

async function closeAdb(ip) {
  const adb = await findAdb();
  if (!adb) throw Object.assign(new Error(NO_ADB), { code: 'no-adb' });
  const target = `${ip}:5555`;
  const c = await run(adb, ['connect', target], { timeout: 15000 });
  if (!/connected to/i.test(c.out)) throw new Error('המכשיר לא ענה ל-adb. ודא שהוא דלוק ונסה שוב.');
  const devs = await run(adb, ['devices'], { timeout: 8000 });
  if (new RegExp(`${ip.replace(/\./g, '\\.')}:5555\\s+unauthorized`).test(devs.out)) {
    throw new Error('על מסך המכשיר הופיעה שאלה "לאפשר ניפוי באגים?". אשר אותה עם השלט, ואז לחץ שוב "סגור עכשיו".');
  }
  await run(adb, ['-s', target, 'usb'], { timeout: 15000 });
  await run(adb, ['disconnect', target], { timeout: 8000 });
  return 'נשלחה פקודה לסגור את ADB ברשת. בעוד דקה לחץ "בדוק שוב" כדי לוודא שהוא סגור.';
}

module.exports = { findAdb, closeAdb };
