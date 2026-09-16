# DayBloom — cloud setup (5–10 minutes)

This turns DayBloom into a real multi-device app: anyone can create an
account, log in, and see the same tasks/notes/calendar on every device.
Each person's data is private to them, enforced by the database itself
(Row Level Security), not just by the app's code.

## 1. Create a free Supabase project
1. Go to https://supabase.com → Sign up → **New project**.
2. Pick a name, a database password (save it somewhere safe), and a region close to your users.
3. Wait ~2 minutes for it to finish provisioning.

## 2. Create the data table
1. In your project, open **SQL Editor** (left sidebar).
2. Open `supabase-setup.sql` from this folder, copy all of it, paste it into the editor, click **Run**.
3. You should see "Success. No rows returned." — that means the table and security rules are live.

## 3. Get your API keys
1. Go to **Project Settings → API**.
2. Copy the **Project URL** and the **`anon` `public` key**.
3. Open `config.js` in this folder and paste them in:
   ```js
   window.DAYBLOOM_CONFIG = {
     SUPABASE_URL: "https://xxxxxxxx.supabase.co",
     SUPABASE_ANON_KEY: "eyJhbGciOi..."
   };
   ```
   The `anon` key is safe to ship in client-side code — it can only do
   what the Row Level Security rules from step 2 allow (each user can
   only ever touch their own row).

## 4. (Recommended) Turn off email confirmation for faster testing
By default Supabase requires clicking a confirmation email before
first login. To test quickly: **Authentication → Providers → Email →
turn off "Confirm email"**. For a real public launch, leave it on and
set up a custom email sender under **Authentication → Emails** so
confirmation mails don't land in spam.

## 5. Deploy the site
Upload this whole folder to any static host — no server code needed:
- **Netlify**: drag-and-drop the folder into "Deploy manually"
- **Vercel**: `vercel deploy` from this folder, or drag-and-drop in the dashboard
- **Cloudflare Pages / GitHub Pages**: same idea — it's plain static files

That's it. Anyone who visits the deployed link can sign up, log in from
any device with that same email/password, and their data follows them.

## Security notes (read this)
- Passwords are never handled by this app's code — Supabase Auth hashes
  and stores them, and issues short-lived session tokens.
- Row Level Security means even if someone had your `anon` key (it's
  public in the page source, by design), they still can't read another
  user's row without being signed in as that user.
- This is **not end-to-end encrypted** — Supabase (the company) could,
  in principle, read the raw data if compelled to or if they had a
  breach, the same as most cloud apps. If you need data that's unreadable
  even by the hosting provider, that needs client-side encryption with a
  key derived from the user's password before it's ever sent to the
  server — a meaningfully bigger step (and if the user forgets their
  password, their data is unrecoverable, by design). Ask if you want
  that added.
- Use a real password (8+ characters) — the app enforces a minimum but
  doesn't check for reused/breached passwords.
