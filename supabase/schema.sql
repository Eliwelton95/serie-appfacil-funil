-- Série AppFácil Fullstack — Supabase/Postgres (idempotente: pode rodar de novo)
create extension if not exists pgcrypto;

create table if not exists public.books(
  id int primary key check(id between 1 and 31), slug text unique not null,
  title text not null, collection text not null, collection_name text not null,
  pages int check(pages>0), description text, price numeric(10,2) not null default 29.90 check(price>=0),
  amazon_url text default '', active boolean not null default true, cover text,
  updated_at timestamptz not null default now());
create table if not exists public.offers(
  id text primary key, title text not null, kind text not null check(kind in('book','collection','bundle')),
  collection text, price numeric(10,2) not null check(price>=0), compare_at numeric(10,2),
  active boolean not null default true, updated_at timestamptz not null default now());
create table if not exists public.leads(
  id uuid primary key default gen_random_uuid(), name text not null check(length(trim(name))>=2),
  email text check(email is null or position('@' in email)>1), whatsapp text,
  collection text, source text default 'funil', consent boolean not null default false,
  created_at timestamptz not null default now());
create table if not exists public.quiz_responses(
  id uuid primary key default gen_random_uuid(), lead_id uuid references public.leads(id) on delete set null,
  answers jsonb not null default '{}'::jsonb, recommended_collection text, trail jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now());
create table if not exists public.clicks(
  id uuid primary key default gen_random_uuid(), book_id int references public.books(id) on delete set null,
  collection text, offer_id text references public.offers(id) on delete set null,
  event text not null default 'click', source text, created_at timestamptz not null default now());
create table if not exists public.orders(
  id uuid primary key default gen_random_uuid(), customer_name text not null,
  email text, whatsapp text, offer_id text not null references public.offers(id),
  book_id int references public.books(id) on delete set null,
  amount numeric(10,2) not null check(amount>=0),
  status text not null default 'novo' check(status in('novo','contatado','aguardando_pagamento','pago','cancelado')),
  notes text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
-- Só quem estiver nesta tabela é admin. Usuário logado comum NÃO acessa o painel.
create table if not exists public.app_admins(user_id uuid primary key, email text, created_at timestamptz not null default now());
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from public.app_admins where user_id=auth.uid()) $$;
create index if not exists leads_created_idx on public.leads(created_at desc);
create index if not exists orders_created_idx on public.orders(created_at desc);
create index if not exists clicks_created_idx on public.clicks(created_at desc);
create index if not exists quiz_created_idx on public.quiz_responses(created_at desc);

alter table public.books enable row level security;
alter table public.offers enable row level security;
alter table public.leads enable row level security;
alter table public.quiz_responses enable row level security;
alter table public.clicks enable row level security;
alter table public.orders enable row level security;
alter table public.app_admins enable row level security;

-- Recria políticas sem erro em reexecução
do $$ declare r record; begin
  for r in select policyname,tablename from pg_policies where schemaname='public'
    and tablename in('books','offers','leads','quiz_responses','clicks','orders','app_admins')
  loop execute format('drop policy if exists %I on public.%I',r.policyname,r.tablename); end loop;
end $$;

create policy books_public_read on public.books for select using(active=true or public.is_admin());
create policy offers_public_read on public.offers for select using(active=true or public.is_admin());
create policy leads_public_insert on public.leads for insert with check(consent=true);
create policy quiz_public_insert on public.quiz_responses for insert with check(true);
create policy clicks_public_insert on public.clicks for insert with check(true);
-- Pedido público só nasce 'novo' e com valor igual ao preço atual da oferta
create policy orders_public_insert on public.orders for insert with check(
  status='novo' and amount=(select price from public.offers where id=offer_id and active=true));
create policy admin_books on public.books for all using(public.is_admin()) with check(public.is_admin());
create policy admin_offers on public.offers for all using(public.is_admin()) with check(public.is_admin());
create policy admin_leads on public.leads for all using(public.is_admin()) with check(public.is_admin());
create policy admin_quiz on public.quiz_responses for all using(public.is_admin()) with check(public.is_admin());
create policy admin_clicks on public.clicks for all using(public.is_admin()) with check(public.is_admin());
create policy admin_orders on public.orders for all using(public.is_admin()) with check(public.is_admin());
create policy admin_admins on public.app_admins for all using(public.is_admin()) with check(public.is_admin());

-- ===== Área do cliente: perfis, acessos (entitlements), progresso e capítulos =====
-- Se o banco já existia com limite de 30 livros, libera o Volume 31:
alter table public.books drop constraint if exists books_id_check;
alter table public.books add constraint books_id_check check(id > 0); -- painel pode criar livro novo (32, 33...)

create table if not exists public.profiles(
  user_id uuid primary key, email text unique not null, name text, whatsapp text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
-- Acesso liberado pelo admin. scope: book (book_id), collection (collection) ou catalog (tudo).
create table if not exists public.entitlements(
  id uuid primary key default gen_random_uuid(),
  user_email text not null check(position('@' in user_email)>1),
  scope text not null check(scope in('book','collection','catalog')),
  book_id int references public.books(id) on delete cascade,
  collection text check(collection in('vendas','gestao','tecnologia','desenvolvimento','fe-vida-sucesso')),
  active boolean not null default true, source text default 'admin', order_id uuid references public.orders(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check((scope='book' and book_id is not null) or (scope='collection' and collection is not null) or scope='catalog'));
create table if not exists public.reading_progress(
  user_email text not null, book_id int not null references public.books(id) on delete cascade,
  chapter int not null default 0, total_chapters int, percent int check(percent between 0 and 100),
  updated_at timestamptz not null default now(), primary key(user_email, book_id));
-- Conteúdo completo POR CAPÍTULO (nunca PDF público). Cliente só lê capítulo de livro liberado p/ ele.
create table if not exists public.book_chapters(
  id uuid primary key default gen_random_uuid(),
  book_id int not null references public.books(id) on delete cascade,
  position int not null, title text not null, body text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(book_id, position));
create index if not exists entitlements_email_idx on public.entitlements(lower(user_email)) where active;
create index if not exists chapters_book_idx on public.book_chapters(book_id, position);

create or replace function public.my_email() returns text language sql stable as
$$ select lower(coalesce(auth.jwt() ->> 'email','')) $$;
create or replace function public.has_book_access(p_book_id int) returns boolean language sql stable security definer set search_path=public as
$$ select public.is_admin() or exists(
     select 1 from public.entitlements e join public.books b on b.id=p_book_id
     where e.active and lower(e.user_email)=public.my_email()
       and (e.scope='catalog' or (e.scope='book' and e.book_id=p_book_id)
            or (e.scope='collection' and e.collection=b.collection))) $$;

alter table public.profiles enable row level security;
alter table public.entitlements enable row level security;
alter table public.reading_progress enable row level security;
alter table public.book_chapters enable row level security;
do $$ declare r record; begin
  for r in select policyname,tablename from pg_policies where schemaname='public'
    and tablename in('profiles','entitlements','reading_progress','book_chapters')
  loop execute format('drop policy if exists %I on public.%I',r.policyname,r.tablename); end loop;
end $$;
-- Cliente: só o próprio perfil, próprios acessos, próprio progresso, capítulos liberados
create policy profile_own on public.profiles for all
  using(user_id=auth.uid() or public.is_admin()) with check(user_id=auth.uid() or public.is_admin());
create policy entitlements_own_read on public.entitlements for select
  using(lower(user_email)=public.my_email() or public.is_admin());
create policy progress_own on public.reading_progress for all
  using(lower(user_email)=public.my_email() or public.is_admin())
  with check(lower(user_email)=public.my_email() or public.is_admin());
create policy chapters_entitled_read on public.book_chapters for select
  using(public.has_book_access(book_id));
-- Admin (tabela app_admins): tudo
create policy admin_entitlements on public.entitlements for all using(public.is_admin()) with check(public.is_admin());
create policy admin_chapters on public.book_chapters for all using(public.is_admin()) with check(public.is_admin());
create policy admin_progress on public.reading_progress for all using(public.is_admin()) with check(public.is_admin());


-- ===== Configurações da loja (editáveis no /admin: WhatsApp, textos) =====
create table if not exists public.store_settings(
  key text primary key, value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now());
alter table public.store_settings enable row level security;
do $$ declare r record; begin
  for r in select policyname,tablename from pg_policies where schemaname='public' and tablename='store_settings'
  loop execute format('drop policy if exists %I on public.%I',r.policyname,r.tablename); end loop;
end $$;
create policy store_settings_public_read on public.store_settings for select using(true);
create policy admin_store_settings on public.store_settings for all using(public.is_admin()) with check(public.is_admin());
-- AppFácil Livros — admin automático e permanente de Eliwelton
-- Rodar UMA vez no Supabase > SQL Editor (projeto serie-appfacil).
-- Depois disso: criar a conta em /admin com este e-mail + senha,
-- confirmar no e-mail e entrar direto no painel. Não precisa inserir
-- nada manualmente em app_admins, e esse acesso não pode ser apagado.

create table if not exists public.app_admins(
  user_id uuid primary key,
  email text,
  created_at timestamptz not null default now()
);

-- Ao criar o usuário (ou confirmar/trocar o e-mail), libera como admin.
create or replace function public.appfacil_admin_automatico()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(coalesce(new.email, '')) = 'eliweltonoliver1995@gmail.com' and new.email_confirmed_at is not null then
    insert into public.app_admins (user_id, email)
    values (new.id, lower(new.email))
    on conflict (user_id) do update set email = excluded.email;
  end if;
  return new;
end;
$$;

drop trigger if exists appfacil_admin_automatico_insert on auth.users;
create trigger appfacil_admin_automatico_insert
  after insert on auth.users
  for each row execute function public.appfacil_admin_automatico();

drop trigger if exists appfacil_admin_automatico_update on auth.users;
create trigger appfacil_admin_automatico_update
  after update of email, email_confirmed_at on auth.users
  for each row execute function public.appfacil_admin_automatico();

-- Se o usuário já existir, libera agora também.
insert into public.app_admins (user_id, email)
select id, lower(email) from auth.users
where lower(email) = 'eliweltonoliver1995@gmail.com' and email_confirmed_at is not null
on conflict (user_id) do update set email = excluded.email;

-- Proteção: esse acesso de admin não pode ser apagado depois.
create or replace function public.appfacil_proteger_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(coalesce(old.email, '')) = 'eliweltonoliver1995@gmail.com' then
    raise exception 'Acesso de administrador protegido: não pode ser apagado.';
  end if;
  return old;
end;
$$;

drop trigger if exists appfacil_proteger_admin_delete on public.app_admins;
create trigger appfacil_proteger_admin_delete
  before delete on public.app_admins
  for each row execute function public.appfacil_proteger_admin();

-- Conferência (deve voltar 1 linha após a conta ser criada):
select user_id, email, created_at from public.app_admins
where lower(email) = 'eliweltonoliver1995@gmail.com';

-- Coleção Fé, Vida e Sucesso em bancos já existentes:
alter table public.entitlements drop constraint if exists entitlements_collection_check;
alter table public.entitlements add constraint entitlements_collection_check check(collection in('vendas','gestao','tecnologia','desenvolvimento','fe-vida-sucesso'));
-- Chatbot AppFácil Livros: histórico de conversas + leitura só do admin.
create table if not exists public.chat_messages(
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  role text not null check(role in('user','bot','system')),
  message text not null check(length(trim(message)) between 1 and 1200),
  intent text, book_id int references public.books(id) on delete set null,
  source text not null default 'chatbot', metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now());
create index if not exists chat_messages_session_idx on public.chat_messages(session_id, created_at);
create index if not exists chat_messages_created_idx on public.chat_messages(created_at desc);
alter table public.chat_messages enable row level security;
drop policy if exists chat_messages_public_insert on public.chat_messages;
drop policy if exists admin_chat_messages on public.chat_messages;
create policy chat_messages_public_insert on public.chat_messages
  for insert with check(role in('user','bot','system') and source='chatbot');
create policy admin_chat_messages on public.chat_messages
  for all using(public.is_admin()) with check(public.is_admin());

-- ===== Lembrete de leitura (migration 10) =====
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
