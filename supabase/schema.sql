-- Série AppFácil Fullstack — Supabase/Postgres (idempotente: pode rodar de novo)
create extension if not exists pgcrypto;

create table if not exists public.books(
  id int primary key check(id between 1 and 30), slug text unique not null,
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
