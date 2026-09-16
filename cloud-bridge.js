// Cloud bridge: replaces the old localStorage-only web-bridge.js.
// Auth + storage both go through Supabase (https://supabase.com):
//  - Supabase Auth handles password hashing & sessions (we never touch raw passwords).
//  - Row Level Security on the "daybloom_data" table means each signed-in user
//    can only ever read/write their OWN row. No one else, not even us, can.
//
// Fill in SUPABASE_URL and SUPABASE_ANON_KEY in config.js before using this.

(function () {
  const cfg = window.DAYBLOOM_CONFIG || {};
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_URL.includes("YOUR-PROJECT")) {
    window.dayBloomConfigMissing = true;
    return;
  }

  const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true }
  });

  const defaultData = {
    tasks: [],
    notes: [],
    events: [],
    settings: { theme: "sakura", accent: "#e88aa7", compact: false, startup: false }
  };

  let currentUserId = null;
  let saveTimer = null;
  let pendingData = null;

  function mergeWithDefaults(raw) {
    const parsed = raw || {};
    return {
      ...defaultData,
      ...parsed,
      settings: { ...defaultData.settings, ...(parsed.settings || {}) }
    };
  }

  async function loadData() {
    const { data: { user } } = await client.auth.getUser();
    currentUserId = user ? user.id : null;
    if (!currentUserId) return structuredClone(defaultData);

    const { data, error } = await client
      .from("daybloom_data")
      .select("data")
      .eq("user_id", currentUserId)
      .maybeSingle();

    if (error || !data) return structuredClone(defaultData);
    return mergeWithDefaults(data.data);
  }

  // Debounce writes so typing/toggling doesn't hammer the network; the last
  // write always wins and nothing is lost since we flush before unload.
  function saveData(data) {
    if (!currentUserId) return Promise.resolve(false);
    pendingData = data;
    return new Promise((resolve) => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(async () => {
        const ok = await flush();
        resolve(ok);
      }, 400);
    });
  }

  async function flush() {
    if (!currentUserId || pendingData === null) return true;
    const payload = pendingData;
    pendingData = null;
    const { error } = await client.from("daybloom_data").upsert({
      user_id: currentUserId,
      data: payload,
      updated_at: new Date().toISOString()
    });
    return !error;
  }
  window.addEventListener("beforeunload", () => { flush(); });

  let notifyPermissionAsked = false;
  async function ensureNotifyPermission() {
    if (!("Notification" in window)) return false;
    if (Notification.permission === "granted") return true;
    if (Notification.permission === "denied") return false;
    if (notifyPermissionAsked) return Notification.permission === "granted";
    notifyPermissionAsked = true;
    const result = await Notification.requestPermission();
    return result === "granted";
  }

  function scheduleReminders() {
    setInterval(async () => {
      if (!currentUserId) return;
      const data = await loadData();
      const now = new Date();
      let changed = false;
      for (const task of data.tasks) {
        if (!task.reminder || task.completed || task.reminded) continue;
        const when = new Date(task.reminder);
        if (!Number.isNaN(when.getTime()) && when <= now) {
          if (await ensureNotifyPermission()) {
            new Notification("🌸 DayBloom Reminder", { body: task.title });
          }
          task.reminded = true;
          changed = true;
        }
      }
      if (changed) await saveData(data);
    }, 15000);
  }
  scheduleReminders();

  window.dayBloom = {
    isElectron: false,
    loadData: async () => loadData(),
    saveData: async (data) => saveData(data),
    notify: async (title, body) => {
      const ok = await ensureNotifyPermission();
      if (ok) new Notification(title, { body });
      return ok;
    },
    setStartup: async () => false,
    minimize: () => {},
    maximize: () => {},
    hide: () => {}
  };

  // Exposed for the auth screen (auth-ui.js).
  window.dayBloomAuth = {
    signUp: (email, password) => client.auth.signUp({ email, password }),
    signIn: (email, password) => client.auth.signInWithPassword({ email, password }),
    signOut: async () => { await flush(); return client.auth.signOut(); },
    getSession: async () => (await client.auth.getSession()).data.session,
    onAuthStateChange: (cb) => client.auth.onAuthStateChange((_event, session) => cb(session ? session.user : null))
  };
})();
