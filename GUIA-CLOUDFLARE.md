# AppFácil Livros na Cloudflare — guia completo

A loja está preparada para rodar na **Cloudflare Pages** (site + APIs) com um
**Worker de cron** para os lembretes de leitura. A Vercel continua funcionando:
é a mesma loja, o mesmo GitHub, o mesmo Supabase e a mesma InfinitePay.
Nada foi publicado ainda — falta só a conta e os passos abaixo.

## Como ficou (o que foi adaptado)

| Peça | Vercel (hoje) | Cloudflare (novo) |
| --- | --- | --- |
| Site (React/Vite) | deploy do `dist` | Pages, saída `dist` |
| Rotas da loja (`/livro/4`, `/admin`) | rewrite no `vercel.json` | `public/_redirects` |
| Cabeçalhos de segurança/cache | `vercel.json` | `public/_headers` |
| API InfinitePay (create/check/webhook) | `api/infinitepay/*.js` | `functions/api/infinitepay/*.js` (mesma lógica) |
| API de lembretes | `api/reminders/run.js` | `functions/api/reminders/run.js` (mesmo núcleo) |
| Push de lembrete | biblioteca `web-push` (Node) | WebCrypto puro (`functions/_webpush.js`) |
| Cron 9h Recife | cron da Vercel | Worker `appfacil-livros-cron` (`worker/cron.js`) |
| Configuração | painel da Vercel | `wrangler.toml` + painel do Pages |

A lógica de pagamento e de lembrete continua **uma só** (pasta `api/`); a
Cloudflare só traduz a requisição (`functions/_adapter.js`). Corrigiu num
lugar, vale para os dois.

## Passo 1 — Criar a conta (só o Eliwelton pode fazer)

1. Acesse **dash.cloudflare.com** e crie a conta com o e-mail do negócio.
2. Confirme o e-mail. O plano **Free** basta para começar.
3. Não precisa comprar domínio nem plano pago agora.

## Passo 2 — Publicar a loja no Pages (pelo GitHub, recomendado)

1. No painel: **Workers & Pages → Create → Pages → Connect to Git**.
2. Autorize o GitHub e escolha o repositório **Eliwelton95/serie-appfacil-funil**,
   branch **main**.
3. Nome do projeto: **appfacil-livros** (o endereço fica
   `https://appfacil-livros.pages.dev`). Se mudar o nome, ajuste `SITE_URL`
   no `wrangler.toml` e no `wrangler.cron.toml`.
4. Build: comando **`npm run build`**, saída **`dist`**.
5. **Antes do primeiro deploy**, cadastre as variáveis do Passo 3
   (as `VITE_*` entram no build; sem elas a loja abre sem Supabase).
6. Deploy. A cada push na `main`, a Cloudflare republica sozinha —
   sem o limite diário que travou a Vercel.

Alternativa sem Git (upload direto do computador):
`npm run cf:deploy` (pede login na primeira vez).

## Passo 3 — Variáveis e segredos

Em **Workers & Pages → appfacil-livros → Settings → Environment variables**,
cadastre em **Production** (e Preview, se for testar branch):

### De build (entram no site — são públicas, sem segredo)
- `VITE_SUPABASE_URL` — URL do projeto Supabase
- `VITE_SUPABASE_ANON_KEY` — chave anon public
- `VITE_VAPID_PUBLIC_KEY` — chave pública do push (se já gerou)

### Do servidor (Functions)
- `SUPABASE_URL` — mesma URL do Supabase
- `SITE_URL` — `https://appfacil-livros.pages.dev` (ou domínio próprio);
  é ela que monta o retorno e o webhook da InfinitePay
- `INFINITEPAY_HANDLE` — já está no `wrangler.toml`
- `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`, `REMINDER_FROM_EMAIL`,
  `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_REMINDER_TEMPLATE` — conforme usar

### Segredos (marcar como **Secret** / encrypt — nunca no código)
- `SUPABASE_SERVICE_ROLE_KEY`
- `CRON_SECRET` (invente um valor longo; o mesmo vai no Worker de cron)
- `VAPID_PRIVATE_KEY`
- `INFINITEPAY_API_KEY` (se usar)
- `RESEND_API_KEY` (se usar e-mail)
- `WHATSAPP_CLOUD_TOKEN` (se usar WhatsApp automático)

Pelo terminal, cada segredo entra assim (ele pede o valor, sem mostrar):
`npx wrangler pages secret put SUPABASE_SERVICE_ROLE_KEY`

⚠️ **Nunca** cole segredo no chat, no GitHub ou em arquivo do projeto.
`.dev.vars` (local) e `.wrangler/` já estão no `.gitignore`.

## Passo 4 — Avisar Supabase e InfinitePay do endereço novo

1. **Supabase → Authentication → URL Configuration**: adicione o endereço
   novo em **Site URL** (quando virar o principal) e em **Redirect URLs**:
   - `https://appfacil-livros.pages.dev/minha-biblioteca`
   - `https://appfacil-livros.pages.dev/admin`
   (mantenha os da Vercel enquanto as duas estiverem no ar)
2. **InfinitePay**: nada manual — retorno e webhook são montados pelo
   `SITE_URL` a cada compra. Só confira que o checkout integrado continua
   habilitado na conta.

## Passo 5 — Worker de cron dos lembretes

O Pages não agenda horário; quem chama os lembretes todo dia às 9h (Recife)
é um Worker pequeno:

```bash
npx wrangler deploy -c wrangler.cron.toml
npx wrangler secret put CRON_SECRET -c wrangler.cron.toml
```

Use **o mesmo `CRON_SECRET`** do Passo 3. Enquanto a Vercel também estiver
com o cron ligado, os dois podem chamar no mesmo dia: o lembrete tem trava
anti-duplicidade (dedupe no banco), mas o certo é deixar **um só** ligado —
desligue o cron da Vercel quando a Cloudflare virar a principal.

## Passo 6 — Testar (nesta ordem, sem gastar à toa)

1. Abrir `https://appfacil-livros.pages.dev` no celular e no PC:
   51 livros, capas, menu, chatbot abrindo.
2. Abrir um livro: abas Capa / Contracapa / Leitura folheando.
3. Entrar no `/admin` com e-mail e senha.
4. Minha Biblioteca: entrar e folhear um livro liberado.
5. **Compra de teste real** (1 livro, Pix): pagar, voltar para
   `/pagamento-concluido`, conferir acesso liberado sozinho e pedido
   pago no admin. Depois, se quiser, cartão e carrinho.
6. Lembretes: no admin, aba 🔔 Lembretes → **Simular agora**;
   ligar o push na Minha Biblioteca e conferir a assinatura.

Só depois disso anunciar apontando para o endereço novo.

## Domínio próprio (quando quiser)

1. Comprar/transferir o domínio e adicionar a zona na Cloudflare
   (trocar os nameservers no registrador).
2. **Pages → appfacil-livros → Custom domains → Set up a domain**.
3. Trocar `SITE_URL` nos dois `wrangler*.toml`, redeploy, e repetir o
   Passo 4 com o domínio novo (Supabase Auth).

## Desenvolvimento local

```bash
cp .dev.vars.example .dev.vars   # preencher (não subir para o GitHub)
npm run build
npm run cf:dev                   # loja + Functions em http://localhost:8788
npm test                         # inclui cloudflare.test.mjs
```

## Limites e cuidados honestos

- Plano Free do Pages: builds e Functions têm cotas generosas para o
  tamanho atual da loja; se um dia estourar, o painel avisa antes de cair.
- Push no iPhone só funciona com o app instalado na tela inicial (PWA),
  igual na Vercel — limitação da Apple, não da Cloudflare.
- Print de tela continua sem bloqueio total na web; a proteção é não
  baixar, não copiar e a marca d'água com o e-mail do cliente.
- Vercel e Cloudflare podem coexistir; quem manda é o endereço divulgado
  (`SITE_URL`). Não divulgue os dois como oficiais ao mesmo tempo.
