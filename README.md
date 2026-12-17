# Série AppFácil — Funil + Minha Biblioteca (leitura sem PDF)

Site de vendas dos 31 livros com área do cliente: o cliente compra, o admin libera o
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
2. SQL Editor → cole e rode `supabase/schema.sql`, depois `supabase/seed.sql` (31 livros + ofertas).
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
1. Cliente paga (WhatsApp/Pix, como hoje) → marque o pedido como **pago** no `/admin`.
2. Aba **Acessos** → e-mail do cliente + livro, coleção ou catálogo completo → **Liberar acesso**.
3. Avise o cliente: entrar em `/minha-biblioteca` com aquele e-mail e tocar no link que chega.
4. Revogar: aba Acessos → **Revogar** (o livro some da biblioteca dele na hora).

## Conteúdo completo dos livros (importante)
Os 838 capítulos dos 31 livros foram carregados na tabela `book_chapters`; sem acesso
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
pedido → pago → liberar acesso, domínio, Pix/checkout e links Amazon.


## Pagamentos integrados (Pix + cartão)
O checkout registra o pedido no Supabase (ou local) e oferece:
- **Pix copia e cola** gerado com valor e código do pedido, se `VITE_PIX_KEY` estiver
  configurada na Vercel (com `VITE_PIX_NAME` e `VITE_PIX_CITY`). Sem chave, o cliente
  recebe a chave pelo WhatsApp. Nunca coloque chave de outra pessoa.
- **Cartão** por link de pagamento do provedor: configure `VITE_PAYMENT_LINK` ou links
  por oferta (`VITE_PAYMENT_LINK_CATALOGO_COMPLETO`, `..._COLECAO_VENDAS`, `..._AVULSO`
  etc.) com links criados no Mercado Pago, Stripe ou similar. O cartão é digitado só
  na página do provedor — nunca neste site.
- **WhatsApp** como reserva e para envio do comprovante.

Variáveis `VITE_*` são públicas no navegador: só coloque chave Pix de recebimento e
links públicos de pagamento. Nunca coloque token secreto, service_role ou senha.

### Confirmação automática (próxima etapa, exige provedor)
Hoje a confirmação é: cliente paga → envia comprovante → admin marca **pago** →
botão **Liberar acesso**. Para aprovar sozinho, crie conta no Mercado Pago/Stripe,
gere credenciais de servidor e um webhook (função serverless na Vercel, fora do
front-end) que valide a assinatura do provedor, marque `orders.status='pago'` e
insira em `entitlements` usando service_role guardada só no servidor. Sem esse
webhook, não prometa aprovação automática.
