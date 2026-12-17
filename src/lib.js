// Camada de dados: Supabase via REST (fetch) com fallback para localStorage.
// Sem VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY o site roda em "modo local".
// NUNCA use a chave service_role aqui — só a anon public (a segurança é o RLS).

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const supabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const fmtBRL = (v) =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const uuid = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });

const headers = (token) => ({
  apikey: SUPABASE_ANON_KEY,
  Authorization: `Bearer ${token || SUPABASE_ANON_KEY}`,
  'Content-Type': 'application/json',
});

// ---------- localStorage (modo local / fallback) ----------
const LOCAL_PREFIX = 'appfacil_';
export function readLocal(table) {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_PREFIX + table) || '[]');
  } catch {
    return [];
  }
}
export function saveLocal(table, row) {
  const rows = readLocal(table);
  rows.unshift({ ...row, created_at: row.created_at || new Date().toISOString() });
  try {
    localStorage.setItem(LOCAL_PREFIX + table, JSON.stringify(rows.slice(0, 500)));
  } catch {
    /* armazenamento cheio: ignora */
  }
}

// ---------- inserções públicas (leads, quiz, cliques, pedidos) ----------
// Retorna 'supabase' se salvou no banco, 'local' se salvou no navegador.
export async function insertRow(table, row) {
  if (supabaseConfigured) {
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
        method: 'POST',
        headers: { ...headers(), Prefer: 'return=minimal' },
        body: JSON.stringify(row),
      });
      if (res.ok) return 'supabase';
    } catch {
      /* rede falhou: cai para o modo local */
    }
  }
  saveLocal(table, row);
  return 'local';
}

// Rastreio de cliques (fire-and-forget, nunca trava a tela)
export function track(event, { book_id = null, collection = null, offer_id = null, source = 'funil' } = {}) {
  const row = { id: uuid(), book_id, collection, offer_id, event, source };
  if (supabaseConfigured) {
    fetch(`${SUPABASE_URL}/rest/v1/clicks`, {
      method: 'POST',
      headers: { ...headers(), Prefer: 'return=minimal' },
      body: JSON.stringify(row),
      keepalive: true,
    }).catch(() => saveLocal('clicks', row));
  } else {
    saveLocal('clicks', row);
  }
}

// ---------- leitura pública de livros/ofertas (com fallback p/ catálogo embutido) ----------
export async function fetchCatalogFromSupabase() {
  if (!supabaseConfigured) return null;
  try {
    const [booksRes, offersRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/books?select=*&order=id.asc`, { headers: headers() }),
      fetch(`${SUPABASE_URL}/rest/v1/offers?select=*`, { headers: headers() }),
    ]);
    if (!booksRes.ok || !offersRes.ok) return null;
    const books = await booksRes.json();
    const offers = await offersRes.json();
    if (!Array.isArray(books) || books.length === 0) return null;
    if (!Array.isArray(offers) || offers.length === 0) return null;
    return { books, offers };
  } catch {
    return null;
  }
}

// ---------- admin: login (Supabase Auth REST) + leitura/edição com token ----------
export async function signIn(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error_description || data.msg || '').toLowerCase();
    if (msg.includes('invalid login')) throw new Error('E-mail ou senha incorretos. Confira e tente de novo.');
    throw new Error('Não foi possível entrar agora. Tente de novo em instantes.');
  }
  return data; // { access_token, user: { id, email }, ... }
}

export async function adminSelect(table, token, query = 'select=*&order=created_at.desc&limit=500') {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, { headers: headers(token) });
  if (!res.ok) throw new Error(`Erro ao ler ${table} (${res.status})`);
  return res.json();
}

export async function adminCount(table, token) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=id`, {
    headers: { ...headers(token), Prefer: 'count=exact', Range: '0-0' },
  });
  if (!res.ok) return null;
  const range = res.headers.get('content-range') || '';
  const total = Number(range.split('/')[1]);
  return Number.isFinite(total) ? total : null;
}

export async function adminPatch(table, id, patch, token) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { ...headers(token), Prefer: 'return=minimal' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Erro ao salvar (${res.status})`);
  return true;
}

// Exporta linhas como CSV (abre no Excel, separador ;)
export function downloadCSV(filename, rows) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '\uFEFF' + [cols.join(';'), ...rows.map((r) => cols.map((c) => esc(r[c])).join(';'))].join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------- área do cliente: sessão, magic link, acessos e progresso ----------
const SESSION_KEY = 'appfacil_customer_session';
export function getCustomerSession() {
  // Retorno do magic link: tokens vêm no hash da URL
  if (window.location.hash.includes('access_token=')) {
    const p = new URLSearchParams(window.location.hash.slice(1));
    const sess = { access_token: p.get('access_token'), refresh_token: p.get('refresh_token'), email: null };
    localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
    history.replaceState(null, '', window.location.pathname);
    return sess;
  }
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; }
}
export function saveCustomerSession(s) { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); }
export function clearCustomerSession() { localStorage.removeItem(SESSION_KEY); }

export async function sendMagicLink(email, redirectPath = '/minha-biblioteca') {
  const path = redirectPath.startsWith('/') ? redirectPath : `/${redirectPath}`;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/otp`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, create_user: true, options: { email_redirect_to: `${window.location.origin}${path}` } }),
  });
  if (!res.ok) throw new Error('Não foi possível enviar o link agora. Confira o e-mail e tente de novo.');
  return true;
}
// Retorno de magic link (ex.: /admin): lê os tokens do hash, limpa a URL e
// devolve a sessão parcial; quem chama busca o usuário com fetchAuthUser.
export function consumeMagicLinkSession() {
  const hash = window.location.hash.slice(1);
  if (!hash.includes('access_token=') && !hash.includes('error=')) return null;
  const p = new URLSearchParams(hash);
  history.replaceState(null, '', window.location.pathname + window.location.search);
  if (p.get('error')) {
    throw new Error('O link de acesso expirou ou já foi usado. Peça um novo link abaixo.');
  }
  return {
    access_token: p.get('access_token'),
    refresh_token: p.get('refresh_token'),
    expires_in: Number(p.get('expires_in')) || null,
    token_type: p.get('token_type') || 'bearer',
  };
}
export async function fetchAuthUser(token) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: headers(token) });
  if (!res.ok) return null;
  return res.json().catch(() => null);
}
export async function fetchMyEmail(token) {
  const u = await fetchAuthUser(token);
  return u?.email || null;
}
export async function fetchMyEntitlements(email, token) {
  if (!supabaseConfigured || !token) return readLocal('entitlements').filter(e => e.user_email === email && e.active !== false);
  const res = await fetch(`${SUPABASE_URL}/rest/v1/entitlements?select=*&active=eq.true&order=created_at.desc`, { headers: headers(token) });
  if (!res.ok) throw new Error('Não foi possível carregar seus livros.');
  return res.json();
}
export async function fetchChapters(bookId, token) {
  if (!supabaseConfigured || !token) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/book_chapters?select=*&book_id=eq.${bookId}&order=position.asc`, { headers: headers(token) });
    if (!res.ok) return null;
    const rows = await res.json();
    return rows.length ? rows : null;
  } catch { return null; }
}
export async function saveProgress(email, bookId, chapter, total, token) {
  const row = { user_email: email, book_id: bookId, chapter, total_chapters: total, percent: total ? Math.round(((chapter + 1) / total) * 100) : 0, updated_at: new Date().toISOString() };
  const local = readLocal('reading_progress').filter(r => !(r.user_email === email && r.book_id === bookId));
  local.unshift(row); localStorage.setItem('appfacil_reading_progress', JSON.stringify(local.slice(0, 500)));
  if (supabaseConfigured && token) {
    fetch(`${SUPABASE_URL}/rest/v1/reading_progress?on_conflict=user_email,book_id`, {
      method: 'POST', headers: { ...headers(token), Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(row),
    }).catch(() => {});
  }
  return row;
}
export function localProgress(email, bookId) {
  return readLocal('reading_progress').find(r => r.user_email === email && r.book_id === bookId) || null;
}
export async function fetchMyProgress(email, token) {
  if (supabaseConfigured && token) {
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/reading_progress?select=*`, { headers: headers(token) });
      if (res.ok) return await res.json();
    } catch {}
  }
  return readLocal('reading_progress').filter(r => r.user_email === email);
}
// Admin genérico
export async function adminInsert(table, row, token) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, { method: 'POST', headers: { ...headers(token), Prefer: 'return=representation' }, body: JSON.stringify(row) });
  if (!res.ok) throw new Error(`Erro ao salvar (${res.status})`);
  return (await res.json())[0];
}
export function writeLocal(table, rows) { localStorage.setItem('appfacil_' + table, JSON.stringify(rows.slice(0, 500))); }
export function entitledBookIds(entitlements, books) {
  const ids = new Set();
  (entitlements || []).filter(e => e.active !== false).forEach(e => {
    if (e.scope === 'catalog') books.forEach(b => ids.add(b.id));
    else if (e.scope === 'collection') books.filter(b => b.collection === e.collection).forEach(b => ids.add(b.id));
    else if (e.book_id) ids.add(e.book_id);
  });
  return ids;
}

// ---------- capas: caminho absoluto + fallback (corrige rota /ler/:id e /minha-biblioteca) ----------
export function coverSrc(book) {
  const raw = String(book?.cover || '').trim();
  if (!raw) return '/capa-fallback.jpg';
  if (/^https?:\/\//i.test(raw)) return raw;
  const clean = raw.replace(/^\.?\//, '').replace(/^public\//, '');
  return '/' + (clean.startsWith('capas/') ? clean : 'capas/' + clean.split('/').pop());
}
export const coverFallback = (e) => { if (!e.currentTarget.src.endsWith('/capa-fallback.jpg')) e.currentTarget.src = '/capa-fallback.jpg'; };

// ---------- admin completo: exclusão, mescla catálogo e configurações da loja ----------
export async function adminDelete(table, id, token) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE', headers: headers(token),
  });
  if (!res.ok) throw new Error(`Erro ao excluir (${res.status})`);
  return true;
}

// Mescla livros do Supabase sobre o catálogo embutido SEM repetir o erro antigo
// (linha do banco com título/preço trocados): só aceita linha cujo slug bate com
// o livro local de mesmo id, ou livro novo (id fora do catálogo embutido).
// Sinopse/aprendizados locais são preservados; se o admin editar a descrição no
// painel, ela vira a sinopse exibida.
export function mergeBooks(localBooks, dbBooks) {
  if (!Array.isArray(dbBooks) || !dbBooks.length) return localBooks;
  const localById = Object.fromEntries(localBooks.map((b) => [b.id, b]));
  const merged = localBooks.map((local) => {
    const db = dbBooks.find((b) => b.id === local.id && b.slug === local.slug);
    if (!db) return local;
    const descricaoEditada = db.description && db.description !== local.description;
    return {
      ...local,
      title: db.title || local.title,
      collection: db.collection || local.collection,
      collection_name: db.collection_name || local.collection_name,
      pages: db.pages ?? local.pages,
      description: db.description || local.description,
      synopsis: descricaoEditada ? db.description : local.synopsis,
      price: db.price != null ? Number(db.price) : local.price,
      amazon_url: db.amazon_url ?? local.amazon_url,
      cover: db.cover || local.cover,
      active: db.active !== false,
    };
  });
  const novos = dbBooks
    .filter((b) => !localById[b.id] && b.title)
    .map((b) => ({
      ...b,
      price: Number(b.price || 0),
      synopsis: b.description || '',
      learn: [], audience: '',
      active: b.active !== false,
    }));
  return [...merged, ...novos].sort((a, b) => a.id - b.id);
}

// Configurações da loja (WhatsApp, textos): cache local + tabela store_settings.
// A tabela é criada pelo supabase/schema.sql atualizado; sem ela, salva só local.
const SETTINGS_KEY = 'appfacil_store_settings';
export function getCachedStoreSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch { return null; }
}
export async function fetchStoreSettings() {
  if (!supabaseConfigured) return getCachedStoreSettings();
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/store_settings?select=value&key=eq.loja`, { headers: headers() });
    if (!res.ok) return getCachedStoreSettings();
    const rows = await res.json();
    const value = rows?.[0]?.value || null;
    if (value) localStorage.setItem(SETTINGS_KEY, JSON.stringify(value));
    return value || getCachedStoreSettings();
  } catch { return getCachedStoreSettings(); }
}
// Retorna 'supabase' se salvou no banco (vale para todos), 'local' se só neste navegador.
export async function saveStoreSettings(settings, token) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  if (!supabaseConfigured || !token) return 'local';
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/store_settings?on_conflict=key`, {
      method: 'POST',
      headers: { ...headers(token), Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ key: 'loja', value: settings, updated_at: new Date().toISOString() }),
    });
    return res.ok ? 'supabase' : 'local';
  } catch { return 'local'; }
}
