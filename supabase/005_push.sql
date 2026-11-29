-- 005_push.sql : appareils abonnés aux notifications push (PWA). A coller UNE FOIS dans Supabase > SQL Editor > Run.
create table if not exists public.novaia_push_subs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  endpoint   text not null unique check (char_length(endpoint) <= 1000),
  p256dh     text not null check (char_length(p256dh) <= 200),
  auth       text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);
create index if not exists novaia_push_subs_user_idx on public.novaia_push_subs (user_id);
alter table public.novaia_push_subs enable row level security;
drop policy if exists "novaia_push_select" on public.novaia_push_subs;
drop policy if exists "novaia_push_insert" on public.novaia_push_subs;
drop policy if exists "novaia_push_update" on public.novaia_push_subs;
drop policy if exists "novaia_push_delete" on public.novaia_push_subs;
create policy "novaia_push_select" on public.novaia_push_subs for select using (auth.uid() = user_id);
create policy "novaia_push_insert" on public.novaia_push_subs for insert with check (auth.uid() = user_id);
create policy "novaia_push_update" on public.novaia_push_subs for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "novaia_push_delete" on public.novaia_push_subs for delete using (auth.uid() = user_id);
