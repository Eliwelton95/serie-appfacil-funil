import { useEffect, useMemo, useState } from 'react';
import catalogo from './catalogo.json';
import {
  fmtBRL, supabaseConfigured, readLocal, writeLocal, signIn,
  adminSelect, adminCount, adminPatch, adminInsert, adminDelete, uuid, downloadCSV,
  coverSrc, coverFallback, getCachedStoreSettings, fetchStoreSettings, saveStoreSettings,
} from './lib.js';

// Painel completo de gestão AppFácil Livros (/admin).
// Com Supabase conectado + usuário em app_admins: tudo salva no banco e a loja
// lê livros/ofertas/configurações de lá. Sem Supabase: modo local honesto —
// salva só neste navegador e a loja pública NÃO muda.
const STATUS = ['novo', 'contatado', 'aguardando_pagamento', 'pago', 'cancelado'];
const dataFmt = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR') : '—');
const slugify = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'livro';
const colecaoNome = (id) => catalogo.collections.find((c) => c.id === id)?.nome || id || '—';

export default function Admin() {
  const [session, setSession] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('appfacil_admin') || 'null'); } catch { return null; }
  });
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [entrando, setEntrando] = useState(false);
  const [aba, setAba] = useState('dashboard');
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [aviso, setAviso] = useState('');
  const modoLocal = !supabaseConfigured;

  const dizer = (msg, ms = 4500) => { setAviso(msg); setTimeout(() => setAviso(''), ms); };

  const carregarLocal = () => {
    const livrosLocais = readLocal('admin_books');
    const ofertasLocais = readLocal('admin_offers');
    setDados({
      leads: readLocal('leads'), quiz: readLocal('quiz_responses'), orders: readLocal('orders'),
      books: livrosLocais.length ? livrosLocais : catalogo.books,
      offers: ofertasLocais.length ? ofertasLocais : catalogo.offers,
      entitlements: readLocal('entitlements'), profiles: [],
      clicks: readLocal('clicks'), clicksCount: readLocal('clicks').length,
      settings: getCachedStoreSettings() || {}, settingsFonte: 'local',
    });
  };

  const carregarSupabase = async (sess) => {
    setCarregando(true); setErro('');
    try {
      const token = sess.access_token;
      const admins = await adminSelect('app_admins', token, `select=user_id&user_id=eq.${sess.user.id}`);
      if (!admins.length) {
        setErro('Você entrou, mas este e-mail ainda não é administrador. Inclua seu usuário na tabela app_admins do Supabase (passo a passo no LEIA-ME-VERCEL.txt).');
        setDados(null); return;
      }
      const [leads, quiz, orders, books, offers, clicks, clicksCount, entitlements, profiles, settingsRows] = await Promise.all([
        adminSelect('leads', token),
        adminSelect('quiz_responses', token),
        adminSelect('orders', token),
        adminSelect('books', token, 'select=*&order=id.asc'),
        adminSelect('offers', token, 'select=*&order=price.asc'),
        adminSelect('clicks', token, 'select=*&order=created_at.desc&limit=200'),
        adminCount('clicks', token),
        adminSelect('entitlements', token).catch(() => []),
        adminSelect('profiles', token).catch(() => []),
        adminSelect('store_settings', token, 'select=value&key=eq.loja').catch(() => null),
      ]);
      setDados({
        leads, quiz, orders, books, offers, clicks, entitlements, profiles,
        clicksCount: clicksCount ?? clicks.length,
        settings: settingsRows?.[0]?.value || getCachedStoreSettings() || {},
        settingsFonte: settingsRows === null ? 'sem-tabela' : 'supabase',
      });
    } catch {
      setErro('Não foi possível carregar os dados. Sua sessão pode ter expirado — saia e entre de novo.');
    } finally { setCarregando(false); }
  };

  useEffect(() => {
    if (modoLocal) carregarLocal();
    else if (session) carregarSupabase(session);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const entrar = async (e) => {
    e.preventDefault(); setEntrando(true); setErro('');
    try {
      const sess = await signIn(email.trim(), senha);
      sessionStorage.setItem('appfacil_admin', JSON.stringify(sess));
      setSession(sess);
      await carregarSupabase(sess);
    } catch (err) { setErro(err.message); } finally { setEntrando(false); }
  };
  const sair = () => { sessionStorage.removeItem('appfacil_admin'); setSession(null); setDados(null); };
  const atualizar = () => (modoLocal ? carregarLocal() : carregarSupabase(session));

  // ---------- ações genéricas (Supabase ou local) ----------
  const salvarRegistro = async (tabela, id, patch, chaveLocal) => {
    if (modoLocal) {
      const rows = dados[chaveLocal].map((r) => (r.id === id ? { ...r, ...patch } : r));
      writeLocal('admin_' + tabela, rows);
      setDados((d) => ({ ...d, [chaveLocal]: rows }));
      return 'local';
    }
    await adminPatch(tabela, id, { ...patch, updated_at: new Date().toISOString() }, session.access_token);
    setDados((d) => ({ ...d, [chaveLocal]: d[chaveLocal].map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
    return 'supabase';
  };
  const criarRegistro = async (tabela, row, chaveLocal) => {
    if (modoLocal) {
      const rows = [...dados[chaveLocal], row];
      writeLocal('admin_' + tabela, rows);
      setDados((d) => ({ ...d, [chaveLocal]: rows }));
      return row;
    }
    const salvo = await adminInsert(tabela, row, session.access_token);
    setDados((d) => ({ ...d, [chaveLocal]: [...d[chaveLocal], salvo] }));
    return salvo;
  };
  const excluirRegistro = async (tabela, id, chaveLocal) => {
    if (modoLocal) {
      const rows = dados[chaveLocal].filter((r) => r.id !== id);
      writeLocal('admin_' + tabela, rows);
      setDados((d) => ({ ...d, [chaveLocal]: rows }));
      return;
    }
    await adminDelete(tabela, id, session.access_token);
    setDados((d) => ({ ...d, [chaveLocal]: d[chaveLocal].filter((r) => r.id !== id) }));
  };

  // ---------- pedidos / acessos ----------
  const mudarStatus = async (order, status) => {
    try {
      if (modoLocal) {
        const orders = dados.orders.map((o) => (o.id === order.id ? { ...o, status } : o));
        writeLocal('orders', orders); setDados((d) => ({ ...d, orders }));
      } else {
        await adminPatch('orders', order.id, { status, updated_at: new Date().toISOString() }, session.access_token);
        setDados((d) => ({ ...d, orders: d.orders.map((o) => (o.id === order.id ? { ...o, status } : o)) }));
      }
      dizer(status === 'pago' ? '✅ Pedido marcado como pago. Agora toque em “Liberar acesso”.' : '✅ Status atualizado.');
    } catch { dizer('⚠️ Não consegui salvar. Tente de novo.'); }
  };

  const liberarAcesso = async ({ email: em, scope, book_id, collection, order_id }) => {
    const row = {
      id: uuid(), user_email: em.trim().toLowerCase(), scope,
      book_id: scope === 'book' ? Number(book_id) : null,
      collection: scope === 'collection' ? collection : null,
      active: true, source: order_id ? 'pedido' : 'admin', order_id: order_id || null,
    };
    try {
      const salvo = modoLocal ? row : await adminInsert('entitlements', row, session.access_token);
      const ents = [salvo, ...(dados.entitlements || [])];
      if (modoLocal) writeLocal('entitlements', ents);
      setDados((d) => ({ ...d, entitlements: ents }));
      dizer(`✅ Acesso liberado para ${row.user_email}. Avise o cliente para entrar em /minha-biblioteca com esse e-mail.`, 6500);
    } catch { dizer('⚠️ Não consegui liberar. Confira o e-mail e tente de novo.'); }
  };

  const liberarDoPedido = async (order) => {
    if (!order.email) { dizer('⚠️ Este pedido não tem e-mail. Peça o e-mail do cliente e libere na aba Clientes/Acessos.'); return; }
    const offer = (dados.offers || catalogo.offers).find((o) => o.id === order.offer_id)
      || catalogo.offers.find((o) => o.id === order.offer_id);
    let scope = 'catalog', book_id = null, collection = null;
    if (offer?.kind === 'book' || order.book_id) { scope = 'book'; book_id = order.book_id; }
    else if (offer?.kind === 'collection') { scope = 'collection'; collection = offer.collection; }
    if (scope === 'book' && !book_id) { dizer('⚠️ Pedido de livro sem volume identificado. Libere manualmente na aba Clientes/Acessos.'); return; }
    const ja = (dados.entitlements || []).some((e) => e.active !== false
      && (e.user_email || '').toLowerCase() === order.email.toLowerCase() && e.scope === scope
      && (scope !== 'book' || e.book_id === book_id) && (scope !== 'collection' || e.collection === collection));
    if (ja) { dizer('ℹ️ Esse acesso já está liberado para ' + order.email + '.'); return; }
    await liberarAcesso({ email: order.email, scope, book_id, collection, order_id: modoLocal ? null : order.id });
  };

  const alternarAcesso = async (ent) => {
    const active = ent.active === false;
    try {
      if (!modoLocal) await adminPatch('entitlements', ent.id, { active, updated_at: new Date().toISOString() }, session.access_token);
      const ents = dados.entitlements.map((e) => (e.id === ent.id ? { ...e, active } : e));
      if (modoLocal) writeLocal('entitlements', ents);
      setDados((d) => ({ ...d, entitlements: ents }));
      dizer(active ? '✅ Acesso reativado.' : '🚫 Acesso revogado.');
    } catch { dizer('⚠️ Não consegui salvar. Tente de novo.'); }
  };

  // ---------- clientes derivados ----------
  const clientes = useMemo(() => {
    if (!dados) return [];
    const map = new Map();
    const base = { nome: '', whatsapp: '', pedidos: 0, pago: 0, acessos: 0 };
    const add = (em, patch) => {
      if (!em) return; const k = em.toLowerCase();
      map.set(k, { email: k, ...base, ...(map.get(k) || {}), ...patch });
    };
    dados.leads.forEach((l) => add(l.email, { nome: l.name, whatsapp: l.whatsapp || '' }));
    (dados.profiles || []).forEach((pr) => add(pr.email, { nome: pr.name || '' }));
    dados.orders.forEach((o) => {
      const c = map.get((o.email || '').toLowerCase()) || base;
      add(o.email, {
        nome: o.customer_name || c.nome, whatsapp: o.whatsapp || c.whatsapp || '',
        pedidos: (c.pedidos || 0) + 1,
        pago: (c.pago || 0) + (o.status === 'pago' ? Number(o.amount || 0) : 0),
      });
    });
    (dados.entitlements || []).forEach((e) => {
      const c = map.get((e.user_email || '').toLowerCase()) || base;
      add(e.user_email, { acessos: (c.acessos || 0) + (e.active !== false ? 1 : 0) });
    });
    return [...map.values()].sort((a, b) => b.pago - a.pago);
  }, [dados]);

  // ---------- login ----------
  if (!modoLocal && !session) {
    return (
      <div className="page admin-page">
        <div className="quiz-box admin-login">
          <img draggable={false} className="footer-logo footer-logo-light" src="/logo-appfacil-livros.png" alt="AppFácil Livros" />
          <p className="badge">Painel de gestão</p>
          <h2>🔐 Entrar no painel</h2>
          <p className="section-sub">Use o e-mail e a senha criados no Supabase (Authentication → Users).</p>
          <form onSubmit={entrar} className="form">
            <label>E-mail
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="voce@email.com" />
            </label>
            <label>Senha
              <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} required placeholder="Sua senha" />
            </label>
            {erro && <p className="erro">{erro}</p>}
            <button className="btn btn-gold btn-big" disabled={entrando}>{entrando ? 'Entrando...' : 'Entrar'}</button>
          </form>
          <p className="fineprint"><a href="/">← Voltar à loja</a></p>
        </div>
      </div>
    );
  }

  const ABAS = [
    ['dashboard', '📊 Dashboard'], ['livros', '📖 Livros'], ['ofertas', '🏷️ Ofertas/Preços'],
    ['pedidos', `🛒 Pedidos${dados ? ` (${dados.orders.length})` : ''}`],
    ['clientes', '🧑 Clientes/Acessos'], ['leads', '👥 Leads/Quiz'],
    ['relatorios', '📥 Relatórios'], ['config', '⚙️ Configurações'],
  ];

  return (
    <div className="page admin-page">
      <header className="topbar admin-topbar">
        <a className="brand" href="/"><img draggable={false} src="/logo-appfacil-livros.png" alt="AppFácil Livros — Painel de gestão" /></a>
        <div className="admin-top-actions">
          <span className={modoLocal ? 'admin-mode local' : 'admin-mode online'}>
            {modoLocal ? '⚠️ Modo local' : '✅ Supabase conectado'}
          </span>
          <a className="btn btn-ghost btn-small" href="/">Ver loja</a>
          <button className="btn btn-ghost btn-small" onClick={atualizar}>🔄 Atualizar</button>
          {!modoLocal && <button className="btn btn-ghost btn-small" onClick={sair}>Sair</button>}
        </div>
      </header>

      <section className="section admin-section">
        <h2 className="admin-title">Painel de gestão — AppFácil Livros</h2>
        {modoLocal && (
          <div className="notice">
            ⚠️ <strong>Modo local:</strong> o Supabase não está conectado neste ambiente. Você pode
            testar tudo aqui, mas as edições salvam <strong>só neste navegador</strong> e a loja
            pública não muda. Para valer de verdade, conecte o Supabase (LEIA-ME-VERCEL.txt) e
            entre com seu usuário admin.
          </div>
        )}
        {erro && <div className="notice notice-erro">{erro}</div>}
        {carregando && <p>Carregando dados...</p>}
        {aviso && <div className="toast" role="status">{aviso}</div>}

        {dados && (
          <div className="admin-layout">
            <nav className="admin-nav" aria-label="Seções do painel">
              {ABAS.map(([id, label]) => (
                <button key={id} className={aba === id ? 'admin-nav-btn active' : 'admin-nav-btn'}
                        onClick={() => setAba(id)} aria-current={aba === id ? 'page' : undefined}>{label}</button>
              ))}
            </nav>
            <div className="admin-content">
              {aba === 'dashboard' && <Dashboard dados={dados} clientes={clientes} irPara={setAba} />}
              {aba === 'livros' && (
                <Livros books={dados.books} modoLocal={modoLocal} dizer={dizer}
                        salvar={(id, patch) => salvarRegistro('books', id, patch, 'books')}
                        criar={(row) => criarRegistro('books', row, 'books')}
                        excluir={(id) => excluirRegistro('books', id, 'books')} />
              )}
              {aba === 'ofertas' && (
                <Ofertas offers={dados.offers} modoLocal={modoLocal} dizer={dizer}
                         salvar={(id, patch) => salvarRegistro('offers', id, patch, 'offers')}
                         criar={(row) => criarRegistro('offers', row, 'offers')}
                         excluir={(id) => excluirRegistro('offers', id, 'offers')} />
              )}
              {aba === 'pedidos' && (
                <Pedidos orders={dados.orders} mudarStatus={mudarStatus} liberarDoPedido={liberarDoPedido} />
              )}
              {aba === 'clientes' && (
                <ClientesAcessos clientes={clientes} books={dados.books}
                                 entitlements={dados.entitlements || []}
                                 onLiberar={liberarAcesso} onAlternar={alternarAcesso} />
              )}
              {aba === 'leads' && <LeadsQuiz leads={dados.leads} quiz={dados.quiz} />}
              {aba === 'relatorios' && <Relatorios dados={dados} clientes={clientes} />}
              {aba === 'config' && (
                <Configuracoes settings={dados.settings || {}} fonte={dados.settingsFonte}
                               modoLocal={modoLocal} dizer={dizer}
                               salvar={async (settings) => {
                                 const onde = await saveStoreSettings(settings, modoLocal ? null : session.access_token);
                                 setDados((d) => ({ ...d, settings, settingsFonte: onde === 'supabase' ? 'supabase' : d.settingsFonte }));
                                 return onde;
                               }} />
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

// ================= Dashboard =================
function Dashboard({ dados, clientes, irPara }) {
  const pagos = dados.orders.filter((o) => o.status === 'pago');
  const receita = pagos.reduce((s, o) => s + Number(o.amount || 0), 0);
  const pendentes = dados.orders.filter((o) => ['novo', 'aguardando_pagamento', 'contatado'].includes(o.status)).length;
  const acessosAtivos = (dados.entitlements || []).filter((e) => e.active !== false).length;
  const livrosAtivos = dados.books.filter((b) => b.active !== false).length;
  const conversao = dados.leads.length ? (pagos.length / dados.leads.length) * 100 : 0;
  const ticket = pagos.length ? receita / pagos.length : 0;
  const porOferta = {};
  pagos.forEach((o) => { porOferta[o.offer_id] = (porOferta[o.offer_id] || 0) + Number(o.amount || 0); });
  const topOfertas = Object.entries(porOferta).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxOferta = topOfertas[0]?.[1] || 1;
  const recentes = [...dados.orders].slice(0, 6);
  const cards = [
    ['📖 Livros ativos', `${livrosAtivos}/${dados.books.length}`, 'livros'],
    ['🛒 Pedidos', dados.orders.length, 'pedidos'],
    ['⏳ Aguardando ação', pendentes, 'pedidos'],
    ['💰 Receita paga', fmtBRL(receita), 'relatorios'],
    ['🧾 Ticket médio', fmtBRL(ticket), 'relatorios'],
    ['🧑 Clientes', clientes.length, 'clientes'],
    ['🔑 Acessos ativos', acessosAtivos, 'clientes'],
    ['👥 Leads', dados.leads.length, 'leads'],
    ['🧭 Quiz', dados.quiz.length, 'leads'],
    ['👆 Cliques', dados.clicksCount, 'relatorios'],
    ['🎯 Conversão lead→pago', `${conversao.toFixed(1).replace('.', ',')}%`, 'relatorios'],
  ];
  return (
    <>
      <div className="grid admin-stats">
        {cards.map(([label, valor, destino]) => (
          <button key={label} className="card stat-card admin-stat" onClick={() => irPara(destino)}>
            <strong>{valor}</strong><span>{label}</span>
          </button>
        ))}
      </div>
      <div className="admin-two-col">
        <div className="card">
          <h3>🏆 Receita por oferta</h3>
          {topOfertas.length === 0 && <p className="fineprint">Nenhum pedido pago ainda. Quando vender, o ranking aparece aqui.</p>}
          {topOfertas.map(([id, valor]) => (
            <div key={id} className="admin-bar-row">
              <span>{id}</span>
              <div className="admin-bar"><i style={{ width: `${Math.max(4, (valor / maxOferta) * 100)}%` }} /></div>
              <b>{fmtBRL(valor)}</b>
            </div>
          ))}
        </div>
        <div className="card">
          <h3>🛒 Pedidos recentes</h3>
          {recentes.length === 0 && <p className="fineprint">Nenhum pedido ainda.</p>}
          {recentes.map((o) => (
            <p key={o.id} className="admin-recent">
              <span>{o.customer_name || o.email || 'Cliente'} · {o.offer_id}</span>
              <b>{fmtBRL(o.amount)}</b><em className={`status-pill st-${o.status}`}>{o.status}</em>
            </p>
          ))}
          <button className="btn btn-ghost btn-small" onClick={() => irPara('pedidos')}>Ver todos os pedidos →</button>
        </div>
      </div>
    </>
  );
}

// ================= Livros =================
function Livros({ books, modoLocal, dizer, salvar, criar, excluir }) {
  const vazio = { id: '', title: '', slug: '', collection: 'vendas', price: 29.9, pages: '', description: '', cover: '', amazon_url: '', active: true };
  const [form, setForm] = useState(vazio);
  const [editando, setEditando] = useState(null); // id ou 'novo' ou null
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('todas');
  const [salvando, setSalvando] = useState(false);
  const lista = books.filter((b) =>
    (filtro === 'todas' || b.collection === filtro)
    && (b.title + ' ' + b.id).toLowerCase().includes(busca.trim().toLowerCase()));
  const abrir = (book) => {
    setEditando(book ? book.id : 'novo');
    setForm(book ? { ...vazio, ...book, description: book.description || book.synopsis || '' }
                 : { ...vazio, id: Math.max(0, ...books.map((b) => b.id)) + 1 });
  };
  const enviar = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) { dizer('⚠️ Informe o título do livro.'); return; }
    const row = {
      title: form.title.trim(),
      slug: slugify(form.slug || form.title),
      collection: form.collection,
      collection_name: colecaoNome(form.collection),
      price: Number(form.price) || 0,
      pages: form.pages ? Number(form.pages) : null,
      description: form.description.trim(),
      cover: form.cover.trim() || '/capa-fallback.jpg',
      amazon_url: form.amazon_url.trim(),
      active: form.active !== false,
    };
    setSalvando(true);
    try {
      if (editando === 'novo') {
        await criar({ id: Number(form.id), ...row });
        dizer(modoLocal ? '✅ Livro criado (só neste navegador — modo local).'
                        : '✅ Livro criado no Supabase. Ele já aparece na loja; capítulos/leitura precisam ser carregados à parte.');
      } else {
        await salvar(editando, row);
        dizer(modoLocal ? '✅ Livro salvo (só neste navegador — modo local).'
                        : '✅ Livro salvo no Supabase e já vale na loja.');
      }
      setEditando(null);
    } catch {
      dizer('⚠️ Não consegui salvar. Se for livro novo (id acima de 31), rode o supabase/schema.sql atualizado no Supabase e tente de novo.', 7000);
    } finally { setSalvando(false); }
  };
  const apagar = async (book) => {
    if (!window.confirm(`Excluir "${book.title}" de vez? Isso apaga o livro (e capítulos/acessos dele). Para só tirar da loja, desative.`)) return;
    try { await excluir(book.id); dizer('🗑️ Livro excluído.'); if (editando === book.id) setEditando(null); }
    catch { dizer('⚠️ Não consegui excluir. Tente desativar o livro.'); }
  };
  return (
    <>
      <div className="admin-toolbar">
        <input className="search admin-search" type="search" placeholder="🔎 Buscar livro ou volume..."
               value={busca} onChange={(e) => setBusca(e.target.value)} />
        <select value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtrar por coleção">
          <option value="todas">Todas as coleções</option>
          {catalogo.collections.map((c) => <option key={c.id} value={c.id}>{c.icone} {c.nome}</option>)}
        </select>
        <button className="btn btn-gold btn-small" onClick={() => abrir(null)}>＋ Novo livro</button>
      </div>
      {editando !== null && (
        <form className="card admin-form" onSubmit={enviar}>
          <h3>{editando === 'novo' ? '＋ Criar livro' : `✏️ Editar Vol. ${editando}`}</h3>
          <div className="admin-form-grid">
            <label>Volume (id)
              <input type="number" min="1" value={form.id} disabled={editando !== 'novo'}
                     onChange={(e) => setForm({ ...form, id: e.target.value })} required />
            </label>
            <label>Título *
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
            </label>
            <label>Coleção
              <select value={form.collection} onChange={(e) => setForm({ ...form, collection: e.target.value })}>
                {catalogo.collections.map((c) => <option key={c.id} value={c.id}>{c.icone} {c.nome}</option>)}
              </select>
            </label>
            <label>Preço (R$)
              <input type="number" step="0.01" min="0" value={form.price}
                     onChange={(e) => setForm({ ...form, price: e.target.value })} />
            </label>
            <label>Páginas
              <input type="number" min="1" value={form.pages}
                     onChange={(e) => setForm({ ...form, pages: e.target.value })} />
            </label>
            <label>Slug (endereço)
              <input value={form.slug} placeholder={slugify(form.title)}
                     onChange={(e) => setForm({ ...form, slug: e.target.value })} />
            </label>
            <label className="admin-span2">Capa (URL ou /capas/arquivo.jpg)
              <input value={form.cover} placeholder="/capas/32-novo-livro.jpg ou https://..."
                     onChange={(e) => setForm({ ...form, cover: e.target.value })} />
            </label>
            <label className="admin-span2">Link Amazon (opcional)
              <input value={form.amazon_url} placeholder="https://amazon.com.br/..."
                     onChange={(e) => setForm({ ...form, amazon_url: e.target.value })} />
            </label>
            <label className="admin-span2">Sinopse / descrição
              <textarea rows="4" value={form.description}
                        onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </label>
            <label className="admin-check">
              <input type="checkbox" checked={form.active !== false}
                     onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Ativo na loja
            </label>
            {form.cover && (
              <img draggable={false} className="admin-cover-preview" src={coverSrc(form)}
                   onError={coverFallback} alt="Prévia da capa" />
            )}
          </div>
          <div className="admin-form-actions">
            <button className="btn btn-gold" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar livro'}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setEditando(null)}>Cancelar</button>
          </div>
          <p className="fineprint">Editar a sinopse aqui troca o texto exibido na página do livro. Prévia gratuita e capítulos de leitura são carregados à parte (não mudam por este formulário).</p>
        </form>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Capa</th><th>Vol.</th><th>Título</th><th>Coleção</th><th>Pág.</th><th>Preço</th><th>Ativo</th><th>Ações</th></tr></thead>
          <tbody>
            {lista.map((b) => (
              <tr key={b.id}>
                <td><img draggable={false} className="admin-thumb" src={coverSrc(b)} onError={coverFallback} alt="" /></td>
                <td>{b.id}</td><td><strong>{b.title}</strong></td>
                <td>{colecaoNome(b.collection)}</td><td>{b.pages || '—'}</td>
                <td>{fmtBRL(b.price)}</td>
                <td>{b.active === false ? '🚫 não' : '✅ sim'}</td>
                <td className="admin-actions">
                  <button className="btn btn-ghost btn-small" onClick={() => abrir(b)}>Editar</button>
                  <a className="btn btn-ghost btn-small" href={`/livro/${b.id}`} target="_blank" rel="noreferrer">Ver</a>
                  <button className="btn btn-ghost btn-small" onClick={() => apagar(b)}>Excluir</button>
                </td>
              </tr>
            ))}
            {lista.length === 0 && <tr><td colSpan="8">Nenhum livro encontrado.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ================= Ofertas / Preços =================
function Ofertas({ offers, modoLocal, dizer, salvar, criar, excluir }) {
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState({ id: '', title: '', kind: 'bundle', collection: '', price: '', compare_at: '', active: true });
  const abrir = (offer) => {
    setEditando(offer ? offer.id : 'nova');
    setForm(offer ? { ...offer, collection: offer.collection || '', compare_at: offer.compare_at ?? '' }
                  : { id: '', title: '', kind: 'bundle', collection: '', price: '', compare_at: '', active: true });
  };
  const enviar = async (e) => {
    e.preventDefault();
    const row = {
      title: form.title.trim(), kind: form.kind,
      collection: form.kind === 'collection' ? (form.collection || 'vendas') : null,
      price: Number(form.price) || 0,
      compare_at: form.compare_at === '' || form.compare_at == null ? null : Number(form.compare_at),
      active: form.active !== false,
    };
    try {
      if (editando === 'nova') {
        const id = slugify(form.id || form.title);
        if (offers.some((o) => o.id === id)) { dizer('⚠️ Já existe oferta com esse código.'); return; }
        await criar({ id, ...row });
        dizer('✅ Oferta criada. Atenção: oferta nova só cobra no checkout depois de entrar no catálogo do servidor; as ofertas atuais já cobram.', 7000);
      } else {
        await salvar(editando, row);
        dizer(modoLocal ? '✅ Preço salvo (só neste navegador — modo local).'
                        : '✅ Oferta salva no Supabase: a loja já mostra o novo preço.');
      }
      setEditando(null);
    } catch { dizer('⚠️ Não consegui salvar a oferta. Tente de novo.'); }
  };
  return (
    <>
      <div className="notice">
        💡 O preço editado aqui muda na loja na hora. No checkout InfinitePay, o servidor lê o
        preço do Supabase <strong>se</strong> a variável secreta <code>SUPABASE_SERVICE_ROLE_KEY</code> estiver
        cadastrada na Vercel; sem ela, o checkout cobra o preço do catálogo do código
        (avulso R$ 29,90 · coleções R$ 119,90–199,90 · catálogo R$ 497,00). Nunca coloque essa chave no site.
      </div>
      <div className="admin-toolbar">
        <strong>{offers.length} ofertas</strong>
        <button className="btn btn-gold btn-small" onClick={() => abrir(null)}>＋ Nova oferta</button>
      </div>
      {editando !== null && (
        <form className="card admin-form" onSubmit={enviar}>
          <h3>{editando === 'nova' ? '＋ Criar oferta' : `✏️ Editar oferta ${editando}`}</h3>
          <div className="admin-form-grid">
            <label>Código (id)
              <input value={form.id} disabled={editando !== 'nova'} placeholder="ex.: colecao-vendas"
                     onChange={(e) => setForm({ ...form, id: e.target.value })} />
            </label>
            <label>Título *
              <input value={form.title} required onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </label>
            <label>Tipo
              <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                <option value="book">Livro avulso</option>
                <option value="collection">Coleção</option>
                <option value="bundle">Catálogo/pacote</option>
              </select>
            </label>
            {form.kind === 'collection' && (
              <label>Coleção
                <select value={form.collection || 'vendas'} onChange={(e) => setForm({ ...form, collection: e.target.value })}>
                  {catalogo.collections.map((c) => <option key={c.id} value={c.id}>{c.icone} {c.nome}</option>)}
                </select>
              </label>
            )}
            <label>Preço (R$) *
              <input type="number" step="0.01" min="0" required value={form.price}
                     onChange={(e) => setForm({ ...form, price: e.target.value })} />
            </label>
            <label>Preço riscado “de” (R$)
              <input type="number" step="0.01" min="0" value={form.compare_at}
                     onChange={(e) => setForm({ ...form, compare_at: e.target.value })} />
            </label>
            <label className="admin-check">
              <input type="checkbox" checked={form.active !== false}
                     onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Ativa na loja
            </label>
          </div>
          <div className="admin-form-actions">
            <button className="btn btn-gold">Salvar oferta</button>
            <button type="button" className="btn btn-ghost" onClick={() => setEditando(null)}>Cancelar</button>
          </div>
        </form>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Código</th><th>Oferta</th><th>Tipo</th><th>Preço</th><th>De</th><th>Ativa</th><th>Ações</th></tr></thead>
          <tbody>
            {offers.map((o) => (
              <tr key={o.id}>
                <td><code>{o.id}</code></td><td><strong>{o.title}</strong></td>
                <td>{o.kind === 'book' ? 'Livro' : o.kind === 'collection' ? `Coleção ${colecaoNome(o.collection)}` : 'Pacote'}</td>
                <td>{fmtBRL(o.price)}</td><td>{o.compare_at ? fmtBRL(o.compare_at) : '—'}</td>
                <td>{o.active === false ? '🚫 não' : '✅ sim'}</td>
                <td className="admin-actions">
                  <button className="btn btn-ghost btn-small" onClick={() => abrir(o)}>Editar</button>
                  <button className="btn btn-ghost btn-small" onClick={async () => {
                    if (!window.confirm(`Excluir a oferta "${o.title}"? Pedidos antigos ligados a ela podem travar a exclusão.`)) return;
                    try { await excluir(o.id); dizer('🗑️ Oferta excluída.'); }
                    catch { dizer('⚠️ Não consegui excluir (pode haver pedidos ligados). Desative a oferta.'); }
                  }}>Excluir</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ================= Pedidos =================
function Pedidos({ orders, mudarStatus, liberarDoPedido }) {
  const [filtro, setFiltro] = useState('todos');
  const lista = orders.filter((o) => filtro === 'todos' || o.status === filtro);
  return (
    <>
      <div className="admin-toolbar">
        <select value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtrar por status">
          <option value="todos">Todos os status ({orders.length})</option>
          {STATUS.map((s) => <option key={s} value={s}>{s} ({orders.filter((o) => o.status === s).length})</option>)}
        </select>
        <button className="btn btn-ghost btn-small" onClick={() => downloadCSV('pedidos-appfacil-livros.csv', orders)}>⬇️ Exportar CSV</button>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Cliente</th><th>Contato</th><th>Oferta</th><th>Valor</th><th>Status</th><th>Entrega</th><th>Data</th></tr></thead>
          <tbody>
            {lista.map((o) => (
              <tr key={o.id}>
                <td>{o.customer_name || '—'}</td>
                <td>{o.email || '—'}{o.whatsapp ? <><br />{o.whatsapp}</> : null}</td>
                <td>{o.offer_id}{o.book_id ? ` (vol. ${o.book_id})` : ''}</td>
                <td>{fmtBRL(o.amount)}</td>
                <td>
                  <select value={o.status} onChange={(e) => mudarStatus(o, e.target.value)} aria-label="Status do pedido">
                    {STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </td>
                <td>{o.status === 'pago'
                  ? <button className="btn btn-gold btn-small" onClick={() => liberarDoPedido(o)}>🔑 Liberar acesso</button>
                  : <span className="fineprint">marque como pago</span>}</td>
                <td>{dataFmt(o.created_at)}</td>
              </tr>
            ))}
            {lista.length === 0 && <tr><td colSpan="7">Nenhum pedido neste filtro.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ================= Clientes / Acessos =================
function ClientesAcessos({ clientes, books, entitlements, onLiberar, onAlternar }) {
  const [email, setEmail] = useState('');
  const [scope, setScope] = useState('book');
  const [bookId, setBookId] = useState(books[0]?.id || 1);
  const [collection, setCollection] = useState(catalogo.collections[0].id);
  const [busca, setBusca] = useState('');
  const rotulo = (e) => e.scope === 'catalog' ? 'Catálogo completo'
    : e.scope === 'collection' ? 'Coleção: ' + colecaoNome(e.collection)
    : 'Livro: ' + (books.find((b) => b.id === e.book_id)?.title || ('Vol. ' + e.book_id));
  const clientesFiltrados = clientes.filter((c) =>
    (c.nome + ' ' + c.email).toLowerCase().includes(busca.trim().toLowerCase()));
  return (
    <>
      <div className="card admin-form">
        <h3>🔑 Liberar acesso à Minha Biblioteca</h3>
        <p className="fineprint">Use o mesmo e-mail que o cliente vai usar para entrar. Ele lê dentro do app — nenhum PDF é enviado.</p>
        <form className="form form-grid" onSubmit={(ev) => {
          ev.preventDefault();
          if (email.includes('@')) onLiberar({ email, scope, book_id: bookId, collection });
        }}>
          <label>E-mail do cliente *
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cliente@email.com" required />
          </label>
          <label>O que liberar
            <select value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="book">Um livro</option>
              <option value="collection">Uma coleção inteira</option>
              <option value="catalog">Catálogo completo</option>
            </select>
          </label>
          {scope === 'book' && (
            <label>Livro
              <select value={bookId} onChange={(e) => setBookId(e.target.value)}>
                {books.map((b) => <option key={b.id} value={b.id}>Vol. {b.id} — {b.title}</option>)}
              </select>
            </label>
          )}
          {scope === 'collection' && (
            <label>Coleção
              <select value={collection} onChange={(e) => setCollection(e.target.value)}>
                {catalogo.collections.map((c) => <option key={c.id} value={c.id}>{c.icone} {c.nome}</option>)}
              </select>
            </label>
          )}
          <button className="btn btn-gold">Liberar acesso</button>
        </form>
      </div>

      <h3 className="admin-subtitle">🧑 Clientes ({clientes.length})</h3>
      <div className="admin-toolbar">
        <input className="search admin-search" type="search" placeholder="🔎 Buscar cliente ou e-mail..."
               value={busca} onChange={(e) => setBusca(e.target.value)} />
        <button className="btn btn-ghost btn-small" onClick={() => downloadCSV('clientes-appfacil-livros.csv', clientes)}>⬇️ CSV clientes</button>
        <button className="btn btn-ghost btn-small" onClick={() => downloadCSV('acessos-appfacil-livros.csv', entitlements)}>⬇️ CSV acessos</button>
      </div>
      <Tabela cols={['Nome', 'E-mail', 'WhatsApp', 'Pedidos', 'Pago', 'Acessos ativos']}
              linhas={clientesFiltrados.map((c) => [c.nome || '—', c.email, c.whatsapp || '—', c.pedidos, fmtBRL(c.pago), c.acessos])}
              vazio="Nenhum cliente ainda." />

      <h3 className="admin-subtitle">🔑 Acessos liberados ({entitlements.length})</h3>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Cliente</th><th>Acesso</th><th>Status</th><th>Origem</th><th>Desde</th><th></th></tr></thead>
          <tbody>
            {entitlements.map((e) => (
              <tr key={e.id}>
                <td>{e.user_email}</td><td>{rotulo(e)}</td>
                <td>{e.active === false ? '🚫 revogado' : '✅ ativo'}</td>
                <td>{e.source || 'admin'}</td><td>{dataFmt(e.created_at)}</td>
                <td><button className="btn btn-ghost btn-small" onClick={() => onAlternar(e)}>
                  {e.active === false ? 'Reativar' : 'Revogar'}</button></td>
              </tr>
            ))}
            {entitlements.length === 0 && <tr><td colSpan="6">Nenhum acesso liberado ainda. Libere o primeiro acima 👆</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ================= Leads / Quiz =================
function LeadsQuiz({ leads, quiz }) {
  const [sub, setSub] = useState('leads');
  return (
    <>
      <div className="chips admin-tabs">
        <button className={sub === 'leads' ? 'chip active' : 'chip'} onClick={() => setSub('leads')}>👥 Leads ({leads.length})</button>
        <button className={sub === 'quiz' ? 'chip active' : 'chip'} onClick={() => setSub('quiz')}>🧭 Quiz ({quiz.length})</button>
        <button className="chip" onClick={() => downloadCSV('leads-appfacil-livros.csv', leads)}>⬇️ CSV leads</button>
        <button className="chip" onClick={() => downloadCSV('quiz-appfacil-livros.csv', quiz)}>⬇️ CSV quiz</button>
      </div>
      {sub === 'leads' ? (
        <Tabela cols={['Nome', 'E-mail', 'WhatsApp', 'Coleção', 'Origem', 'Data']}
                linhas={leads.map((l) => [l.name, l.email || '—', l.whatsapp || '—', l.collection ? colecaoNome(l.collection) : 'todas', l.source || 'funil', dataFmt(l.created_at)])}
                vazio="Nenhum lead ainda." />
      ) : (
        <Tabela cols={['Coleção recomendada', 'Trilha (volumes)', 'Respostas', 'Data']}
                linhas={quiz.map((q) => [
                  q.recommended_collection ? colecaoNome(q.recommended_collection) : '—',
                  Array.isArray(q.trail) ? q.trail.join(', ') : '—',
                  Object.entries(q.answers || {}).filter(([k]) => !k.startsWith('colecao_') && k !== 'trilha_qtd')
                    .map(([k, v]) => `${k}: ${v}`).join(' | ') || '—',
                  dataFmt(q.created_at),
                ])}
                vazio="Ninguém respondeu o quiz ainda." />
      )}
    </>
  );
}

// ================= Relatórios / CSV =================
function Relatorios({ dados, clientes }) {
  const pagos = dados.orders.filter((o) => o.status === 'pago');
  const receita = pagos.reduce((s, o) => s + Number(o.amount || 0), 0);
  const porStatus = STATUS.map((s) => [s, dados.orders.filter((o) => o.status === s).length]);
  const porColecao = catalogo.collections.map((c) => [
    c.nome,
    dados.books.filter((b) => b.collection === c.id).length,
    dados.leads.filter((l) => l.collection === c.id).length,
    dados.quiz.filter((q) => q.recommended_collection === c.id).length,
  ]);
  const resumo = [
    { indicador: 'Livros cadastrados', valor: dados.books.length },
    { indicador: 'Livros ativos', valor: dados.books.filter((b) => b.active !== false).length },
    { indicador: 'Pedidos', valor: dados.orders.length },
    { indicador: 'Pedidos pagos', valor: pagos.length },
    { indicador: 'Receita paga (R$)', valor: receita.toFixed(2).replace('.', ',') },
    { indicador: 'Clientes', valor: clientes.length },
    { indicador: 'Acessos ativos', valor: (dados.entitlements || []).filter((e) => e.active !== false).length },
    { indicador: 'Leads', valor: dados.leads.length },
    { indicador: 'Quiz respondidos', valor: dados.quiz.length },
    { indicador: 'Cliques', valor: dados.clicksCount },
  ];
  const botoes = [
    ['📊 Resumo geral', 'resumo-appfacil-livros.csv', resumo],
    ['🛒 Pedidos', 'pedidos-appfacil-livros.csv', dados.orders],
    ['🧑 Clientes', 'clientes-appfacil-livros.csv', clientes],
    ['🔑 Acessos', 'acessos-appfacil-livros.csv', dados.entitlements || []],
    ['👥 Leads', 'leads-appfacil-livros.csv', dados.leads],
    ['🧭 Quiz', 'quiz-appfacil-livros.csv', dados.quiz],
    ['📖 Livros', 'livros-appfacil-livros.csv', dados.books],
    ['🏷️ Ofertas', 'ofertas-appfacil-livros.csv', dados.offers],
    ['👆 Cliques (últimos)', 'cliques-appfacil-livros.csv', dados.clicks],
  ];
  return (
    <>
      <div className="admin-two-col">
        <div className="card">
          <h3>🛒 Pedidos por status</h3>
          {porStatus.map(([s, n]) => <p key={s} className="admin-recent"><span>{s}</span><b>{n}</b></p>)}
          <p className="admin-recent"><span>Receita paga</span><b>{fmtBRL(receita)}</b></p>
        </div>
        <div className="card">
          <h3>📚 Por coleção</h3>
          <Tabela cols={['Coleção', 'Livros', 'Leads', 'Quiz']}
                  linhas={porColecao} vazio="Sem dados." />
        </div>
      </div>
      <h3 className="admin-subtitle">⬇️ Exportar CSV (abre no Excel)</h3>
      <div className="admin-export-grid">
        {botoes.map(([label, arquivo, rows]) => (
          <button key={arquivo} className="btn btn-ghost" disabled={!rows.length}
                  onClick={() => downloadCSV(arquivo, rows)}>
            {label} ({rows.length})
          </button>
        ))}
      </div>
    </>
  );
}

// ================= Configurações =================
function Configuracoes({ settings, fonte, modoLocal, dizer, salvar }) {
  const [form, setForm] = useState({
    whatsapp: settings.whatsapp || catalogo.whatsapp,
    whatsapp_display: settings.whatsapp_display || catalogo.whatsapp_display,
    aviso_loja: settings.aviso_loja || '',
    hero_texto: settings.hero_texto || '',
    infinitepay_handle: settings.infinitepay_handle || 'pagamentos_sa-wuw',
  });
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { fetchStoreSettings().catch(() => {}); }, []);
  const enviar = async (e) => {
    e.preventDefault(); setSalvando(true);
    try {
      const onde = await salvar({
        ...form,
        whatsapp: String(form.whatsapp).replace(/\D/g, ''),
        infinitepay_handle: String(form.infinitepay_handle).replace(/^\$/, '').trim(),
      });
      dizer(onde === 'supabase'
        ? '✅ Configurações salvas no Supabase: a loja já usa o novo WhatsApp/textos.'
        : '⚠️ Salvo só neste navegador. Para valer para todos, conecte o Supabase e rode o schema.sql atualizado (cria a tabela store_settings).', 7000);
    } finally { setSalvando(false); }
  };
  return (
    <>
      {fonte === 'sem-tabela' && (
        <div className="notice notice-erro">
          A tabela <code>store_settings</code> ainda não existe no seu Supabase. Rode o
          <code> supabase/schema.sql</code> atualizado no SQL Editor para as configurações
          valerem para todos os visitantes. Até lá, salvam só neste navegador.
        </div>
      )}
      <form className="card admin-form" onSubmit={enviar}>
        <h3>⚙️ Loja AppFácil Livros</h3>
        <div className="admin-form-grid">
          <label>WhatsApp comercial (só números, com DDI/DDD)
            <input value={form.whatsapp} inputMode="tel"
                   onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} />
          </label>
          <label>WhatsApp como aparece no site
            <input value={form.whatsapp_display} placeholder="(81) 98268-0294"
                   onChange={(e) => setForm({ ...form, whatsapp_display: e.target.value })} />
          </label>
          <label className="admin-span2">Aviso na faixa da loja (opcional)
            <input value={form.aviso_loja} placeholder="Ex.: Semana do empreendedor: catálogo completo em oferta"
                   onChange={(e) => setForm({ ...form, aviso_loja: e.target.value })} />
          </label>
          <label className="admin-span2">Texto abaixo do “31” no topo (vazio = texto atual)
            <textarea rows="3" value={form.hero_texto}
                      placeholder="Deixe vazio para manter a copy atual de venda."
                      onChange={(e) => setForm({ ...form, hero_texto: e.target.value })} />
          </label>
          <label>InfiniteTag InfinitePay (informativo)
            <input value={form.infinitepay_handle}
                   onChange={(e) => setForm({ ...form, infinitepay_handle: e.target.value })} />
          </label>
        </div>
        <p className="fineprint">
          A InfiniteTag aqui é só registro/visualização: quem manda no checkout é a variável
          <code> INFINITEPAY_HANDLE</code> no servidor da Vercel (hoje: $pagamentos_sa-wuw).
          Chave secreta da InfinitePay nunca entra neste painel nem no site.
          {modoLocal && ' Você está em modo local: salvar aqui não muda a loja pública.'}
        </p>
        <div className="admin-form-actions">
          <button className="btn btn-gold" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar configurações'}</button>
          <a className="btn btn-ghost" href="/" target="_blank" rel="noreferrer">Ver a loja</a>
        </div>
      </form>
      <div className="card">
        <h3>🔐 Acesso e segurança</h3>
        <p className="fineprint">
          Login do painel: Supabase Auth + tabela <code>app_admins</code>. Cliente comum não entra aqui.
          Pagamento: InfinitePay no servidor (Pix/cartão). Leitura: Minha Biblioteca com acesso
          liberado por e-mail, sem entregar PDF. Segredos (service role, chave InfinitePay)
          ficam só nas variáveis da Vercel — nunca neste painel.
        </p>
      </div>
    </>
  );
}

function Tabela({ cols, linhas, vazio }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {linhas.map((l, i) => <tr key={i}>{l.map((v, j) => <td key={j}>{v}</td>)}</tr>)}
          {linhas.length === 0 && <tr><td colSpan={cols.length}>{vazio}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
