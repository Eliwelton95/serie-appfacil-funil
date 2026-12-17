# Auditoria completa de finalização — AppFácil Livros (2026-12-17)

Escopo: loja, 51 livros, admin, biblioteca, leitor, checkout InfinitePay, segurança, banco/RLS, mobile/desktop, performance, preços e links. Site ao vivo conferido por leitura: 51 livros, 5 coleções, preços oficiais. Nada publicado/gasto nesta auditoria.

## Confirmado
- 51 livros IDs 1–51, coleções 10/7/7/7/20, 51 capas, 51 prévias, 1.118 capítulos privados locais.
- Preços front/servidor: avulso R$ 29,90; coleções 199,90/139,90/119,90/139,90/299,90; catálogo R$ 697,00.
- Service role só no servidor; nenhum segredo hardcoded encontrado; webhook confirma via payment_check paid=true; carrinho não vira catálogo.

## Corrigido localmente
1. Checkout: pedido gravado ANTES do link; sem pedido, não vende. URL InfinitePay validada.
2. Servidor: oferta/livro/carrinho inativo no banco não cai mais no fallback vendável (aliases antigos livro-avulso/biblioteca-completa aceitos).
3. Webhook: falha transitória retorna 502 para retry + log sem PII. Check só POST.
4. Valor: ausência de amount/paid_amount não libera mais (revisão manual).
5. Origem fixa do site (sem confiar em host), body limitado, timeout InfinitePay.
6. Retorno pagamento: polling 6x, estados pago/revisão/pendente, carrinho limpo após liberação; valor cobrado conferido com exibido.
7. Sessão cliente: refresh token; leitor sem demo silenciosa para pagante, espera entitlement, progresso clampado e volta ao topo.
8. Busca sem acentos, rotas com barra final, carrinho corrompido seguro, banner PWA abaixo do checkout, âncoras com offset, admin abre em Entrar, CSV anti-fórmula.
9. Compare_at Tecnologia corrigido 179,40 → 209,30. Headers de segurança/cache, robots.txt e sitemap.xml (51 livros). Admin confirmado por e-mail no schema. Migration 08 criada. Docs/gitignore atualizados.

## Pendente (não corrigido localmente / exige produção ou decisão)
- Rodar migration 08 no Supabase e publicar arquivos alterados (GitHub/Vercel).
- Teste real Pix/cartão/carrinho/coleção/catálogo e leitura ponta a ponta.
- single_payment/expiração InfinitePay (exige API key), persistir transação/estorno e revogar em refund.
- Rate limit/captcha formulários públicos; reconciliação periódica pedidos aguardando.
- Admin paginação >500 registros e BI por paid_at em todos os buckets.
- Preço editado fora da faixa 60–200% ainda diverge loja x checkout (conferência no modal bloqueia surpresa).
- Termos/privacidade/devolução/CNPJ no rodapé; avaliações 5 estrelas sem reviews reais devem sair ou virar selo.
- Performance: home com muitas capas duplicadas, bundle principal ~369 kB (gzip 109 kB), capas sem srcSet.

## Build
npm run build ✅ 41 módulos; Admin chunk separado ~77 kB.
