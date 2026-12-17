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

// Criar conta (e-mail + senha digitada pela pessoa). O Supabase envia e-mail
// de confirmação; o retorno cai em /admin. Criar conta NÃO vira admin sozinho:
// o painel só abre para quem já está em app_admins (Eliwelton já está).
export async function signUp(email, password, redirectPath = '/admin') {
  const path = redirectPath.startsWith('/') ? redirectPath : `/${redirectPath}`;
  try { localStorage.setItem('appfacil_auth_intent', JSON.stringify({ path, email: String(email || '').toLowerCase(), at: Date.now() })); } catch { /* ignora */ }
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email, password,
        options: { email_redirect_to: `${window.location.origin}${path}` },
      }),
    });
  } catch { throw new Error('Sem conexão para criar a conta. Confira sua internet e tente de novo.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const raw = String(data.msg || data.message || data.error_description || data.error || '');
    if (/already registered|already exists|user already/i.test(raw)) {
      const e = new Error('Sua conta já foi criada uma vez. Não crie de novo: entre com e-mail e senha.');
      e.code = 'already-registered'; throw e;
    }
    if (/password/i.test(raw)) throw new Error('Senha recusada: use pelo menos 8 caracteres, misturando letras e números.');
    if (res.status === 429 || /rate limit|too many/i.test(raw)) throw new Error('⏳ Muitos pedidos seguidos. Aguarde alguns minutos e tente uma vez só.');
    throw new Error(`Não foi possível criar a conta agora${raw ? ` (${raw})` : ''}. Confira o e-mail e tente de novo.`);
  }
  // E-mail já cadastrado: Supabase devolve usuário "fantasma" sem identities
  // (proteção contra enumeração) e sem sessão.
  const user = data.user || data;
  const jaExistia = Boolean(user?.id) && Array.isArray(user.identities) && user.identities.length === 0;
  return { ...data, user, jaExistia, precisaConfirmar: !data.access_token && !jaExistia };
}

// Definir/alterar a própria senha já logado (ex.: entrou pelo link do e-mail).
export async function updatePassword(token, newPassword) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: 'PUT',
    headers: headers(token),
    body: JSON.stringify({ password: newPassword }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const raw = String(data.msg || data.message || data.error_description || '');
    if (/password/i.test(raw)) throw new Error('Senha recusada: use pelo menos 8 caracteres, misturando letras e números.');
    throw new Error('Não foi possível salvar a senha. Entre de novo e tente outra vez.');
  }
  return data;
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
  const esc = (v) => { let s=String(v ?? ''); if(/^[=+\-@]/.test(s)) s="'"+s; return `"${s.replace(/"/g, '""')}"`; };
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
export async function ensureFreshCustomerSession(sess) {
  if (!sess?.access_token || !supabaseConfigured) return sess || null;
  if (!sess.expires_at || sess.expires_at * 1000 > Date.now() + 60000) return sess;
  if (!sess.refresh_token) { clearCustomerSession(); return null; }
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, { method:'POST', headers:{apikey:SUPABASE_ANON_KEY,'Content-Type':'application/json'}, body:JSON.stringify({refresh_token:sess.refresh_token}) });
    const data = await res.json().catch(()=>({}));
    if (!res.ok || !data.access_token) { clearCustomerSession(); return null; }
    const nova = { ...sess, ...data, email: data.user?.email || sess.email };
    saveCustomerSession(nova); return nova;
  } catch { return sess; }
}

// Intenção do link (admin/biblioteca) + último envio, p/ retorno cair na tela
// certa mesmo se o Supabase voltar para a raiz (redirect fora da allowlist) e
// para respeitar o limite de reenvio sem bater no rate limit de novo.
const AUTH_INTENT_KEY = 'appfacil_auth_intent';
const MAGIC_LAST_SENT_KEY = 'appfacil_magic_last_sent';
export const MAGIC_COOLDOWN_SECONDS = 60;
export function magicCooldownRemaining() {
  try {
    const last = Number(localStorage.getItem(MAGIC_LAST_SENT_KEY) || 0);
    if (!last) return 0;
    return Math.max(0, MAGIC_COOLDOWN_SECONDS - Math.floor((Date.now() - last) / 1000));
  } catch { return 0; }
}

export async function sendMagicLink(email, redirectPath = '/minha-biblioteca', { createUser = true } = {}) {
  const path = redirectPath.startsWith('/') ? redirectPath : `/${redirectPath}`;
  try {
    localStorage.setItem(AUTH_INTENT_KEY, JSON.stringify({
      path, email: String(email || '').toLowerCase(), at: Date.now(),
    }));
  } catch { /* sem armazenamento: segue */ }
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1/otp`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, create_user: createUser, options: { email_redirect_to: `${window.location.origin}${path}` } }),
    });
  } catch {
    throw new Error('Sem conexão para enviar o link. Confira sua internet e tente de novo.');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const raw = String(data.msg || data.message || data.error_description || data.error || '');
    const retryAfter = Number(res.headers.get('retry-after')) || null;
    const segundos = raw.match(/after (\d+) seconds?/i)?.[1];
    let msg;
    let wait = retryAfter || (segundos ? Number(segundos) : null);
    if (res.status === 429 || /rate limit|too many|only request this after/i.test(raw)) {
      wait = wait || MAGIC_COOLDOWN_SECONDS;
      msg = `⏳ Calma: por segurança, o Supabase só deixa pedir outro link depois de ${wait} segundo(s). `
        + 'Use o link do e-mail que já chegou (confira também spam/lixo eletrônico) ou aguarde a contagem e peça de novo.';
      try { localStorage.setItem(MAGIC_LAST_SENT_KEY, String(Date.now() - (MAGIC_COOLDOWN_SECONDS - wait) * 1000)); } catch { /* ignora */ }
    } else if (/user not found|signups? not allowed|not found/i.test(raw)) {
      msg = 'Este e-mail ainda não tem usuário criado. Confira se digitou o e-mail de administrador certinho.';
    } else if (/redirect/i.test(raw)) {
      msg = 'O endereço de retorno do link não está liberado no Supabase. Avise o suporte para liberar /admin nas Redirect URLs.';
    } else {
      msg = `Não foi possível enviar o link agora${raw ? ` (${raw})` : ''}. Confira o e-mail e tente de novo.`;
    }
    const err = new Error(msg);
    err.retryAfterSeconds = wait;
    throw err;
  }
  try { localStorage.setItem(MAGIC_LAST_SENT_KEY, String(Date.now())); } catch { /* ignora */ }
  return true;
}

// Lê o retorno do link em qualquer formato que o Supabase usa:
// 1) implícito: #access_token=...&refresh_token=...
// 2) PKCE: ?code=...  (troca por sessão em /auth/v1/token?grant_type=pkce)
// 3) token_hash: ?token_hash=...&type=magiclink (verifica em /auth/v1/verify)
// 4) erro: ?error=... / #error=... com error_code/error_description
export function parseAuthCallback() {
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const query = new URLSearchParams(window.location.search);
  const get = (k) => hash.get(k) || query.get(k);
  const out = {
    access_token: get('access_token'),
    refresh_token: get('refresh_token'),
    expires_in: Number(get('expires_in')) || null,
    expires_at: Number(get('expires_at')) || null,
    token_type: get('token_type') || 'bearer',
    code: get('code'),
    token_hash: get('token_hash'),
    type: get('type'),
    error: get('error'),
    error_code: get('error_code'),
    error_description: get('error_description'),
  };
  out.isCallback = Boolean(out.access_token || out.code || out.token_hash || out.error);
  return out;
}
export function authCallbackIntent() {
  try {
    const intent = JSON.parse(localStorage.getItem(AUTH_INTENT_KEY) || 'null');
    if (intent?.path && Date.now() - (intent.at || 0) < 24 * 60 * 60 * 1000) return intent.path;
  } catch { /* ignora */ }
  return null;
}
function limparUrlCallback() {
  history.replaceState(null, '', window.location.pathname);
}
function erroCallback(cb) {
  const desc = (cb.error_description || '').replace(/\+/g, ' ');
  if (cb.error_code === 'otp_expired' || /expired|invalid.*link|already.*used/i.test(desc)) {
    return new Error('⌛ Esta confirmação já foi usada ou expirou. Se sua conta já foi criada, entre com e-mail e senha — não crie de novo.');
  }
  return new Error(`Não foi possível confirmar pelo e-mail${desc ? `: ${desc}` : ''}. Entre com e-mail e senha.`);
}
async function trocarCodigoPkce(code) {
  let verifier = null;
  try { verifier = localStorage.getItem('appfacil_pkce_verifier'); } catch { /* ignora */ }
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=pkce`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ auth_code: code, ...(verifier ? { code_verifier: verifier } : {}) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error('⌛ Esta confirmação já foi usada ou foi aberta em outro navegador. Entre com e-mail e senha.');
  }
  return data;
}
async function verificarTokenHash(tokenHash, type) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/verify`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: type || 'magiclink', token_hash: tokenHash }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error('⌛ Esta confirmação já foi usada ou expirou. Entre com e-mail e senha — não crie de novo.');
  }
  return data;
}
export function normalizeSession(data) {
  if (!data?.access_token) return data;
  return {
    ...data,
    expires_at: data.expires_at
      || (data.expires_in ? Math.floor(Date.now() / 1000) + Number(data.expires_in) : null),
  };
}
// Retorno de magic link (ex.: /admin): resolve hash/código/token_hash, limpa a
// URL e devolve a sessão; quem chama busca o usuário com fetchAuthUser.
export async function consumeMagicLinkSession() {
  const cb = parseAuthCallback();
  if (!cb.isCallback) return null;
  limparUrlCallback();
  if (cb.error) throw erroCallback(cb);
  if (cb.access_token) return normalizeSession(cb);
  if (cb.code) return normalizeSession(await trocarCodigoPkce(cb.code));
  if (cb.token_hash) return normalizeSession(await verificarTokenHash(cb.token_hash, cb.type));
  return null;
}

// Sessão do admin persistida (localStorage, não some ao fechar a aba) +
// renovação pelo refresh_token quando o access_token expira.
const ADMIN_SESSION_KEY = 'appfacil_admin';
export function getAdminSession() {
  try {
    return JSON.parse(localStorage.getItem(ADMIN_SESSION_KEY) || sessionStorage.getItem(ADMIN_SESSION_KEY) || 'null');
  } catch { return null; }
}
export function saveAdminSession(sess) {
  const norm = normalizeSession(sess);
  try { localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(norm)); } catch { /* ignora */ }
  return norm;
}
export function clearAdminSession() {
  try { localStorage.removeItem(ADMIN_SESSION_KEY); sessionStorage.removeItem(ADMIN_SESSION_KEY); } catch { /* ignora */ }
}
export async function refreshAdminSession(sess) {
  if (!sess?.refresh_token) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: sess.refresh_token }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) return null;
    return saveAdminSession({ ...sess, ...data, user: data.user || sess.user });
  } catch { return null; }
}
export async function ensureFreshAdminSession(sess) {
  if (!sess?.access_token) return null;
  const exp = sess.expires_at || null;
  if (exp && exp * 1000 < Date.now() + 60000) {
    return (await refreshAdminSession(sess)) || null;
  }
  return sess;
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
export async function saveProgress(email, bookId, chapter, total, token, { page = 0, totalPages = 0, percent = null } = {}) {
  const agora = new Date().toISOString();
  const pct = percent !== null ? Math.max(0, Math.min(100, Math.round(percent)))
    : (totalPages ? Math.round(((page + 1) / totalPages) * 100) : (total ? Math.round(((chapter + 1) / total) * 100) : 0));
  const anterior = localProgress(email, bookId);
  const row = {
    user_email: email, book_id: bookId, chapter, total_chapters: total, percent: pct,
    page: page + 1, total_pages: totalPages || null,
    started_at: anterior?.started_at || agora, last_read_at: agora,
    finished_at: pct >= 100 ? (anterior?.finished_at || agora) : null,
    updated_at: agora,
  };
  const local = readLocal('reading_progress').filter(r => !(r.user_email === email && r.book_id === bookId));
  local.unshift(row); localStorage.setItem('appfacil_reading_progress', JSON.stringify(local.slice(0, 500)));
  if (supabaseConfigured && token) {
    const enviar = (body) => fetch(`${SUPABASE_URL}/rest/v1/reading_progress?on_conflict=user_email,book_id`, {
      method: 'POST', headers: { ...headers(token), Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(body),
    });
    enviar(row).then((res) => {
      if (res.ok) return;
      // Banco ainda sem a migration 10: salva o progresso básico sem travar a leitura.
      const { page: _p, total_pages: _tp, started_at: _s, last_read_at: _l, finished_at: _f, ...basico } = row;
      return enviar(basico);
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
      price: Number(db.price) > 0 ? Number(db.price) : local.price,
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

// Ofertas do banco com trava de sanidade: preço muito abaixo do catálogo
// embutido (ex.: coleções a R$ 59,90 por seed errado) é ignorado e vale o
// preço oficial. Edição legítima no admin dentro de uma faixa razoável passa.
export function mergeOffers(localOffers, dbOffers) {
  if (!Array.isArray(dbOffers) || !dbOffers.length) return localOffers;
  const localById = Object.fromEntries(localOffers.map((o) => [o.id, o]));
  const merged = localOffers.map((local) => {
    const db = dbOffers.find((o) => o.id === local.id);
    if (!db) return local;
    const price = Number(db.price);
    const sane = Number.isFinite(price) && price >= Number(local.price) * 0.6 && price <= Number(local.price) * 2;
    return {
      ...local, ...db,
      title: db.title || local.title,
      kind: local.kind, collection: local.collection,
      price: sane ? price : local.price,
      // compare_at do banco pode estar velho (coleção cresceu): nunca exibir "de" menor que o catálogo atual.
      compare_at: sane && Number(db.compare_at) > price ? Math.max(Number(db.compare_at), Number(local.compare_at) || 0) : local.compare_at,
      active: db.active !== false,
    };
  });
  const novas = dbOffers.filter((o) => !localById[o.id] && o.active !== false && Number(o.price) > 0);
  return [...merged, ...novas];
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

// ---------- chatbot: histórico append-only + lead consentido ----------
// Público só INSERE mensagens; leitura é exclusiva do admin via RLS.
export async function saveChatMessage(row) {
  return insertRow('chat_messages', {
    id: uuid(), session_id: row.session_id, role: row.role,
    message: String(row.message || '').slice(0, 1200), intent: row.intent || null,
    book_id: row.book_id || null, source: row.source || 'chatbot',
    metadata: row.metadata || {},
  });
}
export async function saveChatLead(lead) {
  if (!lead?.consent) return 'sem-consentimento';
  return insertRow('leads', {
    id: uuid(), name: lead.name, email: lead.email || null,
    whatsapp: lead.whatsapp || null, collection: lead.collection || null,
    source: 'chatbot', consent: true,
  });
}

// ---------- lembrete de leitura: consentimento + Web Push opt-in ----------
export const vapidPublicKey = () => (import.meta.env.VITE_VAPID_PUBLIC_KEY || '').trim();
export const pushSupported = () => typeof window !== 'undefined'
  && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const urlBase64ToUint8Array = (base64) => {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
};
const keyToBase64 = (key) => key
  ? btoa(String.fromCharCode(...new Uint8Array(key))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  : '';

export async function fetchReminderPrefs(email, token) {
  if (supabaseConfigured && token) {
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/reading_reminder_preferences?select=*&user_email=eq.${encodeURIComponent(email)}`, { headers: headers(token) });
      if (res.ok) return (await res.json())[0] || null;
    } catch { /* cai para o local */ }
  }
  return readLocal('reading_reminder_preferences').find((p) => p.user_email === email) || null;
}

export async function saveReminderPrefs(email, prefs, token) {
  const row = {
    user_email: email, name: prefs.name || null, enabled: prefs.enabled !== false,
    push_consent: Boolean(prefs.push_consent), email_consent: Boolean(prefs.email_consent),
    whatsapp_consent: Boolean(prefs.whatsapp_consent), whatsapp: prefs.whatsapp || null,
    timezone: prefs.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Recife',
    consent_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  };
  const local = readLocal('reading_reminder_preferences').filter((p) => p.user_email !== email);
  local.unshift(row); writeLocal('reading_reminder_preferences', local);
  if (!supabaseConfigured || !token) return 'local';
  const res = await fetch(`${SUPABASE_URL}/rest/v1/reading_reminder_preferences?on_conflict=user_email`, {
    method: 'POST', headers: { ...headers(token), Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error('Não consegui salvar suas preferências no banco. Rode a migration 10 e tente de novo.');
  return 'supabase';
}

// Pede permissão (só após o toque da pessoa), assina o push e guarda no banco.
// Sem VITE_VAPID_PUBLIC_KEY, avisa honestamente em vez de fingir que ligou.
export async function enablePushReminders(email, token) {
  if (!pushSupported()) throw new Error('Este aparelho/navegador não suporta notificação push. No iPhone, instale o app na Tela de Início primeiro.');
  const publicKey = vapidPublicKey();
  if (!publicKey) throw new Error('Push ainda não configurado no servidor (falta a chave VAPID). O consentimento ficou salvo; ligue de novo após configurar.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Permissão de notificação não concedida. Você pode liberar nas configurações do navegador.');
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey),
  });
  const json = sub.toJSON();
  const row = {
    endpoint: json.endpoint, user_email: email,
    p256dh: json.keys?.p256dh || keyToBase64(sub.getKey('p256dh')),
    auth: json.keys?.auth || keyToBase64(sub.getKey('auth')),
    user_agent: navigator.userAgent.slice(0, 300), active: true, updated_at: new Date().toISOString(),
  };
  const local = readLocal('push_subscriptions').filter((s) => s.endpoint !== row.endpoint);
  local.unshift(row); writeLocal('push_subscriptions', local);
  if (supabaseConfigured && token) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?on_conflict=endpoint`, {
      method: 'POST', headers: { ...headers(token), Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(row),
    });
    if (!res.ok) throw new Error('Assinatura criada no aparelho, mas não salvou no banco. Rode a migration 10 e tente de novo.');
  }
  return row;
}

export async function disablePushReminders(email, token) {
  try {
    const reg = await navigator.serviceWorker?.ready;
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      if (supabaseConfigured && token) {
        await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}`, {
          method: 'PATCH', headers: { ...headers(token), Prefer: 'return=minimal' },
          body: JSON.stringify({ active: false, updated_at: new Date().toISOString() }),
        }).catch(() => {});
      }
      await sub.unsubscribe().catch(() => {});
    }
  } catch { /* desligar nunca trava a tela */ }
  writeLocal('push_subscriptions', readLocal('push_subscriptions').filter((s) => s.user_email !== email));
  return true;
}
