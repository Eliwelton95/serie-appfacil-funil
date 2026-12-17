import { useEffect, useMemo, useState } from 'react';
import catalogo from './catalogo.json';
import { BookCover } from './BookCover.jsx';
import {
  supabaseConfigured, sendMagicLink, getCustomerSession, saveCustomerSession, clearCustomerSession,
  fetchMyEmail, fetchMyEntitlements, consumeMagicLinkSession, ensureFreshCustomerSession, parseAuthCallback, fetchChapters, saveProgress, localProgress, fetchMyProgress, entitledBookIds, track,
} from './lib.js';

const waLink = (t) => `https://wa.me/${catalogo.whatsapp}?text=${encodeURIComponent(t)}`;

// Capítulos de demonstração gerados dos metadados (conteúdo completo vem do banco, por capítulos)
export function demoChapters(book) {
  const tema = book.title;
  return [
    { title: 'Capa e apresentação', body: `${tema}\nVolume ${book.id} da Série AppFácil — Negócios Digitais na Prática.\nAutor: ${catalogo.autor} · ${book.pages} páginas · Coleção ${book.collection_name}.` },
    { title: 'Introdução', body: `${book.description}\n\nNeste livro você vai direto ao ponto: entender o problema, aplicar o passo a passo e conferir o resultado no seu negócio, sem enrolação.` },
    { title: 'Capítulo 1 — O ponto de partida', body: `Antes de aplicar qualquer técnica de "${tema}", faça o diagnóstico honesto do seu negócio hoje: onde você está, qual número quer melhorar e em quanto tempo. Anote. Quem não mede, não sabe se melhorou.` },
    { title: 'Capítulo 2 — O passo a passo', body: `Aplique uma etapa de cada vez, na ordem do livro. Para cada etapa: execute, registre o que fez e confira o resultado antes de avançar. Pequeno negócio ganha com constância, não com pressa.` },
    { title: 'Capítulo 3 — Erros que custam caro', body: `Os erros mais comuns são pular o básico, copiar concorrente sem adaptar e desistir na primeira semana. Revise este capítulo sempre que travar.` },
    { title: 'Checklist de aplicação', body: `☐ Diagnóstico feito e anotado\n☐ Primeira etapa aplicada\n☐ Resultado conferido\n☐ Ajuste feito\n☐ Próxima etapa agendada` },
    { title: 'Conclusão', body: `Você terminou a leitura de demonstração. O conteúdo completo deste livro é liberado capítulo a capítulo nesta área, após a confirmação do pagamento — sem precisar baixar arquivo nenhum.` },
  ];
}

function useCustomer() {
  const [session, setSession] = useState(() => getCustomerSession());
  const [email, setEmail] = useState(session?.email || '');
  // Retorno do link em formato código/token_hash/erro (hash já é lido acima)
  useEffect(() => {
    if (session?.access_token || !supabaseConfigured || !parseAuthCallback().isCallback) return;
    consumeMagicLinkSession()
      .then(async (sess) => {
        if (!sess?.access_token) return;
        const em = await fetchMyEmail(sess.access_token);
        const completa = { ...sess, email: em };
        saveCustomerSession(completa); setSession(completa); if (em) setEmail(em);
      })
      .catch(() => { /* mensagem de link expirado aparece ao pedir novo link */ });
  }, []); // eslint-disable-line
  useEffect(() => { ensureFreshCustomerSession(session).then(s=>{ if(s&&s!==session){setSession(s); if(s.email)setEmail(s.email);} if(!s&&session?.access_token){setSession(null);setEmail('');} }); }, []); // eslint-disable-line
  useEffect(() => {
    if (session?.access_token && !session.email && supabaseConfigured) {
      fetchMyEmail(session.access_token).then((em) => {
        if (em) { const s = { ...session, email: em }; saveCustomerSession(s); setSession(s); setEmail(em); }
      });
    }
  }, []); // eslint-disable-line
  return { session, setSession, email, setEmail };
}

export function Biblioteca() {
  const { session, setSession, email, setEmail } = useCustomer();
  const [input, setInput] = useState('');
  const [msg, setMsg] = useState('');
  const [entitlements, setEntitlements] = useState([]);
  const [progress, setProgress] = useState([]);
  const [erro, setErro] = useState('');

  const logado = Boolean(email);
  useEffect(() => {
    if (!logado) return;
    fetchMyEntitlements(email, session?.access_token).then(setEntitlements).catch((e) => setErro(e.message));
    fetchMyProgress(email, session?.access_token).then(setProgress);
  }, [logado, email]); // eslint-disable-line

  const ids = useMemo(() => {
    const s = entitledBookIds(entitlements, catalogo.books);
    if (!supabaseConfigured && logado) s.add(1); // demo local: Vol. 1 liberado para testar o leitor
    return s;
  }, [entitlements, logado]);
  const meus = catalogo.books.filter((b) => ids.has(b.id));
  const prog = (id) => progress.find((p) => p.book_id === id);

  const entrar = async (e) => {
    e.preventDefault();
    const em = input.trim().toLowerCase();
    if (!em.includes('@')) return setMsg('Digite um e-mail válido 🙂');
    if (supabaseConfigured) {
      try { await sendMagicLink(em); setMsg(`✅ Enviamos um link de acesso para ${em}. Abra seu e-mail e toque no link para entrar — sem senha.`); }
      catch (err) { setMsg('⚠️ ' + err.message); }
    } else {
      const s = { email: em, demo: true }; saveCustomerSession(s); setSession(s); setEmail(em);
      setMsg('Modo demonstração local: você entrou sem senha. O Volume 1 está liberado para testar o leitor.');
    }
  };
  const sair = () => { clearCustomerSession(); setSession(null); setEmail(''); setEntitlements([]); };

  return (
    <div className="page">
      <header className="topbar">
        <a className="brand" href="/"><img draggable={false} width="1000" height="272" loading="eager" decoding="async" src="/logo-appfacil-livros.png" alt="AppFácil Livros" /></a>
        <nav><a className="btn btn-ghost btn-small" href="/">Ver catálogo</a>
          {logado && <button className="btn btn-ghost btn-small" onClick={sair}>Sair</button>}</nav>
      </header>
      <section className="section">
        <p className="badge">Área do cliente</p>
        <h2>📚 Minha Biblioteca</h2>
        {!logado ? (
          <div className="quiz-box">
            <p className="section-sub">Entre com o e-mail usado na compra. Enviamos um link de acesso — sem senha e sem baixar arquivo: você lê aqui dentro, no celular ou computador.</p>
            <form onSubmit={entrar} className="form">
              <label>Seu e-mail
                <input type="email" value={input} onChange={(e) => setInput(e.target.value)} placeholder="voce@email.com" required />
              </label>
              <button className="btn btn-gold btn-big">Receber link de acesso</button>
            </form>
            {msg && <p className="notice">{msg}</p>}
            {!supabaseConfigured && <p className="fineprint">Modo demonstração: o Supabase ainda não foi conectado, então a entrada é local, só para testar.</p>}
          </div>
        ) : (
          <>
            <p className="section-sub">Olá, <strong>{email}</strong> — estes são os livros liberados para você. Toque em “Ler agora” e continue de onde parou.</p>
            {msg && <p className="notice">{msg}</p>}
            {erro && <p className="notice notice-erro">{erro}</p>}
            {meus.length === 0 ? (
              <div className="quiz-box">
                <h3>Nenhum livro liberado ainda</h3>
                <p className="section-sub">Se você já comprou, confira se entrou com o mesmo e-mail da compra. Se ainda não comprou, escolha no catálogo ou chame no WhatsApp.</p>
                <a className="btn btn-gold" href={waLink('Olá! Quero comprar um livro na AppFácil Livros e ler na Minha Biblioteca.')} target="_blank" rel="noreferrer">💬 Falar no WhatsApp</a>
              </div>
            ) : (
              <div className="grid grid-books">
                {meus.map((b) => (
                  <article key={b.id} className="card book-card">
                    <BookCover book={b} className="book3d-card" alt={`Capa de ${b.title}`} />
                    <div className="book-info">
                      <span className="book-collection">{b.collection_name}</span>
                      <h3>{b.title}</h3>
                      <p className="book-meta">Vol. {b.id} · {b.pages} páginas</p>
                      {prog(b.id) && <div className="quiz-progress"><div style={{ width: `${prog(b.id).percent || 0}%` }} /></div>}
                      <a className="btn btn-gold" href={`/ler/${b.id}`}>{prog(b.id) ? `Continuar lendo (${prog(b.id).percent || 0}%)` : '📖 Ler agora'}</a>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

export function Leitor({ bookId }) {
  const { session, email } = useCustomer();
  const book = catalogo.books.find((b) => b.id === Number(bookId));
  const [chapters, setChapters] = useState(null);
  const [idx, setIdx] = useState(0);
  const [liberado, setLiberado] = useState(null);
  const [conteudoReal, setConteudoReal] = useState(false);

  useEffect(() => {
    if (!book || !email) return;
    fetchMyEntitlements(email, session?.access_token).then((ents) => {
      const ids = entitledBookIds(ents, catalogo.books);
      if (!supabaseConfigured) ids.add(1);
      setLiberado(ids.has(book.id));
    }).catch(() => setLiberado(false));
    fetchChapters(book.id, session?.access_token).then((rows) => {
      setConteudoReal(Boolean(rows)); setChapters(rows ? rows.map((r) => ({ title: r.title, body: r.body })) : (!supabaseConfigured ? demoChapters(book) : []));
    });
    const p = localProgress(email, book.id);
    if (p) setIdx(p.chapter || 0);
    track('book_read', { book_id: book.id, collection: book.collection });
  }, [email]); // eslint-disable-line

  useEffect(() => {
    if (book && email && chapters && liberado) saveProgress(email, book.id, idx, chapters.length, session?.access_token);
  }, [idx]); // eslint-disable-line

  if (!book) return <div className="page"><section className="section"><h2>Livro não encontrado</h2><p className="section-sub"><a href="/minha-biblioteca">← Voltar à Minha Biblioteca</a></p></section></div>;
  if (!email) return (
    <div className="page"><section className="section"><div className="quiz-box">
      <h2>🔐 Entre para ler</h2><p className="section-sub">A leitura é pessoal e fica dentro da sua biblioteca.</p>
      <a className="btn btn-gold btn-big" href="/minha-biblioteca">Entrar na Minha Biblioteca</a>
    </div></section></div>
  );
  if (liberado === false) return (
    <div className="page"><section className="section"><div className="quiz-box">
      <h2>Este livro ainda não está liberado para {email}</h2>
      <p className="section-sub">Confira o e-mail da compra ou fale com a gente para liberar seu acesso.</p>
      <a className="btn btn-gold" href={waLink(`Olá! Comprei o livro "${book.title}" e quero liberar meu acesso na Minha Biblioteca. Meu e-mail: ${email}`)} target="_blank" rel="noreferrer">💬 Pedir liberação no WhatsApp</a>
    </div></section></div>
  );
  if (liberado === null || !chapters) return <div className="page"><section className="section"><p className="section-sub">Abrindo seu livro...</p></section></div>;

  if (chapters.length===0) return <div className="page"><section className="section"><div className="quiz-box"><h2>Conteúdo em preparação</h2><p className="section-sub">Seu acesso está liberado, mas os capítulos não carregaram agora. Recarregue ou chame no WhatsApp.</p></div></section></div>;
  const idxSeguro=Math.max(0,Math.min(idx,chapters.length-1)); const cap = chapters[idxSeguro];
  const bloquear = (e) => e.preventDefault();
  return (
    <div className="page reader-page">
      <header className="topbar">
        <a className="btn btn-ghost btn-small" href="/minha-biblioteca">← Minha Biblioteca</a>
        <span className="book-meta">Vol. {book.id} · {idxSeguro + 1}/{chapters.length}{conteudoReal ? " · livro completo" : " · demonstração"}</span>
      </header>
      <div className="quiz-progress"><div style={{ width: `${((idxSeguro + 1) / chapters.length) * 100}%` }} /></div>
      <article className="reader" onCopy={bloquear} onCut={bloquear} onContextMenu={bloquear} onDragStart={bloquear} onSelect={bloquear}>
        <div className="watermark" aria-hidden="true">{Array.from({ length: 12 }).map((_, i) => <span key={i}>{email}</span>)}</div>
        <p className="badge">{book.collection_name}</p>
        <h2>{cap.title}</h2>
        {idxSeguro === 0 && <BookCover book={book} className="reader-cover" loading="eager" alt={`Capa de ${book.title}`} />}
        {String(cap.body).split('\n').filter(Boolean).map((p, i) => <p key={i}>{p}</p>)}
        <p className="fineprint">Leitura pessoal de {email}. Este conteúdo é protegido e não deve ser copiado ou compartilhado.</p>
      </article>
      <nav className="reader-nav">
        <button className="btn btn-ghost" disabled={idxSeguro === 0} onClick={() => {setIdx(idxSeguro - 1);window.scrollTo({top:0});}}>← Anterior</button>
        <select value={idxSeguro} onChange={(e) => {setIdx(Number(e.target.value));window.scrollTo({top:0});}} aria-label="Capítulos">
          {chapters.map((c, i) => <option key={i} value={i}>{i + 1}. {c.title}</option>)}
        </select>
        <button className="btn btn-gold" disabled={idxSeguro >= chapters.length - 1} onClick={() => {setIdx(idxSeguro + 1);window.scrollTo({top:0});}}>Próximo →</button>
      </nav>
    </div>
  );
}
