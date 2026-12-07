// Gatekeeper: login / sign-up / forgot password / set-new-password, and only starts the real
// app (app.js init) once there is a signed-in session.
(function () {
  const el = (id) => document.getElementById(id);
  const COMMON = ["password", "password1", "password123", "12345678", "123456789", "1234567890", "qwerty123", "qwertyuiop",
    "iloveyou", "admin123", "welcome1", "letmein123", "abc12345", "11111111", "00000000", "passw0rd", "daybloom", "daybloom123"];

  let mode = "signin", recovering = false, appRunning = false, busy = false;
  let fails = [], lockUntil = 0, cooldownTimer = null;

  /* ---------- helpers ---------- */
  function showConfigError() {
    const lib = window.dayBloomConfigMissing === "library";
    const base = location.origin + location.pathname.replace(/[^/]*$/, "");
    document.body.innerHTML = '<div style="max-width:520px;margin:70px auto;font-family:sans-serif;text-align:left;padding:22px;line-height:1.6;">' +
      (lib
        ? "<h2>⚠️ A file is missing</h2><p>DayBloom couldn't load its login library, <code>vendor/supabase.js</code>.</p>" +
          "<ol><li>Open <a href=\"" + base + "vendor/supabase.js\"><code>" + base + "vendor/supabase.js</code></a>. It should show lots of code, not a “Page not found”.</li>" +
          "<li>If it says not found: the <b>vendor</b> folder was not uploaded to GitHub. Upload <code>vendor/supabase.js</code> and commit.</li>" +
          "<li>Then wait for Netlify to finish and press <b>Ctrl+Shift+R</b>.</li></ol>"
        : "<h2>⚠️ Setup needed</h2><p>DayBloom needs your Supabase project details. Open <code>config.js</code> in your GitHub repo and fill in " +
          "<code>SUPABASE_URL</code> and <code>SUPABASE_ANON_KEY</code> (see <code>SETUP.md</code>).</p>") + "</div>";
  }
  function showAuth() { el("authScreen").style.display = "flex"; el("appRoot").style.display = "none"; el("loadFail").hidden = true; }
  function showApp() { el("authScreen").style.display = "none"; el("appRoot").style.display = ""; }
  function msg(text, kind) {
    const box = el("authMsg");
    box.textContent = text || "";
    box.className = "auth-msg" + (kind ? " " + kind : "");
    box.hidden = !text;
  }
  function friendly(err) {
    const m = String((err && err.message) || err || "");
    const code = err && (err.code || err.error_code);
    if (/invalid login|invalid credentials/i.test(m)) return "Wrong email or password.";
    if (/not confirmed/i.test(m)) return "Please confirm your email first. Check your inbox (and spam).";
    if (code === "over_request_rate_limit" || code === "over_email_send_rate_limit" || /rate limit|too many|security purposes/i.test(m))
      return "Too many attempts. Please wait a few minutes and try again.";
    if (/already registered|already been registered/i.test(m)) return "If you already have an account, log in or use “Forgot password”.";
    if (/same password|different from the old/i.test(m)) return "Choose a password you haven't used before.";
    if (/weak|at least|characters|pwned|leaked/i.test(m)) return m;
    if (/fetch|network|failed to|offline/i.test(m)) return "Can't reach the server. Check your internet connection and try again.";
    if (/expired|invalid.*(token|link)|otp/i.test(m)) return "This link has expired or was already used. Request a new one.";
    return "Something went wrong. Please try again.";
  }
  const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

  /* ---------- password strength ---------- */
  function strength(pw, email) {
    if (!pw) return { score: 0, label: "", ok: false, tip: "" };
    const lower = pw.toLowerCase(), local = (email || "").split("@")[0].toLowerCase();
    let s = 0;
    if (pw.length >= 8) s++;
    if (pw.length >= 12) s++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
    if (/\d/.test(pw)) s++;
    if (/[^A-Za-z0-9]/.test(pw)) s++;
    if (pw.length >= 16) s++;
    if (/^(.)\1+$/.test(pw) || /(0123|1234|2345|3456|4567|5678|6789|abcd|qwer|asdf)/i.test(pw)) s -= 2;
    if (COMMON.some((c) => lower.includes(c)) || (local.length >= 4 && lower.includes(local))) s -= 3;
    s = Math.max(0, Math.min(4, Math.round(s * 0.8)));
    const labels = ["Too weak", "Weak", "Fair", "Good", "Strong"];
    let tip = "";
    if (pw.length < 8) tip = "Use at least 8 characters.";
    else if (COMMON.some((c) => lower.includes(c))) tip = "That is a very common password.";
    else if (local.length >= 4 && lower.includes(local)) tip = "Don't use your email name in the password.";
    else if (s < 2) tip = "Mix upper and lower case, numbers and symbols, or make it longer.";
    return { score: s, label: labels[s], ok: pw.length >= 8 && s >= 2, tip };
  }
  function renderMeter() {
    const meter = el("pwMeter"), show = mode === "signup" || mode === "recovery";
    meter.hidden = !show;
    if (!show) return;
    const r = strength(el("authPassword").value, el("authEmail").value);
    meter.dataset.s = r.score;
    el("pwHint").textContent = el("authPassword").value ? `${r.label}${r.tip ? " · " + r.tip : ""}` : "Use 8+ characters. A passphrase works well.";
  }

  window.dayBloomStrength = strength;                       // reused by Settings → change password
  const touch = () => { if (window.dayBloomTouch) window.dayBloomTouch(); };

  /* ---------- modes ---------- */
  function setMode(m, keepMsg) {
    mode = m;
    const t = {
      signin: ["Welcome back 🌸", "Your tasks, calendar and notes, private to you on every device.", "Log in"],
      signup: ["Create your account", "One account for all your devices. Your data stays private to you.", "Sign up"],
      forgot: ["Reset your password", "Enter your email and we'll send you a link to choose a new one.", "Send reset link"],
      recovery: ["Choose a new password", "Pick a strong password you don't use anywhere else.", "Save new password"]
    }[m];
    el("authTitle").textContent = t[0]; el("authSub").textContent = t[1]; el("authSubmit").textContent = t[2];
    el("rowEmail").hidden = m === "recovery";
    el("rowPass").hidden = m === "forgot";
    el("rowPass2").hidden = !(m === "signup" || m === "recovery");
    el("authPassword").autocomplete = m === "signin" ? "current-password" : "new-password";
    el("authPassword2").autocomplete = "new-password";
    el("authPassword").placeholder = m === "signin" ? "Your password" : "At least 8 characters";
    el("authForgot").hidden = m !== "signin";
    el("authSwitch").hidden = m === "recovery";
    el("authSwitchText").textContent = m === "signup" ? "Already have an account?" : m === "forgot" ? "Remembered it?" : "New here?";
    el("authSwitchBtn").textContent = m === "signup" || m === "forgot" ? "Log in" : "Create an account";
    el("authResend").hidden = true;
    clearInterval(cooldownTimer);                            // a cooldown from another screen must not leave this button stuck
    el("authSubmit").disabled = m === "signin" && Date.now() < lockUntil;
    el("authResendBtn").disabled = false; el("authResendBtn").textContent = "Resend confirmation email";
    el("authPassword").value = el("authPassword2").value = "";
    setReveal(false);
    if (!keepMsg) msg("");
    renderMeter();
    setTimeout(() => {
      const ae = document.activeElement;
      if (ae && ae !== document.body && !/^(authSwitchBtn|authForgot)$/.test(ae.id)) return;     // the user already moved on
      try { (m === "recovery" ? el("authPassword") : el("authEmail")).focus(); } catch (e) { /* not focusable yet */ }
    }, 30);
  }
  function setReveal(on) {
    ["authPassword", "authPassword2"].forEach((id) => { el(id).type = on ? "text" : "password"; });
    el("pwToggle").textContent = on ? "Hide" : "Show";
    el("pwToggle").setAttribute("aria-pressed", on);
  }
  function setBusy(on, label) {
    busy = on;
    const b = el("authSubmit");
    b.disabled = on || Date.now() < lockUntil;
    if (on) b.dataset.label = b.textContent, b.textContent = label || "Please wait…";
    else if (b.dataset.label) { b.textContent = b.dataset.label; delete b.dataset.label; }
  }
  function cooldown(btn, secs, label) {
    clearInterval(cooldownTimer);
    let n = secs; btn.disabled = true;
    const tick = () => { if (n <= 0) { clearInterval(cooldownTimer); btn.disabled = false; btn.textContent = label; } else { btn.textContent = `${label} (${n}s)`; n--; } };
    tick(); cooldownTimer = setInterval(tick, 1000);
  }

  /* ---------- starting the app ---------- */
  async function startApp() {
    showApp(); appRunning = true;
    try { await window.startDayBloomApp(); }
    catch (e) {
      appRunning = false;
      el("authScreen").style.display = "none"; el("appRoot").style.display = "none";
      el("loadFail").hidden = false;
      el("loadFailMsg").textContent = /not signed in/i.test(e.message || "") ? "Your session has ended." :
        "We couldn't load your data (" + (e && e.message ? e.message : "network problem") + "). Nothing was changed.";
    }
  }

  /* ---------- submit ---------- */
  async function onSubmit(e) {
    e.preventDefault();
    if (busy) return;
    msg("");
    const email = el("authEmail").value.trim(), pw = el("authPassword").value, pw2 = el("authPassword2").value;
    const auth = window.dayBloomAuth;

    if (mode === "forgot") {
      if (!emailOk(email)) return msg("Enter the email address you signed up with.", "err");
      setBusy(true, "Sending…");
      const { error } = await auth.resetPassword(email);
      setBusy(false);
      if (error && /rate limit|too many|security purposes/i.test(error.message || "")) return msg(friendly(error), "err");
      msg("If an account exists for that email, a reset link is on its way. It can take a few minutes. Check your spam folder too.", "ok");
      cooldown(el("authSubmit"), 60, "Send reset link");
      return;
    }
    if (mode === "recovery") {
      const r = strength(pw, "");
      if (!r.ok) return msg(r.tip || "Choose a stronger password.", "err");
      if (pw !== pw2) return msg("The two passwords don't match.", "err");
      setBusy(true, "Saving…");
      const { error } = await auth.updatePassword(pw);
      if (error) { setBusy(false); return msg(friendly(error), "err"); }
      try { await auth.signOutOthers(); } catch (err) { /* best effort: log out other devices */ }
      setBusy(false);
      recovering = false; touch();
      history.replaceState(null, "", location.pathname + location.search);
      startApp();
      return;
    }

    if (!emailOk(email)) return msg("Please enter a valid email address.", "err");
    if (!pw) return msg("Please enter your password.", "err");
    if (Date.now() < lockUntil) return msg(`Too many attempts. Try again in ${Math.ceil((lockUntil - Date.now()) / 1000)}s.`, "err");

    if (mode === "signup") {
      const r = strength(pw, email);
      if (!r.ok) return msg(r.tip || "Choose a stronger password.", "err");
      if (pw !== pw2) return msg("The two passwords don't match.", "err");
      setBusy(true, "Creating…");
      const { data, error } = await auth.signUp(email, pw);
      setBusy(false);
      if (error) return msg(friendly(error), "err");
      if (data && data.session) { touch(); return; }                      // confirmation is off: onAuthStateChange takes over
      const hidden = data && data.user && data.user.identities && data.user.identities.length === 0;
      msg(hidden ? "If this email can be used, we've sent a confirmation link. If you already have an account, log in or reset your password."
        : "Almost there! We sent a confirmation link to your email. Open it, then log in.", "ok");
      el("authResend").hidden = false;
      return;
    }

    setBusy(true, "Logging in…");
    const { error } = await auth.signIn(email, pw);
    setBusy(false);
    if (!error) touch();
    if (error) {
      const now = Date.now();
      fails = fails.filter((t) => now - t < 5 * 60000); fails.push(now);
      if (fails.length >= 5) { lockUntil = now + 30000; fails = []; cooldown(el("authSubmit"), 30, "Log in"); }
      msg(friendly(error), "err");
      if (/not confirmed/i.test(error.message || "")) el("authResend").hidden = false;
    }
  }

  /* ---------- boot ---------- */
  async function boot() {
    if (window.dayBloomConfigMissing || !window.dayBloomAuth) return showConfigError();
    const hash = window.dayBloomUrlHash || "";
    const isRecovery = /(^|[#&])type=recovery/.test(hash);
    const hashErr = /error_description=|error=access_denied/.test(hash);

    el("authForm").addEventListener("submit", onSubmit);
    el("authForgot").onclick = () => setMode("forgot");
    el("authSwitchBtn").onclick = () => setMode(mode === "signin" ? "signup" : "signin");
    el("pwToggle").onclick = () => setReveal(el("authPassword").type === "password");
    ["authPassword", "authEmail"].forEach((id) => el(id).addEventListener("input", renderMeter));
    el("authResendBtn").onclick = async () => {
      const email = el("authEmail").value.trim();
      if (!emailOk(email)) return msg("Enter your email above first.", "err");
      cooldown(el("authResendBtn"), 60, "Resend confirmation email");
      const { error } = await window.dayBloomAuth.resend(email);
      msg(error ? friendly(error) : "If that account needs confirming, we've sent a new link.", error ? "err" : "ok");
    };
    el("loadRetry").onclick = () => location.reload();
    el("loadLogout").onclick = async () => { try { await window.dayBloomAuth.signOut("local"); } catch (e) { /* ignore */ } location.reload(); };

    const session = await window.dayBloomAuth.getSession();
    if (isRecovery && session) { recovering = true; showAuth(); setMode("recovery"); }
    else if (session) startApp();
    else {
      showAuth(); setMode(hashErr ? "forgot" : "signin");
      if (hashErr) msg("That link has expired or was already used. Enter your email to get a new one.", "err");
    }
    if (hash) history.replaceState(null, "", location.pathname + location.search);

    window.dayBloomAuth.onAuthStateChange((event, user) => {
      // never call Supabase inside this callback directly (it can deadlock): defer
      setTimeout(() => {
        if (event === "PASSWORD_RECOVERY") { recovering = true; appRunning = false; showAuth(); setMode("recovery"); return; }
        if (recovering) return;
        if (event === "SIGNED_OUT" || (!user && appRunning)) { if (appRunning) location.reload(); return; }
        if (user && !appRunning && event !== "TOKEN_REFRESHED") startApp();
      }, 0);
    });
  }
  document.addEventListener("DOMContentLoaded", boot);
})();
