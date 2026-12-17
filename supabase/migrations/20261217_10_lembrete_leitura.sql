-- Lembrete de leitura fullstack: progresso por página, consentimento por canal,
-- assinaturas Web Push, campanhas do admin e histórico anti-spam de envios.
-- Idempotente e sem perda de dados (só adiciona colunas/tabelas).

alter table public.reading_progress add column if not exists page int not null default 0 check(page >= 0);
alter table public.reading_progress add column if not exists total_pages int check(total_pages is null or total_pages > 0);
alter table public.reading_progress add column if not exists started_at timestamptz;
alter table public.reading_progress add column if not exists last_read_at timestamptz;
alter table public.reading_progress add column if not exists finished_at timestamptz;
update public.reading_progress
   set last_read_at = coalesce(last_read_at, updated_at),
       started_at = coalesce(started_at, updated_at)
 where last_read_at is null or started_at is null;
create index if not exists reading_progress_inactive_idx
  on public.reading_progress(last_read_at) where percent < 100;

-- Preferências da pessoa: nenhum canal liga sem consentimento explícito.
create table if not exists public.reading_reminder_preferences(
  user_email text primary key check(position('@' in user_email) > 1),
  name text,
  enabled boolean not null default true,
  push_consent boolean not null default false,
  email_consent boolean not null default false,
  whatsapp_consent boolean not null default false,
  whatsapp text,
  timezone text not null default 'America/Recife',
  consent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(whatsapp_consent = false or whatsapp is not null)
);

-- Assinatura Web Push por aparelho (endpoint é a identidade do aparelho).
create table if not exists public.push_subscriptions(
  endpoint text primary key,
  user_email text not null check(position('@' in user_email) > 1),
  p256dh text not null,
  auth text not null,
  user_agent text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_email_idx
  on public.push_subscriptions(lower(user_email)) where active;

-- Campanhas criadas no /admin (o cron só executa campanha ativa).
create table if not exists public.reading_reminder_campaigns(
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(trim(name)) >= 3),
  inactivity_days int not null default 2 check(inactivity_days between 1 and 60),
  channels text[] not null default array['push','email'],
  message_template text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Histórico de envios: dedupe_key impede o mesmo lembrete duas vezes.
create table if not exists public.reading_reminder_deliveries(
  id uuid primary key default gen_random_uuid(),
  dedupe_key text unique not null,
  campaign_id uuid references public.reading_reminder_campaigns(id) on delete set null,
  user_email text not null,
  book_id int references public.books(id) on delete set null,
  channel text not null check(channel in('push','email','whatsapp')),
  stage int not null default 1,
  page int, percent int, days_inactive int,
  status text not null default 'queued' check(status in('queued','sent','failed','skipped')),
  detail text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists reminder_deliveries_email_idx
  on public.reading_reminder_deliveries(lower(user_email), created_at desc);
create index if not exists reminder_deliveries_book_idx
  on public.reading_reminder_deliveries(lower(user_email), book_id, created_at desc);

alter table public.reading_reminder_preferences enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.reading_reminder_campaigns enable row level security;
alter table public.reading_reminder_deliveries enable row level security;

drop policy if exists reminder_prefs_own on public.reading_reminder_preferences;
drop policy if exists admin_reminder_prefs on public.reading_reminder_preferences;
drop policy if exists push_subs_own on public.push_subscriptions;
drop policy if exists admin_push_subs on public.push_subscriptions;
drop policy if exists admin_reminder_campaigns on public.reading_reminder_campaigns;
drop policy if exists reminder_deliveries_own_read on public.reading_reminder_deliveries;
drop policy if exists admin_reminder_deliveries on public.reading_reminder_deliveries;

create policy reminder_prefs_own on public.reading_reminder_preferences for all
  using(lower(user_email) = public.my_email() or public.is_admin())
  with check(lower(user_email) = public.my_email() or public.is_admin());
create policy admin_reminder_prefs on public.reading_reminder_preferences for all
  using(public.is_admin()) with check(public.is_admin());
create policy push_subs_own on public.push_subscriptions for all
  using(lower(user_email) = public.my_email() or public.is_admin())
  with check(lower(user_email) = public.my_email() or public.is_admin());
create policy admin_push_subs on public.push_subscriptions for all
  using(public.is_admin()) with check(public.is_admin());
create policy admin_reminder_campaigns on public.reading_reminder_campaigns for all
  using(public.is_admin()) with check(public.is_admin());
create policy reminder_deliveries_own_read on public.reading_reminder_deliveries for select
  using(lower(user_email) = public.my_email() or public.is_admin());
create policy admin_reminder_deliveries on public.reading_reminder_deliveries for all
  using(public.is_admin()) with check(public.is_admin());

-- Campanha padrão (pausável no admin): escada gentil a partir de 2 dias.
insert into public.reading_reminder_campaigns(name, inactivity_days, channels, active)
select 'Volte a ler — escada gentil', 2, array['push','email','whatsapp'], true
where not exists (select 1 from public.reading_reminder_campaigns where name = 'Volte a ler — escada gentil');
