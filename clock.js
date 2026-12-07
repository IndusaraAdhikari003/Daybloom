// DayBloom Clock: digital + analog clock, timer and pomodoro.
// - Preferences (type, 12/24h, themes, presets...) live in data.settings.clock, so they follow the account.
// - Running timers live in localStorage on this device only (an end timestamp, so they stay accurate
//   even when the tab is throttled in the background).
(function () {
  "use strict";
  const q = (s, r = document) => r.querySelector(s);
  const qa = (s, r = document) => [...r.querySelectorAll(s)];
  const pad = (n) => String(n).padStart(2, "0");

  /* ------------------------------------------------------------------ themes + defaults */
  const THEMES = [
    { k: "moderndark", n: "Modern Dark", bg: "linear-gradient(160deg,#161b27,#07090d)", d: "#4f8cff" },
    { k: "modernlight", n: "Modern Light", bg: "linear-gradient(160deg,#fbfbfd,#e0e5ee)", d: "#2563eb" },
    { k: "chineseink", n: "Chinese Ink", bg: "linear-gradient(160deg,#3a0f12,#0c0a09)", d: "#d4a73a" },
    { k: "chinesered", n: "Chinese Red", bg: "linear-gradient(160deg,#f8efdc,#efdfbf)", d: "#c8102e" },
    { k: "ninja", n: "Ninja", bg: "linear-gradient(160deg,#18181c,#050506)", d: "#e11d48" },
    { k: "ocean", n: "Ocean", bg: "linear-gradient(160deg,#06202e,#0e7a86)", d: "#5eead4" },
    { k: "forest", n: "Forest", bg: "linear-gradient(160deg,#0b1d15,#24603f)", d: "#86efac" },
    { k: "sunset", n: "Sunset", bg: "linear-gradient(160deg,#2a1b3d,#f2a65a)", d: "#ffd29d" },
    { k: "zen", n: "Zen Sand", bg: "linear-gradient(160deg,#f3ecdf,#e6dcc8)", d: "#7f9156" },
    { k: "lavender", n: "Lavender", bg: "linear-gradient(160deg,#191331,#4a3c8c)", d: "#b79cff" }
  ];
  const THEME_KEYS = THEMES.map((t) => t.k);
  const VOICES = {
    bell: { n: "Bell", rep: true, gap: 1.3 }, grandfather: { n: "Grandfather clock", rep: true, gap: 1.9 },
    temple: { n: "Temple bell", rep: true, gap: 3.2 }, cuckoo: { n: "Cuckoo clock", rep: true, gap: 1.1 },
    windchime: { n: "Wind chime", rep: false }, chime: { n: "Soft chime", rep: false }, beep: { n: "Digital beep", rep: false }
  };
  const VOICE_KEYS = Object.keys(VOICES);
  const DEF = {
    type: "digital", format: "12", keepAwake: false, sound: true, tone: "chime", volume: 0.8, muted: false,
    chime: { on: false, preset: "60", custom: 45, strike: true, sound: "bell", quiet: { on: false, from: "22:00", to: "07:00" } },
    digital: { theme: "moderndark", style: "modern", seconds: true, date: true },
    analog: { theme: "modernlight", seconds: true, date: true, numbers: true },
    timer: { presets: [60, 300, 600, 900, 1500, 1800, 2700, 3600] },
    pomo: { focus: 25, short: 5, long: 15, every: 4, auto: false, log: { date: "", count: 0, minutes: 0 } }
  };
  function merge(d, s) {
    const o = Array.isArray(d) ? [...d] : { ...d };
    if (!s || typeof s !== "object") return o;
    for (const k in d) {
      if (!(k in s)) continue;
      const dv = d[k], sv = s[k];
      if (Array.isArray(dv)) o[k] = Array.isArray(sv) ? sv.filter((n) => Number.isFinite(n) && n > 0 && n <= 359999).slice(0, 16) : dv;
      else if (dv && typeof dv === "object") o[k] = merge(dv, sv);
      else if (typeof sv === typeof dv) o[k] = sv;
    }
    return o;
  }
  const clamp = (n, a, b) => Math.min(b, Math.max(a, Math.round(Number(n)) || a));
  function sanitize(p) {
    if (!["digital", "analog"].includes(p.type)) p.type = DEF.type;
    if (!["12", "24"].includes(p.format)) p.format = DEF.format;
    if (!VOICE_KEYS.includes(p.tone)) p.tone = DEF.tone;
    p.volume = Math.min(1, Math.max(0, Number(p.volume))); if (!Number.isFinite(p.volume)) p.volume = DEF.volume;
    const c = p.chime;
    if (!VOICE_KEYS.includes(c.sound)) c.sound = "bell";
    if (!["15", "30", "60", "c"].includes(c.preset)) c.preset = "60";
    c.custom = clamp(c.custom, 1, 720);
    const hm = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!hm.test(c.quiet.from)) c.quiet.from = "22:00";
    if (!hm.test(c.quiet.to)) c.quiet.to = "07:00";
    ["digital", "analog"].forEach((t) => { if (!THEME_KEYS.includes(p[t].theme)) p[t].theme = DEF[t].theme; });
    if (!["modern", "led", "mono"].includes(p.digital.style)) p.digital.style = "modern";
    p.pomo.focus = clamp(p.pomo.focus, 1, 180); p.pomo.short = clamp(p.pomo.short, 1, 60);
    p.pomo.long = clamp(p.pomo.long, 1, 90); p.pomo.every = clamp(p.pomo.every, 2, 12);
    return p;
  }

  /* ------------------------------------------------------------------ state */
  let prefs = null, tab = "clock", fsActive = false, ringing = null, ringTimer = null, ringCount = 0;
  let wl = null, wlPending = false, wlFailAt = 0, tm = null, barTimer = null;
  const MAIN = { root: document, last: {}, rot: {} }, PIPX = { root: null, last: {}, rot: {} };
  let pipWin = null, pipMode = "clock", pipSeq = 0;
  let actx = null;
  const LS = "daybloom_clock_state_v1";
  let S = {
    timer: { total: 300000, left: 300000, endAt: 0, running: false, done: false },
    pomo: { phase: "focus", total: 1500000, left: 1500000, endAt: 0, running: false, session: 1 }
  };
  const num = (v, d, a, b) => (Number.isFinite(v) && v >= a && v <= b ? v : d);
  function loadState() {
    try {
      const j = JSON.parse(localStorage.getItem(LS) || "null");
      if (j && j.timer && j.pomo) {
        const t = j.timer, p = j.pomo;
        S.timer = { total: num(t.total, 300000, 1000, 359999000), left: num(t.left, 300000, 0, 359999000), endAt: num(t.endAt, 0, 0, 9e15), running: !!t.running, done: !!t.done };
        S.pomo = { phase: ["focus", "short", "long"].includes(p.phase) ? p.phase : "focus", total: num(p.total, 1500000, 1000, 359999000), left: num(p.left, 1500000, 0, 359999000), endAt: num(p.endAt, 0, 0, 9e15), running: !!p.running, session: num(p.session, 1, 1, 12) };
      }
    } catch (e) { /* ignore corrupt state */ }
    const now = Date.now();
    ["timer", "pomo"].forEach((k) => {
      const s = S[k];
      if (s.running && s.endAt <= now) { s.running = false; s.left = 0; if (k === "timer") s.done = true; }
    });
  }
  function saveState() { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { /* storage unavailable */ } }
  const leftMs = (s) => (s.running ? Math.max(0, s.endAt - Date.now()) : s.left);
  const persist = () => { try { if (typeof save === "function") save(); } catch (e) { /* offline */ } };
  const themeKey = () => (tab === "clock" ? prefs[prefs.type].theme : prefs.digital.theme);
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

  /* ------------------------------------------------------------------ formatting */
  function fmtDur(sec) {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60, p = [];
    if (h) p.push(h + " hr"); if (m) p.push(m + " min"); if (s) p.push(s + " s");
    return p.join(" ") || "0 s";
  }
  function fmtClock(ms, withH) {
    const t = Math.ceil(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h || withH ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }
  function timeParts(d) {
    let h = d.getHours(), ap = "";
    if (prefs.format === "12") { ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; }
    return { h: prefs.format === "24" ? pad(h) : String(h), m: pad(d.getMinutes()), s: pad(d.getSeconds()), ap };
  }
  const dateStr = (d) => d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  /* ------------------------------------------------------------------ LED (7 segment) digits */
  const SEG = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg" };
  const SP = {
    a: "10,8 14,4 46,4 50,8 46,12 14,12", b: "54,10 58,14 58,44 54,48 50,44 50,14",
    c: "54,52 58,56 58,86 54,90 50,86 50,56", d: "10,92 14,88 46,88 50,92 46,96 14,96",
    e: "6,52 10,56 10,86 6,90 2,86 2,56", f: "6,10 10,14 10,44 6,48 2,44 2,14", g: "10,50 14,46 46,46 50,50 46,54 14,54"
  };
  function ledSVG(str, small) {
    let x = 0, out = "";
    for (const ch of String(str)) {
      if (ch === ":") { out += `<circle class="on" cx="${x + 9}" cy="32" r="5"/><circle class="on" cx="${x + 9}" cy="68" r="5"/>`; x += 24; }
      else if (SEG[ch] !== undefined) {
        out += `<g transform="translate(${x},0)">` + "abcdefg".split("").map((s) => `<polygon class="${SEG[ch].includes(s) ? "on" : "off"}" points="${SP[s]}"/>`).join("") + "</g>";
        x += 68;
      }
    }
    return `<svg class="led${small ? " sec" : ""}" viewBox="-2 -2 ${x + 14} 104" aria-hidden="true"><g transform="skewX(-5)">${out}</g></svg>`;
  }

  /* ------------------------------------------------------------------ analog face */
  function analogSVG() {
    const a = prefs.analog, h24 = prefs.format === "24";
    const P = (r, deg) => { const t = (deg * Math.PI) / 180; return [100 + Math.sin(t) * r, 100 - Math.cos(t) * r]; };
    let g = "";
    for (let i = 0; i < 60; i++) {
      const maj = i % 5 === 0, p1 = P(maj ? 85 : 90, i * 6), p2 = P(96, i * 6);
      g += `<line class="tk${maj ? " maj" : ""}" x1="${p1[0].toFixed(2)}" y1="${p1[1].toFixed(2)}" x2="${p2[0].toFixed(2)}" y2="${p2[1].toFixed(2)}" stroke-width="${maj ? 2.2 : 1}"/>`;
    }
    const count = h24 ? 24 : 12, step = 360 / count, rad = h24 ? 69 : 71;
    for (let n = 1; n <= count; n++) {
      const p = P(rad, n * step);
      g += a.numbers
        ? `<text x="${p[0].toFixed(2)}" y="${p[1].toFixed(2)}" font-size="${h24 ? 7.6 : 14}">${n}</text>`
        : `<circle cx="${p[0].toFixed(2)}" cy="${p[1].toFixed(2)}" r="${h24 ? 1.5 : 2.4}" fill="var(--fg)"/>`;
    }
    if (a.date) g += `<text class="dt" id="anDate" x="100" y="${h24 ? 132 : 136}"></text>`;
    if (h24) g += `<text class="dt" x="100" y="68" style="font-size:6px;letter-spacing:1px">24H</text>`;
    g += `<line class="hand hh" id="anH" x1="100" y1="108" x2="100" y2="${h24 ? 58 : 54}" stroke-width="5"/>
          <line class="hand mh" id="anM" x1="100" y1="112" x2="100" y2="24" stroke-width="3.4"/>
          <line class="hand sh" id="anS" x1="100" y1="118" x2="100" y2="16" stroke-width="1.4"/>
          <circle class="cap" cx="100" cy="100" r="4.8"/><circle class="cap2" cx="100" cy="100" r="1.8"/>`;
    return `<svg class="an init${a.seconds ? "" : " nosec"}" viewBox="0 0 200 200" role="img" aria-label="Analog clock"><circle class="face" cx="100" cy="100" r="98"/>${g}</svg>`;
  }
  function unwrap(ctx, k, deg) {
    const rot = ctx.rot, prev = rot[k];
    if (prev === undefined) { rot[k] = deg; return deg; }
    let d = deg - (((prev % 360) + 360) % 360);
    if (d < -180) d += 360; if (d > 180) d -= 360;
    rot[k] = prev + d;
    return rot[k];
  }

  /* ------------------------------------------------------------------ sound / alerts */
  /* ----- audio graph: voices -> (bus) -> master volume -> compressor -> speakers ----- */
  let master = null, chimeBus = null, chimeSched = 0, statusAt = 0;
  function unlockAudio() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === "suspended") actx.resume();
      if (!master) {
        master = actx.createGain();
        const comp = actx.createDynamicsCompressor();
        master.connect(comp); comp.connect(actx.destination);
        actx.onstatechange = () => { statusAt = 0; };
      }
      applyVolume();
    } catch (e) { /* no audio available */ }
  }
  function applyVolume() { if (master && prefs) master.gain.value = prefs.muted ? 0 : Math.pow(prefs.volume, 2); }
  function ping(out, t, f, dur, gain, type, attack) {
    const o = actx.createOscillator(), g = actx.createGain(), at = attack || 0.004;
    o.type = type || "sine"; o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + at); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.05);
  }
  const partials = (out, t, f0, ratios, gains, decays) => ratios.forEach((r, i) => ping(out, t, f0 * r, decays[i], gains[i]));
  const VOICE_FN = {
    bell: (o, t) => partials(o, t, 587, [1, 2, 2.76, 3, 4.07, 5.4], [0.45, 0.3, 0.2, 0.15, 0.09, 0.05], [2.6, 2, 1.5, 1.2, 0.9, 0.7]),
    grandfather: (o, t) => { partials(o, t, 196, [1, 2.01, 3, 4.2, 5.2], [0.5, 0.32, 0.2, 0.1, 0.07], [3.4, 2.6, 2, 1.4, 1]); ping(o, t, 98, 2.2, 0.22); },
    temple: (o, t) => [0, 1.3].forEach((d) => partials(o, t, 330 + d, [1, 2.76, 5.4, 8.93], [0.4, 0.22, 0.12, 0.06], [5.5, 4, 2.6, 1.6])),
    cuckoo: (o, t) => [[740, 0], [587, 0.34]].forEach(([f, d]) => { ping(o, t + d, f, 0.28, 0.3); ping(o, t + d, f * 2, 0.22, 0.07); }),
    windchime: (o, t) => { const sc = [1568, 1760, 2093, 2349, 2637, 3136]; let x = t; for (let i = 0; i < 7; i++) { ping(o, x, sc[Math.floor(Math.random() * sc.length)], 1.4, 0.15); x += 0.07 + Math.random() * 0.16; } },
    chime: (o, t) => [659, 880, 1175].forEach((f, i) => ping(o, t + i * 0.22, f, 1.1, 0.26)),
    beep: (o, t) => [0, 0.2].forEach((d) => ping(o, t + d, 880, 0.12, 0.16, "square"))
  };
  const playVoice = (id, t, out) => (VOICE_FN[id] || VOICE_FN.chime)(out, t);
  function playAlarm(force) {
    if (!actx || !master) return;
    if (prefs.muted) { if (force && typeof toast === "function") toast("Sounds are muted."); return; }
    if (!force && !prefs.sound) return;
    try { playVoice(prefs.tone, actx.currentTime + 0.03, master); } catch (e) { /* ignore */ }
  }

  /* ----- chime like a real clock ----- */
  const everyMin = () => (prefs.chime.preset === "c" ? prefs.chime.custom : Number(prefs.chime.preset));
  const toMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  function nextBoundary(from, every) {
    const d = new Date(from), mid = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const nextMid = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(), step = every * 60000;
    return Math.min(nextMid, mid + (Math.floor((from - mid) / step) + 1) * step);
  }
  function inQuiet(t) {
    const q2 = prefs.chime.quiet; if (!q2.on) return false;
    const d = new Date(t), m = d.getHours() * 60 + d.getMinutes(), a = toMin(q2.from), b = toMin(q2.to);
    if (a === b) return false;
    return a < b ? m >= a && m < b : m >= a || m < b;
  }
  function cancelChime() {
    if (chimeBus) { try { chimeBus.disconnect(); } catch (e) { /* ignore */ } chimeBus = null; }
    chimeSched = 0; statusAt = 0;
  }
  function scheduleChime(b) {
    if (!chimeBus) { chimeBus = actx.createGain(); chimeBus.connect(master); }
    const c = prefs.chime, v = VOICES[c.sound] || VOICES.bell, d = new Date(b);
    const t0 = actx.currentTime + Math.max(0.02, (b - Date.now()) / 1000);       // scheduled on the audio clock, so a throttled background tab still rings on time
    const n = c.strike && v.rep && d.getMinutes() === 0 ? d.getHours() % 12 || 12 : 1;
    for (let i = 0; i < n; i++) playVoice(c.sound, t0 + i * (v.gap || 1.2), chimeBus);
  }
  function chimeTick() {
    const c = prefs.chime;
    if (!c.on || prefs.muted || !actx || !master || actx.state !== "running") return;
    const now = Date.now(), b = nextBoundary(now, everyMin());
    if (b - now <= 150000 && b !== chimeSched) { chimeSched = b; if (!inQuiet(b)) scheduleChime(b); }
  }
  function chimeStatusText() {
    const c = prefs.chime;
    if (!c.on) return "Chime is off.";
    if (prefs.muted) return "All sounds are muted.";
    let t = Date.now(), out = "No chime is due: quiet hours cover the whole day.";
    for (let i = 0; i < 1600; i++) {
      const b = nextBoundary(t, everyMin());
      if (!inQuiet(b)) { out = "Next chime: " + new Date(b).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); break; }
      t = b;
    }
    return out + (actx && actx.state === "running" ? "" : ". Sound starts after your next tap or click on the page (a browser rule).");
  }
  function updateChimeStatus(force) {
    const el = q("#chimeStatus"); if (!el) return;
    const n = Date.now(); if (!force && n - statusAt < 5000) return;
    statusAt = n; el.textContent = chimeStatusText();
  }
  function alarm(k, title, body) {
    ringing = k; ringCount = 0; playAlarm();
    clearInterval(ringTimer);
    ringTimer = setInterval(() => { if (++ringCount >= 14) stopAlarm(); else playAlarm(); }, 4000);
    try { if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 500]); } catch (e) { /* unsupported */ }
    try { const r = window.dayBloom && window.dayBloom.notify && window.dayBloom.notify("⏰ " + title, body); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignore */ }
    if (typeof toast === "function") toast("⏰ " + title);
  }
  function stopAlarm() {
    ringing = null; clearInterval(ringTimer); ringTimer = null;
    updatePill(); if (q("#clkActions")) renderActions();
  }
  function askNotify() { try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch (e) { /* ignore */ } }

  /* ------------------------------------------------------------------ timer + pomodoro engine */
  function setPhase() {
    const m = prefs.pomo[S.pomo.phase === "focus" ? "focus" : S.pomo.phase === "short" ? "short" : "long"];
    S.pomo.total = m * 60000; S.pomo.left = S.pomo.total; S.pomo.running = false;
  }
  function advance() {
    const s = S.pomo;
    if (s.phase === "focus") s.phase = s.session % prefs.pomo.every === 0 ? "long" : "short";
    else { s.session = s.phase === "long" ? 1 : s.session + 1; s.phase = "focus"; }
    setPhase();
  }
  function logFocus(min) {
    const l = prefs.pomo.log, d = todayISO();
    if (l.date !== d) { l.date = d; l.count = 0; l.minutes = 0; }
    l.count++; l.minutes += min; persist();
  }
  function start(k) {
    unlockAudio(); askNotify(); stopAlarm();
    const s = S[k];
    if (s.left <= 0) { if (k === "timer") s.left = s.total; else setPhase(); }
    s.done = false; s.endAt = Date.now() + s.left; s.running = true;
    saveState(); render();
  }
  function pause(k) { const s = S[k]; s.left = leftMs(s); s.running = false; saveState(); render(); }
  function reset(k) {
    stopAlarm();
    if (k === "timer") { S.timer.running = false; S.timer.left = S.timer.total; S.timer.done = false; } else setPhase();
    saveState(); render();
  }
  function finish(k) {
    const s = S[k]; s.running = false; s.left = 0;
    if (k === "timer") { s.done = true; alarm("timer", "Timer finished", "Your timer reached zero."); }
    else {
      const wasFocus = s.phase === "focus";
      if (wasFocus) logFocus(Math.round(s.total / 60000));
      advance();
      alarm("pomo", wasFocus ? "Focus session complete" : "Break is over", wasFocus ? "Time for a break." : "Back to focus.");
      if (prefs.pomo.auto) { s.endAt = Date.now() + s.left; s.running = true; }
    }
    saveState(); render();
  }
  function skipPhase() {
    const was = S.pomo.running; advance();
    if (was) { S.pomo.endAt = Date.now() + S.pomo.left; S.pomo.running = true; }
    saveState(); render();
  }
  function setTimerTotal(sec) {
    if (S.timer.running) return;
    S.timer.total = sec * 1000; S.timer.left = S.timer.total; S.timer.done = false; saveState(); render();
  }

  /* ------------------------------------------------------------------ wake lock + fullscreen */
  const wakeSupported = () => "wakeLock" in navigator;
  const viewVisible = () => { const v = q("#clockView"); return !!v && v.classList.contains("active-view") && document.visibilityState === "visible"; };
  async function acquireWake(userAction) {
    if (!wakeSupported() || wlPending) return;
    wlPending = true;
    try {
      wl = await navigator.wakeLock.request("screen");
      wl.addEventListener("release", () => { wl = null; updateBar(); });
    } catch (e) {
      wl = null; wlFailAt = Date.now();
      if (userAction && typeof toast === "function") toast("Could not keep the screen on in this browser.");
    }
    wlPending = false; updateBar();
  }
  function releaseWake() { const w = wl; wl = null; try { if (w) w.release(); } catch (e) { /* ignore */ } updateBar(); }
  function wakeSync() {
    const want = (prefs.keepAwake || fsActive) && viewVisible() && wakeSupported();
    if (want && !wl && Date.now() - wlFailAt > 10000) acquireWake(false);
    else if (!want && wl) releaseWake();
  }
  function enterFull() {
    const st = q("#clkStage"); if (!st) return;
    fsActive = true; st.classList.add("is-full"); document.body.classList.add("clk-lock");
    const req = st.requestFullscreen || st.webkitRequestFullscreen;
    if (req) { try { const p = req.call(st); if (p && p.catch) p.catch(() => {}); } catch (e) { /* use overlay fallback */ } }
    showBar(); updateBar(); wakeSync();
  }
  function exitFull() {
    const st = q("#clkStage"); if (!st) return;
    fsActive = false; st.classList.remove("is-full", "idle"); document.body.classList.remove("clk-lock");
    clearTimeout(barTimer);
    const fe = document.fullscreenElement || document.webkitFullscreenElement;
    if (fe) { try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch (e) { /* ignore */ } }
    updateBar(); wakeSync();
  }
  function showBar() {
    const st = q("#clkStage"); if (!st) return;
    st.classList.remove("idle"); clearTimeout(barTimer);
    if (fsActive) barTimer = setTimeout(() => st.classList.add("idle"), 3500);
  }


  /* ------------------------------------------------------------------ floating mini window (Document Picture-in-Picture) */
  const pipSupported = () => "documentPictureInPicture" in window;
  const IC = {
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4.2" height="14" rx="1.2"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.2"/></svg>',
    reset: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v5h5"/></svg>',
    skip: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5.5v13a1 1 0 0 0 1.5.86L16 13.9V18a1 1 0 0 0 2 0V6a1 1 0 0 0-2 0v4.1L7.5 4.64A1 1 0 0 0 6 5.5z"/></svg>'
  };
  function pipSize() {
    if (pipMode === "clock") return prefs.type === "analog" ? [300, 330] : [400, 220];
    return [340, 250];
  }
  function pipTheme() { return pipMode === "clock" ? prefs[prefs.type].theme : prefs.digital.theme; }
  function pipTimerBody() {
    return '<div class="pp"><div class="pp-l" id="ppL"></div><div class="pp-t" id="ppT"></div><div class="pp-bar"><i id="ppBar"></i></div><div class="pp-sub" id="ppSub"></div></div>';
  }
  function pipActions() {
    if (pipMode === "clock") return "";
    const s = S[pipMode], k = pipMode;
    let h = ringing === k ? '<button type="button" class="clk-act main wide" data-act="stopalarm">Stop alarm</button>' : "";
    h += `<button type="button" class="clk-act main" data-act="${s.running ? "pause" : "start"}" aria-label="${s.running ? "Pause" : "Start"}">${s.running ? IC.pause : IC.play}</button>`;
    if (k === "pomo") h += `<button type="button" class="clk-act" data-act="skip" aria-label="Skip">${IC.skip}</button>`;
    h += `<button type="button" class="clk-act" data-act="reset" aria-label="Reset">${IC.reset}</button>`;
    return h;
  }
  function pipRender() {
    if (!pipWin) return;
    try {
      const d = pipWin.document, st = d.getElementById("pipStage"); if (!st) return;
      st.dataset.ct = pipTheme(); st.classList.toggle("has-actions", pipMode !== "clock");
      d.getElementById("pipBody").innerHTML = pipMode === "clock" ? clockBody() : pipTimerBody();
      d.getElementById("pipActions").innerHTML = pipActions();
      PIPX.last = {}; PIPX.rot = {}; PIPX.root = d;
      pipUpdate();
    } catch (e) { closePip(); }
  }
  function pipUpdate() {
    if (!pipWin) return;
    try {
      PIPX.root = pipWin.document;
      if (pipMode === "clock") { updateClock(new Date(), PIPX); return; }
      const k = pipMode, s = S[k], l = leftMs(s), last = PIPX.last, Q = (x) => PIPX.root.querySelector(x);
      const txt = fmtClock(l, s.total >= 3600000);
      if (txt !== last.t) { last.t = txt; const el = Q("#ppT"); if (el) el.innerHTML = prefs.digital.style === "led" ? ledSVG(txt) : txt; }
      const label = k === "timer" ? (s.done ? "Time's up" : s.running ? "Timer" : "Timer paused")
        : (s.phase === "focus" ? "Focus" : s.phase === "short" ? "Short break" : "Long break") + ` · ${s.session}/${prefs.pomo.every}`;
      if (label !== last.l) { last.l = label; const el = Q("#ppL"); if (el) el.textContent = label; }
      const sub = s.running ? "Ends " + new Date(s.endAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : s.done ? "Press play to restart" : "";
      if (sub !== last.s) { last.s = sub; const el = Q("#ppSub"); if (el) el.textContent = sub; }
      const bar = Q("#ppBar"); if (bar) bar.style.width = (s.total ? Math.min(100, (l / s.total) * 100) : 0).toFixed(2) + "%";
      const key = `${s.running}|${s.done}|${ringing}|${s.phase || ""}`;
      if (key !== last.a) { last.a = key; Q("#pipActions").innerHTML = pipActions(); }
    } catch (e) { closePip(); }
  }
  function closePip() {
    const w = pipWin; pipWin = null;
    try { if (w) w.close(); } catch (e) { /* already closed */ }
    updateBar();
  }
  async function togglePip() {
    if (pipWin) return closePip();
    if (!pipSupported()) {
      if (typeof toast === "function") toast("Mini window needs Chrome or Edge 116+ on a computer.");
      return;
    }
    unlockAudio(); askNotify();                       // this click is the user gesture that lets alarms make sound later
    pipMode = tab;
    const [w, h] = pipSize();
    let win;
    try { win = await window.documentPictureInPicture.requestWindow({ width: w, height: h }); }
    catch (e) { if (typeof toast === "function") toast("Couldn't open the mini window."); return; }
    const mySeq = ++pipSeq;
    pipWin = win;
    const d = win.document;
    // copy our stylesheets into the new window so the clock looks identical
    // (copy the rules themselves: a relative <link> would not resolve inside the new about:blank document)
    [...document.styleSheets].forEach((ss) => {
      try {
        const st = d.createElement("style");
        st.textContent = [...ss.cssRules].map((r) => r.cssText).join("\n");
        d.head.appendChild(st);
      } catch (e) {
        if (ss.href) { const l = d.createElement("link"); l.rel = "stylesheet"; l.href = ss.href; d.head.appendChild(l); }   // rules not readable: link by absolute URL
      }
    });
    const base = d.createElement("style");
    base.textContent = "html,body{margin:0;height:100%;overflow:hidden;background:#000;font-family:Inter,'Segoe UI',system-ui,sans-serif}";
    d.head.appendChild(base);
    d.title = "DayBloom";
    d.body.innerHTML = '<div class="clk-stage is-pip" id="pipStage"><div class="clk-body" id="pipBody"></div><div class="clk-actions" id="pipActions"></div></div>';
    d.addEventListener("click", (e) => {
      const el = e.target.closest("[data-act]"); if (!el) return;
      const a = el.dataset.act, k = pipMode;
      if (a === "start") start(k); else if (a === "pause") pause(k); else if (a === "reset") reset(k);
      else if (a === "skip") skipPhase(); else if (a === "stopalarm") stopAlarm();
    });
    // this window is visible, so its timers are not throttled: let it drive the clock while the main tab is minimised
    const iv = win.setInterval(() => { if (pipWin === win) tick(); }, 500);
    win.addEventListener("pagehide", () => { win.clearInterval(iv); if (pipSeq === mySeq && pipWin === win) { pipWin = null; updateBar(); } });
    pipRender(); updateBar(); tick();
  }

  /* ------------------------------------------------------------------ html builders */
  const ICON_FS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
  const ICON_EXIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';
  const ICON_PIP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="5" rx="1" fill="currentColor"/></svg>';
  const ICON_BELL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 1 12 0c0 6 2 7.5 2 7.5H4S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>';
  const ICON_BELL_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 1 9.5-4.8M18 9c0 6 2 7.5 2 7.5H7"/><path d="M10 20a2 2 0 0 0 4 0"/><path d="M3 3l18 18"/></svg>';
  const ICON_SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';

  const seg = (act, items, cur) => `<div class="seg" role="group">${items.map(([v, l]) => `<button type="button" data-act="${act}" data-v="${v}" class="${String(cur) === v ? "active" : ""}" aria-pressed="${String(cur) === v}">${l}</button>`).join("")}</div>`;
  const opt = (key, label, on, attr = "data-opt") => `<label class="opt"><span>${label}</span><input type="checkbox" ${attr}="${key}" ${on ? "checked" : ""}></label>`;
  function themesHTML() {
    const cur = themeKey();
    return `<div><h3>Theme</h3><div class="themes-g">${THEMES.map((t) => `<button type="button" class="tsw${t.k === cur ? " active" : ""}" data-act="theme" data-v="${t.k}" aria-pressed="${t.k === cur}"><i style="background:${t.bg};--d:${t.d}"></i>${t.n}</button>`).join("")}</div></div>`;
  }
  function awakeHTML() {
    return `<div><h3>Screen</h3>${opt("keepAwake", "Keep screen on while this page is open", prefs.keepAwake)}
      <p class="clk-note">${wakeSupported() ? "Full screen always keeps the screen on. On a phone, turn Auto-Lock off too if it still sleeps." : "This browser can't keep the screen awake. Try Chrome, Edge or Safari 16.4+, or set Auto-Lock to Never in your device settings."}</p></div>`;
  }
  const voiceOpts = (cur) => VOICE_KEYS.map((k) => `<option value="${k}" ${cur === k ? "selected" : ""}>${VOICES[k].n}</option>`).join("");
  function volumeHTML() {
    const v = Math.round(prefs.volume * 100);
    return `<div><h3>Volume</h3><div class="vol"><span aria-hidden="true">🔈</span><input type="range" min="0" max="100" step="1" value="${v}" data-vol aria-label="Volume"><b id="volVal">${v}%</b></div>
      ${opt("muted", "Mute all sounds", prefs.muted, "data-mute")}</div>`;
  }
  function soundHTML() {
    return `<div><h3>Alarm</h3>${opt("sound", "Play a sound when time is up", prefs.sound)}
      <div class="row2" style="margin-top:8px"><select data-sel="tone" aria-label="Alarm sound" class="pbtn">${voiceOpts(prefs.tone)}</select>
      <button type="button" class="pbtn" data-act="stest">▶ Test sound</button></div></div>${volumeHTML()}`;
  }
  function chimeHTML() {
    const c = prefs.chime, v = VOICES[c.sound] || VOICES.bell;
    return `<div><h3>Chime</h3>${opt("on", "Chime like a real clock", c.on, "data-chime")}
      <p class="clk-note">Rings while DayBloom is open in a tab or window.</p>
      ${c.on ? `<h3 style="margin-top:12px">Every</h3>${seg("cpreset", [["15", "15 min"], ["30", "30 min"], ["60", "Hourly"], ["c", "Custom"]], c.preset)}
        ${c.preset === "c" ? `<div class="hms" style="margin-top:8px"><label class="cfield">Minutes between chimes (1–720)<input type="number" inputmode="numeric" min="1" max="720" data-cnum="custom" value="${c.custom}"></label></div>` : ""}
        ${v.rep ? opt("strike", "Strike the hour (3 o'clock = 3 rings)", c.strike, "data-chime") : ""}
        <h3 style="margin-top:12px">Sound</h3>
        <div class="row2"><select data-csel="sound" class="pbtn" aria-label="Chime sound">${voiceOpts(c.sound)}</select><button type="button" class="pbtn" data-act="ctest">▶ Test</button></div>
        ${opt("quiet", "Quiet hours (no chime)", c.quiet.on, "data-chime")}
        ${c.quiet.on ? `<div class="hms"><label class="cfield">From<input type="time" data-q="from" value="${c.quiet.from}"></label><label class="cfield">Until<input type="time" data-q="to" value="${c.quiet.to}"></label></div>` : ""}` : ""}
      <p class="clk-note" id="chimeStatus"></p></div>`;
  }
  function clockBody() {
    const t = prefs.type, c = prefs[t];
    if (t === "analog") return analogSVG();
    const led = c.style === "led";
    return `<div class="dg" data-s="${c.style}">${led ? '<div class="led-row" id="dgLed"></div>'
      : `<div class="dg-main"><span id="dgHM"></span>${c.seconds ? '<span class="dg-ss" id="dgSS"></span>' : ""}${prefs.format === "12" ? '<span class="dg-ap" id="dgAP"></span>' : ""}</div>`}
      ${c.date ? '<div class="dg-date" id="dgDate"></div>' : ""}</div>`;
  }
  function ringBody(k) {
    const s = S[k], withH = s.total >= 3600000, style = prefs.digital.style;
    const label = k === "timer" ? (s.done ? "Time's up" : s.running ? "Running" : "Timer")
      : s.phase === "focus" ? "Focus" : s.phase === "short" ? "Short break" : "Long break";
    const dots = k === "pomo" ? `<div class="dots" aria-label="Session ${s.session} of ${prefs.pomo.every}">${Array.from({ length: prefs.pomo.every }, (_, i) => `<i class="${i < s.session - (s.phase === "focus" ? 1 : 0) ? "on" : ""}"></i>`).join("")}</div>` : "";
    const digits = style === "led" ? '<div id="rgT"></div>' : '<div class="rg-t" id="rgT"></div>';
    return `<div class="rg${withH ? " hasH" : ""}" id="rg" data-s="${style}"><svg viewBox="0 0 200 200" aria-hidden="true"><circle class="bg" cx="100" cy="100" r="92"/><circle class="fg" id="rgFg" cx="100" cy="100" r="92" stroke-dasharray="578.05" stroke-dashoffset="0"/></svg>
      <div class="rg-in"><div class="rg-l">${label}</div>${digits}<div class="rg-sub" id="rgSub"></div>${dots}</div></div>`;
  }
  function renderActions() {
    const box = q("#clkActions"); if (!box) return;
    if (tab === "clock") { box.innerHTML = ""; q("#clkStage").classList.remove("ringing"); return; }
    const s = S[tab], k = tab;
    q("#clkStage").classList.toggle("ringing", ringing === k);
    let h = ringing === k ? '<button type="button" class="clk-act main" data-act="stopalarm">Stop alarm</button>' : "";
    const mainLabel = s.running ? "Pause" : k === "timer" && s.done ? "Restart" : leftMs(s) < (s.total || 0) && leftMs(s) > 0 ? "Resume" : "Start";
    h += `<button type="button" class="clk-act${ringing === k ? "" : " main"}" data-act="${s.running ? "pause" : "start"}">${mainLabel}</button>`;
    if (k === "pomo") h += '<button type="button" class="clk-act" data-act="skip">Skip</button>';
    h += '<button type="button" class="clk-act" data-act="reset">Reset</button>';
    box.innerHTML = h;
  }
  function panelClock() {
    const t = prefs.type, c = prefs[t];
    return `<div><h3>Clock type</h3>${seg("ctype", [["digital", "Digital"], ["analog", "Analog"]], t)}</div>
      <div><h3>Time format</h3>${seg("fmt", [["12", "12-hour"], ["24", "24-hour"]], prefs.format)}</div>
      ${t === "digital" ? `<div><h3>Digital style</h3>${seg("dstyle", [["modern", "Modern"], ["led", "LED"], ["mono", "Mono"]], c.style)}</div>` : ""}
      <div><h3>Show</h3>${opt("seconds", "Seconds", c.seconds)}${opt("date", "Date", c.date)}${t === "analog" ? opt("numbers", "Numbers", c.numbers) : ""}</div>
      ${themesHTML()}${chimeHTML()}${volumeHTML()}${awakeHTML()}`;
  }
  const chipHTML = (sec, i) => `<button type="button" class="chip${Math.round(S.timer.total / 1000) === sec ? " active" : ""}" data-act="tpre" data-v="${sec}">${fmtDur(sec)}<span class="x" data-act="tdel" data-i="${i}" role="button" aria-label="Remove ${fmtDur(sec)}">×</span></button>`;
  function panelTimer() {
    const t = Math.round(S.timer.total / 1000), run = S.timer.running ? "disabled" : "";
    return `<div><h3>Quick sets</h3><div class="chips">${prefs.timer.presets.map(chipHTML).join("") || '<span class="clk-note">No quick sets yet. Set a time and tap Save.</span>'}</div></div>
      <div><h3>Custom time</h3><div class="hms">
        <label class="cfield">Hours<input type="number" inputmode="numeric" min="0" max="99" data-hms="h" value="${Math.floor(t / 3600)}" ${run}></label>
        <label class="cfield">Min<input type="number" inputmode="numeric" min="0" max="59" data-hms="m" value="${Math.floor((t % 3600) / 60)}" ${run}></label>
        <label class="cfield">Sec<input type="number" inputmode="numeric" min="0" max="59" data-hms="s" value="${t % 60}" ${run}></label>
        <button type="button" class="pbtn pri" data-act="tset" ${run}>Set</button></div>
        <div class="row2" style="margin-top:10px"><button type="button" class="pbtn" data-act="tsave">＋ Save as quick set</button></div></div>
      ${soundHTML()}${themesHTML()}${awakeHTML()}`;
  }
  const POMO_PRE = [["Classic", 25, 5, 15], ["Deep work", 50, 10, 20], ["Quick", 15, 3, 10]];
  function panelPomo() {
    const p = prefs.pomo, l = p.log.date === todayISO() ? p.log : { count: 0, minutes: 0 };
    const pn = (key, label, min, max) => `<label class="cfield">${label}<input type="number" inputmode="numeric" min="${min}" max="${max}" data-pn="${key}" value="${p[key]}"></label>`;
    return `<div><h3>Presets</h3><div class="chips">${POMO_PRE.map(([n, f, s, lg]) => `<button type="button" class="chip${p.focus === f && p.short === s && p.long === lg ? " active" : ""}" data-act="ppre" data-v="${f},${s},${lg}">${n} · ${f}/${s}/${lg}</button>`).join("")}</div></div>
      <div><h3>Custom (minutes)</h3><div class="hms">${pn("focus", "Focus", 1, 180)}${pn("short", "Short", 1, 60)}${pn("long", "Long", 1, 90)}${pn("every", "Cycle", 2, 12)}</div>
        <p class="clk-note" style="margin-top:8px">Cycle = focus sessions before a long break.</p>
        ${opt("auto", "Start the next phase automatically", p.auto, "data-popt")}</div>
      <div><h3>Today</h3><div class="clk-stat"><div><b>${l.count}</b><span>focus sessions</span></div><div><b>${l.minutes}</b><span>minutes focused</span></div></div></div>
      ${soundHTML()}${themesHTML()}${awakeHTML()}`;
  }

  /* ------------------------------------------------------------------ render + tick */
  function updateBar() {
    const aw = q("#clkAwake"), fs = q("#clkFs"); if (!aw || !fs) return;
    const on = !!wl;
    aw.classList.toggle("on", on); aw.setAttribute("aria-pressed", on);
    aw.disabled = !wakeSupported(); aw.title = wakeSupported() ? "Keep the screen from turning off" : "Not supported in this browser";
    q("span", aw).textContent = on ? "Awake: ON" : "Stay awake";
    fs.innerHTML = (fsActive ? ICON_EXIT : ICON_FS) + `<span>${fsActive ? "Exit" : "Full screen"}</span>`;
    const cb = q("#clkChime");
    if (cb) { cb.innerHTML = prefs.chime.on ? ICON_BELL : ICON_BELL_OFF; cb.classList.toggle("on", prefs.chime.on); cb.setAttribute("aria-pressed", prefs.chime.on); cb.title = prefs.chime.on ? "Chime on (tap to turn off)" : "Chime off (tap to turn on)"; }
    const pb = q("#clkPip"); if (pb) { pb.classList.toggle("on", !!pipWin); q("span", pb).textContent = pipWin ? "Close mini" : "Mini window"; pb.setAttribute("aria-pressed", !!pipWin); }
    const f = q("#clkFmt"), ty = q("#clkType");
    if (f) f.textContent = prefs.format === "12" ? "12h → 24h" : "24h → 12h";
    if (ty) ty.textContent = prefs.type === "digital" ? "Analog" : "Digital";
  }
  function render() {
    const st = q("#clkStage"); if (!st) return;
    st.dataset.ct = themeKey(); st.classList.toggle("has-actions", tab !== "clock");
    qa(".clk-tabs button").forEach((b) => { const a = b.dataset.tab === tab; b.classList.toggle("active", a); b.setAttribute("aria-selected", a); });
    q("#clkBody").innerHTML = tab === "clock" ? clockBody() : ringBody(tab);
    renderActions();
    q("#clkPanel").innerHTML = tab === "clock" ? panelClock() : tab === "timer" ? panelTimer() : panelPomo();
    q("#clkFmt").hidden = q("#clkType").hidden = tab !== "clock";
    MAIN.last = {}; MAIN.rot = {};
    updateBar(); pipRender(); updateChimeStatus(true); tick();
  }
  function updateClock(now, ctx) {
    const t = prefs.type, c = prefs[t], last = ctx.last, Q = (s) => ctx.root.querySelector(s);
    if (t === "digital") {
      const P = timeParts(now), key = P.h + P.m + (c.seconds ? P.s : "") + P.ap;
      if (key !== last.k) {
        last.k = key;
        if (c.style === "led") {
          Q("#dgLed").innerHTML = ledSVG(`${P.h}:${P.m}`) + (c.seconds ? `<span class="led-ss">${ledSVG(P.s, true)}</span>` : "") + (P.ap ? `<span class="dg-ap">${P.ap}</span>` : "");
        } else {
          Q("#dgHM").textContent = `${P.h}:${P.m}`;
          const ss = Q("#dgSS"), ap = Q("#dgAP");
          if (ss) ss.textContent = P.s; if (ap) ap.textContent = P.ap;
        }
      }
      if (c.date) { const d = dateStr(now); if (d !== last.d) { last.d = d; Q("#dgDate").textContent = d; } }
    } else {
      const ls = Math.floor(now.getTime() / 1000 - now.getTimezoneOffset() * 60);
      const set = (id, k, deg) => { const el = Q(id); if (el) el.style.transform = `rotate(${unwrap(ctx, k, deg)}deg)`; };
      set("#anS", "s", (ls % 60) * 6);
      set("#anM", "m", ((ls % 3600) / 10));
      set("#anH", "h", prefs.format === "24" ? ((ls % 86400) / 240) : ((ls % 43200) / 120));
      const d = Q("#anDate"); if (d) { const s = dateStr(now); if (s !== last.d) { last.d = s; d.textContent = s; } }
      const svg = Q(".an.init"); if (svg) { svg.getBoundingClientRect(); svg.classList.remove("init"); }   // force style flush first, so the first placement never animates
    }
  }
  function updateRing(k) {
    const last = MAIN.last, s = S[k], l = leftMs(s), txt = fmtClock(l, s.total >= 3600000);
    const frac = s.total ? Math.min(1, l / s.total) : 0;
    const fg = q("#rgFg"); if (fg) fg.style.strokeDashoffset = (578.05 * (1 - frac)).toFixed(2);
    if (txt !== last.r) {
      last.r = txt;
      const el = q("#rgT"); if (el) el.innerHTML = prefs.digital.style === "led" ? ledSVG(txt) : txt;
    }
    const sub = q("#rgSub");
    if (sub) {
      const v = s.running ? "Ends " + new Date(s.endAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
        : k === "pomo" ? `Session ${s.session} of ${prefs.pomo.every}` : s.done ? "Tap Restart to go again" : "Ready";
      if (v !== last.sub) { last.sub = v; sub.textContent = v; }
    }
    const rg = q("#rg"); if (rg) rg.classList.toggle("done", k === "timer" && s.done);
  }
  function updatePill() {
    const pill = q("#clkPill"); if (!pill) return;
    const vis = viewVisible();
    const run = ["timer", "pomo"].filter((k) => S[k].running).sort((a, b) => leftMs(S[a]) - leftMs(S[b]))[0];
    if (ringing) { pill.hidden = false; pill.classList.add("ring"); pill.textContent = "🔔 Stop"; pill.dataset.k = ringing; }
    else if (run && !vis) { pill.hidden = false; pill.classList.remove("ring"); pill.textContent = (run === "pomo" ? "🍅 " : "⏱ ") + fmtClock(leftMs(S[run]), false); pill.dataset.k = run; }
    else { pill.hidden = true; pill.classList.remove("ring"); }
    const run2 = ["timer", "pomo"].filter((k) => S[k].running)[0];
    const title = run2 ? `${fmtClock(leftMs(S[run2]), false)} · DayBloom` : "DayBloom";
    if (document.title !== title) document.title = title;
  }
  function tick() {
    if (!prefs) return;
    ["timer", "pomo"].forEach((k) => { if (S[k].running && leftMs(S[k]) <= 0) finish(k); });
    const vis = viewVisible() || fsActive;
    if (vis && q("#clkBody")) {
      if (tab === "clock") updateClock(new Date(), MAIN); else updateRing(tab);
    }
    chimeTick(); updateChimeStatus(); pipUpdate(); updatePill(); wakeSync();
    clearTimeout(tm);
    tm = setTimeout(tick, vis ? 250 : S.timer.running || S.pomo.running || pipWin ? 1000 : prefs.chime.on ? 4000 : 5000);
  }

  /* ------------------------------------------------------------------ events */
  function onAction(el) {
    const act = el.dataset.act, v = el.dataset.v;
    switch (act) {
      case "ctype": prefs.type = v; break;
      case "fmt": prefs.format = v; break;
      case "dstyle": prefs.digital.style = v; break;
      case "theme": if (THEME_KEYS.includes(v)) { if (tab === "clock") prefs[prefs.type].theme = v; else prefs.digital.theme = v; } break;
      case "start": return start(tab);
      case "pause": return pause(tab);
      case "reset": return reset(tab);
      case "stopalarm": return stopAlarm();
      case "skip": return skipPhase();
      case "pip": return togglePip();
      case "tpre": return setTimerTotal(Number(v));
      case "tdel": { prefs.timer.presets.splice(Number(el.dataset.i), 1); persist(); return render(); }
      case "tset": {
        const g = (k) => clamp(q(`[data-hms=${k}]`).value, 0, k === "h" ? 99 : 59);
        const sec = g("h") * 3600 + g("m") * 60 + g("s");
        if (sec < 1) return typeof toast === "function" && toast("Pick a time longer than 0.");
        return setTimerTotal(sec);
      }
      case "tsave": {
        const sec = Math.round(S.timer.total / 1000);
        if (prefs.timer.presets.includes(sec)) return typeof toast === "function" && toast("Already in your quick sets.");
        if (prefs.timer.presets.length >= 16) return typeof toast === "function" && toast("Remove one quick set first.");
        prefs.timer.presets.push(sec); prefs.timer.presets.sort((a, b) => a - b); persist(); return render();
      }
      case "ppre": {
        const [f, s, l] = v.split(",").map(Number); Object.assign(prefs.pomo, { focus: f, short: s, long: l });
        if (!S.pomo.running && S.pomo.left === S.pomo.total) setPhase();
        saveState(); break;
      }
      case "stest": unlockAudio(); return playAlarm(true);
      case "cpreset": prefs.chime.preset = v; cancelChime(); break;
      case "ctest": {
        unlockAudio();
        if (prefs.muted) return typeof toast === "function" && toast("Sounds are muted.");
        if (actx && master) playVoice(prefs.chime.sound, actx.currentTime + 0.03, master);
        return;
      }
      case "chimeToggle": {
        prefs.chime.on = !prefs.chime.on; cancelChime(); if (prefs.chime.on) unlockAudio();
        if (typeof toast === "function") toast(prefs.chime.on ? "Chime on 🔔" : "Chime off 🔕");
        break;
      }
      case "awake": prefs.keepAwake = !prefs.keepAwake; if (prefs.keepAwake) acquireWake(true); else if (!fsActive) releaseWake(); break;
      case "full": return fsActive ? exitFull() : enterFull();
      default: return;
    }
    persist(); render();
  }
  function cycleTheme() {
    const cur = themeKey(), n = THEME_KEYS[(THEME_KEYS.indexOf(cur) + 1) % THEME_KEYS.length];
    if (tab === "clock") prefs[prefs.type].theme = n; else prefs.digital.theme = n;
    persist(); render();
  }
  function onChange(e) {
    const t = e.target;
    if (t.dataset.opt) {
      const k = t.dataset.opt;
      if (k === "sound" || k === "keepAwake") prefs[k] = t.checked; else prefs[prefs.type][k] = t.checked;
      if (k === "keepAwake") { if (t.checked) acquireWake(true); else if (!fsActive) releaseWake(); }
      persist(); render();
    } else if (t.dataset.popt) { prefs.pomo[t.dataset.popt] = t.checked; persist(); }
    else if (t.dataset.sel === "tone") { prefs.tone = VOICE_KEYS.includes(t.value) ? t.value : "chime"; persist(); unlockAudio(); playAlarm(true); }
    else if (t.dataset.chime) {
      const k = t.dataset.chime;
      if (k === "quiet") prefs.chime.quiet.on = t.checked; else prefs.chime[k] = t.checked;
      if (k === "on" && t.checked) unlockAudio();
      cancelChime(); persist(); render();
    } else if (t.dataset.csel) {
      prefs.chime.sound = VOICE_KEYS.includes(t.value) ? t.value : "bell"; cancelChime(); persist(); render();
      unlockAudio(); if (!prefs.muted && actx && master) playVoice(prefs.chime.sound, actx.currentTime + 0.03, master);
    } else if (t.dataset.cnum) { prefs.chime.custom = clamp(t.value, 1, 720); cancelChime(); persist(); render(); }
    else if (t.dataset.q) {
      if (/^([01]\d|2[0-3]):[0-5]\d$/.test(t.value)) { prefs.chime.quiet[t.dataset.q] = t.value; cancelChime(); persist(); render(); }
    } else if (t.dataset.mute !== undefined) { prefs.muted = t.checked; applyVolume(); if (prefs.muted) cancelChime(); persist(); render(); }
    else if (t.dataset.vol !== undefined) { persist(); }
    else if (t.dataset.pn) {
      const lim = { focus: [1, 180], short: [1, 60], long: [1, 90], every: [2, 12] }[t.dataset.pn];
      prefs.pomo[t.dataset.pn] = clamp(t.value, lim[0], lim[1]);
      if (!S.pomo.running && S.pomo.left === S.pomo.total) setPhase();
      saveState(); persist(); render();
    }
  }

  function build() {
    const v = q("#clockView"); if (!v) return;
    v.innerHTML = `<div class="page-head"><div><h1>Clock</h1><p class="muted">Clock, timer and focus sessions.</p></div></div>
      <div class="clk-tabs" role="tablist" aria-label="Clock sections"><button type="button" role="tab" data-tab="clock">Clock</button><button type="button" role="tab" data-tab="timer">Timer</button><button type="button" role="tab" data-tab="pomo">Pomodoro</button></div>
      <div class="clk-layout">
        <div class="clk-stage" id="clkStage" data-ct="moderndark">
          <div class="clk-bar">
            <button type="button" class="clk-sbtn fs-only" data-act="cycle" id="clkTheme">🎨 Theme</button>
            <button type="button" class="clk-sbtn fs-only" data-act="fmtToggle" id="clkFmt"></button>
            <button type="button" class="clk-sbtn fs-only" data-act="typeToggle" id="clkType"></button>
            <button type="button" class="clk-sbtn icon" data-act="chimeToggle" id="clkChime" aria-label="Chime on or off"></button>
            <button type="button" class="clk-sbtn" data-act="pip" id="clkPip">${ICON_PIP}<span>Mini window</span></button>
            <button type="button" class="clk-sbtn" data-act="awake" id="clkAwake">${ICON_SUN}<span>Stay awake</span></button>
            <button type="button" class="clk-sbtn" data-act="full" id="clkFs"></button>
          </div>
          <div class="clk-body" id="clkBody"></div>
          <div class="clk-actions" id="clkActions"></div>
        </div>
        <div class="clk-panel card" id="clkPanel"></div>
      </div>`;
    v.addEventListener("click", (e) => {
      const tb = e.target.closest(".clk-tabs button");
      if (tb) { tab = tb.dataset.tab; return render(); }
      const el = e.target.closest("[data-act]"); if (!el) return;
      if (el.dataset.act === "cycle") return cycleTheme();
      if (el.dataset.act === "fmtToggle") { prefs.format = prefs.format === "12" ? "24" : "12"; persist(); return render(); }
      if (el.dataset.act === "typeToggle") { prefs.type = prefs.type === "digital" ? "analog" : "digital"; persist(); return render(); }
      if (el.dataset.act === "tdel") { e.stopPropagation(); return onAction(el); }
      onAction(el);
    });
    v.addEventListener("change", onChange);
    v.addEventListener("input", (e) => {                      // live volume while dragging the slider
      if (e.target.dataset.vol === undefined) return;
      prefs.volume = clamp(e.target.value, 0, 100) / 100; applyVolume();
      const lbl = q("#volVal"); if (lbl) lbl.textContent = Math.round(prefs.volume * 100) + "%";
    });
    const st = q("#clkStage");
    st.addEventListener("pointermove", showBar); st.addEventListener("pointerdown", showBar);
    new MutationObserver(() => { if (viewVisible()) { MAIN.last = {}; tick(); } else if (fsActive) exitFull(); else tick(); })
      .observe(v, { attributes: true, attributeFilter: ["class"] });
  }

  window.dayBloomClockBusy = () => !!prefs && (viewVisible() || fsActive || !!pipWin || S.timer.running || S.pomo.running);
  window.dayBloomClockRefresh = () => {                    // settings arrived from another device
    if (!prefs || !q("#clkStage")) return;
    data.settings.clock = prefs = sanitize(merge(DEF, data.settings.clock));
    applyVolume(); cancelChime(); render();
  };
  window.bindClock = function bindClock() {
    if (q("#clkStage") || !q("#clockView")) return;      // already built, or markup missing
    if (!data.settings) data.settings = {};
    data.settings.clock = prefs = sanitize(merge(DEF, data.settings.clock));
    loadState();
    build();
    const pill = q("#clkPill");
    if (pill) pill.addEventListener("click", () => {
      const k = pill.dataset.k; if (k === "timer" || k === "pomo") tab = k;
      if (typeof goToView === "function") goToView("clock");
      render();
    });
    const wakeAudio = () => { if (prefs.chime.on || prefs.sound) unlockAudio(); };       // browsers only allow sound after a tap/click
    ["pointerdown", "keydown", "touchend"].forEach((ev) => document.addEventListener(ev, wakeAudio, { passive: true }));
    document.addEventListener("visibilitychange", () => { MAIN.last = {}; tick(); });
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && fsActive) exitFull(); });
    document.addEventListener("webkitfullscreenchange", () => { if (!document.webkitFullscreenElement && fsActive) exitFull(); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && fsActive) return exitFull();
      if (!viewVisible() || /^(INPUT|SELECT|TEXTAREA)$/.test((e.target || {}).tagName || "")) return;
      if ((e.key === "f" || e.key === "F") && !e.metaKey && !e.ctrlKey && !e.altKey) { fsActive ? exitFull() : enterFull(); }
    });
    window.addEventListener("pagehide", () => { saveState(); try { if (pipWin) pipWin.close(); } catch (e) { /* ignore */ } });
    render();
  };
})();
