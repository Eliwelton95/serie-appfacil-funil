import { useEffect, useRef, useState } from 'react';
import catalogo from './catalogo.json';
import { BookCover } from './BookCover.jsx';
import { answerChat, CHAT_CHIPS, fmtChatBRL } from './chatbot.js';
import { fetchCatalogFromSupabase, fetchStoreSettings, getCachedStoreSettings, mergeBooks, mergeOffers, track } from './lib.js';

// Chatbot da loja: botão flutuante + conversa em português simples.
// Responde só com o catálogo real (mesclado com o Supabase, igual à vitrine)
// e encaminha para o WhatsApp humano o que não deve inventar.

const waHref = (settings, text) => {
  const number = String(settings?.whatsapp || catalogo.whatsapp).replace(/\D/g, '');
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
};

const welcome = (book) => ({
  from: 'bot',
  text: book
    ? `Olá! 👋 Posso te ajudar com "${book.title}" — prévia gratuita, preço e como receber. Ou me conta sua maior dor que indico outro livro.`
    : `Olá! 👋 Sou o assistente da AppFácil Livros. Me conta sua maior dor hoje que eu indico o livro certo — todos com prévia gratuita.`,
  books: [],
  actions: [],
  chips: CHAT_CHIPS,
});

export function Chatbot({ bookId = null }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState({ books: catalogo.books, offers: catalogo.offers, collections: catalogo.collections, autor: catalogo.autor });
  const [settings, setSettings] = useState(() => getCachedStoreSettings());
  const currentBook = data.books.find((b) => b.id === Number(bookId));
  const [messages, setMessages] = useState(() => [welcome(catalogo.books.find((b) => b.id === Number(bookId)))]);
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const [unread, setUnread] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const timerRef = useRef(null);

  // Preços/ofertas iguais aos da vitrine (admin pode editar no Supabase).
  useEffect(() => {
    let alive = true;
    fetchCatalogFromSupabase().then((remote) => {
      if (!alive || !remote) return;
      setData((prev) => ({
        ...prev,
        books: mergeBooks(catalogo.books, remote.books),
        offers: mergeOffers(catalogo.offers, remote.offers).filter((o) => o.active !== false),
      }));
    }).catch(() => {});
    fetchStoreSettings().then((s) => { if (alive && s) setSettings(s); }).catch(() => {});
    return () => { alive = false; clearTimeout(timerRef.current); };
  }, []);

  // Convite discreto uma vez, sem abrir sozinho nem tremer a página.
  useEffect(() => {
    try {
      if (sessionStorage.getItem('appfacil-chat-convite')) return;
      const t = setTimeout(() => {
        setUnread(true);
        sessionStorage.setItem('appfacil-chat-convite', '1');
      }, 9000);
      return () => clearTimeout(t);
    } catch { /* sem sessionStorage: sem convite */ }
  }, []);

  useEffect(() => {
    if (!open) return;
    setUnread(false);
    const prev = document.body.style.overflow;
    if (window.innerWidth <= 640) document.body.style.overflow = 'hidden';
    const t = setTimeout(() => inputRef.current?.focus(), 60);
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, typing, open]);

  const send = (raw) => {
    const text = String(raw || '').trim();
    if (!text || typing) return;
    setDraft('');
    setMessages((prev) => [...prev, { from: 'user', text, books: [], actions: [], chips: [] }]);
    setTyping(true);
    track('chatbot_message', { book_id: currentBook?.id || null, source: 'chatbot' });
    timerRef.current = setTimeout(() => {
      const reply = answerChat(text, data, { bookId });
      setMessages((prev) => [...prev, { from: 'bot', ...reply }]);
      setTyping(false);
    }, 450);
  };

  const actionHref = (action) => (action.href === '__WHATSAPP__'
    ? waHref(settings, currentBook
      ? `Olá! Vim pelo chatbot da AppFácil Livros e quero ajuda com o livro "${currentBook.title}" (Vol. ${currentBook.id}).`
      : 'Olá! Vim pelo chatbot da AppFácil Livros e quero ajuda para escolher um livro.')
    : action.href);

  return (
    <div className="chatbot">
      {open && (
        <section className="chat-panel" role="dialog" aria-modal="false" aria-label="Chat de ajuda da AppFácil Livros">
          <header className="chat-head">
            <span className="chat-avatar" aria-hidden="true">📚</span>
            <div>
              <strong>Assistente AppFácil</strong>
              <small><i aria-hidden="true" /> Online · responde na hora</small>
            </div>
            <a className="chat-head-whats" href={waHref(settings, 'Olá! Vim pela AppFácil Livros e quero falar com um humano.')}
              target="_blank" rel="noreferrer" aria-label="Falar com humano no WhatsApp"
              onClick={() => track('whatsapp_click', { source: 'chatbot-cabecalho' })}>💬 Humano</a>
            <button type="button" className="chat-close" onClick={() => setOpen(false)} aria-label="Fechar chat">✕</button>
          </header>

          <div className="chat-messages" ref={listRef} aria-live="polite">
            {messages.map((m, i) => (
              <div key={i} className={`chat-row ${m.from}`}>
                <div className="chat-bubble">
                  {m.text.split('\n').map((line, j) => <p key={j}>{line}</p>)}
                  {m.books?.length > 0 && (
                    <div className="chat-books">
                      {m.books.map((b) => (
                        <article key={b.id} className="chat-book">
                          <a href={`/livro/${b.id}`} aria-label={`Ver ${b.title}`}>
                            <BookCover book={b} className="book3d-chat" alt="" />
                            <span>
                              <strong>{b.title}</strong>
                              <small>Vol. {b.id} · {b.pages} páginas · {b.collection_name}</small>
                              <b>{fmtChatBRL(b.price)}</b>
                            </span>
                          </a>
                          <div>
                            <a href={`/livro/${b.id}?previa=1`}>👀 Prévia grátis</a>
                            <a className="chat-book-buy" href={`/livro/${b.id}?comprar=1`}>🛒 Comprar</a>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                  {m.actions?.length > 0 && (
                    <div className="chat-actions">
                      {m.actions.map((a) => (
                        <a key={a.label} className={a.kind === 'buy' ? 'primary' : ''} href={actionHref(a)}
                          {...(a.kind === 'whatsapp' ? { target: '_blank', rel: 'noreferrer' } : {})}
                          onClick={() => track(a.kind === 'whatsapp' ? 'whatsapp_click' : 'chatbot_action', { book_id: currentBook?.id || null, source: 'chatbot-' + a.kind })}>
                          {a.label}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                {m.from === 'bot' && m.chips?.length > 0 && i === messages.length - 1 && (
                  <div className="chat-chips">
                    {m.chips.map((chip) => (
                      <button key={chip} type="button" onClick={() => send(chip)}>{chip}</button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {typing && (
              <div className="chat-row bot"><div className="chat-bubble chat-typing" aria-label="Assistente digitando"><i /><i /><i /></div></div>
            )}
          </div>

          <form className="chat-form" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
            <label className="chat-sr" htmlFor="chat-input">Escreva sua dúvida ou sua maior dor</label>
            <input id="chat-input" ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)}
              placeholder="Ex.: preciso vender mais…" autoComplete="off" enterKeyHint="send" maxLength={240} />
            <button type="submit" disabled={!draft.trim() || typing} aria-label="Enviar mensagem">➤</button>
          </form>
          <p className="chat-foot">Respostas do catálogo real da loja · humano no WhatsApp quando precisar</p>
        </section>
      )}

      <button type="button" className={`chat-fab${open ? ' open' : ''}`} onClick={() => setOpen((v) => !v)}
        aria-expanded={open} aria-label={open ? 'Fechar chat de ajuda' : 'Abrir chat de ajuda para escolher um livro'}>
        <span aria-hidden="true">{open ? '✕' : '💬'}</span>
        {!open && <strong>Ajuda para escolher</strong>}
        {!open && unread && <b className="chat-badge" aria-label="Nova mensagem">1</b>}
      </button>
    </div>
  );
}
