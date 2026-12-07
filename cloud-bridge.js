// Cloud bridge: authentication + per-user storage through Supabase.
//  - Passwords are handled only by Supabase Auth (hashed server-side). We never see them.
//  - Row Level Security means a signed-in user can only ever read/write their OWN row.
//  - Saving is debounced, retried when offline, and NEVER writes before the first load succeeded,
//    so a failed load can't overwrite your real data with an empty planner.
//  - Other devices are picked up live (Supabase Realtime) with a polling fallback.

// The recovery / confirmation links arrive as a URL hash. Capture it before the library cleans the URL.
window.dayBloomUrlHash = location.hash || "";

(function () {
  const cfg = window.DAYBLOOM_CONFIG || {};
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_URL.includes("YOUR-PROJECT")) {
    window.dayBloomConfigMissing = "config";           // config.js still has the placeholders
    return;
  }
  if (!window.supabase || !window.supabase.createClient) {
    window.dayBloomConfigMissing = "library";          // vendor/supabase.js did not load (missing upload or blocked)
    return;
  }

  const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  const TABLE = "daybloom_data";
  const defaultData = () => ({
    tasks: [], notes: [], events: [], timetable: [],
    settings: { theme: "sakura", accent: "#e88aa7", compact: false, startup: false }
  });

  let userId = null, loaded = false;
  let pending = null, saving = false, saveTimer = null, retryTimer = null, retryN = 0, waiters = [];
  let lastRemoteAt = null, lastWrittenAt = null, channel = null, pollTimer = null;
  let status = "idle", statusMsg = "", statusAt = Date.now();
  const listeners = new Set();

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const same = (a, b) => !!a && !!b && Date.parse(a) === Date.parse(b);
  const isArr = Array.isArray;
  function setStatus(s, msg) {
    status = s; statusMsg = msg || ""; statusAt = Date.now();
    listeners.forEach((cb) => { try { cb(s, statusMsg); } catch (e) { /* a listener bug must not break saving */ } });
  }
  function merge(raw) {
    const d = defaultData(), p = raw && typeof raw === "object" ? raw : {};
    return {
      ...d, ...p,
      tasks: isArr(p.tasks) ? p.tasks : [], notes: isArr(p.notes) ? p.notes : [],
      events: isArr(p.events) ? p.events : [], timetable: isArr(p.timetable) ? p.timetable : [],
      settings: { ...d.settings, ...(p.settings && typeof p.settings === "object" ? p.settings : {}) }
    };
  }

  /* ---------- loading ---------- */
  async function fetchRow(attempts) {
    let lastErr = null;
    for (let i = 0; i < attempts; i++) {
      const { data, error } = await client.from(TABLE).select("data,updated_at").eq("user_id", userId).maybeSingle();
      if (!error) return data;
      lastErr = error;
      if (i < attempts - 1) await sleep(500 * 2 ** i);
    }
    throw new Error(lastErr && lastErr.message ? lastErr.message : "Could not reach the server");
  }
  async function loadData() {
    const { data: { session } } = await client.auth.getSession();
    userId = session && session.user ? session.user.id : null;
    if (!userId) throw new Error("You are not signed in.");
    const row = await fetchRow(3);                 // throws on failure: the app shows a retry screen, never an empty planner
    loaded = true;
    lastRemoteAt = row ? row.updated_at : null;
    startRealtime();
    return row ? merge(row.data) : defaultData();
  }

  /* ---------- saving ---------- */
  function saveData(d) {
    if (!loaded || !userId) return Promise.resolve(false);
    pending = d;
    return new Promise((resolve) => {
      waiters.push(resolve);
      clearTimeout(saveTimer);
      setStatus("saving");
      saveTimer = setTimeout(flush, 400);
    });
  }
  async function flush() {
    clearTimeout(saveTimer);
    if (saving) return;                              // the running flush loops again when it finishes
    if (pending === null) { waiters.splice(0).forEach((r) => r(true)); return; }
    saving = true;
    const payload = pending, ws = waiters.splice(0);
    pending = null;
    let res;
    try {
      res = await client.from(TABLE).upsert({ user_id: userId, data: payload, updated_at: new Date().toISOString() }).select("updated_at").maybeSingle();
    } catch (e) { res = { error: { message: e && e.message ? e.message : "Network error" } }; }
    saving = false;
    if (res.error) {
      if (pending === null) pending = payload;        // keep the newest unsaved copy
      ws.forEach((r) => r(false));
      const offline = navigator.onLine === false || /fetch|network|failed/i.test(res.error.message || "");
      setStatus(offline ? "offline" : "error", res.error.message);
      scheduleRetry();
      return;
    }
    retryN = 0; clearTimeout(retryTimer);
    lastWrittenAt = lastRemoteAt = (res.data && res.data.updated_at) || new Date().toISOString();
    ws.forEach((r) => r(true));
    if (pending !== null || waiters.length) { saveTimer = setTimeout(flush, 50); } else setStatus("saved");
  }
  function scheduleRetry() {
    clearTimeout(retryTimer);
    retryN = Math.min(retryN + 1, 6);
    retryTimer = setTimeout(flush, Math.min(60000, 2000 * 2 ** (retryN - 1)));
  }

  /* ---------- other devices ---------- */
  function emitRemote(d) { window.dispatchEvent(new CustomEvent("daybloom:remote", { detail: d })); }
  async function pull() {
    if (!loaded || !userId || pending !== null || saving) return;
    try {
      const row = await fetchRow(1);
      if (!row || pending !== null || saving) return;
      if (same(row.updated_at, lastRemoteAt) || same(row.updated_at, lastWrittenAt)) return;
      lastRemoteAt = row.updated_at;
      emitRemote(merge(row.data));
    } catch (e) { /* offline: try again later */ }
  }
  function startRealtime() {
    stopRealtime();
    try {
      channel = client.channel("daybloom-" + userId)
        .on("postgres_changes", { event: "*", schema: "public", table: TABLE, filter: "user_id=eq." + userId }, (payload) => {
          const row = payload && payload.new;
          if (!row || !row.data) { pull(); return; }
          if (same(row.updated_at, lastRemoteAt) || same(row.updated_at, lastWrittenAt)) return;   // our own write
          if (pending !== null || saving) return;
          lastRemoteAt = row.updated_at;
          emitRemote(merge(row.data));
        })
        .subscribe();
    } catch (e) { /* realtime unavailable: the polling below still keeps devices in sync */ }
    clearInterval(pollTimer);
    pollTimer = setInterval(() => { if (document.visibilityState === "visible") pull(); }, 45000);
  }
  function stopRealtime() {
    clearInterval(pollTimer);
    try { if (channel) client.removeChannel(channel); } catch (e) { /* ignore */ }
    channel = null;
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); else pull(); });
  window.addEventListener("pagehide", () => { flush(); });
  window.addEventListener("focus", () => pull());
  window.addEventListener("online", () => { flush(); pull(); });
  window.addEventListener("offline", () => { if (pending !== null) setStatus("offline"); });

  /* ---------- notifications ---------- */
  async function notify(title, body) {
    if (!("Notification" in window)) return false;
    let p = Notification.permission;
    if (p === "default") { try { p = await Notification.requestPermission(); } catch (e) { return false; } }
    if (p !== "granted") return false;
    try { new Notification(title, { body }); return true; } catch (e) { return false; }
  }

  window.dayBloom = {
    isElectron: false,
    loadData, saveData, notify,
    setStartup: async () => false, minimize: () => {}, maximize: () => {}, hide: () => {}
  };

  window.dayBloomSync = {
    get status() { return { state: status, message: statusMsg, at: statusAt }; },
    onStatus(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    retryNow() { retryN = 0; return flush(); },
    flush, pull
  };

  /* ---------- account ---------- */
  const redirect = () => location.origin + location.pathname;
  window.dayBloomAuth = {
    signUp: (email, password) => client.auth.signUp({ email, password, options: { emailRedirectTo: redirect() } }),
    signIn: (email, password) => client.auth.signInWithPassword({ email, password }),
    resend: (email) => client.auth.resend({ type: "signup", email, options: { emailRedirectTo: redirect() } }),
    resetPassword: (email) => client.auth.resetPasswordForEmail(email, { redirectTo: redirect() }),
    updatePassword: (password) => client.auth.updateUser({ password }),
    signOut: async (scope) => {
      try { await flush(); } catch (e) { /* ignore */ }
      stopRealtime(); loaded = false;
      return client.auth.signOut(scope ? { scope } : undefined);
    },
    signOutOthers: () => client.auth.signOut({ scope: "others" }),
    getSession: async () => (await client.auth.getSession()).data.session,
    getEmail: async () => { const s = (await client.auth.getSession()).data.session; return s && s.user ? s.user.email : ""; },
    deleteAccount: async () => {
      const { error } = await client.rpc("delete_my_account");
      if (error) return { error };
      stopRealtime(); loaded = false; pending = null;
      try { await client.auth.signOut({ scope: "local" }); } catch (e) { /* the user is already gone */ }
      return { error: null };
    },
    onAuthStateChange: (cb) => client.auth.onAuthStateChange((event, session) => cb(event, session ? session.user : null))
  };
})();
