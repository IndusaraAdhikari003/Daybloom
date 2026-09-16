-- Run this once in your Supabase project's SQL Editor.
-- It creates one row per user, and locks it down so ONLY that user
-- can ever read or write their own row — not other users, not even
-- an anonymous key holder who isn't signed in as that user.

create table if not exists public.daybloom_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.daybloom_data enable row level security;

create policy "select_own_row"
  on public.daybloom_data for select
  using (auth.uid() = user_id);

create policy "insert_own_row"
  on public.daybloom_data for insert
  with check (auth.uid() = user_id);

create policy "update_own_row"
  on public.daybloom_data for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- No delete policy is added on purpose: users can't drop their own row
-- from the client, which avoids accidental data loss. The app's own
-- "Reset all data" button clears the JSON contents via update instead.
