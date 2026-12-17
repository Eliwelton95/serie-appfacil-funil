import { useEffect, useMemo, useRef, useState } from 'react';
import catalogo from './catalogo.json';
import Admin from './Admin.jsx';
import { Biblioteca, Leitor } from './Library.jsx';
import { fmtBRL, uuid, insertRow, track, fetchCatalogFromSupabase, supabaseConfigured, coverSrc, coverFallback, PIX_KEY, pixPayload, paymentLinkFor, getCustomerSession, fetchMyEmail, fetchMyEntitlements, entitledBookIds } from './lib.js';

const WHATSAPP = catalogo.whatsapp; // 5581982680294 (número comercial AppFácil)
const waLink = (text) => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(text)}`;

const QUIZ = [
  {
    id: 'desafio',
    pergunta: 'Qual é o seu maior desafio hoje?',
    opcoes: [
      { texto: 'Atrair clientes e vender mais', colecao: 'vendas' },
      { texto: 'Organizar o dinheiro e sobrar lucro', colecao: 'gestao' },
      { texto: 'Usar tecnologia e IA a meu favor', colecao: 'tecnologia' },
      { texto: 'Ter foco, marca forte e crescer', colecao: 'desenvolvimento' },
    ],
  },
  {
    id: 'momento',
    pergunta: 'Como está o seu negócio agora?',
    opcoes: [
      { texto: 'Estou começando do zero', colecao: 'desenvolvimento' },
      { texto: 'Já vendo, mas quero vender muito mais', colecao: 'vendas' },
      { texto: 'Vendo bem, mas no fim sobra pouco', colecao: 'gestao' },
      { texto: 'Quero vender online e automatizar', colecao: 'tecnologia' },
    ],
  },
  {
    id: 'aprender',
    pergunta: 'O que você quer aprender primeiro?',
    opcoes: [
      { texto: 'Anúncios, Instagram e vendas no WhatsApp', colecao: 'vendas' },
      { texto: 'Preço certo, lucro e controle financeiro', colecao: 'gestao' },
      { texto: 'ChatGPT, automação e loja virtual', colecao: 'tecnologia' },
      { texto: 'Produtividade, negociação e escala', colecao: 'desenvolvimento' },
    ],
  },
  {
    id: 'tempo',
    pergunta: 'Quanto tempo você tem por dia para ler e aplicar?',
    opcoes: [
      { texto: 'Uns 15 minutos', trilha: 3 },
      { texto: 'Uns 30 minutos', trilha: 5 },
      { texto: '1 hora ou mais', trilha: 10 },
    ],
  },
];

export default function App() {
  const path = window.location.pathname;
  if (path === '/admin' || window.location.hash === '#/admin') return <Admin />;
  if (path === '/minha-biblioteca') return <Biblioteca />;
  const ler = path.match(/^\/ler\/(\d+)\/?$/);
  if (ler) return <Leitor bookId={ler[1]} />;
  const livro = path.match(/^\/livro\/(\d+)\/?$/);
  if (livro) return <BookPage bookId={Number(livro[1])} />;
  return <Funil />;
}

function Funil() {
  const [books, setBooks] = useState(catalogo.books);
  const [offers, setOffers] = useState(catalogo.offers);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('todas');
  const [pedido, setPedido] = useState(null); // { offer, book? }
  const [aviso, setAviso] = useState('');
  const [interesse, setInteresse] = useState(''); // coleção pré-selecionada no formulário
  const catalogoRef = useRef(null);
  const ofertasRef = useRef(null);
  const quizRef = useRef(null);
  const leadRef = useRef(null);

  // Se o Supabase estiver configurado, usa livros/ofertas de lá (preços editáveis no /admin).
  useEffect(() => {
    fetchCatalogFromSupabase().then((data) => {
      if (data) {
        setBooks(data.books.filter((b) => b.active !== false));
        setOffers(data.offers.filter((o) => o.active !== false));
      }
    });
  }, []);

  const offerById = (id) => offers.find((o) => o.id === id) || catalogo.offers.find((o) => o.id === id);
  const colecaoInfo = (id) => catalogo.collections.find((c) => c.id === id);
  const livrosDaColecao = (id) => books.filter((b) => b.collection === id);

  const livrosFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return books.filter((b) => {
      if (filtro !== 'todas' && b.collection !== filtro) return false;
      if (!termo) return true;
      return (b.title + ' ' + b.description + ' ' + b.collection_name).toLowerCase().includes(termo);
    });
  }, [books, busca, filtro]);

  const mostrarAviso = (texto) => {
    setAviso(texto);
    setTimeout(() => setAviso(''), 6000);
  };

  const irPara = (ref) => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const abrirPedido = (offer, book = null) => {
    track('offer_click', { offer_id: offer.id, book_id: book?.id ?? null, collection: offer.collection });
    setPedido({ offer, book });
  };

  const fanBooks = [books[0], books[6], books[11], books[17], books[23], books[3], books[28]].filter(Boolean);
  const bundle = offerById('catalogo-completo');
  const avulso = offerById('avulso');

  return (
    <div className="page">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Série AppFácil — início"><img src="/logo-appfacil.jpg" alt="Série AppFácil" /></a>
        <nav>
          <button onClick={() => irPara(catalogoRef)}>Livros</button>
          <button onClick={() => irPara(ofertasRef)}>Ofertas</button>
          <button onClick={() => irPara(quizRef)}>Quiz</button>
          <a className="btn btn-ghost btn-small" href="/minha-biblioteca">📚 Minha Biblioteca</a>
          <a className="btn btn-gold btn-small" href={waLink('Olá! Quero saber mais sobre os livros da Série AppFácil.')} target="_blank" rel="noreferrer"
             onClick={() => track('whatsapp_click', { source: 'topo' })}>WhatsApp</a>
        </nav>
      </header>

      {/* ---------- HERO ---------- */}
      <section className="hero">
        <div className="hero-glow" />
        <p className="badge">Negócios Digitais na Prática</p>
        <div className="hero-30">31</div>
        <h1>livros práticos para o seu negócio <span className="gold">vender mais, lucrar mais</span> e crescer</h1>
        <p className="hero-sub">
          Quatro coleções diretas ao ponto — vendas, gestão, tecnologia e crescimento —
          escritas para quem tem pequeno negócio e pouco tempo. Sem enrolação: leia, aplique, veja resultado.
        </p>
        <div className="hero-ctas">
          <button className="btn btn-gold btn-big" onClick={() => irPara(ofertasRef)}>
            Quero o catálogo completo — {fmtBRL(bundle.price)}
          </button>
          <button className="btn btn-ghost btn-big" onClick={() => irPara(quizRef)}>Não sei por onde começar →</button>
        </div>
        <div className="hero-stats">
          <div><strong>31</strong><span>livros</span></div>
          <div><strong>4</strong><span>coleções</span></div>
          <div><strong>{fmtBRL(avulso.price)}</strong><span>livro avulso</span></div>
          <div><strong>{fmtBRL(bundle.price)}</strong><span>catálogo todo</span></div>
        </div>
        <div className="fan" aria-hidden="true">
          {fanBooks.map((b, i) => (
            <img key={b.id} src={coverSrc(b)} alt="" className="fan-cover"
                 style={{ transform: `rotate(${(i - 3) * 7}deg) translateY(${Math.abs(i - 3) * 10}px)`, zIndex: 10 - Math.abs(i - 3) }}  onError={coverFallback} />
          ))}
        </div>
      </section>

      {/* ---------- COLEÇÕES ---------- */}
      <section className="section">
        <h2>As 4 coleções</h2>
        <p className="section-sub">Cada coleção resolve um lado do seu negócio. Comece pela que mais dói hoje.</p>
        <div className="grid grid-4">
          {catalogo.collections.map((c) => {
            const oferta = offerById('colecao-' + c.id);
            const qtd = livrosDaColecao(c.id).length;
            return (
              <article key={c.id} className="card collection-card">
                <div className="collection-icon">{c.icone}</div>
                <h3>{c.nome}</h3>
                <p>{c.desc}</p>
                <p className="collection-meta">{qtd} livros{oferta ? <> · coleção por <strong className="gold">{fmtBRL(oferta.price)}</strong></> : null}</p>
                <button className="btn btn-ghost" onClick={() => { setFiltro(c.id); irPara(catalogoRef); track('collection_click', { collection: c.id }); }}>
                  Ver os livros
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {/* ---------- CATÁLOGO ---------- */}
      <section className="section" ref={catalogoRef}>
        <h2>Catálogo completo</h2>
        <p className="section-sub">Busque pelo assunto ou filtre por coleção. Toque num livro para ver os detalhes.</p>
        <div className="catalog-tools">
          <input className="search" type="search" placeholder="🔎 Buscar: WhatsApp, lucro, Instagram, IA..."
                 value={busca} onChange={(e) => setBusca(e.target.value)} />
          <div className="chips">
            <button className={filtro === 'todas' ? 'chip active' : 'chip'} onClick={() => setFiltro('todas')}>Todas (31)</button>
            {catalogo.collections.map((c) => (
              <button key={c.id} className={filtro === c.id ? 'chip active' : 'chip'} onClick={() => setFiltro(c.id)}>
                {c.icone} {c.nome} ({livrosDaColecao(c.id).length})
              </button>
            ))}
          </div>
        </div>
        {livrosFiltrados.length === 0 && <p className="empty">Nenhum livro encontrado com esse termo. Tente outra palavra 🙂</p>}
        <div className="grid grid-books">
          {livrosFiltrados.map((b) => (
            <article key={b.id} className="card book-card">
              <a className="book-card-link" href={`/livro/${b.id}`} onClick={() => track('book_view', { book_id: b.id, collection: b.collection })}>
                <img src={coverSrc(b)} alt={`Capa do livro ${b.title}`} loading="lazy" onError={coverFallback} />
                <div className="book-info">
                  <span className="book-collection">{colecaoInfo(b.collection)?.icone} {b.collection_name}</span>
                  <h3>{b.title}</h3>
                  <p className="book-meta">Vol. {b.id} · {b.pages} páginas</p>
                  <p className="book-price">{fmtBRL(b.price)}</p>
                  <span className="btn btn-gold btn-small">Ver sinopse e comprar</span>
                </div>
              </a>
            </article>
          ))}
        </div>
      </section>

      {/* ---------- OFERTAS ---------- */}
      <section className="section" ref={ofertasRef}>
        <h2>Escolha como começar</h2>
        <p className="section-sub">Um livro, uma coleção inteira ou o catálogo completo com o maior desconto.</p>

        <div className="bundle-card">
          <div className="bundle-badge">MAIS VANTAJOSO</div>
          <h3>🏆 Catálogo completo — os 31 livros</h3>
          <p>Todas as 4 coleções: vendas, gestão, tecnologia e crescimento. A biblioteca completa do pequeno negócio.</p>
          <p className="price-line">
            <s>{fmtBRL(bundle.compare_at)}</s> <strong className="price-big">{fmtBRL(bundle.price)}</strong>
          </p>
          <p className="economia">Você economiza {fmtBRL(bundle.compare_at - bundle.price)} — sai por {fmtBRL(bundle.price / 31)} por livro.</p>
          <button className="btn btn-gold btn-big" onClick={() => abrirPedido(bundle)}>Quero os 31 livros</button>
        </div>

        <div className="grid grid-4">
          {catalogo.collections.map((c) => {
            const oferta = offerById('colecao-' + c.id);
            if (!oferta) return null;
            const qtd = livrosDaColecao(c.id).length;
            return (
              <article key={c.id} className="card offer-card">
                <div className="collection-icon">{c.icone}</div>
                <h3>{c.nome}</h3>
                <p>{qtd} livros da coleção</p>
                <p className="price-line"><s>{fmtBRL(oferta.compare_at)}</s> <strong className="gold">{fmtBRL(oferta.price)}</strong></p>
                <p className="economia">{fmtBRL(oferta.price / qtd)} por livro</p>
                <button className="btn btn-gold" onClick={() => abrirPedido(oferta)}>Quero esta coleção</button>
              </article>
            );
          })}
        </div>

        <div className="card avulso-card">
          <div>
            <h3>📖 Prefere começar com um só?</h3>
            <p>Qualquer livro avulso por <strong className="gold">{fmtBRL(avulso.price)}</strong>. Escolha no catálogo acima e toque em “Quero este livro”.</p>
          </div>
          <button className="btn btn-ghost" onClick={() => irPara(catalogoRef)}>Escolher meu livro</button>
        </div>
        <p className="fineprint">Pagamento por Pix, cartão ou WhatsApp e leitura liberada aqui no site, na sua Minha Biblioteca — sem baixar arquivo. Preços em reais.</p>
      </section>

      {/* ---------- QUIZ ---------- */}
      <section className="section" ref={quizRef}>
        <Quiz books={books} offerById={offerById} colecaoInfo={colecaoInfo}
              onQueroColecao={(oferta) => abrirPedido(oferta)}
              onReceber={(colecao) => { setInteresse(colecao); irPara(leadRef); }}
              coverSrc={coverSrc} />
      </section>

      {/* ---------- LEAD ---------- */}
      <section className="section" ref={leadRef}>
        <LeadForm interesse={interesse} setInteresse={setInteresse} mostrarAviso={mostrarAviso} />
      </section>

      <footer className="footer">
        <img className="footer-logo" src="/logo-appfacil.jpg" alt="Série AppFácil" /><p><strong>Negócios Digitais na Prática</strong></p>
        <p>Autor: {catalogo.autor} · WhatsApp comercial: {catalogo.whatsapp_display}</p>
        <p className="fineprint">Livros digitais com leitura na Minha Biblioteca. Pagamento pelo Mercado Pago (Pix/cartão) ou combinado pelo WhatsApp. <a href="/admin">Área do autor</a></p>
      </footer>

      <a className="whats-float" href={waLink('Olá! Vim pelo site da Série AppFácil e quero saber mais sobre os livros.')}
         target="_blank" rel="noreferrer" aria-label="Falar no WhatsApp"
         onClick={() => track('whatsapp_click', { source: 'flutuante' })}>💬</a>

      {aviso && <div className="toast">{aviso}</div>}

      {pedido && (
        <OrderModal pedido={pedido} onClose={() => setPedido(null)} mostrarAviso={mostrarAviso} />
      )}
    </div>
  );
}

// ---------------- Página individual do livro (/livro/:id) ----------------
function BookPage({ bookId }) {
  const [books, setBooks] = useState(catalogo.books);
  const [offers, setOffers] = useState(catalogo.offers);
  const [pedido, setPedido] = useState(null);
  const [aviso, setAviso] = useState('');
  const [liberado, setLiberado] = useState(false);

  useEffect(() => {
    fetchCatalogFromSupabase().then((data) => {
      if (data) {
        // Mantém sinopse/aprendizados do catálogo embutido se o banco não tiver esses campos.
        const local = Object.fromEntries(catalogo.books.map((b) => [b.id, b]));
        setBooks(data.books.filter((b) => b.active !== false).map((b) => ({ ...local[b.id], ...b, synopsis: b.synopsis || local[b.id]?.synopsis, learn: b.learn || local[b.id]?.learn, audience: b.audience || local[b.id]?.audience })));
        setOffers(data.offers.filter((o) => o.active !== false));
      }
    });
  }, []);

  const book = books.find((b) => b.id === bookId) || catalogo.books.find((b) => b.id === bookId);
  const avulso = offers.find((o) => o.id === 'avulso') || catalogo.offers.find((o) => o.id === 'avulso');
  const colecao = catalogo.collections.find((c) => c.id === book?.collection);
  const relacionados = books.filter((b) => b.collection === book?.collection && b.id !== bookId).slice(0, 4);

  useEffect(() => { if (book) { document.title = `${book.title} — Série AppFácil`; track('book_view', { book_id: book.id, collection: book.collection, source: 'pagina-livro' }); } }, [bookId]); // eslint-disable-line
  useEffect(() => {
    (async () => {
      try {
        const sess = getCustomerSession();
        if (!sess?.access_token) return;
        const email = sess.email || (await fetchMyEmail(sess.access_token));
        if (!email) return;
        const ents = await fetchMyEntitlements(email, sess.access_token);
        setLiberado(entitledBookIds(ents, catalogo.books).has(bookId));
      } catch { /* sem sessão: mostra comprar */ }
    })();
  }, [bookId]);

  const mostrarAviso = (t) => { setAviso(t); setTimeout(() => setAviso(''), 6000); };
  if (!book) return (
    <div className="page"><section className="section"><div className="quiz-box">
      <h2>Livro não encontrado</h2><p className="section-sub">Esse volume não existe no catálogo.</p>
      <a className="btn btn-gold" href="/">← Voltar ao catálogo</a>
    </div></section></div>
  );

  const comprar = () => {
    track('offer_click', { offer_id: avulso.id, book_id: book.id, collection: book.collection, source: 'pagina-livro' });
    setPedido({ offer: { ...avulso, price: Number(book.price || avulso.price) }, book });
  };

  return (
    <div className="page book-page">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Série AppFácil — início"><img src="/logo-appfacil.jpg" alt="Série AppFácil" /></a>
        <nav>
          <a className="btn btn-ghost btn-small" href="/">← Catálogo</a>
          <a className="btn btn-ghost btn-small" href="/minha-biblioteca">📚 Minha Biblioteca</a>
          <a className="btn btn-gold btn-small" href={waLink('Olá! Quero saber mais sobre os livros da Série AppFácil.')} target="_blank" rel="noreferrer">WhatsApp</a>
        </nav>
      </header>

      <p className="book-breadcrumb"><a href="/">Início</a> › <a href="/#catalogo">{book.collection_name}</a> › Volume {book.id}</p>

      <section className="book-hero">
        <div className="book-cover-wrap">
          <img className="book-cover-big" src={coverSrc(book)} alt={`Capa do livro ${book.title}`} onError={coverFallback} />
        </div>
        <div className="book-hero-info">
          <span className="book-collection">{colecao?.icone} {book.collection_name}</span>
          <h1>{book.title}</h1>
          <p className="book-meta">Volume {book.id} da Série AppFácil · {book.pages} páginas · leitura na Minha Biblioteca</p>
          <p className="book-synopsis-lead">{book.description}</p>
          <div className="book-buy-box">
            <div><span className="book-price-label">Livro avulso</span><strong className="price-big">{fmtBRL(book.price)}</strong>
            <span className="book-pay-note">Pix ou cartão pelo Mercado Pago</span></div>
            {liberado ? (
              <a className="btn btn-gold btn-big" href={`/ler/${book.id}`}>📖 Ler agora na biblioteca</a>
            ) : (
              <button className="btn btn-gold btn-big" onClick={comprar}>🛒 Comprar agora — {fmtBRL(book.price)}</button>
            )}
            <a className="btn btn-ghost" href={waLink(`Olá! Quero saber mais sobre o livro "${book.title}" (Vol. ${book.id}) da Série AppFácil.`)}
               target="_blank" rel="noreferrer" onClick={() => track('whatsapp_click', { book_id: book.id, collection: book.collection, source: 'pagina-livro' })}>
              Tirar dúvida no WhatsApp
            </a>
            <p className="fineprint">Após a confirmação do pagamento, a leitura é liberada na sua Minha Biblioteca — sem baixar arquivo.</p>
          </div>
        </div>
      </section>

      <section className="book-sections">
        <article className="card book-section">
          <h2>📖 Sinopse</h2>
          <p>{book.synopsis || book.description}</p>
        </article>
        <article className="card book-section">
          <h2>🎯 O que você vai aprender</h2>
          <ul className="learn-list">
            {(book.learn || []).map((item) => <li key={item}>✅ {item}</li>)}
          </ul>
        </article>
        <article className="card book-section">
          <h2>👤 Para quem é</h2>
          <p>{book.audience}</p>
          <p className="book-meta">{book.pages} páginas · Coleção {book.collection_name} · Autor: {catalogo.autor}</p>
          {liberado
            ? <a className="btn btn-gold btn-big" href={`/ler/${book.id}`}>📖 Continuar lendo</a>
            : <button className="btn btn-gold btn-big" onClick={comprar}>🛒 Comprar agora — {fmtBRL(book.price)}</button>}
        </article>
      </section>

      {relacionados.length > 0 && (
        <section className="section">
          <h2>Da mesma coleção</h2>
          <p className="section-sub">Continue a trilha de {book.collection_name}.</p>
          <div className="grid grid-books">
            {relacionados.map((b) => (
              <article key={b.id} className="card book-card">
                <a className="book-card-link" href={`/livro/${b.id}`}>
                  <img src={coverSrc(b)} alt={`Capa do livro ${b.title}`} loading="lazy" onError={coverFallback} />
                  <div className="book-info">
                    <span className="book-collection">{colecao?.icone} {b.collection_name}</span>
                    <h3>{b.title}</h3>
                    <p className="book-meta">Vol. {b.id} · {b.pages} páginas</p>
                    <p className="book-price">{fmtBRL(b.price)}</p>
                    <span className="btn btn-gold btn-small">Ver sinopse e comprar</span>
                  </div>
                </a>
              </article>
            ))}
          </div>
        </section>
      )}

      <p style={{ textAlign: 'center', marginTop: 34 }}><a className="btn btn-ghost" href="/">← Voltar ao catálogo completo</a></p>
      <footer className="footer">
        <img className="footer-logo" src="/logo-appfacil.jpg" alt="Série AppFácil" />
        <p><strong>Negócios Digitais na Prática</strong> · Autor: {catalogo.autor}</p>
        <p className="fineprint">Pagamento pelo Mercado Pago (Pix/cartão) e leitura na Minha Biblioteca.</p>
      </footer>
      <a className="whats-float" href={waLink(`Olá! Quero o livro "${book.title}" (Vol. ${book.id}).`)} target="_blank" rel="noreferrer" aria-label="Falar no WhatsApp">💬</a>
      {aviso && <div className="toast">{aviso}</div>}
      {pedido && <OrderModal pedido={pedido} onClose={() => setPedido(null)} mostrarAviso={mostrarAviso} />}
    </div>
  );
}

// ---------------- Checkout: Pix, cartão (link) ou WhatsApp ----------------
function OrderModal({ pedido, onClose, mostrarAviso }) {
  const { offer, book } = pedido;
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [whats, setWhats] = useState('');
  const [metodo, setMetodo] = useState(PIX_KEY ? 'pix' : 'whatsapp');
  const [enviando, setEnviando] = useState(false);
  const [feito, setFeito] = useState(null);
  const [copiado, setCopiado] = useState(false);
  const titulo = book ? `"${book.title}" (Vol. ${book.id})` : offer.title;
  const linkCartao = paymentLinkFor(offer);
  const pix = feito ? pixPayload(offer.price, 'PED' + feito.codigo) : '';

  const enviar = async (e) => {
    e.preventDefault();
    if (nome.trim().length < 2) return mostrarAviso('Escreva seu nome para continuar 🙂');
    if (!email.includes('@')) return mostrarAviso('Informe o e-mail que vai receber o acesso à Minha Biblioteca 🙂');
    setEnviando(true);
    const id = uuid();
    const onde = await insertRow('orders', {
      id, customer_name: nome.trim(), email: email.trim().toLowerCase(),
      whatsapp: whats.trim() || null, offer_id: offer.id, book_id: book?.id ?? null,
      amount: Number(offer.price), status: 'novo',
      notes: `${book ? 'Livro: ' + book.title + ' · ' : ''}Pagamento: ${metodo}`,
    });
    track('order_created', { offer_id: offer.id, book_id: book?.id ?? null, collection: offer.collection, source: metodo });
    setEnviando(false);
    setFeito({ codigo: id.slice(0, 8).toUpperCase(), onde });
  };
  const copiarPix = async () => {
    try { await navigator.clipboard.writeText(pix); setCopiado(true); mostrarAviso('✅ Pix copia e cola copiado!'); }
    catch { mostrarAviso('Selecione o código Pix e copie manualmente 🙂'); }
  };
  const mensagemWhats = feito
    ? `Olá! Sou ${nome.trim()}. Quero ${titulo} por ${fmtBRL(offer.price)}. Pedido ${feito.codigo}, e-mail de acesso: ${email.trim()}. ${metodo === 'pix' ? 'Vou pagar no Pix e envio o comprovante.' : 'Como faço o pagamento?'}`
    : '';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal checkout" role="dialog" aria-modal="true" aria-label="Checkout" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Fechar">✕</button>
        {!feito ? (
          <>
            <p className="badge">Checkout seguro</p>
            <h3>{titulo}</h3>
            <p className="checkout-total"><span>Total</span><strong>{fmtBRL(offer.price)}</strong></p>
            <p className="section-sub">Leitura liberada na Minha Biblioteca após a confirmação do pagamento — sem baixar arquivo.</p>
            <div className="pay-methods" role="radiogroup" aria-label="Forma de pagamento">
              <button type="button" className={metodo === 'pix' ? 'pay-method active' : 'pay-method'} onClick={() => setMetodo('pix')}>
                <strong>⚡ Pix</strong><span>{PIX_KEY ? 'Copia e cola na hora' : 'Receber pelo WhatsApp'}</span>
              </button>
              <button type="button" className={metodo === 'cartao' ? 'pay-method active' : 'pay-method'} onClick={() => setMetodo('cartao')}>
                <strong>💳 Cartão</strong><span>{linkCartao ? 'Pagar no provedor' : 'Link a configurar'}</span>
              </button>
              <button type="button" className={metodo === 'whatsapp' ? 'pay-method active' : 'pay-method'} onClick={() => setMetodo('whatsapp')}>
                <strong>💬 WhatsApp</strong><span>Falar com a gente</span>
              </button>
            </div>
            <form onSubmit={enviar} className="form">
              <label>Seu nome *<input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Maria Silva" required autoComplete="name" /></label>
              <label>E-mail de acesso *<input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" type="email" required autoComplete="email" /></label>
              <label>Seu WhatsApp<input value={whats} onChange={(e) => setWhats(e.target.value)} placeholder="(81) 99999-9999" inputMode="tel" autoComplete="tel" /></label>
              <button className="btn btn-gold btn-big" disabled={enviando}>
                {enviando ? 'Registrando pedido...' : metodo === 'pix' ? 'Gerar Pix e registrar pedido' : metodo === 'cartao' ? 'Registrar e ir para o cartão' : 'Registrar pedido'}
              </button>
              <p className="fineprint">🔒 Não pedimos número de cartão aqui. Cartão e Pix são pagos com segurança pelo Mercado Pago.</p>
            </form>
          </>
        ) : (
          <div className="success">
            <div className="success-icon">🎉</div>
            <h3>Pedido {feito.codigo} registrado!</h3>
            <p>{titulo} — <strong>{fmtBRL(offer.price)}</strong></p>
            {metodo === 'pix' && pix && (
              <div className="pix-box">
                <strong>⚡ Pague com Pix copia e cola</strong>
                <textarea readOnly value={pix} rows={4} aria-label="Código Pix copia e cola" onFocus={(e) => e.target.select()} />
                <button className="btn btn-gold btn-big" onClick={copiarPix}>{copiado ? '✅ Pix copiado!' : 'Copiar código Pix'}</button>
                <p className="fineprint">Depois de pagar, envie o comprovante no WhatsApp para liberarmos seu acesso em {email.trim()}.</p>
              </div>
            )}
            {metodo === 'pix' && !pix && <p>Toque abaixo para receber a chave Pix no WhatsApp e enviar o comprovante.</p>}
            {metodo === 'cartao' && (linkCartao
              ? <a className="btn btn-gold btn-big" href={linkCartao} target="_blank" rel="noreferrer" onClick={() => track('payment_link_click', { offer_id: offer.id, source: 'cartao' })}>💳 Pagar com cartão agora</a>
              : <p>O link de cartão ainda será configurado. Finalize pelo WhatsApp que a gente te atende agora.</p>)}
            <a className="btn btn-whats btn-big" href={waLink(mensagemWhats)} target="_blank" rel="noreferrer"
               onClick={() => track('whatsapp_click', { offer_id: offer.id, source: 'pedido' })}>
              💬 Enviar comprovante / confirmar no WhatsApp
            </a>
            {feito.onde === 'local' && <p className="fineprint">Obs.: pedido salvo neste aparelho; a confirmação vale pelo WhatsApp.</p>}
            <a className="btn btn-ghost" href="/minha-biblioteca">Ir para Minha Biblioteca</a>
            <button className="btn btn-ghost" onClick={onClose}>Continuar vendo os livros</button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- Quiz ----------------
function Quiz({ books, offerById, colecaoInfo, onQueroColecao, onReceber, coverSrc }) {
  const [passo, setPasso] = useState(0);
  const [respostas, setRespostas] = useState({});
  const [resultado, setResultado] = useState(null);

  const responder = async (opcao) => {
    const novas = { ...respostas, [QUIZ[passo].id]: opcao.texto, ...(opcao.colecao ? { ['colecao_' + QUIZ[passo].id]: opcao.colecao } : {}), ...(opcao.trilha ? { trilha_qtd: opcao.trilha } : {}) };
    setRespostas(novas);
    if (passo < QUIZ.length - 1) {
      setPasso(passo + 1);
      return;
    }
    // Conta os pontos por coleção
    const pontos = {};
    Object.entries(novas).forEach(([k, v]) => {
      if (k.startsWith('colecao_')) pontos[v] = (pontos[v] || 0) + 1;
    });
    const recomendada = Object.entries(pontos).sort((a, b) => b[1] - a[1])[0]?.[0] || 'vendas';
    const qtd = Math.min(novas.trilha_qtd || 3, books.filter((b) => b.collection === recomendada).length);
    const trilha = books.filter((b) => b.collection === recomendada).slice(0, qtd);
    setResultado({ colecao: recomendada, trilha });
    track('quiz_complete', { collection: recomendada });
    await insertRow('quiz_responses', {
      id: uuid(),
      answers: novas,
      recommended_collection: recomendada,
      trail: trilha.map((b) => b.id),
    });
  };

  const refazer = () => { setPasso(0); setRespostas({}); setResultado(null); };

  if (resultado) {
    const info = colecaoInfo(resultado.colecao);
    const oferta = offerById('colecao-' + resultado.colecao);
    return (
      <div className="quiz-box">
        <p className="badge">Sua recomendação</p>
        <h2>{info?.icone} Comece por: {info?.nome}</h2>
        <p className="section-sub">{info?.desc} Sua trilha de leitura, na ordem:</p>
        <ol className="trail">
          {resultado.trilha.map((b) => (
            <li key={b.id}>
              <img src={coverSrc(b)} alt=""  onError={coverFallback} />
              <div><strong>{b.title}</strong><span>Vol. {b.id} · {b.pages} páginas</span></div>
            </li>
          ))}
        </ol>
        <div className="quiz-actions">
          {oferta && (
            <button className="btn btn-gold btn-big" onClick={() => onQueroColecao(oferta)}>
              Quero a coleção por {fmtBRL(oferta.price)}
            </button>
          )}
          <button className="btn btn-ghost" onClick={() => onReceber(resultado.colecao)}>Receber novidades dessa coleção</button>
          <button className="btn btn-ghost" onClick={refazer}>Refazer o quiz</button>
        </div>
      </div>
    );
  }

  const atual = QUIZ[passo];
  return (
    <div className="quiz-box">
      <p className="badge">Quiz rápido · {passo + 1} de {QUIZ.length}</p>
      <h2>Por onde você deve começar?</h2>
      <div className="quiz-progress"><div style={{ width: `${((passo + 1) / QUIZ.length) * 100}%` }} /></div>
      <p className="quiz-question">{atual.pergunta}</p>
      <div className="quiz-options">
        {atual.opcoes.map((o) => (
          <button key={o.texto} className="quiz-option" onClick={() => responder(o)}>{o.texto}</button>
        ))}
      </div>
    </div>
  );
}

// ---------------- Captura de lead ----------------
function LeadForm({ interesse, setInteresse, mostrarAviso }) {
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [whats, setWhats] = useState('');
  const [consent, setConsent] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [feito, setFeito] = useState(false);

  const enviar = async (e) => {
    e.preventDefault();
    if (nome.trim().length < 2) return mostrarAviso('Escreva seu nome para continuar 🙂');
    if (!consent) return mostrarAviso('Marque a caixinha de autorização para a gente poder te avisar 🙂');
    setEnviando(true);
    const onde = await insertRow('leads', {
      id: uuid(),
      name: nome.trim(),
      email: email.trim() || null,
      whatsapp: whats.trim() || null,
      collection: interesse || null,
      source: 'funil',
      consent: true,
    });
    track('lead_created', { collection: interesse || null });
    setEnviando(false);
    setFeito(true);
    mostrarAviso(onde === 'supabase' ? '✅ Cadastro recebido! Obrigado.' : '✅ Cadastro salvo neste aparelho. Obrigado!');
  };

  if (feito) {
    return (
      <div className="quiz-box success">
        <div className="success-icon">🎉</div>
        <h2>Você entrou para a lista!</h2>
        <p className="section-sub">Vamos te avisar das novidades e ofertas da Série AppFácil. Quer falar agora?</p>
        <a className="btn btn-gold" href={waLink('Olá! Acabei de me cadastrar no site da Série AppFácil e quero saber mais.')}
           target="_blank" rel="noreferrer" onClick={() => track('whatsapp_click', { source: 'lead' })}>
          💬 Chamar no WhatsApp
        </a>
      </div>
    );
  }

  return (
    <div className="quiz-box">
      <p className="badge">Lista de lançamento</p>
      <h2>Receba novidades e ofertas</h2>
      <p className="section-sub">Deixe seu contato e avisamos quando tiver lançamento, promoção e conteúdo novo. Sem spam.</p>
      <form onSubmit={enviar} className="form form-grid">
        <label>Seu nome *
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Maria Silva" required />
        </label>
        <label>Seu e-mail
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" type="email" />
        </label>
        <label>Seu WhatsApp
          <input value={whats} onChange={(e) => setWhats(e.target.value)} placeholder="(81) 99999-9999" inputMode="tel" />
        </label>
        <label>Coleção de interesse
          <select value={interesse} onChange={(e) => setInteresse(e.target.value)}>
            <option value="">Todas / ainda não sei</option>
            {catalogo.collections.map((c) => (
              <option key={c.id} value={c.id}>{c.icone} {c.nome}</option>
            ))}
          </select>
        </label>
        <label className="consent">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>Autorizo a Série AppFácil a me enviar novidades e ofertas por e-mail/WhatsApp. Posso cancelar quando quiser. *</span>
        </label>
        <button className="btn btn-gold btn-big" disabled={enviando}>
          {enviando ? 'Enviando...' : 'Quero receber as novidades'}
        </button>
      </form>
      {!supabaseConfigured && <p className="fineprint">Modo local ativo: os cadastros ficam salvos neste navegador até o Supabase ser conectado.</p>}
    </div>
  );
}
