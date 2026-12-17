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
