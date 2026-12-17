-- Corrige preços das coleções (seed errado mostrava R$ 59,90 em todas).
-- Idempotente. Preços oficiais: vendas 199,90 · gestão 139,90 ·
-- tecnologia 119,90 · desenvolvimento 139,90 · catálogo 497 · avulso 29,90.
update public.offers set price=199.90, compare_at=299.00, active=true where id='colecao-vendas';
update public.offers set price=139.90, compare_at=209.30, active=true where id='colecao-gestao';
update public.offers set price=119.90, compare_at=179.40, active=true where id='colecao-tecnologia';
update public.offers set price=139.90, compare_at=209.30, active=true where id='colecao-desenvolvimento';
update public.offers set price=497.00, compare_at=897.00, active=true where id='biblioteca-completa';
update public.offers set price=29.90, active=true where id='livro-avulso';
select id, price, compare_at, active from public.offers order by id;
-- DOWN: sem reversão automática (preços anteriores estavam errados).
