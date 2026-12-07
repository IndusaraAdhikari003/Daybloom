// Account & security: change password, log out everywhere, auto log-out, export / delete data,
// sync status, updates from your other devices, and task reminders.
(function () {
  const q = (s) => document.querySelector(s);
  const IDLE_K = "daybloom_idle_min", LAST_K = "daybloom_last_active";
  let bound = false, remTimer = null, badgeTimer = null, lastErrToast = 0, lastTouch = 0;

  /* ---------- activity (for auto log-out) ---------- */
  function touch(force) {
    const n = Date.now();
    if (force || n - lastTouch > 10000) { lastTouch = n; try { localStorage.setItem(LAST_K, String(n)); } catch (e) { /* private mode */ } }
  }
  window.dayBloomTouch = () => touch(true);
  ["pointerdown", "keydown", "touchstart", "wheel"].forEach((ev) => window.addEventListener(ev, () => touch(false), { passive: true }));
  const idleMinutes = () => Number(localStorage.getItem(IDLE_K)) || 0;
  async function idleCheck() {
    const m = idleMinutes(); if (!m) return;
    if (window.dayBloomClockBusy && window.dayBloomClockBusy()) { touch(true); return; }   // a clock left on screen is not "idle"
    const last = Number(localStorage.getItem(LAST_K)) || Date.now();
    if (Date.now() - last > m * 60000) {
      try { await window.dayBloomAuth.signOut(); } catch (e) { /* ignore */ }
    }
  }

  /* ---------- sync status ---------- */
  const TXT = { idle: "Connected", saved: "All changes saved", saving: "Saving…" };
  function paintSync(state, message) {
    const dot = q("#syncDot"), txt = q("#syncText"), badge = q("#syncBadge"), retry = q("#syncRetry");
    const bad = state === "offline" || state === "error";
    if (dot) dot.className = "sync-dot " + state;
    if (txt) txt.textContent = state === "offline" ? "Offline. Your changes are kept and will save when you're back online."
      : state === "error" ? "Couldn't save yet" + (message ? " (" + message + ")" : "") + ". Retrying…" : (TXT[state] || "");
    if (retry) retry.hidden = !bad;
    clearTimeout(badgeTimer);
    if (badge) {
      if (bad) { badge.hidden = false; badge.className = "sync-badge bad"; badge.textContent = state === "offline" ? "Offline" : "Not saved"; }
      else if (state === "saving") badgeTimer = setTimeout(() => { badge.hidden = false; badge.className = "sync-badge"; badge.textContent = "Saving…"; }, 1500);
      else badge.hidden = true;
    }
    if (state === "error" && Date.now() - lastErrToast > 30000) { lastErrToast = Date.now(); if (typeof toast === "function") toast("Couldn't save your changes. We'll keep trying."); }
  }

  /* ---------- changes made on another device ---------- */
  window.addEventListener("daybloom:remote", (e) => {
    if (typeof data === "undefined" || !data || !e.detail) return;
    data = e.detail;                                     // `data` is app.js's live planner object
    if (!data.events) data.events = [];
    if (!data.timetable) data.timetable = [];
    if (!data.settings) data.settings = {};
    try { applyTheme(); renderAll(); if (window.dayBloomClockRefresh) window.dayBloomClockRefresh(); } catch (err) { console.error(err); }
    if (typeof toast === "function") toast("Updated from another device ☁️");
  });

  /* ---------- reminders (checked against the planner already in memory) ---------- */
  async function checkReminders() {
    if (typeof data === "undefined" || !data || !Array.isArray(data.tasks)) return;
    const now = Date.now(); let changed = false;
    for (const t of data.tasks) {
      if (!t.reminder || t.completed || t.reminded) continue;
      const when = Date.parse(t.reminder);
      if (Number.isNaN(when) || when > now) continue;
      t.reminded = true; changed = true;
      if (now - when > 12 * 3600000) continue;           // missed long ago: don't flood you when you open the app
      try { await window.dayBloom.notify("🌸 DayBloom reminder", t.title); } catch (e) { /* notifications blocked */ }
      if (typeof toast === "function") toast("🔔 " + t.title);
    }
    if (changed) { try { await save(); renderAll(); } catch (e) { /* will retry on next change */ } }
  }

  /* ---------- helpers for the settings card ---------- */
  const say = (text, bad) => { const m = q("#acctMsg"); if (m) { m.textContent = text || ""; m.style.color = bad ? "#d23b5c" : ""; } };
  const strong = (pw) => (window.dayBloomStrength ? window.dayBloomStrength(pw, "") : { ok: pw.length >= 8, tip: "Use at least 8 characters." });

  async function changePassword(e) {
    e.preventDefault();
    const cur = q("#pwCur").value, nw = q("#pwNew").value, nw2 = q("#pwNew2").value;
    if (!cur) return say("Enter your current password.", true);
    const r = strong(nw);
    if (!r.ok) return say(r.tip || "Choose a stronger password.", true);
    if (nw !== nw2) return say("The new passwords don't match.", true);
    if (nw === cur) return say("The new password must be different.", true);
    const btn = q("#pwSave"); btn.disabled = true; say("Updating…");
    try {
      const email = await window.dayBloomAuth.getEmail();
      const chk = await window.dayBloomAuth.signIn(email, cur);        // proves it's really you before changing anything
      if (chk.error) { say("Your current password is wrong.", true); return; }
      const up = await window.dayBloomAuth.updatePassword(nw);
      if (up.error) { say(/same password|different/i.test(up.error.message) ? "Choose a password you haven't used before." : up.error.message, true); return; }
      try { await window.dayBloomAuth.signOutOthers(); } catch (err) { /* best effort */ }
      q("#pwForm").reset();
      say("Password updated. Other devices were logged out. ✅");
    } catch (err) { say("Couldn't reach the server. Try again.", true); }
    finally { btn.disabled = false; }
  }

  function exportData() {
    const blob = new Blob([JSON.stringify({ app: "DayBloom", exportedAt: new Date().toISOString(), data }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "daybloom-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    say("Backup downloaded.");
  }

  async function deleteAccount() {
    if ((prompt("This permanently deletes your account and ALL your data.\\nType DELETE to confirm.") || "").trim() !== "DELETE") return;
    say("Deleting…");
    const { error } = await window.dayBloomAuth.deleteAccount();
    if (error) return say("Account deletion isn't switched on for this site yet. See SECURITY_SETUP.md (step 6).", true);
    location.reload();
  }

  /* ---------- wiring ---------- */
  window.bindAccount = async function bindAccount() {
    if (bound) return; bound = true;
    if (!q("#accountCard")) return;
    try { q("#acctEmail").textContent = await window.dayBloomAuth.getEmail(); } catch (e) { /* offline */ }
    if (window.dayBloomSync) {
      paintSync(window.dayBloomSync.status.state, window.dayBloomSync.status.message);
      window.dayBloomSync.onStatus(paintSync);
      q("#syncRetry").onclick = () => window.dayBloomSync.retryNow();
    }
    q("#pwForm").addEventListener("submit", changePassword);
    q("#exportData").onclick = exportData;
    q("#deleteAccount").onclick = deleteAccount;
    q("#logoutAll").onclick = async () => {
      if (!confirm("Log out of DayBloom on ALL devices, including this one?")) return;
      await window.dayBloomAuth.signOut("global");
    };
    const sel = q("#idleSel"); sel.value = String(idleMinutes());
    sel.onchange = () => { try { localStorage.setItem(IDLE_K, sel.value); } catch (e) { /* ignore */ } touch(true); say(sel.value === "0" ? "Auto log-out is off." : "You'll be logged out after being idle on this device."); };
    idleCheck();                                          // closed for a long time on a shared computer? log out now
    setInterval(idleCheck, 30000);
    if (!remTimer) { remTimer = setInterval(checkReminders, 15000); setTimeout(checkReminders, 2500); }
  };
})();
