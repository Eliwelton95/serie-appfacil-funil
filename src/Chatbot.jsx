import { useEffect, useRef, useState } from 'react';
import catalogo from './catalogo.json';
import { BookCover } from './BookCover.jsx';
import { answerChat, createChatState, CHAT_CHIPS, fmtChatBRL } from './chatbot.js';
import { fetchCatalogFromSupabase, fetchStoreSettings, getCachedStoreSettings, mergeBooks, mergeOffers, saveChatLead, saveChatMessage, track, uuid } from './lib.js';

// Chatbot da loja: botão flutuante + conversa em português simples.
// Responde só com o catálogo real (mesclado com o Supabase, igual à vitrine)
// e encaminha para o WhatsApp humano o que não deve inventar.

const waHref = (settings, text) => {
  const number = String(settings?.whatsapp || catalogo.whatsapp).replace(/\D/g, '');
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
};

const ENTRY_CHIPS = [
  'Quero vender mais',
  'Preciso sair das dívidas',
  'Livros de fé e família',
  'Preciso de foco e disciplina',
  'Quero usar IA',
  'Só estou olhando',
];

const welcome = (book) => ({
  from: 'bot',
  text: book
    ? `Olá! 👋 Você está vendo "${book.title}". Quer folhear a prévia gratuita ou me contar sua maior dor para eu confirmar se este é o melhor livro para começar?`
    : `Olá! 👋 Posso te ajudar a escolher só 1 livro certo para o seu momento, sem você precisar olhar os 51.\nQual dor você quer resolver primeiro? Toque numa opção ou escreva com suas palavras.`,
  books: [],
  actions: [],
  chips: book ? ['Ver prévia grátis', 'Quanto custa?', 'Quero vender mais', 'Só estou olhando'] : ENTRY_CHIPS,
});

const AUTO_OPEN_SESSION_KEY = 'appfacil-chat-auto-abriu-v1';
const AUTO_OPEN_DISMISSED_KEY = 'appfacil-chat-fechou-em-v1';
const AUTO_OPEN_COOLDOWN = 24 * 60 * 60 * 1000;

const CHAT_STORAGE_KEY = 'appfacil_chat_conversa_v2';
function restoreChat(bookId) {
  try {
    const saved = JSON.parse(localStorage.getItem(CHAT_STORAGE_KEY) || 'null');
    if (saved?.sessionId && Array.isArray(saved.messages) && saved.messages.length
      && Date.now() - (saved.savedAt || 0) < 7 * 24 * 60 * 60 * 1000) return saved;
  } catch { /* conversa nova */ }
  return { sessionId: uuid(), messages: null, state: createChatState({ bookId }), savedAt: Date.now() };
}

export function Chatbot({ bookId = null, autoOpen = false }) {
  const [restored] = useState(() => restoreChat(bookId));
  const [sessionId, setSessionId] = useState(restored.sessionId);
  const [chatState, setChatState] = useState(restored.state || createChatState({ bookId }));
  const [open, setOpen] = useState(false);
  const [data, setData] = useState({ books: catalogo.books, offers: catalogo.offers, collections: catalogo.collections, autor: catalogo.autor });
  const [settings, setSettings] = useState(() => getCachedStoreSettings());
  const currentBook = data.books.find((b) => b.id === Number(bookId));
  const [messages, setMessages] = useState(() => restored.messages || [welcome(catalogo.books.find((b) => b.id === Number(bookId)))]);
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const [unread, setUnread] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const fabRef = useRef(null);
  const [viewport, setViewport] = useState({ height: null, keyboardOffset: 0 });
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

  const closeChat = (dismissed = true) => {
    setOpen(false);
    requestAnimationFrame(() => fabRef.current?.focus({ preventScroll: true }));
    try {
      sessionStorage.setItem(AUTO_OPEN_SESSION_KEY, '1');
      if (dismissed) localStorage.setItem(AUTO_OPEN_DISMISSED_KEY, String(Date.now()));
    } catch { /* armazenamento indisponível */ }
  };

  // Abre ao acessar a vitrine/página do livro para iniciar a conversa.
  // Ética anti-spam: uma vez por sessão; se a pessoa fechar, não reabre
  // automaticamente por 24h. Não interrompe checkout, prévia, biblioteca,
  // pagamento ou leitura (autoOpen só vem ligado na home e no livro).
  useEffect(() => {
    if (!autoOpen) return undefined;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.has('comprar') || params.has('previa')) return undefined;
      if (sessionStorage.getItem(AUTO_OPEN_SESSION_KEY)) return undefined;
      const dismissedAt = Number(localStorage.getItem(AUTO_OPEN_DISMISSED_KEY) || 0);
      if (dismissedAt && Date.now() - dismissedAt < AUTO_OPEN_COOLDOWN) return undefined;
    } catch { /* se não der para ler a preferência, ainda abre uma vez */ }
    const t = setTimeout(() => {
      try { sessionStorage.setItem(AUTO_OPEN_SESSION_KEY, '1'); } catch { /* ignora */ }
      setOpen(true);
      track('chatbot_auto_open', { book_id: bookId || null, source: 'chatbot' });
    }, 1100);
    return () => clearTimeout(t);
  }, [autoOpen, bookId]);

  useEffect(() => {
    if (!open) return;
    setUnread(false);
    const t = setTimeout(() => { if (window.matchMedia('(min-width: 641px) and (pointer: fine)').matches) inputRef.current?.focus(); }, 60);
    const onKey = (e) => { if (e.key === 'Escape') closeChat(); };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // iOS/Android: acompanha a área realmente visível quando o teclado abre,
  // para o campo de escrita nunca ficar escondido atrás do teclado.
  useEffect(() => {
    if (!open || !window.visualViewport) return undefined;
    const vv = window.visualViewport;
    const update = () => setViewport({
      height: Math.round(vv.height),
      keyboardOffset: Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)),
    });
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update); };
  }, [open]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, typing, open]);

  useEffect(() => {
    try {
      const slim = messages.slice(-40).map((m) => ({
        from: m.from, text: m.text, actions: m.actions || [], chips: m.chips || [],
        books: (m.books || []).map((b) => data.books.find((x) => x.id === b.id) || b),
      }));
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({ sessionId, messages: slim, state: chatState, savedAt: Date.now() }));
    } catch { /* armazenamento indisponível */ }
  }, [messages, chatState, sessionId, data.books]);

  const resetChat = () => {
    const id = uuid();
    setSessionId(id); setChatState(createChatState({ bookId }));
    setMessages([welcome(currentBook)]); setDraft('');
    try { localStorage.removeItem(CHAT_STORAGE_KEY); } catch { /* ignora */ }
    saveChatMessage({ session_id: id, role: 'system', message: 'Conversa reiniciada pelo cliente', intent: 'reset', book_id: currentBook?.id || null }).catch(() => {});
  };

  const send = (raw) => {
    const text = String(raw || '').trim();
    if (!text || typing) return;
    if (/^(só estou olhando|so estou olhando|agora não|agora nao)$/i.test(text)) {
      track('chatbot_dismissed', { book_id: currentBook?.id || null, source: 'chatbot' });
      closeChat();
      return;
    }
    setDraft('');
    setMessages((prev) => [...prev, { from: 'user', text, books: [], actions: [], chips: [] }]);
    setTyping(true);
    track('chatbot_message', { book_id: currentBook?.id || chatState.selectedBookId || null, source: 'chatbot' });
    saveChatMessage({ session_id: sessionId, role: 'user', message: text, book_id: currentBook?.id || chatState.selectedBookId || null,
      metadata: { stage: chatState.stage, pain: chatState.pain || null } }).catch(() => {});
    timerRef.current = setTimeout(() => {
      const reply = answerChat(text, data, { bookId }, chatState);
      setChatState(reply.state);
      setMessages((prev) => [...prev, { from: 'bot', ...reply }]);
      setTyping(false);
      saveChatMessage({ session_id: sessionId, role: 'bot', message: reply.text, intent: reply.intent,
        book_id: reply.books?.[0]?.id || reply.state.selectedBookId || null,
        metadata: { recommendedIds: reply.state.recommendedIds, objections: reply.state.objections,
          leadCaptured: reply.state.leadCaptured, stage: reply.state.stage,
          ...(reply.lead ? { lead: { name: reply.lead.name, email: reply.lead.email, whatsapp: reply.lead.whatsapp } } : {}) } }).catch(() => {});
      if (reply.lead) {
        saveChatLead(reply.lead).catch(() => {});
        track('chatbot_lead', { book_id: reply.lead.selectedBookId || null, source: 'chatbot' });
      }
    }, 450);
  };

  const humanText = () => {
    const book = data.books.find((b) => b.id === Number(chatState.selectedBookId)) || currentBook;
    const parts = ['Olá! Vim pelo chatbot da AppFácil Livros e quero falar com um humano.'];
    if (chatState.name) parts.push(`Meu nome é ${chatState.name}.`);
    if (chatState.pain) parts.push(`Minha dor: ${chatState.pain}.`);
    if (book) parts.push(`Estava vendo "${book.title}" (Vol. ${book.id}).`);
    if (chatState.objections?.length) parts.push(`Minha dúvida: ${chatState.objections.join(', ')}.`);
    return parts.join(' ');
  };
  const actionHref = (action) => (action.href === '__WHATSAPP__' ? waHref(settings, humanText()) : action.href);

  return (
    <div className={`chatbot${open ? ' is-open' : ''}`}
      style={open ? { '--chat-vv-height': viewport.height ? `${viewport.height}px` : '100dvh', transform: viewport.keyboardOffset ? `translateY(-${viewport.keyboardOffset}px)` : undefined } : undefined}>
      {open && (
        <section id="appfacil-chat-panel" className="chat-panel" role="dialog" aria-modal="false" aria-label="Chat de ajuda da AppFácil Livros">
          <header className="chat-head">
            <span className="chat-avatar" aria-hidden="true"><img src="/favicon.png" alt="" draggable="false" /></span>
            <div>
              <strong>Assistente AppFácil</strong>
              <small><i aria-hidden="true" /> Online · responde na hora</small>
            </div>
            <a className="chat-head-whats" href={waHref(settings, humanText())}
              target="_blank" rel="noreferrer" aria-label="Falar com humano no WhatsApp"
              onClick={() => track('whatsapp_click', { source: 'chatbot-cabecalho' })}>💬 Humano</a>
            <button type="button" className="chat-reset" onClick={resetChat} aria-label="Começar conversa nova" title="Nova conversa">↺</button>
            <button type="button" className="chat-minimize" onClick={() => closeChat(false)} aria-label="Minimizar chat" title="Minimizar">—</button>
            <button type="button" className="chat-close" onClick={() => closeChat()} aria-label="Fechar chat" title="Fechar">✕</button>
          </header>

          <div className="chat-messages" ref={listRef} role="log" aria-live="polite" aria-label="Conversa com o assistente">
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
              placeholder={chatState.awaiting === 'contato' ? 'Nome e WhatsApp ou e-mail…' : chatState.awaiting === 'consentimento' ? 'Sim, autorizo / Não quero…' : 'Ex.: preciso vender mais…'} autoComplete="off" enterKeyHint="send" maxLength={240} />
            <button type="submit" disabled={!draft.trim() || typing} aria-label="Enviar mensagem">➤</button>
          </form>
          <div className="chat-foot"><span>Sem pressão · contato só com sua autorização</span><button type="button" onClick={() => closeChat()}>Agora não</button></div>
        </section>
      )}

      <button ref={fabRef} type="button" className={`chat-fab${open ? ' open' : ''}`} onClick={() => (open ? closeChat() : setOpen(true))}
        aria-expanded={open} aria-controls="appfacil-chat-panel" aria-label={open ? 'Fechar chat de ajuda' : 'Abrir chat de ajuda para escolher um livro'}>
        <span aria-hidden="true">{open ? '✕' : '💬'}</span>
        {!open && <strong>Ajuda para escolher</strong>}
        {!open && unread && <b className="chat-badge" aria-label="Nova mensagem">1</b>}
      </button>
    </div>
  );
}
