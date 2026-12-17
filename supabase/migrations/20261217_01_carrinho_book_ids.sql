-- Fase 3.1 Carrinho: oferta técnica inativa + orders.book_ids
-- Idempotente. Rodar no SQL Editor do Supabase (projeto serie-appfacil).
insert into public.offers(id,title,kind,collection,price,compare_at,active)
values ('carrinho','Carrinho de livros','bundle',null,0,null,false)
on conflict(id) do update set title=excluded.title, active=false;
alter table public.orders add column if not exists book_ids int[];
comment on column public.orders.book_ids is 'Livros do carrinho (offer_id=carrinho). Nulo nas demais ofertas.';
-- DOWN (manual, só se precisar reverter; apaga a coluna e seus dados):
-- alter table public.orders drop column if exists book_ids;
-- delete from public.offers where id='carrinho' and not exists(select 1 from public.orders where offer_id='carrinho');
