#!/usr/bin/env node
'use strict';
// מרכז הבית – סריקה ראשונה. הפעלה:  node scan.js
// Writes data/last-scan.json and data/scan-report.html, then opens the report in the browser.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { scan } = require('./lib/scanner');
const { evaluate } = require('./lib/rules');
const { render } = require('./lib/report');

const dataDir = path.join(__dirname, 'data');
const noOpen = process.argv.includes('--no-open');

function log(msg, progress) {
  if (progress) { if (process.stdout.isTTY) process.stdout.write(`\r${msg}   `); return; }
  if (process.stdout.isTTY) process.stdout.write('\r');
  console.log(msg);
}

(async () => {
  if (process.platform === 'win32') { try { require('child_process').execSync('chcp 65001', { stdio: 'ignore' }); } catch (e) { /* ignore */ } }
  console.log('מרכז הבית – סורק את הרשת הביתית. זה לוקח בערך דקה…\n');
  const result = await scan({ dataDir, log });
  const items = evaluate(result);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'last-scan.json'), JSON.stringify(result, null, 2));
  const reportFile = path.join(dataDir, 'scan-report.html');
  fs.writeFileSync(reportFile, render(result, items));

  console.log(`\nנמצאו ${result.devices.length} מכשירים (${Math.round(result.durationMs / 1000)} שניות):\n`);
  for (const net of result.networks) {
    if (result.networks.length > 1) console.log(`  — רשת ${net.range} —`);
    for (const d of result.devices.filter((x) => x.network === net.range)) {
      console.log(`  ${d.ip.padEnd(15)} ${d.icon}  ${d.typeHe.padEnd(12)} ${d.name}${d.vendorShort ? `  [${d.vendorShort}]` : ''}`);
    }
  }
  const urgent = items.filter((i) => i.level === 'urgent').length;
  if (items.length) console.log(`\nלטיפול: ${urgent} דחוף, ${items.filter((i) => i.level === 'recommended').length} כדאי לטפל, ${items.filter((i) => i.level === 'info').length} לידיעתך.`);
  console.log(`\nהדוח המלא: ${reportFile}`);
  if (!noOpen) {
    const opener = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', reportFile]] : process.platform === 'darwin' ? ['open', [reportFile]] : ['xdg-open', [reportFile]];
    try { spawn(opener[0], opener[1], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref(); } catch (e) { /* ignore */ }
  }
})().catch((e) => { console.error('\nהסריקה נכשלה:', e.message); process.exit(1); });
