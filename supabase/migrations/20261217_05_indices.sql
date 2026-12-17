-- Fase 3.5 Índices de performance e idempotência
create index if not exists orders_status_created_idx on public.orders(status,created_at desc);
create index if not exists orders_email_lower_idx on public.orders(lower(email));
create index if not exists orders_paid_at_idx on public.orders(paid_at desc) where paid_at is not null;
-- Idempotência de acesso ativo: antes de criar, confira duplicados ativos.
-- Se falhar por duplicado, revogue os repetidos no painel e rode de novo.
create unique index if not exists entitlements_active_unique_idx
 on public.entitlements(lower(user_email),scope,coalesce(book_id,0),coalesce(collection,''))
 where active;
-- DOWN:
-- drop index if exists public.orders_status_created_idx;
-- drop index if exists public.orders_email_lower_idx;
-- drop index if exists public.orders_paid_at_idx;
-- drop index if exists public.entitlements_active_unique_idx;
