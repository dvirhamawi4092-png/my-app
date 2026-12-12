'use strict';
// Small JSON file store: loaded once at startup, saved atomically (write temp file, then rename),
// so a crash or power cut never leaves a half-written file and history survives restarts.
const fs = require('fs');
const path = require('path');

class JsonStore {
  constructor(file, defaults) {
    this.file = file;
    this.defaults = defaults;
    this.timer = null;
    this.data = this.load();
  }

  load() {
    for (const f of [this.file, `${this.file}.bak`]) {
      try { return { ...structuredClone(this.defaults), ...JSON.parse(fs.readFileSync(f, 'utf8')) }; } catch (e) { /* try backup */ }
    }
    return structuredClone(this.defaults);
  }

  saveNow() {
    clearTimeout(this.timer);
    this.timer = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    try { fs.copyFileSync(this.file, `${this.file}.bak`); } catch (e) { /* first save */ }
    fs.renameSync(tmp, this.file);
  }

  /** Save soon; many changes in a row become one write. */
  save(delay = 500) {
    if (!this.timer) this.timer = setTimeout(() => { try { this.saveNow(); } catch (e) { console.error('save failed', this.file, e.message); } }, delay);
  }
}

module.exports = { JsonStore };
