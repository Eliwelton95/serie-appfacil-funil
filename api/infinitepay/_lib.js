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
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

export function origin(req) {
  const site = (process.env.SITE_URL || '').trim().replace(/\/$/, '');
  if (site) return site;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return host ? `${proto}://${host}` : 'https://serie-appfacil-funil.vercel.app';
}

// Valida oferta/livro e devolve preço do servidor. O front nunca manda preço.
export function resolveCart(bookIds) {
  const ids=[...new Set((Array.isArray(bookIds)?bookIds:[]).map(Number))].filter(id=>BOOKS[id]);
  if(ids.length<2||ids.length>31) return null;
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
  const res = await fetch(`${API}${path}`, { method: 'POST', headers, body: JSON.stringify(payload) });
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

async function supabase(path, method, body) {
  const key = serviceKey();
  const res = await fetch(`${supabaseUrl()}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.ok;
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

export async function markOrderPaid(orderNsu) {
  if (!supabaseServerConfigured() || !orderNsu) return false;
  try {
    const now = new Date().toISOString();
    const ok = await supabase(`orders?id=eq.${encodeURIComponent(orderNsu)}`, 'PATCH',
      { status: 'pago', paid_at: now, updated_at: now });
    // Antes da migration paid_at, não bloqueia a confirmação do pagamento.
    return ok || supabase(`orders?id=eq.${encodeURIComponent(orderNsu)}`, 'PATCH',
      { status: 'pago', updated_at: now });
  } catch { return false; }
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
    return Array.isArray(rows) && rows.length ? rows : null;
  } catch { return null; }
}
const cents = (v) => Math.round(Number(v || 0) * 100);

export async function resolveOfferAsync(offerId, bookId) {
  const fallback = resolveOffer(offerId, bookId);
  const rows = await supabaseSelect(`offers?select=*&id=eq.${encodeURIComponent(String(offerId || ''))}&active=eq.true`);
  const dbOffer = rows?.[0];
  if (!dbOffer || !(cents(dbOffer.price) > 0)) return fallback;
  if (dbOffer.kind === 'book') {
    const bookRows = await supabaseSelect(`books?select=*&id=eq.${Number(bookId)}&active=eq.true`);
    const dbBook = bookRows?.[0];
    const known = BOOKS[Number(bookId)];
    // Livro conhecido: exige slug coerente com o catálogo p/ não cobrar livro trocado.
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
  if (!rows || rows.length !== ids.length) return fallback;
  const items = rows.map((b) => ({ quantity: 1, price: cents(b.price) > 0 ? cents(b.price) : 2990,
    description: `${b.title} — Série AppFácil (livro digital)` }));
  return { id: 'carrinho', title: `${ids.length} livros da Série AppFácil`, book_id: null, book_ids: ids,
    price_cents: items.reduce((a, i) => a + i.price, 0), items,
    description: rows.map((b) => b.title).join(' + ') };
}
