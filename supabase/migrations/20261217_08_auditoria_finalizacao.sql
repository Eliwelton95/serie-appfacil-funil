-- Auditoria finalização: ofertas canônicas, carrinho, paid_at, índice idempotente e admin confirmado.
begin;
insert into public.offers(id,title,kind,collection,price,compare_at,active) values
('avulso','Livro avulso','book',null,29.90,null,true),
('colecao-vendas','Coleção Vendas e Marketing Digital (10 livros)','collection','vendas',199.90,299.00,true),
('colecao-gestao','Coleção Gestão e Finanças (7 livros)','collection','gestao',139.90,209.30,true),
('colecao-tecnologia','Coleção Tecnologia e Inteligência Artificial (7 livros)','collection','tecnologia',119.90,179.40,true),
('colecao-desenvolvimento','Coleção Desenvolvimento e Crescimento (7 livros)','collection','desenvolvimento',139.90,209.30,true),
('colecao-fe-vida-sucesso','Coleção Fé, Vida e Sucesso (20 livros)','collection','fe-vida-sucesso',299.90,598.00,true),
('catalogo-completo','Catálogo completo — 51 livros','bundle',null,697.00,1524.90,true),
('carrinho','Carrinho de livros','bundle',null,0,null,false)
on conflict(id) do nothing;
alter table public.orders add column if not exists book_ids int[];
alter table public.orders add column if not exists paid_at timestamptz;
create unique index if not exists entitlements_active_unique_idx on public.entitlements(lower(user_email),scope,coalesce(book_id,0),coalesce(collection,'')) where active;
commit;
