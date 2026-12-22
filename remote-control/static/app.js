'use strict';
const $ = id => document.getElementById(id);
const pad = $('pad'), screenBox = $('screen'), canvas = $('canvas'), ctx = canvas.getContext('2d');
const cursorEl = $('cursor'), typing = $('typing');

// ---------- connection ----------
let ws = null, retry = 0, retryTimer = 0, replaced = false;
let remote = { w: 16, h: 9 }, cursor = { x: 0, y: 0 };

function send(message) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(message));
}

function status(text) {
  $('status').textContent = text || '';
  $('status').hidden = !text;
}

function showLogin() {
  $('app').hidden = true;
  $('login').hidden = false;
}

async function connect() {
  clearTimeout(retryTimer);
  if (ws) return;
  try {
    const response = await fetch('/api/me');
    if (!response.ok) throw new Error(response.status);
    if (!(await response.json()).ok) return showLogin();
  } catch {
    $('app').hidden = false;
    status('המחשב לא עונה. בדקו שהוא דלוק ושה‑Tailscale מחובר בטלפון.');
    return reconnect();
  }
  if (ws || document.hidden) return;
  $('login').hidden = true;
  $('app').hidden = false;
  const sock = ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/ws');
  sock.binaryType = 'blob';
  sock.onopen = () => {
    retry = 0;
    replaced = false;
    status('');
    $('dot').classList.add('live');
    send({ t: 'quality', v: qualities[quality][0] });
  };
  sock.onmessage = event => {
    if (typeof event.data !== 'string') return drawFrame(event.data, sock);
    const m = JSON.parse(event.data);
    if (m.t === 'cursor') { cursor = m; layout(); }
    else if (m.t === 'info') {
      remote = m;
      $('name').textContent = m.name;
      $('monitor').hidden = m.monitors < 2;
      $('monitor').textContent = `מסך ${m.monitor + 1}/${m.monitors}`;
      cursorEl.removeAttribute('hidden');
      layout();
    }
    else if (m.t === 'blocked') status('המחשב נעול או מציג חלון אישור של Windows. אפשר להמשיך רק אחרי שמשחררים אותו ליד המחשב.');
    else if (m.t === 'unblocked') status('');
  };
  sock.onclose = event => {
    if (ws === sock) ws = null;
    $('dot').classList.remove('live');
    setDrag(false, true);
    if (event.code === 4000) {
      replaced = true;
      return status('השליטה עברה למכשיר אחר. נגיעה כאן תחזיר אותה.');
    }
    if (!document.hidden) { status('מתחבר מחדש…'); reconnect(); }
  };
}

function reconnect() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
}

// Leaving the app stops the stream, saving battery and mobile data.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { clearTimeout(retryTimer); if (ws) ws.close(); }
  else if (!replaced) { retry = 0; reconnect(); }
});

$('login').addEventListener('submit', async event => {
  event.preventDefault();
  const error = $('login-error');
  error.textContent = '';
  try {
    const response = await fetch('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('password').value }),
    });
    if (response.ok) { $('password').value = ''; $('password').blur(); return connect(); }
    if (response.status === 429) error.textContent = `יותר מדי ניסיונות. נסו שוב בעוד ${(await response.json()).wait} שניות.`;
    else error.textContent = 'הסיסמה לא נכונה.';
  } catch { error.textContent = 'המחשב לא עונה.'; }
});

// ---------- picture ----------
let drawing = Promise.resolve();
function drawFrame(blob, sock) {
  drawing = drawing.then(async () => {
    try {
      const image = await createImageBitmap(blob);
      if (canvas.width !== image.width || canvas.height !== image.height) {
        canvas.width = image.width;
        canvas.height = image.height;
      }
      ctx.drawImage(image, 0, 0);
      image.close();
    } catch (error) { console.warn(error); }
    // The next frame is sent only after this one was drawn, so a slow link never lags behind.
    if (sock.readyState === 1) sock.send('{"t":"ack"}');
  });
}

const zooms = [['מלא', 1], ['זום 2×', 2], ['זום 3×', 3]];
let zoom = 0, scale = 1;
function layout() {
  const { clientWidth: pw, clientHeight: ph } = pad;
  scale = Math.min(pw / remote.w, ph / remote.h) * zooms[zoom][1];
  const w = remote.w * scale, h = remote.h * scale;
  // When zoomed in, the picture follows the mouse.
  const place = (size, box, at) => size <= box ? (box - size) / 2 : Math.min(0, Math.max(box - size, box / 2 - at));
  const x = place(w, pw, cursor.x * scale);
  const y = h <= ph ? 0 : place(h, ph, cursor.y * scale);
  screenBox.style.width = w + 'px';
  screenBox.style.height = h + 'px';
  screenBox.style.transform = `translate(${x}px,${y}px)`;
  cursorEl.style.transform = `translate(${cursor.x * scale}px,${cursor.y * scale}px)`;
  const inside = cursor.x >= 0 && cursor.y >= 0 && cursor.x < remote.w && cursor.y < remote.h;
  cursorEl.style.visibility = inside ? 'visible' : 'hidden';
}
new ResizeObserver(layout).observe(pad);

// Keep the controls above the phone's keyboard.
function fit() {
  $('app').style.height = visualViewport.height + 'px';
  $('app').style.top = visualViewport.offsetTop + 'px';
}
if (window.visualViewport) {
  visualViewport.addEventListener('resize', fit);
  visualViewport.addEventListener('scroll', fit);
}

// ---------- touch pad ----------
const TAP_MS = 260, HOLD_MS = 450, SLOP = 9;
const touches = new Map();
let gesture = null, holdTimer = 0, dragging = false;
let move = { x: 0, y: 0 }, wheel = { x: 0, y: 0 }, flushQueued = false;

function queueFlush() {
  if (flushQueued) return;
  flushQueued = true;
  requestAnimationFrame(flush);
}
function flush() {
  flushQueued = false;
  if (move.x || move.y) send({ t: 'move', dx: move.x, dy: move.y });
  move = { x: 0, y: 0 };
  const sx = Math.trunc(wheel.x), sy = Math.trunc(wheel.y);
  if (sx || sy) send({ t: 'scroll', dx: sx, dy: sy });
  wheel.x -= sx;
  wheel.y -= sy;
}
function click(button) {
  flush();
  resetTyping();
  send({ t: 'click', b: button });
  if (button === 'left') setDrag(false, true);
}
function setDrag(on, silent) {
  if (on === dragging) return;
  dragging = on;
  $('drag').classList.toggle('on', on);
  if (!silent) { flush(); send({ t: 'button', b: 'left', down: on }); }
}

pad.addEventListener('pointerdown', event => {
  event.preventDefault();
  if (replaced) { replaced = false; return connect(); }
  $('hint').classList.add('gone');
  pad.setPointerCapture(event.pointerId);
  touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (touches.size === 1) {
    gesture = { start: event.timeStamp, fingers: 1, path: 0, moved: false, held: false };
    holdTimer = setTimeout(() => {
      if (!gesture || gesture.moved || gesture.fingers > 1 || dragging) return;
      gesture.held = true;
      setDrag(true);
      if (navigator.vibrate) navigator.vibrate(25);
    }, HOLD_MS);
  } else if (gesture) {
    clearTimeout(holdTimer);
    gesture.fingers = Math.max(gesture.fingers, touches.size);
    gesture.path = 0;
  }
});

pad.addEventListener('pointermove', event => {
  const last = touches.get(event.pointerId);
  if (!last || !gesture) return;
  const dx = event.clientX - last.x, dy = event.clientY - last.y;
  last.x = event.clientX;
  last.y = event.clientY;
  gesture.path += Math.hypot(dx, dy);
  if (!gesture.moved) {
    if (gesture.path < SLOP) return;
    gesture.moved = true;
    if (!gesture.held) clearTimeout(holdTimer);
  }
  if (gesture.fingers === 1) {
    // Slow movements are precise, quick ones cover more ground.
    const speed = Math.min(2.2, 0.8 + Math.hypot(dx, dy) / 12);
    move.x += dx * speed / scale;
    move.y += dy * speed / scale;
  } else {
    wheel.x -= dx * 3 / touches.size;
    wheel.y += dy * 3 / touches.size;
  }
  queueFlush();
});

function release(event) {
  if (!touches.delete(event.pointerId) || touches.size || !gesture) return;
  clearTimeout(holdTimer);
  const g = gesture;
  gesture = null;
  if (g.held) return setDrag(false);
  if (event.type === 'pointerup' && !g.moved && event.timeStamp - g.start < TAP_MS) click(g.fingers > 1 ? 'right' : 'left');
}
pad.addEventListener('pointerup', release);
pad.addEventListener('pointercancel', release);

// ---------- keys ----------
const mods = new Set();
function clearMods() {
  mods.clear();
  document.querySelectorAll('[data-mod]').forEach(b => b.classList.remove('on'));
}
function key(name, extra = []) {
  send({ t: 'key', k: name, mods: [...new Set([...mods, ...extra])] });
  clearMods();
}

// Buttons must not take focus, or the phone's keyboard would close.
document.querySelectorAll('#app button').forEach(b => {
  b.tabIndex = -1;
  b.addEventListener('mousedown', event => event.preventDefault());
});
document.querySelectorAll('[data-key]').forEach(b => b.addEventListener('click', () => {
  resetTyping();
  key(b.dataset.key, b.dataset.with ? [b.dataset.with] : []);
}));
document.querySelectorAll('[data-mod]').forEach(b => b.addEventListener('click', () => {
  const name = b.dataset.mod;
  if (name === 'win' && mods.has('win')) { // second tap: the Start menu itself
    mods.delete('win');
    return key('win');
  }
  if (!mods.delete(name)) mods.add(name);
  b.classList.toggle('on', mods.has(name));
}));

$('click').onclick = () => click('left');
$('right').onclick = () => click('right');
$('drag').onclick = () => setDrag(!dragging);
$('kbd').onclick = () => document.activeElement === typing ? typing.blur() : typing.focus();
typing.addEventListener('focus', () => { resetTyping(); $('kbd').classList.add('on'); });
typing.addEventListener('blur', () => $('kbd').classList.remove('on'));

// ---------- typing ----------
// Phone keyboards rewrite whole words (suggestions, autocorrect), so instead of
// key events we compare the hidden field before and after each change.
// The filler gives Backspace something to delete.
const FILLER = '\u00a0'.repeat(20);
let before = FILLER, composing = false;
function resetTyping() {
  if (typing.value !== FILLER) typing.value = FILLER;
  before = FILLER;
  typing.setSelectionRange(FILLER.length, FILLER.length);
}
typing.addEventListener('compositionstart', () => { composing = true; });
typing.addEventListener('compositionend', () => { composing = false; });
typing.addEventListener('input', () => {
  const old = Array.from(before), now = Array.from(typing.value);
  let same = 0;
  while (same < old.length && same < now.length && old[same] === now[same]) same++;
  const back = old.length - same, added = now.slice(same);
  before = typing.value;
  if (mods.size && added.length) {
    key(added[added.length - 1]);
    return resetTyping();
  }
  if (back || added.length) send({ t: 'text', back, s: added.join('') });
  if (added.includes('\n') || (!composing && (now.length < 8 || now.length > 400))) resetTyping();
});
typing.addEventListener('keydown', event => { // physical / Bluetooth keyboards
  const named = { Escape: 'esc', Tab: 'tab', Delete: 'delete', ArrowLeft: 'left', ArrowRight: 'right',
    ArrowUp: 'up', ArrowDown: 'down', Home: 'home', End: 'end', PageUp: 'pageup', PageDown: 'pagedown' }[event.key];
  const held = ['ctrl', 'alt', 'shift'].filter(m => event[m + 'Key']);
  if (named) { event.preventDefault(); resetTyping(); key(named, held); }
  else if ((event.ctrlKey || event.altKey) && event.key.length === 1) { event.preventDefault(); key(event.key, held); }
});

// ---------- top bar ----------
const qualities = [['low', 'חסכוני'], ['mid', 'רגיל'], ['sharp', 'חד']];
let quality = Math.min(2, Math.max(0, parseInt(localStorage.getItem('quality') ?? '1', 10) || 0));
function showQuality() { $('quality').textContent = 'איכות: ' + qualities[quality][1]; }
$('quality').onclick = () => {
  quality = (quality + 1) % qualities.length;
  localStorage.setItem('quality', quality);
  showQuality();
  send({ t: 'quality', v: qualities[quality][0] });
};
$('view').onclick = () => {
  zoom = (zoom + 1) % zooms.length;
  $('view').textContent = 'תצוגה: ' + zooms[zoom][0];
  layout();
};
$('monitor').onclick = () => send({ t: 'monitor' });
$('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();

showQuality();
connect();
