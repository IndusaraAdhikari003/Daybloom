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
