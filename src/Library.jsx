import { useEffect, useMemo, useRef, useState } from 'react';
import catalogo from './catalogo.json';
import { BookCover } from './BookCover.jsx';
import { normalize, recommendBooks, readingEstimate } from './discovery.js';
import {
  supabaseConfigured, sendMagicLink, getCustomerSession, saveCustomerSession, clearCustomerSession,
  fetchMyEmail, fetchMyEntitlements, consumeMagicLinkSession, ensureFreshCustomerSession, parseAuthCallback, fetchChapters, saveProgress, localProgress, fetchMyProgress, entitledBookIds, track,
  fetchReminderPrefs, saveReminderPrefs, enablePushReminders, disablePushReminders, pushSupported,
} from './lib.js';
import { normalizeWhatsapp } from './reminders.js';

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


// Lembrete de leitura: opt-in por canal, sem spam (escada 2/5/10 dias, silêncio 21h–8h).
function ReminderCard({ email, token }) {
  const [prefs,setPrefs]=useState(null);
  const [whats,setWhats]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{ fetchReminderPrefs(email,token).then((p)=>{ setPrefs(p||{enabled:true,push_consent:false,email_consent:false,whatsapp_consent:false}); setWhats(p?.whatsapp||''); }).catch(()=>setPrefs({enabled:true})); },[email]); // eslint-disable-line
  if(!prefs) return null;
  const salvar=async(next)=>{
    setBusy(true); setMsg('');
    try{
      const numero=next.whatsapp_consent?normalizeWhatsapp(whats):null;
      if(next.whatsapp_consent&&!numero) throw new Error('Digite um WhatsApp válido com DDD para ligar esse canal.');
      const row={...next,whatsapp:numero};
      if(row.push_consent&&!prefs.push_consent) await enablePushReminders(email,token);
      if(!row.push_consent&&prefs.push_consent) await disablePushReminders(email,token);
      await saveReminderPrefs(email,row,token);
      setPrefs(row); setMsg('✅ Preferências salvas. Você pode desligar quando quiser, aqui mesmo.');
    }catch(e){ setMsg('⚠️ '+e.message); }
    finally{ setBusy(false); }
  };
  const toggle=(key)=>(e)=>salvar({...prefs,[key]:e.target.checked});
  return (
    <section className="reminder-card" aria-label="Lembrete de leitura">
      <div>
        <h3>🔔 Quer um empurrãozinho para voltar a ler?</h3>
        <p>Se você parar no meio de um livro, a gente lembra com carinho onde parou — no máximo 3 vezes por livro, nunca de madrugada e só nos canais que você ligar. Sem spam.</p>
      </div>
      <label className="reminder-toggle"><input type="checkbox" checked={Boolean(prefs.push_consent)} disabled={busy} onChange={toggle('push_consent')} />
        <span><strong>Notificação no celular</strong><small>{pushSupported()?'Toque para permitir neste aparelho.':'Neste aparelho, instale o app primeiro (iPhone: Tela de Início).'}</small></span></label>
      <label className="reminder-toggle"><input type="checkbox" checked={Boolean(prefs.email_consent)} disabled={busy} onChange={toggle('email_consent')} />
        <span><strong>E-mail</strong><small>Para {email}, só quando fizer dias que você não lê.</small></span></label>
      <label className="reminder-toggle"><input type="checkbox" checked={Boolean(prefs.whatsapp_consent)} disabled={busy} onChange={toggle('whatsapp_consent')} />
        <span><strong>WhatsApp</strong><small>Só com seu número e sua autorização abaixo.</small></span></label>
      <div className="reminder-whats">
        <input type="tel" inputMode="tel" autoComplete="tel" value={whats} onChange={(e)=>setWhats(e.target.value)}
          placeholder="Seu WhatsApp com DDD — (81) 99999-9999" aria-label="Seu WhatsApp com DDD" />
        {prefs.whatsapp_consent&&<button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={()=>salvar(prefs)}>Salvar número</button>}
      </div>
      {msg&&<p className="notice" role="status">{msg}</p>}
    </section>
  );
}

export function Biblioteca() {
  const { session, setSession, email, setEmail } = useCustomer();
  const [input, setInput] = useState('');
  const [msg, setMsg] = useState('');
  const [entitlements, setEntitlements] = useState([]);
  const [progress, setProgress] = useState([]);
  const [erro, setErro] = useState('');
  const [buscaBib,setBuscaBib]=useState('');
  const [ordemBib,setOrdemBib]=useState('continuar');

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
  const continuar = [...meus].filter((b)=>(prog(b.id)?.percent||0)>0&&(prog(b.id)?.percent||0)<100)
    .sort((a,b)=>(prog(b.id)?.percent||0)-(prog(a.id)?.percent||0))[0] || meus[0];
  const meusFiltrados = useMemo(()=>{
    const termo=normalize(buscaBib);
    const lista=meus.filter((b)=>!termo||normalize(b.title+' '+b.collection_name+' volume '+b.id).includes(termo));
    if(ordemBib==='titulo')return [...lista].sort((a,b)=>a.title.localeCompare(b.title,'pt-BR'));
    if(ordemBib==='progresso')return [...lista].sort((a,b)=>(prog(b.id)?.percent||0)-(prog(a.id)?.percent||0));
    if(ordemBib==='colecao')return [...lista].sort((a,b)=>a.collection_name.localeCompare(b.collection_name,'pt-BR')||a.id-b.id);
    return lista;
  },[meus,buscaBib,ordemBib,progress]); // eslint-disable-line
  const faltam = recommendBooks(catalogo.books,meus.map((b)=>b.id),{limit:4,excludeIds:meus.map((b)=>b.id)});
  const paginasMeus = meus.reduce((a,b)=>a+Number(b.pages||0),0);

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
            <ReminderCard email={email} token={session?.access_token} />
            {meus.length === 0 ? (
              <div className="quiz-box">
                <h3>Nenhum livro liberado ainda</h3>
                <p className="section-sub">Se você já comprou, confira se entrou com o mesmo e-mail da compra. Se ainda não comprou, escolha no catálogo ou chame no WhatsApp.</p>
                <a className="btn btn-gold" href={waLink('Olá! Quero comprar um livro na AppFácil Livros e ler na Minha Biblioteca.')} target="_blank" rel="noreferrer">💬 Falar no WhatsApp</a>
              </div>
            ) : (
              <>
              <div className="library-dashboard">
                <article><strong>{meus.length}</strong><span>{meus.length===1?'livro liberado':'livros liberados'}</span></article>
                <article><strong>{paginasMeus.toLocaleString('pt-BR')}</strong><span>páginas na sua biblioteca</span></article>
                <article><strong>{progress.filter((x)=>(x.percent||0)>=100).length}</strong><span>leituras concluídas</span></article>
                {continuar&&<a className="library-continue" href={'/ler/'+continuar.id}>
                  <BookCover book={continuar} className="book3d-library-continue" alt="" />
                  <span><small>{prog(continuar.id)?'Continue de onde parou':'Comece por aqui'}</small><strong>{continuar.title}</strong>
                  <em>{prog(continuar.id)?(prog(continuar.id).percent||0)+'% lido · ':''}{readingEstimate(continuar.pages)}</em></span>
                  <b>Ler →</b></a>}
              </div>
              <div className="library-tools">
                <input type="search" value={buscaBib} onChange={(e)=>setBuscaBib(e.target.value)} placeholder="🔎 Buscar na minha biblioteca..." aria-label="Buscar na minha biblioteca" />
                <label>Ordenar <select value={ordemBib} onChange={(e)=>setOrdemBib(e.target.value)} aria-label="Ordenar minha biblioteca">
                  <option value="continuar">Ordem da série</option><option value="progresso">Mais avançados</option>
                  <option value="titulo">Título A–Z</option><option value="colecao">Coleção</option></select></label>
              </div>
              {meusFiltrados.length===0&&<p className="notice">Nenhum livro da sua biblioteca combina com essa busca.</p>}
              <div className="grid grid-books">
                {meusFiltrados.map((b) => (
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
              {faltam.length>0&&meus.length<catalogo.books.length&&<section className="library-next">
                <h3>Complete sua trilha</h3>
                <p className="section-sub">Livros que conversam com os que você já tem — com prévia gratuita antes de comprar.</p>
                <div className="grid grid-books">{faltam.map((b)=><article key={b.id} className="card book-card">
                  <a className="book-card-link" href={'/livro/'+b.id}><BookCover book={b} className="book3d-card" alt={'Capa de '+b.title} />
                  <div className="book-info"><span className="book-collection">{b.collection_name}</span><h3>{b.title}</h3>
                  <p className="book-meta">Vol. {b.id} · {b.pages} páginas</p><p className="book-price">R$ {Number(b.price).toFixed(2).replace('.',',')}</p>
                  <span className="honest-badge">👀 Prévia gratuita</span></div></a></article>)}</div>
              </section>}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}


// Paginação estilo Kindle: quebra cada capítulo em páginas de leitura
export function paginateChapters(chapters, charsPerPage=950){
  const pages=[];
  chapters.forEach((cap,ci)=>{
    const paras=String(cap.body||'').split(/\n+/).map(x=>x.trim()).filter(Boolean);
    let cur=[]; let len=0;
    const push=()=>{ if(cur.length){pages.push({chapter:ci,title:cap.title,paras:cur});cur=[];len=0;} };
    paras.forEach(par=>{
      if(len+par.length>charsPerPage && cur.length) push();
      // parágrafo muito longo: divide em frases
      if(par.length>charsPerPage){
        par.split(/(?<=[.!?])\s+/).forEach(f=>{ if(len+f.length>charsPerPage&&cur.length)push(); cur.push(f); len+=f.length; });
      } else { cur.push(par); len+=par.length; }
    });
    push();
    if(!pages.length||pages[pages.length-1].chapter!==ci) pages.push({chapter:ci,title:cap.title,paras:[]});
  });
  return pages;
}

export function Leitor({ bookId }) {
  const { session, email } = useCustomer();
  const book = catalogo.books.find((b) => b.id === Number(bookId));
  const [chapters, setChapters] = useState(null);
  const [page, setPage] = useState(0);
  const [dir, setDir] = useState(1);
  const [liberado, setLiberado] = useState(null);
  const [conteudoReal, setConteudoReal] = useState(false);
  const [toc, setToc] = useState(false);
  const [fonte,setFonte]=useState(()=>Number(localStorage.getItem('appfacil-reader-font')||100));
  const [tema,setTema]=useState(()=>localStorage.getItem('appfacil-reader-theme')||'claro');
  const [marks,setMarks]=useState(()=>{try{return JSON.parse(localStorage.getItem('appfacil-marks-'+bookId)||'[]')}catch{return[]}});
  const touchX=useRef(null);
  const mudarFonte=(v)=>{const next=Math.max(85,Math.min(130,v));setFonte(next);try{localStorage.setItem('appfacil-reader-font',String(next))}catch{}};
  const mudarTema=(v)=>{setTema(v);try{localStorage.setItem('appfacil-reader-theme',v)}catch{}};
  const pages=useMemo(()=>chapters?paginateChapters(chapters, Math.round(95000/fonte)):[] ,[chapters,fonte]);
  const total=pages.length; const pg=Math.max(0,Math.min(page,Math.max(0,total-1)));
  const atual=pages[pg]; const percent=total?Math.round(((pg+1)/total)*100):0;
  const minutosRestantes=Math.max(0,Math.round((total-pg-1)*1.6));
  const ir=(n)=>{const alvo=Math.max(0,Math.min(n,total-1)); setDir(alvo>=pg?1:-1); setPage(alvo);};
  const virar=(d)=>ir(pg+d);
  const alternarMarca=()=>{const next=marks.includes(pg)?marks.filter(x=>x!==pg):[...marks,pg].sort((a,b)=>a-b);setMarks(next);try{localStorage.setItem('appfacil-marks-'+bookId,JSON.stringify(next))}catch{}};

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
    track('book_read', { book_id: book.id, collection: book.collection });
  }, [email]); // eslint-disable-line

  // Retoma na página salva (progresso guardado como capítulo+página)
  useEffect(()=>{
    if(!book||!email||!total)return;
    try{const saved=JSON.parse(localStorage.getItem('appfacil-page-'+email+'-'+book.id)||'null');
      if(saved&&Number.isFinite(saved.page)) setPage(Math.min(saved.page,total-1));
      else {const p=localProgress(email,book.id); if(p){const first=pages.findIndex(x=>x.chapter===(p.chapter||0)); if(first>0)setPage(first);}}
    }catch{}
  },[total]); // eslint-disable-line

  useEffect(() => {
    if (book && email && total && liberado) {
      try{localStorage.setItem('appfacil-page-'+email+'-'+book.id,JSON.stringify({page:pg,percent,at:Date.now()}))}catch{}
      saveProgress(email, book.id, atual?.chapter||0, chapters.length, session?.access_token, { page: pg, totalPages: total, percent });
    }
  }, [pg]); // eslint-disable-line

  useEffect(()=>{
    const key=(e)=>{ if(e.key==='ArrowRight'||e.key===' ')virar(1); if(e.key==='ArrowLeft')virar(-1); if(e.key==='Escape')setToc(false); };
    window.addEventListener('keydown',key); return ()=>window.removeEventListener('keydown',key);
  },[pg,total]); // eslint-disable-line

  // Proteção honesta: dificulta cópia casual; screenshot do aparelho não é bloqueável na web.
  useEffect(()=>{
    const block=(e)=>{e.preventDefault();};
    const key=(e)=>{const k=String(e.key||'').toLowerCase(); if((e.ctrlKey||e.metaKey)&&['s','p','u','c','x'].includes(k))e.preventDefault(); if(k==='printscreen'){try{navigator.clipboard?.writeText('')}catch{}}};
    document.addEventListener('copy',block);document.addEventListener('cut',block);document.addEventListener('contextmenu',block);
    document.addEventListener('dragstart',block);document.addEventListener('selectstart',block);document.addEventListener('keydown',key);
    return ()=>{document.removeEventListener('copy',block);document.removeEventListener('cut',block);document.removeEventListener('contextmenu',block);document.removeEventListener('dragstart',block);document.removeEventListener('selectstart',block);document.removeEventListener('keydown',key);};
  },[]);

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
  if (chapters.length===0||!atual) return <div className="page"><section className="section"><div className="quiz-box"><h2>Conteúdo em preparação</h2><p className="section-sub">Seu acesso está liberado, mas os capítulos não carregaram agora. Recarregue ou chame no WhatsApp.</p></div></section></div>;

  const primeiraDoCapitulo = pg===0 || pages[pg-1]?.chapter!==atual.chapter;
  return (
    <div className={`page reader-page kindle reader-theme-${tema}`}>
      <header className="kindle-top">
        <a className="btn btn-ghost btn-small" href="/minha-biblioteca">← Biblioteca</a>
        <button type="button" className="kindle-tool" onClick={()=>setToc(!toc)} aria-expanded={toc}>☰ Sumário</button>
        <span className="kindle-loc">Vol. {book.id} · {conteudoReal?'livro completo':'demonstração'}</span>
        <div className="reader-tools" aria-label="Ajustes de leitura">
          <button type="button" onClick={()=>mudarFonte(fonte-10)} aria-label="Diminuir fonte">A−</button>
          <button type="button" onClick={()=>mudarFonte(fonte+10)} aria-label="Aumentar fonte">A+</button>
          <select value={tema} onChange={(e)=>mudarTema(e.target.value)} aria-label="Tema de leitura">
            <option value="claro">Claro</option><option value="sepia">Sépia</option><option value="escuro">Escuro</option>
          </select>
          <button type="button" onClick={alternarMarca} aria-pressed={marks.includes(pg)} title="Marcar página">{marks.includes(pg)?'🔖':'🏷️'}</button>
        </div>
      </header>

      {toc&&<aside className="kindle-toc" aria-label="Sumário do livro">
        <h3>{book.title}</h3>
        {chapters.map((c,i)=>{const first=pages.findIndex(x=>x.chapter===i);return(
          <button key={i} type="button" className={atual.chapter===i?'active':''} onClick={()=>{ir(first);setToc(false);}}>
            <span>{i+1}. {c.title}</span><em>pág. {first+1}</em></button>);})}
        {marks.length>0&&<><h4>🔖 Suas marcas</h4>{marks.map(m=><button key={m} type="button" onClick={()=>{ir(m);setToc(false);}}><span>Página {m+1}</span><em>{pages[m]?.title}</em></button>)}</>}
      </aside>}

      <main className="kindle-stage"
        onTouchStart={(e)=>{touchX.current=e.touches[0].clientX}}
        onTouchEnd={(e)=>{if(touchX.current==null)return;const dx=e.changedTouches[0].clientX-touchX.current;touchX.current=null;if(Math.abs(dx)>45)virar(dx<0?1:-1);}}>
        <button type="button" className="kindle-zone left" aria-label="Página anterior" onClick={()=>virar(-1)} />
        <article key={pg} className={`kindle-page flip-${dir>0?'next':'prev'}`} style={{fontSize:(fonte/100*1.08)+'rem'}}
          onCopy={(e)=>e.preventDefault()} onContextMenu={(e)=>e.preventDefault()}>
          <div className="watermark" aria-hidden="true">{Array.from({length:9}).map((_,i)=><span key={i}>{email}</span>)}</div>
          <p className="kindle-chapter">{book.collection_name} · {atual.title}</p>
          {pg===0&&<><BookCover book={book} className="reader-cover" loading="eager" alt={`Capa de ${book.title}`} />
            <h2 className="kindle-title">{book.title}</h2><p className="kindle-author">{catalogo.autor} · Volume {book.id}</p></>}
          {primeiraDoCapitulo&&pg!==0&&<h2 className="kindle-h">{atual.title}</h2>}
          {atual.paras.map((par,i)=><p key={i}>{par}</p>)}
          <footer className="kindle-foot"><span>{email}</span><span>{pg+1}</span></footer>
        </article>
        <button type="button" className="kindle-zone right" aria-label="Próxima página" onClick={()=>virar(1)} />
      </main>

      <footer className="kindle-bottom">
        <button type="button" className="btn btn-ghost" disabled={pg===0} onClick={()=>virar(-1)}>← Anterior</button>
        <div className="kindle-progress" aria-label={`Progresso ${percent}%`}>
          <input type="range" min="0" max={Math.max(0,total-1)} value={pg} onChange={(e)=>ir(Number(e.target.value))} aria-label="Ir para página" />
          <span>Página {pg+1} de {total} · {percent}%{minutosRestantes?` · faltam ~${minutosRestantes} min`:''}</span>
        </div>
        <button type="button" className="btn btn-gold" disabled={pg>=total-1} onClick={()=>virar(1)}>{pg>=total-1?'Fim ✓':'Folhear →'}</button>
      </footer>
      <p className="fineprint kindle-note">Leitura pessoal de {email}, dentro da sua biblioteca — sem download do PDF. Toque nas laterais ou arraste para folhear. A proteção dificulta cópia e compartilhamento; capturas de tela do aparelho não podem ser bloqueadas totalmente na web, por isso cada página leva sua marca.</p>
    </div>
  );
}
