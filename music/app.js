(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const KEY = "kezev-data-v1";
  const load = () => {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
  };
  const data = Object.assign({ songs: [], log: {}, inst: "drums" }, load());
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {} };
  const dayKey = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  /* ---------- mobile menu ---------- */
  const nav = $(".nav"), menuBtn = $(".menu-btn");
  menuBtn.addEventListener("click", () => {
    const open = nav.classList.toggle("open");
    menuBtn.setAttribute("aria-expanded", open);
  });
  $$(".nav-links a").forEach(a => a.addEventListener("click", () => nav.classList.remove("open")));

  /* ---------- chord diagrams ---------- */
  // frets per string low E → high e; -1 = muted, 0 = open
  const CHORDS = { Em: [0,2,2,0,0,0], Am: [-1,0,2,2,1,0], Dm: [-1,-1,0,2,3,1], G: [3,2,0,0,0,3], C: [-1,3,2,0,1,0], D: [-1,-1,0,2,3,2] };
  const chordSVG = f => {
    const x = i => 8 + i * 8, y = n => 10 + n * 10;
    let s = `<svg viewBox="0 0 56 56" aria-hidden="true">`;
    s += `<rect x="8" y="9" width="40" height="2.4" fill="#e5e7eb"/>`;
    for (let i = 0; i < 6; i++) s += `<line x1="${x(i)}" y1="10" x2="${x(i)}" y2="50" stroke="#5394df" stroke-width="1"/>`;
    for (let n = 1; n <= 4; n++) s += `<line x1="8" y1="${y(n)}" x2="48" y2="${y(n)}" stroke="#5394df" stroke-width="1"/>`;
    f.forEach((fr, i) => {
      if (fr < 0) s += `<text x="${x(i)}" y="6" fill="#9ca3af" font-size="6" text-anchor="middle">×</text>`;
      else if (fr === 0) s += `<circle cx="${x(i)}" cy="4" r="2" fill="none" stroke="#9ca3af" stroke-width="1"/>`;
      else s += `<circle cx="${x(i)}" cy="${y(fr) - 5}" r="3.2" fill="#fbb040"/>`;
    });
    return s + "</svg>";
  };
  $("#chords").innerHTML = Object.entries(CHORDS)
    .map(([n, f]) => `<div class="chord">${chordSVG(f)}<b>${n}</b></div>`).join("");

  /* ---------- drum groove grid ---------- */
  const GROOVE = { "HH": "xxxxxxxx", "SN": "..x...x.", "BD": "x...xx.." };
  $("#groove").innerHTML = Object.entries(GROOVE).map(([n, p]) =>
    `<div class="gr"><span>${n}</span>${[...p].map(c => `<i class="${c === "x" ? "on" + (n === "BD" ? " k" : "") : ""}"></i>`).join("")}</div>`
  ).join("");

  /* ---------- song library ---------- */
  const STATUS = ["לומד", "כמעט", "יודע"];
  const list = $("#song-list"), empty = $("#song-empty");
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const safeUrl = u => /^https?:\/\//i.test(u) ? u : "";

  function setInst(inst) {
    data.inst = inst; save();
    $$(".tab").forEach(t => {
      const on = t.dataset.inst === inst;
      t.classList.toggle("active", on); t.setAttribute("aria-selected", on);
    });
    renderSongs();
  }
  function renderSongs() {
    const songs = data.songs.filter(s => s.inst === data.inst);
    list.innerHTML = songs.map(s => {
      const url = safeUrl(s.link);
      const link = s.link ? (url ? `<a href="${esc(url)}" target="_blank" rel="noopener">טאב / תווים</a>` : `<span>📁 ${esc(s.link)}</span>`) : "";
      return `<li class="song" data-id="${s.id}">
        <h4>${esc(s.title)}</h4>
        <div class="acts">
          <button class="status-btn s${s.status}" title="לחיצה משנה סטטוס">${STATUS[s.status]}</button>
          <button class="del" aria-label="מחיקה">✕</button>
        </div>
        <div class="meta">${s.artist ? `<span>${esc(s.artist)}</span>` : ""}${s.bpm ? `<span>♩ ${s.bpm} BPM</span>` : ""}${link}</div>
      </li>`;
    }).join("");
    empty.hidden = songs.length > 0;
    updateStats();
  }
  $$(".tab").forEach(t => t.addEventListener("click", () => setInst(t.dataset.inst)));
  $$("[data-go]").forEach(b => b.addEventListener("click", () => {
    setInst(b.dataset.go);
    $("#library").scrollIntoView({ behavior: "smooth" });
  }));
  $("#song-form").addEventListener("submit", e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const title = f.get("title").trim();
    if (!title) return;
    data.songs.unshift({
      id: Date.now().toString(36), inst: data.inst, title,
      artist: f.get("artist").trim(), bpm: +f.get("bpm") || "", link: f.get("link").trim(), status: 0,
    });
    save(); e.target.reset(); renderSongs();
    e.target.title.focus();
  });
  list.addEventListener("click", e => {
    const li = e.target.closest(".song"); if (!li) return;
    const i = data.songs.findIndex(s => s.id === li.dataset.id);
    if (i < 0) return;
    if (e.target.closest(".status-btn")) data.songs[i].status = (data.songs[i].status + 1) % 3;
    else if (e.target.closest(".del")) {
      const btn = e.target.closest(".del");
      if (!btn.dataset.armed) { // second click within 3s confirms
        btn.dataset.armed = "1"; btn.textContent = "למחוק?";
        setTimeout(() => { delete btn.dataset.armed; btn.textContent = "✕"; }, 3000);
        return;
      }
      data.songs.splice(i, 1);
    } else return;
    save(); renderSongs();
  });

  /* ---------- stats & practice log ---------- */
  function streak() {
    let n = 0; const d = new Date();
    if (!data.log[dayKey(d)]) d.setDate(d.getDate() - 1); // today not practised yet doesn't break it
    while (data.log[dayKey(d)] >= 1) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  function updateStats() {
    const total = Object.values(data.log).reduce((a, b) => a + b, 0);
    $("#stat-songs").textContent = data.songs.length;
    $("#stat-minutes").textContent = Math.round(total);
    $("#stat-streak").textContent = streak();
    $("#today-note").textContent = `היום: ${Math.round(data.log[dayKey()] || 0)} דקות`;
    const days = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
    let html = "", max = 20;
    const arr = [];
    for (let k = 6; k >= 0; k--) { const d = new Date(); d.setDate(d.getDate() - k); arr.push([d, data.log[dayKey(d)] || 0]); }
    arr.forEach(([, m]) => { max = Math.max(max, m); });
    arr.forEach(([d, m]) => {
      html += `<div><i class="${m >= 1 ? "hit" : ""}" style="height:${Math.max(4, (m / max) * 56)}px" title="${Math.round(m)} דק׳"></i>${days[d.getDay()]}</div>`;
    });
    $("#week").innerHTML = html;
  }

  /* ---------- timer ---------- */
  let tStart = 0, tAcc = 0, tInt = null;
  const tEl = $("#timer"), tBtn = $("#timer-toggle");
  const elapsed = () => tAcc + (tInt ? Date.now() - tStart : 0);
  const fmt = ms => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
  tBtn.addEventListener("click", () => {
    if (tInt) { tAcc = elapsed(); clearInterval(tInt); tInt = null; tBtn.textContent = "המשך"; }
    else { tStart = Date.now(); tInt = setInterval(() => (tEl.textContent = fmt(elapsed())), 250); tBtn.textContent = "השהיה"; }
  });
  $("#timer-save").addEventListener("click", () => {
    const min = elapsed() / 60000;
    if (min < 0.05) { $("#today-note").textContent = "עוד לא תרגלת. מפעילים את הטיימר ומתחילים 🙂"; return; }
    data.log[dayKey()] = (data.log[dayKey()] || 0) + min;
    save();
    clearInterval(tInt); tInt = null; tAcc = 0; tEl.textContent = "00:00"; tBtn.textContent = "התחלה";
    updateStats();
  });

  /* ---------- metronome (Web Audio, look-ahead scheduler) ---------- */
  let ctx = null, running = false, nextTime = 0, beat = 0, timerId = null, bpm = 90, sig = 4;
  const bpmOut = $("#bpm"), range = $("#bpm-range"), beatsEl = $("#metro-beats"), mBtn = $("#metro-toggle");
  const setBpm = v => { bpm = Math.min(220, Math.max(40, Math.round(v))); bpmOut.textContent = bpm; range.value = bpm; };
  const drawBeats = () => { beatsEl.innerHTML = "<i></i>".repeat(sig); };
  function click(time, accent) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = accent ? 1600 : 1000;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(accent ? 0.9 : 0.5, time + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.06);
    o.connect(g).connect(ctx.destination); o.start(time); o.stop(time + 0.07);
    const b = beat;
    setTimeout(() => {
      $$("i", beatsEl).forEach((el, i) => { el.className = i === b ? "on" + (i === 0 ? " first" : "") : ""; });
    }, Math.max(0, (time - ctx.currentTime) * 1000));
  }
  function schedule() {
    while (nextTime < ctx.currentTime + 0.12) {
      click(nextTime, beat === 0);
      nextTime += 60 / bpm;
      beat = (beat + 1) % sig;
    }
  }
  mBtn.addEventListener("click", async () => {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") await ctx.resume();
    running = !running;
    if (running) { beat = 0; nextTime = ctx.currentTime + 0.05; timerId = setInterval(schedule, 25); mBtn.textContent = "עצירה"; }
    else { clearInterval(timerId); mBtn.textContent = "הפעלה"; $$("i", beatsEl).forEach(el => (el.className = "")); }
  });
  range.addEventListener("input", () => setBpm(+range.value));
  $$("[data-bpm]").forEach(b => b.addEventListener("click", () => setBpm(bpm + +b.dataset.bpm)));
  $("#metro-sig").addEventListener("change", e => { sig = +e.target.value; beat = 0; drawBeats(); });
  let taps = [];
  $("#tap").addEventListener("click", () => {
    const now = performance.now();
    taps = taps.filter(t => now - t < 2500); taps.push(now);
    if (taps.length >= 2) setBpm(60000 / ((taps.at(-1) - taps[0]) / (taps.length - 1)));
  });

  drawBeats();
  setInst(data.inst);
})();
