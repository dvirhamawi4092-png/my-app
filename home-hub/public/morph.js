'use strict';
// Tiny DOM diff: update the page in place instead of replacing it, so the 5-second refresh never flickers
// and keeps video, focus, typed text, scroll position and open accordions.
//  data-key="…"  – identifies a child among its siblings (lists).
//  data-keep     – never touched after first render (e.g. a live camera <img>).
(function () {
  function sameNode(a, b) {
    if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
    if (a.nodeType !== 1) return true;
    return (a.getAttribute('data-key') || null) === (b.getAttribute('data-key') || null);
  }

  function syncAttrs(from, to) {
    const focused = from === document.activeElement;
    for (const { name } of [...from.attributes]) {
      if (!to.hasAttribute(name) && name !== 'data-dirty' && !(from.nodeName === 'DETAILS' && name === 'open')) from.removeAttribute(name);
    }
    for (const { name, value } of [...to.attributes]) {
      if (from.nodeName === 'DETAILS' && name === 'open') continue; // user controls accordions
      if (name === 'value' && focused) continue;
      if (from.getAttribute(name) !== value) from.setAttribute(name, value);
    }
    if ((from.nodeName === 'INPUT' || from.nodeName === 'TEXTAREA' || from.nodeName === 'SELECT') && !focused && !from.hasAttribute('data-dirty')) {
      const v = to.nodeName === 'TEXTAREA' ? to.textContent : to.getAttribute('value') || '';
      if (from.type === 'checkbox' || from.type === 'radio') from.checked = to.hasAttribute('checked');
      else if (from.nodeName === 'SELECT') { const sel = to.querySelector('option[selected]'); if (sel) from.value = sel.value; }
      else if (from.value !== v) from.value = v;
    }
  }

  function morphNode(from, to) {
    if (from.nodeType === 3 || from.nodeType === 8) { if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue; return; }
    if (from.hasAttribute && from.hasAttribute('data-keep')) return;
    syncAttrs(from, to);
    if (from.nodeName === 'TEXTAREA') return;
    morphChildren(from, to);
  }

  function morphChildren(fromParent, toParent) {
    const toNodes = [...toParent.childNodes];
    const keyed = new Map();
    for (const n of fromParent.childNodes) if (n.nodeType === 1 && n.hasAttribute('data-key')) keyed.set(n.getAttribute('data-key'), n);
    let cursor = fromParent.firstChild;
    for (const t of toNodes) {
      let match = null;
      const key = t.nodeType === 1 ? t.getAttribute('data-key') : null;
      if (key != null) match = keyed.get(key) || null;
      else {
        // next unkeyed node of the same kind, from the cursor on
        for (let n = cursor; n; n = n.nextSibling) {
          if (n.nodeType === 1 && n.hasAttribute('data-key')) continue;
          if (sameNode(n, t)) { match = n; break; }
          break;
        }
      }
      if (match && sameNode(match, t)) {
        if (match !== cursor) fromParent.insertBefore(match, cursor);
        morphNode(match, t);
        cursor = match.nextSibling;
        if (key != null) keyed.delete(key);
      } else {
        const fresh = document.importNode(t, true);
        fromParent.insertBefore(fresh, cursor);
      }
    }
    while (cursor) { const next = cursor.nextSibling; fromParent.removeChild(cursor); cursor = next; }
  }

  window.morph = function (target, html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    morphChildren(target, tpl.content);
  };
})();
