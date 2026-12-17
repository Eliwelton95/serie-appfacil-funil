import { useEffect, useState } from 'react';
import catalogo from './catalogo.json';
import {
  fmtBRL, supabaseConfigured, readLocal, signIn,
  adminSelect, adminCount, adminPatch, downloadCSV,
} from './lib.js';

const STATUS = ['novo', 'contatado', 'aguardando_pagamento', 'pago', 'cancelado'];
const dataFmt = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR') : '—');

export default function Admin() {
  const [session, setSession] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('appfacil_admin') || 'null'); } catch { return null; }
  });
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [entrando, setEntrando] = useState(false);
  const [aba, setAba] = useState('resumo');
  const [dados, setDados] = useState(null); // { leads, quiz, orders, books, clicksCount, clicks }
  const [carregando, setCarregando] = useState(false);
  const [aviso, setAviso] = useState('');

  const modoLocal = !supabaseConfigured;

  const carregarLocal = () => {
    setDados({
      leads: readLocal('leads'),
      quiz: readLocal('quiz_responses'),
      orders: readLocal('orders'),
      books: catalogo.books,
      clicks: readLocal('clicks'),
      clicksCount: readLocal('clicks').length,
    });
  };

  const carregarSupabase = async (sess) => {
    setCarregando(true);
    setErro('');
    try {
      const token = sess.access_token;
      // Confirma se este usuário é admin (quem não é, recebe lista vazia pelo RLS)
      const admins = await adminSelect('app_admins', token, `select=user_id&user_id=eq.${sess.user.id}`);
      if (!admins.length) {
        setErro('Você entrou, mas este e-mail ainda não é administrador. Peça para incluírem seu usuário na tabela app_admins do Supabase (passo a passo no LEIA-ME-VERCEL.txt).');
        setDados(null);
        return;
      }
      const [leads, quiz, orders, books, clicks, clicksCount] = await Promise.all([
        adminSelect('leads', token),
        adminSelect('quiz_responses', token),
        adminSelect('orders', token),
        adminSelect('books', token, 'select=*&order=id.asc'),
        adminSelect('clicks', token, 'select=*&order=created_at.desc&limit=50'),
        adminCount('clicks', token),
      ]);
      setDados({ leads, quiz, orders, books, clicks, clicksCount: clicksCount ?? clicks.length });
    } catch (e) {
      setErro('Não foi possível carregar os dados. Sua sessão pode ter expirado — saia e entre de novo.');
    } finally {
      setCarregando(false);
    }
  };

  useEffect(() => {
    if (modoLocal) carregarLocal();
    else if (session) carregarSupabase(session);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const entrar = async (e) => {
    e.preventDefault();
    setEntrando(true);
    setErro('');
    try {
      const sess = await signIn(email.trim(), senha);
      sessionStorage.setItem('appfacil_admin', JSON.stringify(sess));
      setSession(sess);
      await carregarSupabase(sess);
    } catch (err) {
      setErro(err.message);
    } finally {
      setEntrando(false);
    }
  };

  const sair = () => {
    sessionStorage.removeItem('appfacil_admin');
    setSession(null);
    setDados(null);
  };

  const mudarStatus = async (order, status) => {
    try {
      await adminPatch('orders', order.id, { status, updated_at: new Date().toISOString() }, session.access_token);
      setDados((d) => ({ ...d, orders: d.orders.map((o) => (o.id === order.id ? { ...o, status } : o)) }));
      setAviso('✅ Status atualizado.');
    } catch {
      setAviso('⚠️ Não consegui salvar. Tente de novo.');
    }
    setTimeout(() => setAviso(''), 4000);
  };

  const salvarLivro = async (book, patch) => {
    try {
      await adminPatch('books', book.id, { ...patch, updated_at: new Date().toISOString() }, session.access_token);
      setDados((d) => ({ ...d, books: d.books.map((b) => (b.id === book.id ? { ...b, ...patch } : b)) }));
      setAviso(`✅ Livro ${book.id} atualizado.`);
    } catch {
      setAviso('⚠️ Não consegui salvar o livro. Tente de novo.');
    }
    setTimeout(() => setAviso(''), 4000);
  };

  // ---------- telas ----------
  if (!modoLocal && !session) {
    return (
      <div className="page admin-page">
        <div className="quiz-box admin-login">
          <p className="badge">Área do autor</p>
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
          <p className="fineprint"><a href="/">← Voltar ao site</a></p>
        </div>
      </div>
    );
  }

  const totalVendas = dados?.orders.filter((o) => o.status === 'pago').reduce((s, o) => s + Number(o.amount || 0), 0) || 0;

  return (
    <div className="page admin-page">
      <header className="topbar">
        <div className="brand">📚 Painel <span>AppFácil</span></div>
        <nav>
          <a className="btn btn-ghost btn-small" href="/">Ver site</a>
          {!modoLocal && <button className="btn btn-ghost btn-small" onClick={sair}>Sair</button>}
        </nav>
      </header>

      <section className="section admin-section">
        {modoLocal && (
          <div className="notice">
            ⚠️ <strong>Modo local:</strong> o Supabase ainda não está conectado (faltam as variáveis
            VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY na Vercel). Aqui você vê só o que foi salvo
            <strong> neste navegador</strong>, apenas para leitura. Siga o LEIA-ME-VERCEL.txt para conectar de verdade.
          </div>
        )}
        {erro && <div className="notice notice-erro">{erro}</div>}
        {carregando && <p>Carregando dados...</p>}
        {aviso && <div className="toast">{aviso}</div>}

        {dados && (
          <>
            <div className="chips admin-tabs">
              {[['resumo', '📊 Resumo'], ['leads', `👥 Leads (${dados.leads.length})`], ['quiz', `🧭 Quiz (${dados.quiz.length})`],
                ['pedidos', `🛒 Pedidos (${dados.orders.length})`], ['livros', '📖 Livros']].map(([id, label]) => (
                <button key={id} className={aba === id ? 'chip active' : 'chip'} onClick={() => setAba(id)}>{label}</button>
              ))}
              {!modoLocal && <button className="chip" onClick={() => carregarSupabase(session)}>🔄 Atualizar</button>}
              {modoLocal && <button className="chip" onClick={carregarLocal}>🔄 Atualizar</button>}
            </div>

            {aba === 'resumo' && (
              <div className="grid grid-4">
                <div className="card stat-card"><strong>{dados.leads.length}</strong><span>leads captados</span></div>
                <div className="card stat-card"><strong>{dados.quiz.length}</strong><span>quiz respondidos</span></div>
                <div className="card stat-card"><strong>{dados.clicksCount}</strong><span>cliques registrados</span></div>
                <div className="card stat-card"><strong>{fmtBRL(totalVendas)}</strong><span>em pedidos pagos ({dados.orders.length} pedidos)</span></div>
              </div>
            )}

            {aba === 'leads' && (
              <>
                <button className="btn btn-ghost btn-small" onClick={() => downloadCSV('leads-appfacil.csv', dados.leads)}>⬇️ Exportar CSV</button>
                <Tabela cols={['Nome', 'E-mail', 'WhatsApp', 'Coleção', 'Data']}
                  linhas={dados.leads.map((l) => [l.name, l.email || '—', l.whatsapp || '—', l.collection || 'todas', dataFmt(l.created_at)])}
                  vazio="Nenhum lead ainda." />
              </>
            )}

            {aba === 'quiz' && (
              <Tabela cols={['Coleção recomendada', 'Trilha (volumes)', 'Respostas', 'Data']}
                linhas={dados.quiz.map((q) => [
                  q.recommended_collection || '—',
                  Array.isArray(q.trail) ? q.trail.join(', ') : '—',
                  Object.entries(q.answers || {}).filter(([k]) => !k.startsWith('colecao_') && k !== 'trilha_qtd').map(([k, v]) => `${k}: ${v}`).join(' | '),
                  dataFmt(q.created_at),
                ])}
                vazio="Ninguém respondeu o quiz ainda." />
            )}

            {aba === 'pedidos' && (
              <>
                <button className="btn btn-ghost btn-small" onClick={() => downloadCSV('pedidos-appfacil.csv', dados.orders)}>⬇️ Exportar CSV</button>
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Cliente</th><th>Contato</th><th>Oferta</th><th>Valor</th><th>Status</th><th>Data</th></tr></thead>
                    <tbody>
                      {dados.orders.map((o) => (
                        <tr key={o.id}>
                          <td>{o.customer_name}</td>
                          <td>{o.whatsapp || o.email || '—'}</td>
                          <td>{o.offer_id}{o.book_id ? ` (vol. ${o.book_id})` : ''}</td>
                          <td>{fmtBRL(o.amount)}</td>
                          <td>
                            {modoLocal ? o.status : (
                              <select value={o.status} onChange={(e) => mudarStatus(o, e.target.value)}>
                                {STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
                              </select>
                            )}
                          </td>
                          <td>{dataFmt(o.created_at)}</td>
                        </tr>
                      ))}
                      {dados.orders.length === 0 && <tr><td colSpan="6">Nenhum pedido ainda.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {aba === 'livros' && (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Vol.</th><th>Título</th><th>Preço (R$)</th><th>Link Amazon</th><th>Ativo</th><th></th></tr></thead>
                  <tbody>
                    {dados.books.map((b) => <LinhaLivro key={b.id} book={b} editavel={!modoLocal} onSalvar={salvarLivro} />)}
                  </tbody>
                </table>
                {modoLocal && <p className="fineprint">No modo local os livros são só leitura. Conecte o Supabase para editar preço, link da Amazon e ativar/desativar.</p>}
              </div>
            )}
          </>
        )}
      </section>
    </div>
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

function LinhaLivro({ book, editavel, onSalvar }) {
  const [price, setPrice] = useState(book.price);
  const [amazon, setAmazon] = useState(book.amazon_url || '');
  const [active, setActive] = useState(book.active !== false);
  return (
    <tr>
      <td>{book.id}</td>
      <td>{book.title}</td>
      <td><input className="mini-input" type="number" step="0.01" min="0" value={price} disabled={!editavel}
                 onChange={(e) => setPrice(e.target.value)} /></td>
      <td><input className="mini-input wide" value={amazon} disabled={!editavel} placeholder="https://amazon.com.br/..."
                 onChange={(e) => setAmazon(e.target.value)} /></td>
      <td><input type="checkbox" checked={active} disabled={!editavel} onChange={(e) => setActive(e.target.checked)} /></td>
      <td>{editavel && (
        <button className="btn btn-gold btn-small"
                onClick={() => onSalvar(book, { price: Number(price), amazon_url: amazon.trim(), active })}>
          Salvar
        </button>)}
      </td>
    </tr>
  );
}
