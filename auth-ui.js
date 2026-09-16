// Gatekeeper: shows the login/signup screen, and only starts the real
// app (app.js's init()) once there's a signed-in Supabase session.
(function () {
  function showConfigError() {
    document.body.innerHTML = `
      <div style="max-width:480px;margin:80px auto;font-family:sans-serif;text-align:center;padding:20px;">
        <h2>⚠️ Setup needed</h2>
        <p>DayBloom needs your Supabase project details before it can run.
        Open <code>config.js</code> and fill in <code>SUPABASE_URL</code> and
        <code>SUPABASE_ANON_KEY</code> — see <code>SETUP.md</code> for step-by-step instructions.</p>
      </div>`;
  }

  function el(id) { return document.getElementById(id); }

  function showAuthScreen() {
    el("authScreen").style.display = "flex";
    el("appRoot").style.display = "none";
  }

  function showApp() {
    el("authScreen").style.display = "none";
    el("appRoot").style.display = "";
  }

  function authError(msg) {
    const box = el("authError");
    box.textContent = msg;
    box.style.display = msg ? "block" : "none";
  }

  async function boot() {
    if (window.dayBloomConfigMissing) { showConfigError(); return; }
    if (!window.dayBloomAuth) { showConfigError(); return; }

    const session = await window.dayBloomAuth.getSession();
    if (session) {
      showApp();
      window.startDayBloomApp();
    } else {
      showAuthScreen();
    }

    window.dayBloomAuth.onAuthStateChange((user) => {
      const appIsRunning = el("appRoot").style.display !== "none";
      if (user && !appIsRunning) {
        showApp();
        window.startDayBloomApp();
      } else if (!user && appIsRunning) {
        // Only reload on a genuine sign-out (the app was already running).
        // The very first callback fires once on page load with whatever
        // session currently exists, including "no session" on the login
        // screen itself — reloading there would loop forever.
        location.reload();
      }
    });

    let mode = "signin";
    function setMode(m) {
      mode = m;
      el("authTitle").textContent = m === "signin" ? "Welcome back 🌸" : "Create your account";
      el("authSubmit").textContent = m === "signin" ? "Log in" : "Sign up";
      el("authSwitchText").textContent = m === "signin" ? "New here?" : "Already have an account?";
      el("authSwitchBtn").textContent = m === "signin" ? "Create an account" : "Log in instead";
      authError("");
    }
    el("authSwitchBtn").onclick = () => setMode(mode === "signin" ? "signup" : "signin");

    el("authForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      authError("");
      const email = el("authEmail").value.trim();
      const password = el("authPassword").value;
      if (!email || !password) { authError("Please enter an email and password."); return; }
      if (password.length < 8) { authError("Password must be at least 8 characters."); return; }

      el("authSubmit").disabled = true;
      try {
        if (mode === "signup") {
          const { error } = await window.dayBloomAuth.signUp(email, password);
          if (error) { authError(error.message); return; }
          authError("Account created! Check your email if confirmation is required, then log in.");
          setMode("signin");
        } else {
          const { error } = await window.dayBloomAuth.signIn(email, password);
          if (error) { authError(error.message); return; }
        }
      } finally {
        el("authSubmit").disabled = false;
      }
    });
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
