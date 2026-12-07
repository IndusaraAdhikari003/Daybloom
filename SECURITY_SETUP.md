# DayBloom: security & "Forgot password" setup

Do these in order. Steps 1–3 are **required** for "Forgot password" to work for real users.

## 1. Apply the database update (once)
`supabase/migrations/20260920000000_security_and_sync.sql` is in this folder.
- If your GitHub ↔ Supabase integration is on (it is, if you followed SETUP.md), it is applied automatically when you commit the file to `main`.
- Check: Supabase → **Database → Migrations** lists it. (Or paste the file into **SQL Editor → Run**; it is safe to run twice.)

It adds: a 1 MB limit per user (abuse protection), server-side "last changed" time, live sync between devices (Realtime), and the **Delete my account** function.

## 2. Tell Supabase your website address (required for reset links)
Supabase → **Authentication → URL Configuration**
- **Site URL**: `https://YOUR-SITE.netlify.app` (your real address, no trailing slash)
- **Redirect URLs** → Add: `https://YOUR-SITE.netlify.app/**` (add your custom domain too, if you have one)

Without this, the link in the reset email points to the wrong place or is rejected.

## 3. Real email sending (SMTP) – required before public launch
Supabase's built-in email is only for testing: it is rate-limited (a couple of emails per hour) and normally only delivers to your own team's addresses. Real users would never get their reset email.

Supabase → **Project Settings → Authentication → SMTP Settings → Enable custom SMTP**
Use any transactional email service with a free tier (for example Resend, Brevo, Mailgun, Postmark): create an account, verify your sender address or domain, copy the SMTP host / port / username / password into Supabase, and set a sender name like "DayBloom".
Then send yourself a reset email and check it arrives (look in spam the first time).

## 4. Turn ON email confirmation (after step 3 works)
Supabase → **Authentication → Sign In / Providers → Email → Confirm email = ON**.
This stops fake sign-ups. The app already handles it (shows "check your email" and a *Resend* button).

Optional: **Authentication → Emails** lets you edit the wording of the confirmation / reset emails.

## 5. Password rules on the server
Supabase → **Authentication → Sign In / Providers → Email**
- Minimum password length: **8** or more
- Password requirements: lowercase + uppercase + digits (+ symbols if you like)

(The app also checks strength in the browser, but the server setting is the one that cannot be bypassed.)

## 6. "Delete my account" button
Works once step 1 is applied. If it says "isn't switched on", the migration has not run yet.

## 7. Do NOT turn on CAPTCHA (Attack Protection) yet
Supabase can require a CAPTCHA token on sign-in. This app does not show a CAPTCHA widget yet, so enabling it would block everybody from logging in. Supabase's normal rate limits (Authentication → Rate Limits) already protect against brute force. Ask for the CAPTCHA add-on first if you want it.

## 8. Website security headers (already included)
The `_headers` file (Netlify) adds: a strict Content-Security-Policy (only your own scripts + your Supabase project may be used), anti-clickjacking, no referrer leaks, HTTPS-only (HSTS).
- Keep `_headers` in the **root** next to `index.html`.
- Check your site at https://securityheaders.com after deploying.
- GitHub Pages ignores `_headers`; use Netlify, Cloudflare Pages or Vercel (Vercel/Cloudflare need their own header config).

## 9. What the app does for security
- Passwords are never stored or seen by the app: Supabase hashes them. Strength meter + common-password block.
- Row Level Security: each account can only read/write its own row (enforced in the database).
- Login throttling in the browser (5 wrong tries → 30 s pause) on top of Supabase's server limits.
- Reset links always answer the same message ("If an account exists…") so nobody can discover which emails are registered.
- Changing a password asks for the current one, then logs out the other devices. **Log out of all devices** button.
- Optional **auto log-out when idle** (per device, good for shared computers). An open clock page is not counted as idle.
- The Supabase library is hosted on your own site (`vendor/supabase.js`, version 2.119.2), not loaded from a third-party CDN.
- Everything shown from saved data is escaped, and the CSP blocks inline scripts as a second line of defence.
- Your data is **not end-to-end encrypted**: Supabase can technically read it, like most cloud apps. Use **Download my data** for your own backups (the free plan has no automatic backups).

## 10. Good to know
- **Reminders and clock chimes only work while DayBloom is open** in a browser tab/window (a website cannot ring when it is closed). A minimised window is fine.
- The free Supabase plan pauses a project after about a week with no use. Open the dashboard and click *Restore* if that happens, or move to the Pro plan for a public launch.
- To update `vendor/supabase.js` later: run `npm pack @supabase/supabase-js@<version>` and copy `package/dist/umd/supabase.js`. Pick a version that is at least two weeks old.
