-- DayBloom: security + sync hardening. Safe to run more than once.

-- 1) Abuse protection: one user's planner can't grow beyond ~1 MB.
alter table public.daybloom_data drop constraint if exists daybloom_data_size;
alter table public.daybloom_data add constraint daybloom_data_size check (pg_column_size(data) < 1048576);

-- 2) The SERVER decides "last changed" (a wrong clock on a phone can't confuse multi-device sync).
create or replace function public.daybloom_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists daybloom_touch on public.daybloom_data;
create trigger daybloom_touch before insert or update on public.daybloom_data
  for each row execute function public.daybloom_touch();

-- 3) Live sync between your devices (Supabase Realtime). Row Level Security still applies to it.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'daybloom_data') then
    alter publication supabase_realtime add table public.daybloom_data;
  end if;
end $$;

-- 4) "Delete my account" button: a signed-in user can delete ONLY their own account (data row cascades).
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from auth.users where id = auth.uid();
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
