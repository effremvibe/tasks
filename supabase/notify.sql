-- Уведомления в Telegram: служебные таблицы и расписание (уже применено в проекте).
-- Токен бота хранится в секрете Edge Functions: TELEGRAM_BOT_TOKEN.
create extension if not exists pg_cron;
create extension if not exists pg_net;
create table if not exists public.notify_config (id int primary key default 1 check (id = 1), chat_id bigint, cron_secret text not null default encode(gen_random_bytes(24), 'hex'), updated_at timestamptz not null default now());
create table if not exists public.notify_sent (key text primary key, sent_at timestamptz not null default now());
alter table public.notify_config enable row level security;
alter table public.notify_sent enable row level security;
revoke all on public.notify_config, public.notify_sent from anon, authenticated;
grant select, update on public.notify_config to service_role;
grant select, insert, update, delete on public.notify_sent to service_role;
grant select on public.projects, public.tasks to service_role;
-- сводка 10:00 по Алматы, напоминания каждый час 11:07–21:07 (повторяют всё, что горит)
-- select cron.schedule('pult-digest', '0 5 * * *', $$select public.notify_call('digest')$$);
-- select cron.schedule('pult-alerts', '7 6-16 * * *', $$select public.notify_call('alerts')$$);
