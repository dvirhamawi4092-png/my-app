'use strict';
// Log to logs/hub.log (and the console when there is one). The file is rotated at ~2 MB.
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'logs');
const file = path.join(dir, 'hub.log');

function log(level, ...parts) {
  const line = `${new Date().toISOString()} [${level}] ${parts.map((p) => (p instanceof Error ? p.stack : typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    try { if (fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, `${file}.1`); } catch (e) { /* no file yet */ }
    fs.appendFileSync(file, line);
  } catch (e) { /* never crash because of logging */ }
  if (process.stdout.isTTY || process.env.HUB_LOG_CONSOLE) process.stdout.write(line);
}

module.exports = { info: (...a) => log('info', ...a), warn: (...a) => log('warn', ...a), error: (...a) => log('error', ...a), file };
