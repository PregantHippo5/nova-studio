-- 004_taches.sql : planning de NovaIA (liste, rappels, devoirs, suivis). A coller UNE FOIS dans Supabase > SQL Editor > Run.
-- Chaque utilisateur ne voit et ne modifie que SES lignes (RLS). Rien n'est lisible sans etre connecte.

create table if not exists public.novaia_tasks (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 200),
  kind         text not null default 'todo' check (kind in ('todo', 'rappel', 'devoir', 'suivi')),
  subject      text check (subject is null or char_length(subject) <= 40),
  due_at       timestamptz,
  done         boolean not null default false,
  notify       boolean not null default false,
  notified_at  timestamptz,
  follow_query text check (follow_query is null or char_length(follow_query) <= 200),
  follow_every text check (follow_every is null or follow_every in ('daily', 'weekly')),
  follow_day   smallint check (follow_day is null or follow_day between 0 and 6),
  last_result  text check (last_result is null or char_length(last_result) <= 6000),
  last_run     timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists novaia_tasks_user_idx on public.novaia_tasks (user_id, done, due_at);

alter table public.novaia_tasks enable row level security;

drop policy if exists "novaia_tasks_select" on public.novaia_tasks;
drop policy if exists "novaia_tasks_insert" on public.novaia_tasks;
drop policy if exists "novaia_tasks_update" on public.novaia_tasks;
drop policy if exists "novaia_tasks_delete" on public.novaia_tasks;
create policy "novaia_tasks_select" on public.novaia_tasks for select using (auth.uid() = user_id);
create policy "novaia_tasks_insert" on public.novaia_tasks for insert with check (auth.uid() = user_id);
create policy "novaia_tasks_update" on public.novaia_tasks for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "novaia_tasks_delete" on public.novaia_tasks for delete using (auth.uid() = user_id);

-- plafond : 200 taches par utilisateur (anti-abus)
create or replace function public.novaia_tasks_cap() returns trigger language plpgsql as $$
begin
  if (select count(*) from public.novaia_tasks where user_id = new.user_id) >= 200 then
    raise exception 'limite de 200 taches atteinte';
  end if;
  return new;
end $$;
drop trigger if exists novaia_tasks_cap_trg on public.novaia_tasks;
create trigger novaia_tasks_cap_trg before insert on public.novaia_tasks for each row execute function public.novaia_tasks_cap();
