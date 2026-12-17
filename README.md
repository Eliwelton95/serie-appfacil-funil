# AppFácil Livros — Loja especialista em livros (Série AppFácil) + Minha Biblioteca (leitura sem PDF)

Site de vendas dos 51 livros com área do cliente: o cliente compra, o admin libera o
acesso e ele lê dentro do site (`/minha-biblioteca` → `/ler/:id`). **Nenhum PDF é
enviado ao cliente.** O conteúdo completo fica no banco, por capítulos, protegido por RLS.

## Rotas
- `/` funil de vendas (catálogo, quiz, pedidos, WhatsApp)
- `/minha-biblioteca` login do cliente por link no e-mail (magic link) + livros liberados
- `/ler/:id` leitor web com progresso salvo, marca d'água com o e-mail e bloqueio de cópia
- `/admin` painel do autor: leads, quiz, pedidos, clientes, acessos (liberar/revogar), livros, CSV

Sem Supabase configurado, tudo roda em **modo demonstração local** (localStorage):
cliente entra sem senha e o Volume 1 vem liberado para testar o leitor; o admin libera
acessos localmente. Para valer de verdade, conecte o Supabase (abaixo).

## Conectar o Supabase (uma vez)
1. Crie um projeto em supabase.com (plano gratuito serve para começar).
2. SQL Editor → rode `supabase/schema.sql`, `supabase/seed.sql` e as migrations `supabase/migrations/01` a `08` em ordem (51 livros + ofertas).
3. Authentication → Providers → Email: deixe ativado (magic link). Em
   Authentication → URL Configuration, cadastre a URL do site e
   `https://SEU-SITE.vercel.app/minha-biblioteca` como Redirect URL.
4. Authentication → Users → Add user: crie seu e-mail de admin com senha.
   Depois, no SQL Editor, torne-se admin (troque o e-mail):
   `insert into public.app_admins(user_id,email) select id,email from auth.users where email='SEU-EMAIL';`
5. Project Settings → API: copie **Project URL** e a chave **anon public**
   (nunca a service_role no site).

## Variáveis na Vercel
Settings → Environment Variables (Production e Preview), depois Redeploy:
- `VITE_SUPABASE_URL` = Project URL
- `VITE_SUPABASE_ANON_KEY` = chave anon public

Local: copie `.env.example` para `.env` e preencha. Rodar: `npm install && npm run dev`.
Publicar: commit no GitHub → a Vercel republica sozinha.

## Como entregar um livro vendido
1. Cliente paga pela **InfinitePay** (Pix ou cartão em até 12x) → pedido fica **pago** (webhook/retorno) ou marque como **pago** no `/admin`.
2. Aba **Acessos** → e-mail do cliente + livro, coleção ou catálogo completo → **Liberar acesso**.
3. Avise o cliente: entrar em `/minha-biblioteca` com aquele e-mail e tocar no link que chega.
4. Revogar: aba Acessos → **Revogar** (o livro some da biblioteca dele na hora).

## Conteúdo completo dos livros (importante)
Os 838 capítulos antigos + 280 novos (1.118 no total, após rodar os SQL privados) dos 51 livros foram carregados na tabela `book_chapters`; sem acesso
liberado o leitor usa demonstração. Para atualizar o texto, altere `book_chapters` —
pelo SQL Editor, importação CSV no Table Editor ou script com a chave service_role
**fora do site**. O RLS só entrega capítulo para quem tem acesso liberado àquele livro.
Não coloque PDF em pasta pública nem no GitHub: PDF público = link compartilhável.
Se um dia usar arquivos, use bucket **privado** do Supabase Storage com URL assinada curta.

Limites honestos: bloqueio de cópia e marca d'água dificultam, não impedem foto da tela.
A proteção real é: sem arquivo, acesso por e-mail, revogação imediata e conteúdo no banco.

## Checklist de lançamento
Ver seção final de `LEIA-ME-VERCEL.txt`: criar admin, rodar os SQL privados
de capítulos (fora do GitHub), liberar catálogo de teste para
eliweltonoliver1995@gmail.com, testar magic link, fluxo
pedido → pago → liberar acesso, domínio, InfinitePay e links Amazon.


## Pagamentos: InfinitePay (Pix ou cartão em até 12x)
Checkout integrado da InfinitePay, brasileiro:
- Front: **Comprar agora** → modal com nome/e-mail → `POST /api/infinitepay/create`
  → redireciona para a página de pagamento da InfinitePay (Pix ou cartão em até 12x).
- Servidor (funções em `api/infinitepay/`): valida oferta/livro e preço em centavos
  a partir do catálogo (livro avulso 2990, coleções 11990–29990, catálogo completo
  69700) — o navegador nunca manda preço. Cria o link em
  `POST https://api.checkout.infinitepay.io/links` com `handle`, `items`,
  `order_nsu`, `redirect_url` (`/pagamento-concluido`), `webhook_url` e `customer`.
- Retorno `/pagamento-concluido` e webhook confirmam em `POST /payment_check`.
  Só `paid: true` marca o pedido como pago e libera o acesso automaticamente
  (livro, coleção, catálogo ou um acesso por livro do carrinho), de forma
  idempotente. Se o valor confirmado divergir do pedido, marca pago, **não**
  libera e sinaliza revisão manual no `/admin`; o botão manual continua reserva.
- Pedido no Supabase: se `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` estiverem na
  Vercel, o servidor grava o pedido como `aguardando_pagamento`, marca `pago`
  e cria os acessos na confirmação. Sem isso, o pagamento funciona igual e a
  liberação é manual. No admin, a origem aparece como automática ou manual.

### O que falta para vender de verdade
1. Conta InfinitePay com **checkout integrado habilitado** (app/painel InfinitePay).
2. Na Vercel (Production e Preview): `INFINITEPAY_HANDLE` = InfiniteTag **sem "$"** (a do Eliwelton, `$pagamentos_sa-wuw`, já é o padrão no código; a env permite trocar).
   `INFINITEPAY_API_KEY` é opcional (opções avançadas) e fica **só no servidor** —
   nunca com prefixo `VITE_`, nunca no GitHub/chat.
3. Redeploy e teste de compra real de R$ 29,90 (Pix e cartão), conferindo retorno,
   webhook, pedido no `/admin` e liberação na Minha Biblioteca.
Se a InfiniteTag padrão/env estiver errada ou o checkout integrado não estiver habilitado, o checkout mostra aviso honesto e oferece WhatsApp.

## Painel de gestão (/admin)
Dashboard, BI Executivo (período 7/30/90/tudo, KPIs, receita por dia/semana em barras/linha, vendas por coleção/oferta/livro, funil, top clientes, status, insights, CSV e imprimir/PDF) e abas
Livros (criar/editar), Ofertas/Preços, Pedidos (status/pago/liberar acesso),
Clientes/Acessos (liberar/revogar), Leads/Quiz, Relatórios/CSV e Configurações
(WhatsApp, aviso, texto do topo, InfiniteTag informativa).
Com Supabase conectado e usuário em `app_admins`, salva no banco e a loja lê
livros/ofertas/configurações de lá. Sem Supabase, modo local: salva só no navegador.
Para livro novo acima do Vol. 31 e para as configurações valerem para todos,
rode o `supabase/schema.sql` atualizado no SQL Editor (libera id > 0 e cria
`store_settings`). Preço do checkout InfinitePay lê o Supabase quando
`SUPABASE_SERVICE_ROLE_KEY` está na Vercel; sem ela vale o catálogo do código.
