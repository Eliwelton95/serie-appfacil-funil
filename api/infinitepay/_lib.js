// InfinitePay — somente servidor (funções serverless da Vercel).
// INFINITEPAY_HANDLE = InfiniteTag sem "$". INFINITEPAY_API_KEY é opcional
// (só para opções avançadas) e NUNCA deve ir para o front-end (sem prefixo VITE_).
import { BOOKS, OFFERS } from './_catalog.js';

export const API = 'https://api.checkout.infinitepay.io';
// Padrão: InfiniteTag do Eliwelton ($pagamentos_sa-wuw). A env INFINITEPAY_HANDLE
// na Vercel tem prioridade e permite trocar sem mexer no código.
export const handle = () => (process.env.INFINITEPAY_HANDLE || 'pagamentos_sa-wuw').trim().replace(/^\$/, '');
const apiKey = () => (process.env.INFINITEPAY_API_KEY || '').trim();

export function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  const chunks = []; let size=0;
  for await (const c of req) { size+=c.length; if(size>65536) return {}; chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

export function origin(req) {
  const site = (process.env.SITE_URL || '').trim().replace(/\/$/, '');
  if (site) return site;
  return 'https://serie-appfacil-funil.vercel.app';
}

// Valida oferta/livro e devolve preço do servidor. O front nunca manda preço.
export function resolveCart(bookIds) {
  const ids=[...new Set((Array.isArray(bookIds)?bookIds:[]).map(Number))].filter(id=>BOOKS[id]);
  if(ids.length<2||ids.length>51) return null;
  const items=ids.map(id=>({quantity:1,price:2990,description:`${BOOKS[id].title} — Série AppFácil (livro digital)`}));
  return {id:'carrinho',title:`${ids.length} livros da Série AppFácil`,book_id:null,book_ids:ids,price_cents:items.reduce((a,i)=>a+i.price,0),items,description:ids.map(id=>BOOKS[id].title).join(' + ')};
}
export function resolveOffer(offerId, bookId) {
  const offer = OFFERS[String(offerId || '')];
  if (!offer) return null;
  if (offer.kind === 'book') {
    const book = BOOKS[Number(bookId)];
    if (!book) return null;
    return { ...offer, book_id: Number(bookId), description: `${book.title} — Série AppFácil (livro digital)` };
  }
  return { ...offer, book_id: null, description: `${offer.title} — Série AppFácil (livros digitais)` };
}

export async function infinitepay(path, payload) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey()) headers['X-Api-Key'] = apiKey();
  const res = await fetch(`${API}${path}`, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

// Confirmação oficial: POST /payment_check. Só paid === true conta como pago.
export async function paymentCheck({ order_nsu, transaction_nsu, slug }) {
  if (!handle()) return { paid: false, configured: false };
  const payload = { handle: handle(), order_nsu };
  if (transaction_nsu) payload.transaction_nsu = transaction_nsu;
  if (slug) payload.slug = slug;
  const { ok, data } = await infinitepay('/payment_check', payload);
  return { paid: Boolean(ok && data?.paid === true), configured: true, data: ok ? data : null };
}

// ---- Supabase opcional, só no servidor com service role (nunca no front) ----
const supabaseUrl = () => (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const serviceKey = () => (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
export const supabaseServerConfigured = () => Boolean(supabaseUrl() && serviceKey());

async function supabaseRequest(path, method, body, prefer = 'return=minimal') {
  const key = serviceKey();
  const res = await fetch(`${supabaseUrl()}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: prefer },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

async function supabase(path, method, body) {
  return (await supabaseRequest(path, method, body)).ok;
}

export async function insertOrder(row) {
  if (!supabaseServerConfigured()) return false;
  try {
    if (await supabase('orders', 'POST', row)) return true;
    // Antes da migration book_ids: salva sem a coluna (carrinho fica em notes).
    const { book_ids, ...semBookIds } = row;
    return book_ids ? supabase('orders', 'POST', semBookIds) : false;
  } catch { return false; }
}

const COLLECTIONS = new Set(['vendas', 'gestao', 'tecnologia', 'desenvolvimento', 'fe-vida-sucesso']);
const validEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim().toLowerCase());
const uniqueBookIds = (value) => [...new Set((Array.isArray(value) ? value : []).map(Number))]
  .filter((id) => Number.isInteger(id) && id > 0);

// Regra única da entrega automática. Carrinho é tratado antes de qualquer
// kind da oferta técnica: nunca vira catálogo. Desconhecido não libera nada.
export function entitlementSpecsForOrder(order, offer) {
  if (!order || !validEmail(order.email)) return { specs: [], reason: 'email_invalido' };
  if (order.offer_id === 'carrinho') {
    const ids = uniqueBookIds(order.book_ids);
    return ids.length
      ? { specs: ids.map((book_id) => ({ scope: 'book', book_id, collection: null })), reason: null }
      : { specs: [], reason: 'carrinho_sem_livros' };
  }
  if (!offer || offer.id !== order.offer_id) return { specs: [], reason: 'oferta_desconhecida' };
  if (offer.kind === 'book') {
    const bookId = Number(order.book_id);
    return Number.isInteger(bookId) && bookId > 0
      ? { specs: [{ scope: 'book', book_id: bookId, collection: null }], reason: null }
      : { specs: [], reason: 'livro_nao_identificado' };
  }
  if (offer.kind === 'collection') {
    return COLLECTIONS.has(offer.collection)
      ? { specs: [{ scope: 'collection', book_id: null, collection: offer.collection }], reason: null }
      : { specs: [], reason: 'colecao_invalida' };
  }
  if (offer.kind === 'bundle') {
    return { specs: [{ scope: 'catalog', book_id: null, collection: null }], reason: null };
  }
  return { specs: [], reason: 'oferta_desconhecida' };
}

// payment_check devolve amount/paid_amount em centavos. paid_amount pode ser
// maior no parcelamento com taxa repassada; menor que o pedido nunca libera.
export function paymentAmountMatches(order, paymentData) {
  const expected = Math.round(Number(order?.amount || 0) * 100);
  if (!(expected > 0)) return { matches: false, checked: false, reason: 'valor_pedido_invalido' };
  const amount = Number(paymentData?.amount);
  const paidAmount = Number(paymentData?.paid_amount);
  const hasAmount = Number.isFinite(amount) && amount > 0;
  const hasPaidAmount = Number.isFinite(paidAmount) && paidAmount > 0;
  if (!hasAmount && !hasPaidAmount) return { matches: false, checked: false, reason: 'valor_nao_confirmado' };
  const matches = (!hasAmount || Math.round(amount) === expected)
    && (!hasPaidAmount || Math.round(paidAmount) >= expected);
  return { matches, checked: true, reason: matches ? null : 'valor_divergente' };
}

async function patchOrder(order, fields) {
  const now = new Date().toISOString();
  const body = { ...fields, updated_at: now };
  const path = `orders?id=eq.${encodeURIComponent(order.id)}`;
  if (await supabase(path, 'PATCH', body)) return true;
  if (!Object.prototype.hasOwnProperty.call(body, 'paid_at')) return false;
  const { paid_at, ...semPaidAt } = body;
  return supabase(path, 'PATCH', semPaidAt);
}

async function flagManualReview(order, reason) {
  const marker = `[REVISÃO MANUAL: ${reason}]`;
  if (String(order.notes || '').includes(marker)) return true;
  const notes = [order.notes, marker].filter(Boolean).join(' · ').slice(0, 2000);
  return patchOrder(order, { notes });
}

async function fetchOrder(orderNsu) {
  const rows = await supabaseSelect(`orders?select=*&id=eq.${encodeURIComponent(orderNsu)}&limit=1`);
  return rows?.[0] || null;
}

async function fetchOfferForOrder(order) {
  if (order.offer_id === 'carrinho') return { id: 'carrinho', kind: 'bundle', collection: null };
  const rows = await supabaseSelect(`offers?select=id,kind,collection&id=eq.${encodeURIComponent(order.offer_id)}&limit=1`);
  if (rows?.[0]) return rows[0];
  const fallback = OFFERS[order.offer_id];
  return fallback ? { id: order.offer_id, kind: fallback.kind, collection: fallback.collection } : null;
}

async function booksExist(specs) {
  const ids = specs.filter((s) => s.scope === 'book').map((s) => s.book_id);
  if (!ids.length) return true;
  const rows = await supabaseSelect(`books?select=id&id=in.(${ids.join(',')})`);
  return Boolean(rows && new Set(rows.map((b) => Number(b.id))).size === ids.length);
}

// Insere um acesso por vez. O índice único parcial de acesso ativo transforma
// repetição/concorrência em 409, tratado como "já liberado" (idempotente).
export async function insertEntitlements(order, offer) {
  if (!supabaseServerConfigured()) return { released: 0, already: 0, reviewRequired: true, reason: 'servidor_sem_service_role' };
  const { specs, reason } = entitlementSpecsForOrder(order, offer);
  if (!specs.length) {
    await flagManualReview(order, reason);
    return { released: 0, already: 0, reviewRequired: true, reason };
  }
  if (!(await booksExist(specs))) {
    await flagManualReview(order, 'livro_nao_encontrado');
    return { released: 0, already: 0, reviewRequired: true, reason: 'livro_nao_encontrado' };
  }

  let released = 0;
  let already = 0;
  for (const spec of specs) {
    const result = await supabaseRequest('entitlements', 'POST', {
      user_email: String(order.email).trim().toLowerCase(),
      scope: spec.scope,
      book_id: spec.book_id,
      collection: spec.collection,
      active: true,
      source: 'automatico-infinitepay',
      order_id: order.id,
    });
    if (result.ok) released += 1;
    else if (result.status === 409) already += 1;
    else {
      await flagManualReview(order, 'falha_liberacao_automatica');
      return { released, already, reviewRequired: true, reason: 'falha_liberacao_automatica' };
    }
  }
  return { released, already, reviewRequired: false, reason: null };
}

// Só chamar depois de payment_check confirmar paid === true. Marca pago,
// confere o valor e libera. Divergência/desconhecido fica para revisão manual.
export async function confirmPaidOrder(orderNsu, paymentData = null) {
  const empty = { markedPaid: false, released: 0, already: 0, reviewRequired: false, reason: null };
  if (!supabaseServerConfigured() || !orderNsu) return { ...empty, reviewRequired: true, reason: 'servidor_sem_service_role' };
  try {
    const order = await fetchOrder(orderNsu);
    if (!order) return { ...empty, reviewRequired: true, reason: 'pedido_nao_encontrado' };
    if (order.status === 'cancelado') {
      await flagManualReview(order, 'pagamento_em_pedido_cancelado');
      return { ...empty, reviewRequired: true, reason: 'pagamento_em_pedido_cancelado' };
    }

    const amountCheck = paymentAmountMatches(order, paymentData);
    const now = new Date().toISOString();
    const markedPaid = order.status === 'pago'
      ? true
      : await patchOrder(order, { status: 'pago', paid_at: order.paid_at || now });
    if (!markedPaid) return { ...empty, reviewRequired: true, reason: 'falha_marcar_pago' };

    if (!amountCheck.matches) {
      await flagManualReview({ ...order, status: 'pago' }, amountCheck.reason);
      return { ...empty, markedPaid: true, reviewRequired: true, reason: amountCheck.reason };
    }

    const offer = await fetchOfferForOrder(order);
    const result = await insertEntitlements({ ...order, status: 'pago' }, offer);
    return { markedPaid: true, ...result };
  } catch {
    return { ...empty, reviewRequired: true, reason: 'falha_confirmacao' };
  }
}

export async function markOrderPaid(orderNsu, paymentData = null) {
  return (await confirmPaidOrder(orderNsu, paymentData)).markedPaid;
}


// Preço editado no /admin: se o servidor tiver service role, o checkout lê
// oferta/livro do Supabase (preço atual). Sem service role, vale o catálogo
// do código (_catalog.js) — o painel avisa isso na aba Ofertas.
async function supabaseSelect(path) {
  if (!supabaseServerConfigured()) return null;
  try {
    const key = serviceKey();
    const res = await fetch(`${supabaseUrl()}/rest/v1/${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch { return null; }
}
const cents = (v) => Math.round(Number(v || 0) * 100);

export async function resolveOfferAsync(offerId, bookId) {
  const fallback = resolveOffer(offerId, bookId);
  const alias={'avulso':'livro-avulso','catalogo-completo':'biblioteca-completa'}[String(offerId||'')];
  let rows = await supabaseSelect(`offers?select=*&id=eq.${encodeURIComponent(String(offerId || ''))}&active=eq.true`);
  if(rows && !rows.length && alias) rows=await supabaseSelect(`offers?select=*&id=eq.${alias}&active=eq.true`);
  const dbOffer = rows?.[0];
  if (rows && !dbOffer) return null; // inativo/inexistente no banco: não vender pelo fallback
  if (!dbOffer || !(cents(dbOffer.price) > 0)) return fallback;
  if (dbOffer.kind === 'book') {
    const bookRows = await supabaseSelect(`books?select=*&id=eq.${Number(bookId)}&active=eq.true`);
    const dbBook = bookRows?.[0];
    const known = BOOKS[Number(bookId)];
    // Livro conhecido: exige slug coerente com o catálogo p/ não cobrar livro trocado.
    if (bookRows && !dbBook) return null;
    if (!dbBook || (known && dbBook.collection !== known.collection)) return fallback;
    const price = cents(dbBook.price) > 0 ? cents(dbBook.price) : cents(dbOffer.price);
    return { id: dbOffer.id, title: dbOffer.title, kind: 'book', collection: dbOffer.collection,
      price_cents: price, book_id: Number(bookId),
      description: `${dbBook.title} — Série AppFácil (livro digital)` };
  }
  return { id: dbOffer.id, title: dbOffer.title, kind: dbOffer.kind, collection: dbOffer.collection,
    price_cents: cents(dbOffer.price), book_id: null,
    description: `${dbOffer.title} — Série AppFácil (livros digitais)` };
}

export async function resolveCartAsync(bookIds) {
  const fallback = resolveCart(bookIds);
  const ids = [...new Set((Array.isArray(bookIds) ? bookIds : []).map(Number))].filter((id) => id > 0);
  if (ids.length < 2 || ids.length > 60) return fallback;
  const rows = await supabaseSelect(`books?select=id,title,price&active=eq.true&id=in.(${ids.join(',')})`);
  if (rows && rows.length !== ids.length) return null;
  if (!rows) return fallback;
  const items = rows.map((b) => ({ quantity: 1, price: cents(b.price) > 0 ? cents(b.price) : 2990,
    description: `${b.title} — Série AppFácil (livro digital)` }));
  return { id: 'carrinho', title: `${ids.length} livros da Série AppFácil`, book_id: null, book_ids: ids,
    price_cents: items.reduce((a, i) => a + i.price, 0), items,
    description: rows.map((b) => b.title).join(' + ') };
}
