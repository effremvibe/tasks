-- Пульт: схема базы. Выполнить один раз в Supabase → SQL Editor → New query → Run.

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  date date,
  end_date date,
  type text not null default 'Личный',
  stage text not null default 'Подготовка',
  next text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null,
  project_id uuid references public.projects(id) on delete set null,
  status text not null default 'Не начато',
  priority text not null default 'Средний',
  due date,
  note text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- для базы, созданной раньше: добавить тип проекта
alter table public.projects add column if not exists type text not null default 'Личный';
alter table public.projects alter column type set default 'Личный';

create index if not exists tasks_user_idx on public.tasks(user_id);
create index if not exists projects_user_idx on public.projects(user_id);

grant select, insert, update, delete on public.projects, public.tasks to authenticated;

alter table public.projects enable row level security;
alter table public.tasks enable row level security;

drop policy if exists "own projects" on public.projects;
create policy "own projects" on public.projects
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own tasks" on public.tasks;
create policy "own tasks" on public.tasks
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists projects_touch on public.projects;
create trigger projects_touch before update on public.projects
  for each row execute function public.touch_updated_at();
drop trigger if exists tasks_touch on public.tasks;
create trigger tasks_touch before update on public.tasks
  for each row execute function public.touch_updated_at();

-- живая синхронизация между телефоном и компьютером
do $$ begin
  begin alter publication supabase_realtime add table public.projects; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.tasks; exception when duplicate_object then null; end;
end $$;
