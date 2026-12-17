import { useEffect, useMemo, useRef, useState } from 'react';
import catalogo from './catalogo.json';
import { BookCover } from './BookCover.jsx';
import {
  fmtBRL, supabaseConfigured, readLocal, writeLocal, signIn, signUp, updatePassword,
  consumeMagicLinkSession, fetchAuthUser,
  getAdminSession, saveAdminSession, clearAdminSession, ensureFreshAdminSession, refreshAdminSession,
  adminSelect, adminCount, adminPatch, adminInsert, adminDelete, uuid, downloadCSV,
  getCachedStoreSettings, fetchStoreSettings, saveStoreSettings,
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
const STATUS_LABEL = {
  novo: 'Novo', contatado: 'Contatado', aguardando_pagamento: 'Aguardando pagamento',
  pago: 'Pago', cancelado: 'Cancelado',
};
const normalizarBusca = (valor) => String(valor || '').toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').trim();
const apenasDigitos = (valor) => String(valor || '').replace(/\D/g, '');

// Link direto para o cliente do pedido, com mensagem pronta conforme o status.
const whatsappPedidoUrl = (order, ofertaTitulo) => {
  let numero = apenasDigitos(order.whatsapp);
  if (numero.length === 10 || numero.length === 11) numero = `55${numero}`;
  if (numero.length < 12 || numero.length > 13) return null;
  const nome = String(order.customer_name || '').trim().split(/\s+/)[0];
  const saudacao = nome ? `Olá, ${nome}!` : 'Olá!';
  const oferta = ofertaTitulo || order.offer_id || 'seu pedido';
  const texto = order.status === 'pago'
    ? `${saudacao} Aqui é da AppFácil Livros. Seu pedido de ${oferta} foi confirmado e estamos cuidando da liberação do seu acesso à Minha Biblioteca.`
    : ['novo', 'contatado', 'aguardando_pagamento'].includes(order.status)
      ? `${saudacao} Aqui é da AppFácil Livros. Vi seu pedido de ${oferta} e posso te ajudar a concluir o pagamento e liberar seu acesso à Minha Biblioteca.`
      : `${saudacao} Aqui é da AppFácil Livros. Estou falando sobre seu pedido de ${oferta}. Posso te ajudar?`;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
};

const idsCarrinhoPedido = (order, books) => {
  const ids = new Set();
  const adicionar = (valor) => {
    if (Array.isArray(valor)) { valor.forEach(adicionar); return; }
    const n = Number(valor);
    if (Number.isInteger(n) && n > 0) ids.add(n);
  };
  adicionar(order.book_ids);
  if (typeof order.book_ids === 'string') {
    try { adicionar(JSON.parse(order.book_ids)); } catch { order.book_ids.split(/[^0-9]+/).forEach(adicionar); }
  }
  const notes = String(order.notes || '');
  const marcados = notes.match(/(?:book_ids|livros?_ids|volumes?)\s*[:=]\s*\[?([0-9,;\s]+)\]?/i);
  if (marcados) marcados[1].split(/[^0-9]+/).forEach(adicionar);
  if (!ids.size && notes) {
    (books?.length ? books : catalogo.books).forEach((b) => {
      if (b.title && notes.includes(b.title)) ids.add(Number(b.id));
    });
  }
  return [...ids];
};

// Um pedido pago só sai da fila quando o acesso comprado está realmente ativo.
const pedidoTemAcesso = (order, entitlements = [], offers = [], books = []) => {
  if (!order.email) return false;
  const ativos = entitlements.filter((e) => e.active !== false
    && (e.user_email || '').toLowerCase() === order.email.toLowerCase());
  if (order.offer_id !== 'carrinho' && ativos.some((e) => e.order_id && e.order_id === order.id)) return true;
  const temCatalogo = ativos.some((e) => e.scope === 'catalog');
  const cobreLivro = (bookId) => {
    const livro = books.find((b) => Number(b.id) === Number(bookId))
      || catalogo.books.find((b) => Number(b.id) === Number(bookId));
    return temCatalogo || ativos.some((e) => (e.scope === 'book' && Number(e.book_id) === Number(bookId))
      || (e.scope === 'collection' && livro && e.collection === livro.collection));
  };
  if (order.offer_id === 'carrinho') {
    const ids = idsCarrinhoPedido(order, books);
    return ids.length > 0 && ids.every(cobreLivro);
  }
  const offer = offers.find((o) => o.id === order.offer_id)
    || catalogo.offers.find((o) => o.id === order.offer_id);
  if (!offer) return false;
  if (offer.kind === 'bundle') return temCatalogo;
  if (offer.kind === 'collection') {
    return temCatalogo || ativos.some((e) => e.scope === 'collection' && e.collection === offer.collection);
  }
  if (offer.kind === 'book') return Boolean(order.book_id) && cobreLivro(order.book_id);
  return false;
};

const FILA_PEDIDOS = {
  recente: { rotulo: '⏳ Aguardando pagamento recente (<24h)', curto: 'Recente (<24h)', descricao: 'Follow-up rápido no WhatsApp.' },
  abandonado: { rotulo: '🛒 Abandonado (>24h)', curto: 'Abandonado (>24h)', descricao: 'Recuperar ou cancelar depois de conferir.' },
  pago_sem_acesso: { rotulo: '🔑 Pago sem acesso liberado', curto: 'Pago sem acesso', descricao: 'Prioridade máxima: liberar a biblioteca.' },
};
const categoriaPedido = (order, entitlements, offers, books, agora = Date.now()) => {
  if (order.status === 'pago') {
    return pedidoTemAcesso(order, entitlements, offers, books) ? null : 'pago_sem_acesso';
  }
  if (!['novo', 'contatado', 'aguardando_pagamento'].includes(order.status)) return null;
  const criado = order.created_at ? new Date(order.created_at).getTime() : NaN;
  return Number.isFinite(criado) && agora - criado > 24 * 60 * 60 * 1000 ? 'abandonado' : 'recente';
};

const origemAcesso = (source) => {
  const origem = String(source || '').toLowerCase();
  if (origem.includes('automatico') || origem.includes('automático') || origem.includes('infinitepay')) {
    return '🤖 Automática (InfinitePay)';
  }
  if (origem === 'pedido' || origem.includes('manual')) return '✋ Manual (pedido)';
  if (origem === 'admin' || !origem) return '✋ Manual (admin)';
  return `✋ Manual (${source})`;
};
const revisaoManualPedido = (order) => {
  const notas = String(order.notes || '');
  if (notas.includes('[REVISÃO MANUAL: valor_divergente]')) return 'valor divergente';
  if (notas.includes('[REVISÃO MANUAL:')) return 'conferir liberação';
  return null;
};

export default function Admin() {
  const [session, setSession] = useState(() => getAdminSession());
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [senha2, setSenha2] = useState('');
  const [modoAuth, setModoAuth] = useState('entrar'); // criar uma única vez | entrar depois
  const [erro, setErro] = useState('');
  const [mensagemLink, setMensagemLink] = useState('');
  const [entrando, setEntrando] = useState(false);
  const processandoLinkRef = useRef(false);
  const [aba, setAba] = useState('dashboard');
  const [pedidosVisao, setPedidosVisao] = useState({ visao: 'todos', nonce: 0 });
  const irParaPedidos = (visao = 'todos') => { setPedidosVisao((atual) => ({ visao, nonce: atual.nonce + 1 })); setAba('pedidos'); };
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [aviso, setAviso] = useState('');
  const modoLocal = !supabaseConfigured;

  const dizer = (msg, ms = 4500) => { setAviso(msg); setTimeout(() => setAviso(''), ms); };


  const carregarLocal = () => {
    const livrosLocais = readLocal('admin_books');
    const ofertasLocais = readLocal('admin_offers');
    setDados({
      leads: readLocal('leads'), quiz: readLocal('quiz_responses'), chat: readLocal('chat_messages'), orders: readLocal('orders'),
      books: livrosLocais.length ? livrosLocais : catalogo.books,
      offers: ofertasLocais.length ? ofertasLocais : catalogo.offers,
      entitlements: readLocal('entitlements'), profiles: [],
      clicks: readLocal('clicks'), clicksCount: readLocal('clicks').length,
      settings: getCachedStoreSettings() || {}, settingsFonte: 'local', audit: [], auditFonte: 'local',
      reminderCampaigns: readLocal('admin_reading_reminder_campaigns').length ? readLocal('admin_reading_reminder_campaigns') : readLocal('reading_reminder_campaigns'), reminderPrefs: readLocal('reading_reminder_preferences'),
      reminderDeliveries: readLocal('reading_reminder_deliveries'), readingProgress: readLocal('reading_progress'), pushSubs: readLocal('push_subscriptions'),
    });
  };

  const carregarSupabase = async (sess) => {
    setCarregando(true); setErro('');
    try {
      let atual = await ensureFreshAdminSession(sess);
      if (!atual) {
        clearAdminSession(); setSession(null); setDados(null);
        setErro('Sua sessão expirou. Entre de novo com seu e-mail e senha.');
        return;
      }
      if (atual.access_token !== sess.access_token) setSession(atual);
      let admins;
      try {
        admins = await adminSelect('app_admins', atual.access_token, `select=user_id,email&user_id=eq.${atual.user.id}`);
      } catch {
        const renovada = await refreshAdminSession(atual);
        if (!renovada) throw new Error('sessao-expirada');
        atual = renovada; setSession(atual);
        admins = await adminSelect('app_admins', atual.access_token, `select=user_id,email&user_id=eq.${atual.user.id}`);
      }
      const token = atual.access_token;
      if (!admins.length) {
        clearAdminSession();
        setSession(null);
        setMensagemLink('');
        setErro(`Você entrou com ${atual.user.email || 'este e-mail'}, mas esse e-mail não é o administrador autorizado.`);
        setDados(null); return;
      }
      const [leads, quiz, chat, orders, books, offers, clicks, clicksCount, entitlements, profiles, settingsRows, audit, reminderCampaigns, reminderPrefs, reminderDeliveries, readingProgress, pushSubs] = await Promise.all([
        adminSelect('leads', token),
        adminSelect('quiz_responses', token),
        adminSelect('chat_messages', token, 'select=*&order=created_at.desc&limit=500').catch(() => []),
        adminSelect('orders', token),
        adminSelect('books', token, 'select=*&order=id.asc'),
        adminSelect('offers', token, 'select=*&order=price.asc'),
        adminSelect('clicks', token, 'select=*&order=created_at.desc&limit=200'),
        adminCount('clicks', token),
        adminSelect('entitlements', token).catch(() => []),
        adminSelect('profiles', token).catch(() => []),
        adminSelect('store_settings', token, 'select=value&key=eq.loja').catch(() => null),
        adminSelect('admin_audit_log', token, 'select=*&order=at.desc&limit=100').catch(() => null),
        adminSelect('reading_reminder_campaigns', token, 'select=*&order=created_at.asc').catch(() => null),
        adminSelect('reading_reminder_preferences', token).catch(() => []),
        adminSelect('reading_reminder_deliveries', token).catch(() => []),
        adminSelect('reading_progress', token, 'select=*&order=last_read_at.asc&limit=500').catch(() => []),
        adminSelect('push_subscriptions', token, 'select=user_email,active,created_at&limit=500').catch(() => []),
      ]);
      setDados({
        leads, quiz, chat, orders, books, offers, clicks, entitlements, profiles,
        clicksCount: clicksCount ?? clicks.length,
        settings: settingsRows?.[0]?.value || getCachedStoreSettings() || {},
        settingsFonte: settingsRows === null ? 'sem-tabela' : 'supabase', audit: audit || [], auditFonte: audit === null ? 'sem-tabela' : 'supabase',
        reminderCampaigns: reminderCampaigns || [], reminderFonte: reminderCampaigns === null ? 'sem-tabela' : 'supabase',
        reminderPrefs, reminderDeliveries, readingProgress, pushSubs,
      });
    } catch {
      setErro('Não foi possível carregar os dados. Saia e entre de novo com e-mail e senha.');
    } finally { setCarregando(false); }
  };

  useEffect(() => {
    if (modoLocal) { carregarLocal(); return; }
    if (processandoLinkRef.current) return;
    processandoLinkRef.current = true;
    (async () => {
    let sessaoLink = null;
    try {
      sessaoLink = await consumeMagicLinkSession();
    } catch (err) {
      setErro(err.message);
    }
    if (!sessaoLink) {
      processandoLinkRef.current = false;
      if (session) carregarSupabase(session);
      return;
    }
    // Voltou do link enviado por e-mail: completa a sessão com o usuário e
    // entra direto no painel (a autorização de admin é conferida no banco).
    setEntrando(true); setErro(''); setMensagemLink('✅ E-mail confirmado. Entrando direto no painel...');
      try {
        const user = await fetchAuthUser(sessaoLink.access_token);
        if (!user?.id) throw new Error('Não foi possível confirmar seu acesso. Entre com e-mail e senha.');
        const sess = saveAdminSession({ ...sessaoLink, user });
        setSession(sess);
        await carregarSupabase(sess);
      } catch (err) {
        clearAdminSession();
        setSession(null);
        setMensagemLink('');
        setErro(err.message);
      } finally {
        setEntrando(false);
        processandoLinkRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const entrar = async (e) => {
    e.preventDefault(); setEntrando(true); setErro(''); setMensagemLink('');
    try {
      const sess = saveAdminSession(await signIn(email.trim(), senha));
      setSession(sess);
      await carregarSupabase(sess);
    } catch (err) { setErro(err.message); } finally { setEntrando(false); }
  };

  const criarConta = async (e) => {
    e.preventDefault(); setErro(''); setMensagemLink('');
    const em = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { setErro('Digite um e-mail válido.'); return; }
    if (senha.length < 8) { setErro('Crie uma senha com pelo menos 8 caracteres, misturando letras e números.'); return; }
    if (senha !== senha2) { setErro('As duas senhas não são iguais. Digite a mesma senha nos dois campos.'); return; }
    setEntrando(true);
    try {
      const r = await signUp(em, senha, '/admin');
      setSenha(''); setSenha2('');
      if (r.jaExistia) {
        setModoAuth('entrar');
        setMensagemLink(`ℹ️ Sua conta já foi criada uma vez para ${em}. Não crie de novo: entre abaixo com a senha que você definiu.`);
        return;
      }
      if (r.access_token) {
        const user = r.user?.id ? r.user : await fetchAuthUser(r.access_token);
        const sess = saveAdminSession({ ...r, user });
        setSession(sess);
        await carregarSupabase(sess);
        return;
      }
      setModoAuth('entrar');
      setMensagemLink(`✅ Conta criada para ${em}! Passo 2: abra seu e-mail e toque em confirmar (confira spam). Você volta direto para dentro do painel — não precisa pedir outro link nem criar de novo.`);
    } catch (err) {
      if (err.code === 'already-registered') setModoAuth('entrar');
      setErro(err.message);
    } finally { setEntrando(false); }
  };

  const sair = () => { clearAdminSession(); setSession(null); setDados(null); };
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
      dizer(status === 'pago' ? '✅ Pedido marcado como pago. Se o acesso ainda não foi liberado automaticamente, toque em “Liberar acesso manualmente”.' : '✅ Status atualizado.');
      return true;
    } catch { dizer('⚠️ Não consegui salvar. Tente de novo.'); return false; }
  };

  const liberarAcesso = async ({ email: em, scope, book_id, collection, order_id }) => {
    const row = {
      id: uuid(), user_email: em.trim().toLowerCase(), scope,
      book_id: scope === 'book' ? Number(book_id) : null,
      collection: scope === 'collection' ? collection : null,
      active: true, source: order_id ? 'manual-pedido' : 'admin', order_id: order_id || null,
    };
    try {
      const salvo = modoLocal ? row : await adminInsert('entitlements', row, session.access_token);
      setDados((d) => {
        const ents = [salvo, ...(d.entitlements || [])];
        if (modoLocal) writeLocal('entitlements', ents);
        return { ...d, entitlements: ents };
      });
      dizer(`✅ Acesso liberado para ${row.user_email}. Avise o cliente para entrar em /minha-biblioteca com esse e-mail.`, 6500);
      return true;
    } catch { dizer('⚠️ Não consegui liberar. Confira o e-mail e tente de novo.'); return false; }
  };

  const extrairBookIdsCarrinho = (order) => {
    const ids = new Set();
    const adicionar = (valor) => {
      if (Array.isArray(valor)) { valor.forEach(adicionar); return; }
      const n = Number(valor);
      if (Number.isInteger(n) && n > 0) ids.add(n);
    };
    adicionar(order.book_ids);
    if (typeof order.book_ids === 'string') {
      try { adicionar(JSON.parse(order.book_ids)); } catch { order.book_ids.split(/[^0-9]+/).forEach(adicionar); }
    }
    const notes = String(order.notes || '');
    const marcados = notes.match(/(?:book_ids|livros?_ids|volumes?)\s*[:=]\s*\[?([0-9,;\s]+)\]?/i);
    if (marcados) marcados[1].split(/[^0-9]+/).forEach(adicionar);
    if (!ids.size && notes) {
      // Pedidos antigos de carrinho só guardaram os títulos em notes.
      const livros = dados.books?.length ? dados.books : catalogo.books;
      livros.forEach((b) => { if (b.title && notes.includes(b.title)) ids.add(Number(b.id)); });
    }
    return [...ids];
  };

  const liberarDoPedido = async (order) => {
    if (!order.email) { dizer('⚠️ Este pedido não tem e-mail. Peça o e-mail do cliente e libere na aba Clientes/Acessos.'); return; }
    const offer = (dados.offers || []).find((o) => o.id === order.offer_id)
      || catalogo.offers.find((o) => o.id === order.offer_id);
    let acessos = [];
    if (order.offer_id === 'carrinho') {
      const bookIds = extrairBookIdsCarrinho(order);
      if (!bookIds.length) {
        dizer('⛔ Não liberei nada: pedido de carrinho sem a lista de livros identificada. Confira os livros comprados e libere um por um na aba Clientes/Acessos.', 8000);
        return;
      }
      acessos = bookIds.map((book_id) => ({ scope: 'book', book_id, collection: null }));
    } else if (!offer) {
      dizer(`⛔ Não liberei nada: oferta "${order.offer_id || 'sem código'}" desconhecida. Libere manualmente na aba Clientes/Acessos depois de conferir a compra.`, 8000);
      return;
    } else if (offer.kind === 'book') {
      if (!order.book_id) { dizer('⚠️ Pedido de livro sem volume identificado. Libere manualmente na aba Clientes/Acessos.'); return; }
      acessos = [{ scope: 'book', book_id: Number(order.book_id), collection: null }];
    } else if (offer.kind === 'collection') {
      if (!offer.collection) { dizer('⛔ Não liberei nada: oferta de coleção sem coleção definida. Confira a oferta e libere manualmente.'); return; }
      acessos = [{ scope: 'collection', book_id: null, collection: offer.collection }];
    } else if (offer.kind === 'bundle') {
      acessos = [{ scope: 'catalog', book_id: null, collection: null }];
    } else {
      dizer(`⛔ Não liberei nada: tipo de oferta "${offer.kind}" desconhecido. Libere manualmente depois de conferir a compra.`, 8000);
      return;
    }
    const pendentes = acessos.filter((a) => !(dados.entitlements || []).some((e) => e.active !== false
      && (e.user_email || '').toLowerCase() === order.email.toLowerCase() && e.scope === a.scope
      && (a.scope !== 'book' || Number(e.book_id) === a.book_id)
      && (a.scope !== 'collection' || e.collection === a.collection)));
    if (!pendentes.length) { dizer('ℹ️ Esse acesso já está liberado para ' + order.email + '.'); return; }
    let liberados = 0;
    for (const acesso of pendentes) {
      // Um entitlement por livro no carrinho; nunca catálogo por padrão.
      if (await liberarAcesso({ email: order.email, ...acesso, order_id: modoLocal ? null : order.id })) liberados += 1;
    }
    if (pendentes.length > 1) dizer(`✅ ${liberados} de ${pendentes.length} livros liberados para ${order.email}.`, 7000);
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

  const verificarExclusaoLivro = async (book) => {
    if (modoLocal) {
      return {
        capitulos: 0,
        acessos: (dados.entitlements || []).filter((e) => Number(e.book_id) === Number(book.id)).length,
        pedidos: (dados.orders || []).filter((o) => Number(o.book_id) === Number(book.id)).length,
      };
    }
    const token = session.access_token;
    const [capitulos, acessos, pedidos] = await Promise.all([
      adminSelect('book_chapters', token, `select=id&book_id=eq.${book.id}&limit=1`),
      adminSelect('entitlements', token, `select=id&book_id=eq.${book.id}&limit=1`),
      adminSelect('orders', token, `select=id&book_id=eq.${book.id}&limit=1`),
    ]);
    return { capitulos: capitulos.length, acessos: acessos.length, pedidos: pedidos.length };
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
      <div className="page admin-page admin-login-page">
        <div className="quiz-box admin-login">
          <img draggable={false} width="1000" height="272" loading="eager" decoding="async" className="footer-logo footer-logo-light admin-login-logo" src="/logo-appfacil-livros.png" alt="AppFácil Livros" />
          <p className="badge">Painel de gestão</p>
          <h2>{modoAuth === 'criar' ? '🆕 Criar minha conta de admin' : '🔐 Entrar no painel'}</h2>
          <p className="section-sub">{modoAuth === 'criar'
            ? 'Uma única vez: 1) crie a senha · 2) confirme no e-mail · 3) entra direto. Depois, e-mail + senha.'
            : 'Sua conta já existe. Entre com seu e-mail e a senha que você criou.'}</p>
          <div className="admin-auth-tabs" role="tablist" aria-label="Entrar ou criar conta">
            <button type="button" role="tab" aria-selected={modoAuth === 'entrar'}
                    className={modoAuth === 'entrar' ? 'admin-auth-tab active' : 'admin-auth-tab'}
                    onClick={() => { setModoAuth('entrar'); setErro(''); }}>Entrar</button>
            <button type="button" role="tab" aria-selected={modoAuth === 'criar'}
                    className={modoAuth === 'criar' ? 'admin-auth-tab active' : 'admin-auth-tab'}
                    onClick={() => { setModoAuth('criar'); setErro(''); }}>Criar conta</button>
          </div>
          <form onSubmit={modoAuth === 'criar' ? criarConta : entrar} className="form admin-login-form">
            <label>E-mail de administrador
              <input type="email" inputMode="email" autoComplete="email" value={email}
                onChange={(e) => setEmail(e.target.value)} required placeholder="voce@email.com" />
            </label>
            <label>{modoAuth === 'criar' ? 'Crie sua senha (mínimo 8 caracteres)' : 'Senha'}
              <input type="password" autoComplete={modoAuth === 'criar' ? 'new-password' : 'current-password'} value={senha}
                onChange={(e) => setSenha(e.target.value)} required placeholder="Sua senha" />
            </label>
            {modoAuth === 'criar' && (
              <label>Repita a senha
                <input type="password" autoComplete="new-password" value={senha2}
                  onChange={(e) => setSenha2(e.target.value)} required placeholder="Repita a mesma senha" />
              </label>
            )}
            {erro && <p className="erro" role="alert">{erro}</p>}
            {mensagemLink && <p className="notice admin-link-msg" role="status">{mensagemLink}</p>}
            <button className="btn btn-gold btn-big" disabled={entrando}>
              {entrando ? (modoAuth === 'criar' ? 'Criando conta...' : 'Entrando...')
                : modoAuth === 'criar' ? '✅ Criar conta de admin' : 'Entrar no painel'}
            </button>
            <p className="admin-link-help">
              {modoAuth === 'criar'
                ? 'Digite seu e-mail de administrador. Sua senha fica só com você.'
                : 'Ainda não criou? Toque em “Criar conta” acima — é uma única vez.'}
            </p>
          </form>
          <p className="fineprint"><a href="/">← Voltar à loja</a></p>
        </div>
      </div>
    );
  }

  const ABAS = [
    ['dashboard', '📊 Dashboard'], ['bi', '📈 BI Executivo'], ['livros', '📖 Livros'], ['ofertas', '🏷️ Ofertas/Preços'],
    ['pedidos', `🛒 Pedidos${dados ? ` (${dados.orders.length})` : ''}`],
    ['clientes', '🧑 Clientes/Acessos'], ['leads', '👥 Leads/Chat'],
    ['lembretes', '🔔 Lembretes'], ['relatorios', '📥 Relatórios'], ['auditoria', '🧾 Auditoria'], ['config', '⚙️ Configurações'],
  ];

  return (
    <div className="page admin-page admin-shell">
      <header className="topbar admin-topbar">
        <a className="brand" href="/"><img draggable={false} width="1000" height="272" loading="eager" decoding="async" src="/logo-appfacil-livros.png" alt="AppFácil Livros — Painel de gestão" /></a>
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
        <div className="admin-heading">
          <div>
            <h2 className="admin-title">Painel de gestão</h2>
            <p>AppFácil Livros · livros, vendas, clientes e BI num lugar só</p>
          </div>
          <span className="admin-heading-tab">{ABAS.find(([id]) => id === aba)?.[1]}</span>
        </div>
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
              {aba === 'dashboard' && <Dashboard dados={dados} clientes={clientes} irPara={setAba} irParaPedidos={irParaPedidos} />}
              {aba === 'bi' && <BiExecutivo dados={dados} modoLocal={modoLocal} />}
              {aba === 'livros' && (
                <Livros books={dados.books} modoLocal={modoLocal} dizer={dizer}
                        salvar={(id, patch) => salvarRegistro('books', id, patch, 'books')}
                        criar={(row) => criarRegistro('books', row, 'books')}
                        excluir={(id) => excluirRegistro('books', id, 'books')}
                        verificarExclusao={verificarExclusaoLivro} />
              )}
              {aba === 'ofertas' && (
                <Ofertas offers={dados.offers} modoLocal={modoLocal} dizer={dizer}
                         salvar={(id, patch) => salvarRegistro('offers', id, patch, 'offers')}
                         criar={(row) => criarRegistro('offers', row, 'offers')}
                         excluir={(id) => excluirRegistro('offers', id, 'offers')} />
              )}
              {aba === 'pedidos' && (
                <Pedidos key={pedidosVisao.nonce} orders={dados.orders} offers={dados.offers} books={dados.books}
                                 entitlements={dados.entitlements || []} visaoInicial={pedidosVisao.visao}
                                 mudarStatus={mudarStatus} liberarDoPedido={liberarDoPedido} />
              )}
              {aba === 'clientes' && (
                <ClientesAcessos clientes={clientes} books={dados.books}
                                 entitlements={dados.entitlements || []}
                                 onLiberar={liberarAcesso} onAlternar={alternarAcesso} />
              )}
              {aba === 'leads' && <LeadsQuiz leads={dados.leads} quiz={dados.quiz} chat={dados.chat || []} />}
              {aba === 'lembretes' && <Lembretes dados={dados} modoLocal={modoLocal} dizer={dizer}
                                 adminToken={modoLocal ? null : session?.access_token}
                                 criar={(row) => criarRegistro('reading_reminder_campaigns', row, 'reminderCampaigns')}
                                 salvar={(id, patch) => salvarRegistro('reading_reminder_campaigns', id, patch, 'reminderCampaigns')} />}
              {aba === 'relatorios' && <Relatorios dados={dados} clientes={clientes} />}
              {aba === 'auditoria' && <Auditoria audit={dados.audit || []} fonte={dados.auditFonte} />}
              {aba === 'config' && (
                <Configuracoes settings={dados.settings || {}} fonte={dados.settingsFonte}
                               modoLocal={modoLocal} dizer={dizer}
                               adminEmail={session?.user?.email || ''} adminToken={modoLocal ? null : session?.access_token}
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


// ================= Auditoria =================
function Auditoria({ audit, fonte }) {
  const [tabela, setTabela] = useState('todas');
  const tabelas = [...new Set(audit.map((a) => a.table_name).filter(Boolean))];
  const linhas = tabela === 'todas' ? audit : audit.filter((a) => a.table_name === tabela);
  return (<div className="admin-card"><h3>🧾 Auditoria</h3>
    <p className="section-sub">Últimas 100 ações registradas no banco: quem fez, quando e o quê. Ninguém edita nem apaga esse histórico.</p>
    {fonte !== 'supabase' && <div className="notice">A tabela de auditoria ainda não foi criada neste banco. Rode a migration da Fase 3 no Supabase para começar a registrar.</div>}
    <label>Filtrar por área<select value={tabela} onChange={(e)=>setTabela(e.target.value)}><option value="todas">Todas</option>{tabelas.map((t)=><option key={t} value={t}>{t}</option>)}</select></label>
    {!linhas.length ? <p>Nenhuma ação registrada ainda.</p> : <div className="admin-order-cards">{linhas.map((a)=>(<article className="admin-order-card" key={a.id}><strong>{a.action} · {a.table_name}</strong><span>🗓️ {dataFmt(a.at)}</span><span>👤 {a.actor_email || 'sistema'}</span><span>Registro: {a.row_id || '—'}</span></article>))}</div>}
  </div>);
}

// ================= Dashboard =================
function Dashboard({ dados, clientes, irPara, irParaPedidos }) {
  const pagos = dados.orders.filter((o) => o.status === 'pago');
  const receita = pagos.reduce((s, o) => s + Number(o.amount || 0), 0);
  const fila = { recente: 0, abandonado: 0, pago_sem_acesso: 0 };
  dados.orders.forEach((o) => {
    const categoria = categoriaPedido(o, dados.entitlements || [], dados.offers, dados.books);
    if (categoria) fila[categoria] += 1;
  });
  const acessosAtivos = (dados.entitlements || []).filter((e) => e.active !== false).length;
  const livrosAtivos = dados.books.filter((b) => b.active !== false).length;
  const conversao = dados.leads.length ? (pagos.length / dados.leads.length) * 100 : 0;
  const ticket = pagos.length ? receita / pagos.length : 0;
  const porOferta = {};
  pagos.forEach((o) => { porOferta[o.offer_id] = (porOferta[o.offer_id] || 0) + Number(o.amount || 0); });
  const topOfertas = Object.entries(porOferta).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxOferta = topOfertas[0]?.[1] || 1;
  const recentes = [...dados.orders]
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)).slice(0, 6);
  const cards = [
    ['📖 Livros ativos', `${livrosAtivos}/${dados.books.length}`, 'livros'],
    ['🛒 Pedidos', dados.orders.length, 'pedidos'],
    [FILA_PEDIDOS.recente.rotulo, fila.recente, 'pedidos', 'recente'],
    [FILA_PEDIDOS.abandonado.rotulo, fila.abandonado, 'pedidos', 'abandonado'],
    [FILA_PEDIDOS.pago_sem_acesso.rotulo, fila.pago_sem_acesso, 'pedidos', 'pago_sem_acesso'],
    ['💰 Receita paga', fmtBRL(receita), 'relatorios'],
    ['🧾 Ticket médio', fmtBRL(ticket), 'relatorios'],
    ['🧑 Clientes', clientes.length, 'clientes'],
    ['🔑 Acessos ativos', acessosAtivos, 'clientes'],
    ['👥 Leads', dados.leads.length, 'leads'],
    ['🧭 Quiz', dados.quiz.length, 'leads'],
    ['💬 Conversas chat', new Set((dados.chat || []).map((m) => m.session_id)).size, 'leads'],
    ['👆 Cliques', dados.clicksCount, 'relatorios'],
    ['🎯 Conversão lead→pago', `${conversao.toFixed(1).replace('.', ',')}%`, 'relatorios'],
  ];
  return (
    <>
      <div className="grid admin-stats">
        {cards.map(([label, valor, destino, visao]) => (
          <button key={label} className="card stat-card admin-stat"
                  onClick={() => (visao ? irParaPedidos(visao) : irPara(destino))}>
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
              <b>{fmtBRL(o.amount)}</b><em className={`status-pill st-${o.status}`}>{STATUS_LABEL[o.status] || o.status}</em>
            </p>
          ))}
          <button className="btn btn-ghost btn-small" onClick={() => irPara('pedidos')}>Ver todos os pedidos →</button>
        </div>
      </div>
    </>
  );
}

// ================= BI Executivo =================
const biData = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};
const biInicioDia = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const biChaveDia = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const biInicioSemana = (d) => {
  const x = biInicioDia(d);
  const desloc = (x.getDay() + 6) % 7; // segunda-feira
  x.setDate(x.getDate() - desloc);
  return x;
};
const biPct = (v) => `${Number(v || 0).toFixed(1).replace('.', ',')}%`;
const biDelta = (atual, anterior) => {
  if (!anterior) return atual ? 'novo no período' : 'sem base anterior';
  const v = ((atual - anterior) / Math.abs(anterior)) * 100;
  return `${v >= 0 ? '▲' : '▼'} ${biPct(Math.abs(v))} vs. período anterior`;
};

function BiExecutivo({ dados, modoLocal }) {
  const [periodo, setPeriodo] = useState(30); // 7 | 30 | 90 | 0 (tudo)
  const [granularidade, setGranularidade] = useState('dia');
  const [tipoGrafico, setTipoGrafico] = useState('barras');

  const bi = useMemo(() => {
    const agora = new Date();
    const hoje = biInicioDia(agora);
    const inicio = periodo ? new Date(hoje.getTime() - (periodo - 1) * 86400000) : null;
    const inicioAnterior = periodo ? new Date(inicio.getTime() - periodo * 86400000) : null;
    const noPeriodo = (row) => {
      const d = biData(row.created_at);
      if (!periodo) return true;
      return Boolean(d && d >= inicio && d <= agora);
    };
    const noAnterior = (row) => {
      const d = biData(row.created_at);
      return Boolean(periodo && d && d >= inicioAnterior && d < inicio);
    };

    const orders = (dados.orders || []).filter(noPeriodo);
    const ordersAnt = (dados.orders || []).filter(noAnterior);
    const leads = (dados.leads || []).filter(noPeriodo);
    const leadsAnt = (dados.leads || []).filter(noAnterior);
    const quiz = (dados.quiz || []).filter(noPeriodo);
    const acessosPeriodo = (dados.entitlements || []).filter(noPeriodo);
    const pagos = orders.filter((o) => o.status === 'pago');
    const pagosAnt = ordersAnt.filter((o) => o.status === 'pago');
    const receita = pagos.reduce((s, o) => s + Number(o.amount || 0), 0);
    const receitaAnt = pagosAnt.reduce((s, o) => s + Number(o.amount || 0), 0);
    const ticket = pagos.length ? receita / pagos.length : 0;
    const ticketAnt = pagosAnt.length ? receitaAnt / pagosAnt.length : 0;
    const conversao = leads.length ? (pagos.length / leads.length) * 100 : 0;
    const conversaoAnt = leadsAnt.length ? (pagosAnt.length / leadsAnt.length) * 100 : 0;

    const emailsClientes = new Set();
    [...leads, ...orders].forEach((r) => { if (r.email) emailsClientes.add(String(r.email).toLowerCase()); });
    const acessosAtivosPeriodo = acessosPeriodo.filter((e) => e.active !== false).length;
    const acessosAtivosTotal = (dados.entitlements || []).filter((e) => e.active !== false).length;

    const ofertasMap = new Map();
    [...catalogo.offers, ...(dados.offers || [])].forEach((o) => ofertasMap.set(o.id, o));
    const livrosMap = new Map();
    [...(dados.books || []), ...catalogo.books].forEach((b) => livrosMap.set(Number(b.id), b));

    const colecaoDoPedido = (o) => {
      const livro = o.book_id ? livrosMap.get(Number(o.book_id)) : null;
      if (livro?.collection) return livro.collection;
      const oferta = ofertasMap.get(o.offer_id);
      if (oferta?.kind === 'collection' && oferta.collection) return oferta.collection;
      if (oferta?.kind === 'bundle') return 'catalogo-completo';
      return oferta?.collection || 'sem-colecao';
    };
    const rotuloColecao = (id) => id === 'catalogo-completo'
      ? 'Catálogo completo (todas)'
      : id === 'sem-colecao' ? 'Sem coleção identificada' : colecaoNome(id);

    const agrupar = (rows, chaveFn, rotuloFn) => {
      const map = new Map();
      rows.forEach((o) => {
        const chave = chaveFn(o);
        if (!chave) return;
        const atual = map.get(chave) || { chave, rotulo: rotuloFn(chave, o), pedidos: 0, receita: 0 };
        atual.pedidos += 1;
        atual.receita += Number(o.amount || 0);
        map.set(chave, atual);
      });
      return [...map.values()].sort((a, b) => b.receita - a.receita || b.pedidos - a.pedidos);
    };
    const porColecao = agrupar(pagos, colecaoDoPedido, (id) => rotuloColecao(id));
    const porOferta = agrupar(pagos, (o) => o.offer_id || 'sem-oferta',
      (id) => ofertasMap.get(id)?.title || id);
    const porLivro = agrupar(pagos.filter((o) => o.book_id), (o) => String(o.book_id),
      (id) => {
        const livro = livrosMap.get(Number(id));
        return livro ? `Vol. ${id} — ${livro.title}` : `Volume ${id}`;
      });

    // Série temporal da receita paga (paid_at; pedidos antigos usam created_at)
    const datasPagas = pagos.map((o) => biData(o.paid_at || o.created_at)).filter(Boolean);
    const primeiraData = datasPagas.length ? new Date(Math.min(...datasPagas.map((d) => d.getTime()))) : hoje;
    const inicioSerie = inicio || biInicioDia(primeiraData);
    const diasSerie = Math.max(1, Math.round((hoje - biInicioDia(inicioSerie)) / 86400000) + 1);
    const granularidadeEfetiva = granularidade === 'dia' && diasSerie > 366 ? 'semana' : granularidade;
    const buckets = [];
    const bucketMap = new Map();
    const cursor = granularidadeEfetiva === 'semana' ? biInicioSemana(inicioSerie) : biInicioDia(inicioSerie);
    const fimCursor = granularidadeEfetiva === 'semana' ? biInicioSemana(hoje) : hoje;
    while (cursor <= fimCursor) {
      const chave = biChaveDia(cursor);
      const bucket = {
        chave,
        rotulo: cursor.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }),
        rotuloCompleto: granularidadeEfetiva === 'semana'
          ? `Semana de ${cursor.toLocaleDateString('pt-BR')}`
          : cursor.toLocaleDateString('pt-BR'),
        receita: 0, pedidos: 0,
      };
      buckets.push(bucket);
      bucketMap.set(chave, bucket);
      cursor.setDate(cursor.getDate() + (granularidadeEfetiva === 'semana' ? 7 : 1));
    }
    pagos.forEach((o) => {
      const d = biData(o.created_at);
      if (!d) return;
      const base = granularidadeEfetiva === 'semana' ? biInicioSemana(d) : biInicioDia(d);
      const bucket = bucketMap.get(biChaveDia(base));
      if (bucket) { bucket.receita += Number(o.amount || 0); bucket.pedidos += 1; }
    });

    const clientesMap = new Map();
    pagos.forEach((o) => {
      const chave = String(o.email || o.customer_name || 'sem-identificacao').toLowerCase();
      const atual = clientesMap.get(chave) || {
        chave, nome: o.customer_name || 'Cliente', email: o.email || '—',
        pedidos: 0, receita: 0, ultima: null,
      };
      atual.pedidos += 1;
      atual.receita += Number(o.amount || 0);
      const d = biData(o.paid_at || o.created_at);
      if (d && (!atual.ultima || d > atual.ultima)) atual.ultima = d;
      clientesMap.set(chave, atual);
    });
    const topClientes = [...clientesMap.values()]
      .sort((a, b) => b.receita - a.receita || b.pedidos - a.pedidos).slice(0, 10);

    const porStatus = STATUS.map((status) => {
      const rows = orders.filter((o) => o.status === status);
      return {
        status, pedidos: rows.length,
        valor: rows.reduce((s, o) => s + Number(o.amount || 0), 0),
        pct: orders.length ? (rows.length / orders.length) * 100 : 0,
      };
    });
    const pendentes = orders.filter((o) => ['novo', 'contatado', 'aguardando_pagamento'].includes(o.status));
    const valorPendente = pendentes.reduce((s, o) => s + Number(o.amount || 0), 0);
    const melhorBucket = [...buckets].sort((a, b) => b.receita - a.receita)[0];
    const quizPorColecao = catalogo.collections.map((c) => ({
      ...c, total: quiz.filter((q) => q.recommended_collection === c.id).length,
    })).sort((a, b) => b.total - a.total);
    const clientesRecorrentes = [...clientesMap.values()].filter((c) => c.pedidos > 1).length;

    const insights = [];
    if (!orders.length && !leads.length) {
      insights.push('Ainda não há leads nem pedidos neste período. Assim que a loja movimentar, os insights aparecem aqui com dados reais.');
    } else {
      if (periodo && receitaAnt) insights.push(`Receita paga ${biDelta(receita, receitaAnt)} (${fmtBRL(receita)} agora contra ${fmtBRL(receitaAnt)} antes).`);
      if (porColecao[0]) insights.push(`Maior receita por coleção: ${porColecao[0].rotulo}, com ${fmtBRL(porColecao[0].receita)} em ${porColecao[0].pedidos} pedido(s) pago(s).`);
      if (porOferta[0]) insights.push(`Oferta que mais faturou: ${porOferta[0].rotulo} (${fmtBRL(porOferta[0].receita)}). Vale reforçar essa oferta na divulgação.`);
      if (porLivro[0]) insights.push(`Livro avulso mais vendido: ${porLivro[0].rotulo}, com ${porLivro[0].pedidos} venda(s) e ${fmtBRL(porLivro[0].receita)}.`);
      if (pendentes.length) insights.push(`Há ${pendentes.length} pedido(s) aguardando ação, somando ${fmtBRL(valorPendente)}. Priorize follow-up no WhatsApp e liberação após pagamento.`);
      if (leads.length && !pagos.length) insights.push(`Entraram ${leads.length} lead(s), mas nenhum pedido pago no período. Revise oferta, preço e chamada para o checkout.`);
      if (leads.length && pagos.length) insights.push(`Conversão lead → pago de ${biPct(conversao)} (${pagos.length} pago(s) para ${leads.length} lead(s) no período).`);
      if (melhorBucket?.receita) insights.push(`Melhor ${granularidadeEfetiva === 'semana' ? 'semana' : 'dia'} de receita: ${melhorBucket.rotuloCompleto}, com ${fmtBRL(melhorBucket.receita)}.`);
      if (clientesRecorrentes) insights.push(`${clientesRecorrentes} cliente(s) compraram mais de uma vez no período — base boa para oferta de coleção ou catálogo completo.`);
      if (quizPorColecao[0]?.total) insights.push(`No quiz, a coleção mais recomendada foi ${quizPorColecao[0].nome} (${quizPorColecao[0].total} resposta(s)). Use isso para escolher o próximo anúncio.`);
      if (ticket) insights.push(`Ticket médio pago de ${fmtBRL(ticket)}. Empurrar coleção/catálogo tende a elevar esse número sem depender só de volume.`);
    }

    return {
      orders, leads, quiz, pagos, receita, receitaAnt, ticket, ticketAnt,
      conversao, conversaoAnt, clientes: emailsClientes.size,
      acessosAtivosPeriodo, acessosAtivosTotal, porColecao, porOferta, porLivro,
      buckets, granularidadeEfetiva, topClientes, porStatus, insights,
      pendentes: pendentes.length, valorPendente,
      rotuloPeriodo: periodo ? `Últimos ${periodo} dias` : 'Todo o período',
    };
  }, [dados, periodo, granularidade]);

  const exportarCSV = () => {
    const linhas = [];
    const add = (secao, indicador, valor, detalhe = '') => linhas.push({ secao, indicador, valor, detalhe });
    add('Período', bi.rotuloPeriodo, '');
    add('KPI', 'Receita paga (R$)', bi.receita.toFixed(2).replace('.', ','));
    add('KPI', 'Pedidos pagos', bi.pagos.length);
    add('KPI', 'Ticket médio (R$)', bi.ticket.toFixed(2).replace('.', ','));
    add('KPI', 'Conversão lead -> pago (%)', bi.conversao.toFixed(2).replace('.', ','));
    add('KPI', 'Clientes únicos no período', bi.clientes);
    add('KPI', 'Acessos ativos liberados no período', bi.acessosAtivosPeriodo);
    add('KPI', 'Acessos ativos (total atual)', bi.acessosAtivosTotal);
    bi.buckets.forEach((b) => add('Receita no tempo', b.rotuloCompleto, b.receita.toFixed(2).replace('.', ','), `${b.pedidos} pedido(s) pago(s)`));
    bi.porColecao.forEach((r) => add('Vendas por coleção', r.rotulo, r.receita.toFixed(2).replace('.', ','), `${r.pedidos} pedido(s)`));
    bi.porOferta.forEach((r) => add('Vendas por oferta', r.rotulo, r.receita.toFixed(2).replace('.', ','), `${r.pedidos} pedido(s)`));
    bi.porLivro.forEach((r) => add('Vendas por livro avulso', r.rotulo, r.receita.toFixed(2).replace('.', ','), `${r.pedidos} pedido(s)`));
    add('Funil', 'Leads', bi.leads.length);
    add('Funil', 'Pedidos', bi.orders.length);
    add('Funil', 'Pedidos pagos', bi.pagos.length);
    bi.porStatus.forEach((r) => add('Status dos pedidos', r.status, r.pedidos, fmtBRL(r.valor)));
    bi.topClientes.forEach((c) => add('Top clientes', c.nome, c.receita.toFixed(2).replace('.', ','), `${c.email} · ${c.pedidos} pedido(s)`));
    bi.insights.forEach((texto, i) => add('Insight', `Insight ${i + 1}`, texto));
    downloadCSV(`bi-executivo-appfacil-livros-${periodo ? periodo + 'd' : 'tudo'}.csv`, linhas);
  };

  const imprimir = () => {
    document.body.classList.add('printing-bi');
    const limpar = () => document.body.classList.remove('printing-bi');
    window.addEventListener('afterprint', limpar, { once: true });
    setTimeout(() => { window.print(); setTimeout(limpar, 500); }, 50);
  };

  const kpis = [
    ['💰 Receita paga', fmtBRL(bi.receita), periodo ? biDelta(bi.receita, bi.receitaAnt) : 'total acumulado'],
    ['✅ Pedidos pagos', bi.pagos.length, `${bi.orders.length} pedido(s) no período`],
    ['🧾 Ticket médio', fmtBRL(bi.ticket), periodo ? biDelta(bi.ticket, bi.ticketAnt) : 'por pedido pago'],
    ['🎯 Conversão lead → pago', biPct(bi.conversao), `${bi.pagos.length} pago(s) / ${bi.leads.length} lead(s)`],
    ['🧑 Clientes', bi.clientes, 'e-mails únicos em leads/pedidos'],
    ['🔑 Acessos', bi.acessosAtivosPeriodo, `${bi.acessosAtivosTotal} ativo(s) no total atual`],
  ];

  return (
    <div className="bi-report">
      <div className="card bi-head">
        <div>
          <p className="badge">BI Executivo</p>
          <h3>📈 Decisão rápida da AppFácil Livros</h3>
          <p className="fineprint">
            {bi.rotuloPeriodo} · fonte: {modoLocal ? 'dados locais deste navegador' : 'Supabase conectado'} ·
            receita pela data do pagamento (paid_at); pedidos antigos sem essa data usam a criação.
          </p>
        </div>
        <div className="bi-actions no-print">
          <button className="btn btn-ghost btn-small" onClick={exportarCSV}>⬇️ Exportar CSV</button>
          <button className="btn btn-gold btn-small" onClick={imprimir}>🖨️ Imprimir / PDF</button>
        </div>
      </div>

      <div className="chips admin-tabs bi-filters no-print" role="group" aria-label="Período do BI">
        {[7, 30, 90, 0].map((p) => (
          <button key={p} className={periodo === p ? 'chip active' : 'chip'} onClick={() => setPeriodo(p)}>
            {p ? `${p} dias` : 'Tudo'}
          </button>
        ))}
      </div>

      <div className="grid admin-stats bi-kpis">
        {kpis.map(([label, valor, detalhe]) => (
          <div key={label} className="card stat-card bi-kpi">
            <strong>{valor}</strong><span>{label}</span><small>{detalhe}</small>
          </div>
        ))}
      </div>

      <div className="card bi-panel">
        <div className="bi-panel-head">
          <div>
            <h3>💰 Receita paga por {bi.granularidadeEfetiva}</h3>
            <p className="fineprint">Total no período: <strong>{fmtBRL(bi.receita)}</strong> em {bi.pagos.length} pedido(s) pago(s).</p>
          </div>
          <div className="bi-chart-controls no-print">
            <div className="chips" role="group" aria-label="Agrupamento da receita">
              <button className={granularidade === 'dia' ? 'chip active' : 'chip'} onClick={() => setGranularidade('dia')}>Dia</button>
              <button className={granularidade === 'semana' ? 'chip active' : 'chip'} onClick={() => setGranularidade('semana')}>Semana</button>
            </div>
            <div className="chips" role="group" aria-label="Tipo de gráfico">
              <button className={tipoGrafico === 'barras' ? 'chip active' : 'chip'} onClick={() => setTipoGrafico('barras')}>Barras</button>
              <button className={tipoGrafico === 'linha' ? 'chip active' : 'chip'} onClick={() => setTipoGrafico('linha')}>Linha</button>
            </div>
          </div>
        </div>
        <GraficoReceita buckets={bi.buckets} tipo={tipoGrafico} />
        {granularidade === 'dia' && bi.granularidadeEfetiva === 'semana' && (
          <p className="fineprint">Período longo: agrupado por semana para o gráfico continuar legível.</p>
        )}
      </div>

      <div className="admin-two-col bi-grid">
        <div className="card bi-panel">
          <h3>🧭 Funil comercial</h3>
          <FunilBi leads={bi.leads.length} pedidos={bi.orders.length} pagos={bi.pagos.length} />
          <p className="fineprint">Contagem do período. Lead e pedido nem sempre são a mesma pessoa; use como termômetro comercial.</p>
        </div>
        <div className="card bi-panel">
          <h3>💡 Insights automáticos</h3>
          <ul className="bi-insights">
            {bi.insights.map((texto) => <li key={texto}>{texto}</li>)}
          </ul>
        </div>
      </div>

      <div className="admin-two-col bi-grid">
        <div className="card bi-panel"><h3>📚 Vendas por coleção</h3><ListaBarrasBi rows={bi.porColecao} vazio="Nenhuma venda paga no período." /></div>
        <div className="card bi-panel"><h3>🏷️ Vendas por oferta</h3><ListaBarrasBi rows={bi.porOferta} vazio="Nenhuma venda paga no período." /></div>
      </div>

      <div className="admin-two-col bi-grid">
        <div className="card bi-panel">
          <h3>📖 Vendas por livro avulso</h3>
          <ListaBarrasBi rows={bi.porLivro} vazio="Nenhum livro avulso pago no período. Coleções e catálogo aparecem nos rankings ao lado/acima." />
        </div>
        <div className="card bi-panel">
          <h3>🛒 Status dos pedidos</h3>
          {bi.porStatus.map((r) => (
            <div key={r.status} className="admin-bar-row bi-status-row">
              <span><em className={`status-pill st-${r.status}`}>{r.status}</em></span>
              <div className="admin-bar"><i style={{ width: `${Math.max(r.pedidos ? 4 : 0, r.pct)}%` }} /></div>
              <b>{r.pedidos} · {fmtBRL(r.valor)}</b>
            </div>
          ))}
          <p className="fineprint">{bi.pendentes} aguardando ação · {fmtBRL(bi.valorPendente)} em aberto no período.</p>
        </div>
      </div>

      <div className="card bi-panel">
        <h3>🏆 Top clientes no período</h3>
        <Tabela cols={['Cliente', 'E-mail', 'Pedidos pagos', 'Receita', 'Última compra']}
                linhas={bi.topClientes.map((c) => [c.nome, c.email, c.pedidos, fmtBRL(c.receita), c.ultima ? c.ultima.toLocaleDateString('pt-BR') : '—'])}
                vazio="Nenhum cliente pagante no período." />
      </div>

      <p className="fineprint bi-footnote">
        BI com dados reais já carregados no painel ({modoLocal ? 'modo local' : 'Supabase'}), sem números inventados.
        Registros sem data entram só em “Tudo”. Catálogo completo não é rateado por livro/coleção para não distorcer o ranking.
      </p>
    </div>
  );
}

function GraficoReceita({ buckets, tipo }) {
  const largura = 720;
  const altura = 260;
  const margem = { topo: 18, direita: 18, baixo: 42, esquerda: 72 };
  const areaW = largura - margem.esquerda - margem.direita;
  const areaH = altura - margem.topo - margem.baixo;
  const max = Math.max(1, ...buckets.map((b) => b.receita));
  const passo = buckets.length ? areaW / buckets.length : areaW;
  const x = (i) => margem.esquerda + passo * i + passo / 2;
  const y = (v) => margem.topo + areaH - (v / max) * areaH;
  const pontos = buckets.map((b, i) => `${x(i)},${y(b.receita)}`).join(' ');
  const area = buckets.length
    ? `M ${x(0)} ${margem.topo + areaH} L ${buckets.map((b, i) => `${x(i)} ${y(b.receita)}`).join(' L ')} L ${x(buckets.length - 1)} ${margem.topo + areaH} Z`
    : '';
  const rotulos = buckets.filter((_, i) => buckets.length <= 10 || i % Math.ceil(buckets.length / 8) === 0 || i === buckets.length - 1);
  return (
    <div className="bi-chart-wrap">
      <svg className="bi-chart" viewBox={`0 0 ${largura} ${altura}`} role="img"
           aria-label="Gráfico de receita paga no período">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={margem.esquerda} x2={largura - margem.direita}
                  y1={y(max * f)} y2={y(max * f)} className="bi-grid-line" />
            <text x={margem.esquerda - 8} y={y(max * f) + 4} textAnchor="end" className="bi-axis">
              {fmtBRL(max * f).replace(',00', '')}
            </text>
          </g>
        ))}
        {tipo === 'barras' ? buckets.map((b, i) => (
          <rect key={b.chave} x={margem.esquerda + passo * i + Math.min(4, passo * 0.18)}
                y={y(b.receita)} width={Math.max(2, passo * 0.64)}
                height={Math.max(b.receita ? 3 : 0, margem.topo + areaH - y(b.receita))}
                rx="4" className="bi-bar-rect">
            <title>{`${b.rotuloCompleto}: ${fmtBRL(b.receita)} · ${b.pedidos} pedido(s)`}</title>
          </rect>
        )) : (
          <>
            <path d={area} className="bi-area" />
            <polyline points={pontos} className="bi-line" />
            {buckets.map((b, i) => (
              <circle key={b.chave} cx={x(i)} cy={y(b.receita)} r="4" className="bi-dot">
                <title>{`${b.rotuloCompleto}: ${fmtBRL(b.receita)} · ${b.pedidos} pedido(s)`}</title>
              </circle>
            ))}
          </>
        )}
        {rotulos.map((b) => {
          const i = buckets.indexOf(b);
          return (
            <text key={b.chave} x={x(i)} y={altura - 14} textAnchor="middle" className="bi-axis">{b.rotulo}</text>
          );
        })}
      </svg>
    </div>
  );
}

function ListaBarrasBi({ rows, vazio }) {
  const max = Math.max(1, ...rows.map((r) => r.receita));
  if (!rows.length) return <p className="fineprint">{vazio}</p>;
  return rows.slice(0, 10).map((r) => (
    <div key={r.chave} className="admin-bar-row bi-rank-row">
      <span title={r.rotulo}>{r.rotulo}</span>
      <div className="admin-bar"><i style={{ width: `${Math.max(4, (r.receita / max) * 100)}%` }} /></div>
      <b>{fmtBRL(r.receita)}<small>{r.pedidos} pedido(s)</small></b>
    </div>
  ));
}

function FunilBi({ leads, pedidos, pagos }) {
  const etapas = [
    ['👥 Leads', leads, '#0759c7'],
    ['🛒 Pedidos', pedidos, '#00a878'],
    ['✅ Pagos', pagos, '#d9a441'],
  ];
  const max = Math.max(1, leads, pedidos, pagos);
  return (
    <div className="bi-funnel">
      {etapas.map(([label, valor, cor], i) => (
        <div key={label} className="bi-funnel-step">
          <div className="bi-funnel-bar" style={{ width: `${Math.max(valor ? 18 : 8, (valor / max) * 100)}%`, background: cor }}>
            <span>{label}</span><strong>{valor}</strong>
          </div>
          {i < etapas.length - 1 && (
            <small>
              {etapas[i][1] ? biPct((etapas[i + 1][1] / etapas[i][1]) * 100) : '—'} para a próxima etapa
            </small>
          )}
        </div>
      ))}
    </div>
  );
}


// ================= Livros =================
function Livros({ books, modoLocal, dizer, salvar, criar, excluir, verificarExclusao }) {
  const vazio = { id: '', title: '', slug: '', collection: 'vendas', price: 29.9, pages: '', description: '', cover: '', amazon_url: '', active: true };
  const [form, setForm] = useState(vazio);
  const [editando, setEditando] = useState(null); // id ou 'novo' ou null
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('todas');
  const [salvando, setSalvando] = useState(false);
  const [exclusao, setExclusao] = useState(null); // { book, verificando, bloqueios, tituloDigitado, excluindo }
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
      dizer('⚠️ Não consegui salvar. Se for livro novo (id acima de 51), rode o supabase/schema.sql atualizado no Supabase e tente de novo.', 7000);
    } finally { setSalvando(false); }
  };
  const arquivar = async (book) => {
    const active = book.active === false;
    try {
      await salvar(book.id, { active });
      dizer(active ? '✅ Livro desarquivado e de volta à loja.' : '📦 Livro arquivado: saiu da loja, capítulos e acessos foram mantidos.');
    } catch { dizer('⚠️ Não consegui arquivar. Tente de novo.'); }
  };
  const abrirExclusao = async (book) => {
    setExclusao({ book, verificando: true, bloqueios: [], tituloDigitado: '', excluindo: false });
    try {
      const v = await verificarExclusao(book);
      const bloqueios = [
        v.capitulos > 0 && 'tem capítulos de leitura carregados',
        v.acessos > 0 && 'tem acesso(s) liberado(s) para cliente',
        v.pedidos > 0 && 'tem pedido(s) ligado(s)',
      ].filter(Boolean);
      setExclusao((atual) => atual && atual.book.id === book.id ? { ...atual, verificando: false, bloqueios } : atual);
    } catch {
      setExclusao((atual) => atual && atual.book.id === book.id
        ? { ...atual, verificando: false, bloqueios: ['não consegui verificar capítulos, acessos e pedidos'] } : atual);
    }
  };
  const confirmarExclusao = async () => {
    if (!exclusao || exclusao.bloqueios.length || exclusao.tituloDigitado !== exclusao.book.title) return;
    setExclusao((atual) => ({ ...atual, excluindo: true }));
    try {
      await excluir(exclusao.book.id);
      dizer('🗑️ Livro excluído.');
      if (editando === exclusao.book.id) setEditando(null);
      setExclusao(null);
    } catch {
      setExclusao((atual) => atual ? { ...atual, excluindo: false } : atual);
      dizer('⚠️ Não consegui excluir. Use Arquivar para tirar da loja sem apagar nada.');
    }
  };
  const acoesLivro = (b) => (
    <>
      <button className="btn btn-ghost btn-small" onClick={() => abrir(b)}>Editar</button>
      <a className="btn btn-ghost btn-small" href={`/livro/${b.id}`} target="_blank" rel="noreferrer">Ver</a>
      <button className="btn btn-ghost btn-small" onClick={() => arquivar(b)}>{b.active === false ? 'Desarquivar' : 'Arquivar'}</button>
      <button className="btn btn-ghost btn-small btn-danger-outline" onClick={() => abrirExclusao(b)}>Excluir</button>
    </>
  );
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
              <BookCover book={form} className="admin-cover-preview" alt="Prévia da capa" />
            )}
          </div>
          <div className="admin-form-actions">
            <button className="btn btn-gold" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar livro'}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setEditando(null)}>Cancelar</button>
          </div>
          <p className="fineprint">Editar a sinopse aqui troca o texto exibido na página do livro. Prévia gratuita e capítulos de leitura são carregados à parte (não mudam por este formulário).</p>
        </form>
      )}
      <p className="fineprint admin-result-count">Mostrando {lista.length} de {books.length} livro(s).</p>
      <div className="table-wrap livros-table">
        <table className="table">
          <thead><tr><th>Capa</th><th>Vol.</th><th>Título</th><th>Coleção</th><th>Pág.</th><th>Preço</th><th>Ativo</th><th>Ações</th></tr></thead>
          <tbody>
            {lista.map((b) => (
              <tr key={b.id}>
                <td><BookCover book={b} className="admin-thumb" /></td>
                <td>{b.id}</td><td><strong>{b.title}</strong></td>
                <td>{colecaoNome(b.collection)}</td><td>{b.pages || '—'}</td>
                <td>{fmtBRL(b.price)}</td>
                <td>{b.active === false ? '🚫 não' : '✅ sim'}</td>
                <td className="admin-actions">{acoesLivro(b)}</td>
              </tr>
            ))}
            {lista.length === 0 && <tr><td colSpan="8">Nenhum livro encontrado.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="admin-book-cards" aria-label="Livros">
        {lista.map((b) => (
          <article key={b.id} className="card admin-book-card">
            <BookCover book={b} className="admin-book-cover" />
            <div className="admin-book-info">
              <div className="admin-card-head">
                <strong>Vol. {b.id} — {b.title}</strong>
                <span className={b.active === false ? 'status-pill st-cancelado' : 'status-pill st-pago'}>
                  {b.active === false ? 'Arquivado' : 'Ativo'}
                </span>
              </div>
              <p>{colecaoNome(b.collection)}{b.pages ? ` · ${b.pages} páginas` : ''}</p>
              <b className="admin-card-price">{fmtBRL(b.price)}</b>
              <div className="admin-card-actions">{acoesLivro(b)}</div>
            </div>
          </article>
        ))}
        {lista.length === 0 && <p className="card admin-empty">Nenhum livro encontrado. Ajuste a busca ou a coleção.</p>}
      </div>
      {exclusao && (
        <div className="modal-backdrop" role="presentation" onClick={() => !exclusao.excluindo && setExclusao(null)}>
          <div className="modal admin-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="excluir-livro-titulo"
               onClick={(e) => e.stopPropagation()}>
            <h3 id="excluir-livro-titulo">🗑️ Excluir livro de vez?</h3>
            <p><strong>{exclusao.book.title}</strong> (Vol. {exclusao.book.id})</p>
            {exclusao.verificando ? <p>Verificando capítulos, acessos e pedidos...</p>
              : exclusao.bloqueios.length ? (
                <>
                  <p className="erro">⛔ Exclusão bloqueada: este livro {exclusao.bloqueios.join('; ')}.</p>
                  <p>Para tirar da loja sem apagar conteúdo pago, use <strong>Arquivar</strong>.</p>
                </>
              ) : (
                <>
                  <p>Este livro não tem capítulos, acessos nem pedidos. Para confirmar, digite o título exatamente:</p>
                  <label className="admin-confirm-label">Título do livro
                    <input value={exclusao.tituloDigitado} autoComplete="off"
                           onChange={(e) => setExclusao((atual) => ({ ...atual, tituloDigitado: e.target.value }))} />
                  </label>
                </>
              )}
            <div className="admin-confirm-actions">
              <button type="button" className="btn btn-ghost" disabled={exclusao.excluindo} onClick={() => setExclusao(null)}>Cancelar</button>
              {!exclusao.verificando && !exclusao.bloqueios.length && (
                <button type="button" className="btn btn-danger" disabled={exclusao.excluindo || exclusao.tituloDigitado !== exclusao.book.title}
                        onClick={confirmarExclusao}>{exclusao.excluindo ? 'Excluindo...' : 'Excluir de vez'}</button>
              )}
            </div>
          </div>
        </div>
      )}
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
        (avulso R$ 29,90 · coleções R$ 119,90–299,90 · catálogo R$ 697,00). Nunca coloque essa chave no site.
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
function Pedidos({ orders, offers = [], books = [], entitlements = [], visaoInicial = 'todos', mudarStatus, liberarDoPedido }) {
  const POR_PAGINA = 25;
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('todos');
  const [ordenacao, setOrdenacao] = useState('recentes');
  const [visao, setVisao] = useState(visaoInicial);
  const [pagina, setPagina] = useState(1);
  const [pendente, setPendente] = useState(null); // { order, status }
  const [salvandoStatus, setSalvandoStatus] = useState(false);

  useEffect(() => { setPagina(1); }, [busca, filtro, ordenacao, visao]);

  const pedirMudanca = (order, status) => {
    if (status === order.status) return;
    if (status === 'pago' || status === 'cancelado') { setPendente({ order, status }); return; }
    mudarStatus(order, status);
  };
  const confirmarMudanca = async () => {
    if (!pendente) return;
    setSalvandoStatus(true);
    const ok = await mudarStatus(pendente.order, pendente.status);
    setSalvandoStatus(false);
    if (ok) setPendente(null);
  };

  const ofertaTitulo = (order) => {
    const offer = offers.find((o) => o.id === order.offer_id)
      || catalogo.offers.find((o) => o.id === order.offer_id);
    if (order.offer_id === 'carrinho') return 'Carrinho de livros';
    const base = offer?.title || order.offer_id || 'Pedido';
    if (!order.book_id) return base;
    const livro = books.find((b) => Number(b.id) === Number(order.book_id))
      || catalogo.books.find((b) => Number(b.id) === Number(order.book_id));
    return livro ? `${base} · Vol. ${livro.id} — ${livro.title}` : `${base} (vol. ${order.book_id})`;
  };

  const categorias = useMemo(() => {
    const agora = Date.now();
    return new Map(orders.map((o) => [o.id, categoriaPedido(o, entitlements, offers, books, agora)]));
  }, [orders, entitlements, offers, books]);

  const fila = useMemo(() => {
    const resumo = {
      todos: { total: orders.length, valor: orders.reduce((s, o) => s + Number(o.amount || 0), 0) },
      recente: { total: 0, valor: 0 }, abandonado: { total: 0, valor: 0 }, pago_sem_acesso: { total: 0, valor: 0 },
    };
    orders.forEach((o) => {
      const categoria = categorias.get(o.id);
      if (categoria) { resumo[categoria].total += 1; resumo[categoria].valor += Number(o.amount || 0); }
    });
    return resumo;
  }, [orders, categorias]);

  const lista = useMemo(() => {
    const termo = normalizarBusca(busca);
    const termoDigitos = apenasDigitos(busca);
    const filtrados = orders.filter((o) => {
      if (visao !== 'todos' && categorias.get(o.id) !== visao) return false;
      if (filtro !== 'todos' && o.status !== filtro) return false;
      if (!termo) return true;
      const texto = normalizarBusca([o.customer_name, o.email, o.whatsapp, o.offer_id, ofertaTitulo(o)].join(' '));
      return texto.includes(termo)
        || (termoDigitos.length >= 3 && apenasDigitos(o.whatsapp).includes(termoDigitos));
    });
    const data = (o) => new Date(o.created_at || 0).getTime() || 0;
    return [...filtrados].sort((a, b) => {
      if (ordenacao === 'antigos') return data(a) - data(b);
      if (ordenacao === 'maior_valor') return Number(b.amount || 0) - Number(a.amount || 0);
      if (ordenacao === 'menor_valor') return Number(a.amount || 0) - Number(b.amount || 0);
      if (ordenacao === 'nome') return String(a.customer_name || a.email || '').localeCompare(String(b.customer_name || b.email || ''), 'pt-BR');
      return data(b) - data(a); // recentes
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, busca, filtro, ordenacao, visao, categorias, offers, books]);

  const totalPaginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  const paginaAtual = Math.min(pagina, totalPaginas);
  const inicio = (paginaAtual - 1) * POR_PAGINA;
  const paginaItens = lista.slice(inicio, inicio + POR_PAGINA);

  const botaoWhats = (order) => {
    const url = whatsappPedidoUrl(order, ofertaTitulo(order));
    return url
      ? <a className="btn btn-whats btn-small" href={url} target="_blank" rel="noreferrer">💬 WhatsApp</a>
      : <span className="fineprint">sem WhatsApp válido</span>;
  };
  const seletorStatus = (order) => (
    <select value={order.status} onChange={(e) => pedirMudanca(order, e.target.value)}
            aria-label={`Status do pedido de ${order.customer_name || order.email || 'cliente'}`}>
      {STATUS.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
    </select>
  );
  const entrega = (order) => {
    if (order.status !== 'pago') return <span className="fineprint">marque como pago</span>;
    const revisao = revisaoManualPedido(order);
    if (categorias.get(order.id) === 'pago_sem_acesso') {
      return (
        <span className="admin-delivery-actions">
          {revisao && <span className="status-pill st-aguardando_pagamento">⚠️ Revisão manual: {revisao}</span>}
          <button className="btn btn-gold btn-small" onClick={() => liberarDoPedido(order)}>🔑 Liberar acesso manualmente</button>
        </span>
      );
    }
    const acessosDoPedido = entitlements.filter((e) => e.active !== false && e.order_id === order.id);
    if (acessosDoPedido.some((e) => origemAcesso(e.source).startsWith('🤖'))) {
      return <span className="status-pill st-pago">🤖 Acesso liberado automaticamente</span>;
    }
    if (acessosDoPedido.length) {
      return <span className="status-pill st-pago">✋ Acesso liberado manualmente</span>;
    }
    return <span className="status-pill st-pago">✅ Acesso liberado</span>;
  };
  const paginacao = lista.length > POR_PAGINA && (
    <nav className="admin-pagination" aria-label="Páginas de pedidos">
      <button type="button" className="btn btn-ghost btn-small" disabled={paginaAtual <= 1}
              onClick={() => setPagina(paginaAtual - 1)}>← Anterior</button>
      <span>Página {paginaAtual} de {totalPaginas}</span>
      <button type="button" className="btn btn-ghost btn-small" disabled={paginaAtual >= totalPaginas}
              onClick={() => setPagina(paginaAtual + 1)}>Próxima →</button>
    </nav>
  );

  return (
    <>
      <div className="admin-queue-grid" role="group" aria-label="Fila de ação dos pedidos">
        <button type="button" className={visao === 'todos' ? 'card admin-queue-card active' : 'card admin-queue-card'}
                onClick={() => setVisao('todos')} aria-pressed={visao === 'todos'}>
          <span>🛒 Todos os pedidos</span><strong>{fila.todos.total}</strong>
          <small>{fmtBRL(fila.todos.valor)} no total</small>
        </button>
        {Object.entries(FILA_PEDIDOS).map(([id, item]) => (
          <button key={id} type="button" className={visao === id ? 'card admin-queue-card active' : 'card admin-queue-card'}
                  onClick={() => setVisao(id)} aria-pressed={visao === id}>
            <span>{item.rotulo}</span><strong>{fila[id].total}</strong>
            <small>{fmtBRL(fila[id].valor)} · {item.descricao}</small>
          </button>
        ))}
      </div>

      <div className="admin-toolbar admin-orders-toolbar">
        <input className="search admin-search" type="search" value={busca}
               onChange={(e) => setBusca(e.target.value)}
               placeholder="🔎 Buscar nome, e-mail ou WhatsApp..."
               aria-label="Buscar pedidos por nome, e-mail ou WhatsApp" />
        <select value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtrar por status">
          <option value="todos">Todos os status ({orders.length})</option>
          {STATUS.map((s) => (
            <option key={s} value={s}>{STATUS_LABEL[s]} ({orders.filter((o) => o.status === s).length})</option>
          ))}
        </select>
        <select value={ordenacao} onChange={(e) => setOrdenacao(e.target.value)} aria-label="Ordenar pedidos">
          <option value="recentes">Mais recentes</option>
          <option value="antigos">Mais antigos</option>
          <option value="maior_valor">Maior valor</option>
          <option value="menor_valor">Menor valor</option>
          <option value="nome">Nome (A–Z)</option>
        </select>
        <button className="btn btn-ghost btn-small" disabled={!lista.length}
                onClick={() => downloadCSV('pedidos-appfacil-livros.csv', lista)}>
          ⬇️ Exportar CSV ({lista.length})
        </button>
      </div>
      <p className="fineprint admin-result-count" role="status">
        {lista.length === 0
          ? 'Nenhum pedido encontrado nesta visão.'
          : `Mostrando ${inicio + 1}–${inicio + paginaItens.length} de ${lista.length} pedido(s), ${POR_PAGINA} por página.`}
      </p>

      <div className="table-wrap pedidos-table">
        <table className="table">
          <thead><tr><th>Cliente</th><th>Contato</th><th>Oferta</th><th>Valor</th><th>Status</th><th>Entrega</th><th>Data</th><th>Ações</th></tr></thead>
          <tbody>
            {paginaItens.map((o) => (
              <tr key={o.id}>
                <td><strong>{o.customer_name || '—'}</strong>
                  {categorias.get(o.id) && <><br /><span className="status-pill st-aguardando_pagamento">{FILA_PEDIDOS[categorias.get(o.id)].curto}</span></>}
                </td>
                <td>{o.email || '—'}{o.whatsapp ? <><br />{o.whatsapp}</> : null}</td>
                <td>{ofertaTitulo(o)}</td>
                <td>{fmtBRL(o.amount)}</td>
                <td>{seletorStatus(o)}</td>
                <td>{entrega(o)}</td>
                <td>{dataFmt(o.created_at)}</td>
                <td className="admin-actions">{botaoWhats(o)}</td>
              </tr>
            ))}
            {paginaItens.length === 0 && <tr><td colSpan="8">Nenhum pedido encontrado. Ajuste a busca, o status ou a fila acima.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="admin-order-cards" aria-label="Pedidos">
        {paginaItens.map((o) => (
          <article key={o.id} className="card admin-order-card">
            <div className="admin-card-head">
              <strong>{o.customer_name || 'Cliente sem nome'}</strong>
              <span className={`status-pill st-${o.status}`}>{STATUS_LABEL[o.status] || o.status}</span>
            </div>
            {categorias.get(o.id) && (
              <p className="admin-queue-tag">{FILA_PEDIDOS[categorias.get(o.id)].rotulo}</p>
            )}
            <p className="admin-order-offer">{ofertaTitulo(o)}</p>
            <div className="admin-order-meta">
              <span>💰 <b>{fmtBRL(o.amount)}</b></span>
              <span>🗓️ {dataFmt(o.created_at)}</span>
              {o.email && <span>✉️ {o.email}</span>}
              {o.whatsapp && <span>📱 {o.whatsapp}</span>}
            </div>
            <label className="admin-order-status">Status do pedido
              {seletorStatus(o)}
            </label>
            <div className="admin-card-actions">
              {entrega(o)}
              {botaoWhats(o)}
            </div>
          </article>
        ))}
        {paginaItens.length === 0 && (
          <p className="card admin-empty">Nenhum pedido encontrado. Ajuste a busca, o status ou a fila acima.</p>
        )}
      </div>
      {paginacao}

      {pendente && (
        <div className="modal-backdrop" role="presentation" onClick={() => !salvandoStatus && setPendente(null)}>
          <div className="modal admin-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirmar-status-titulo"
               onClick={(e) => e.stopPropagation()}>
            <h3 id="confirmar-status-titulo">{pendente.status === 'pago' ? '✅ Marcar pedido como pago?' : '🚫 Cancelar este pedido?'}</h3>
            <p><strong>{pendente.order.customer_name || pendente.order.email || 'Cliente'}</strong> · {ofertaTitulo(pendente.order)} · {fmtBRL(pendente.order.amount)}</p>
            <p>{pendente.status === 'pago'
              ? 'Confira se o pagamento caiu de verdade. Pagamento confirmado pela InfinitePay libera automaticamente; aqui é o caminho manual de reserva.'
              : 'O pedido sai da fila de ação. Nenhum acesso é liberado com esse cancelamento.'}</p>
            <div className="admin-confirm-actions">
              <button type="button" className="btn btn-ghost" disabled={salvandoStatus} onClick={() => setPendente(null)}>Voltar</button>
              <button type="button" className={pendente.status === 'pago' ? 'btn btn-gold' : 'btn btn-danger'}
                      disabled={salvandoStatus} onClick={confirmarMudanca}>
                {salvandoStatus ? 'Salvando...' : pendente.status === 'pago' ? 'Sim, está pago' : 'Sim, cancelar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ================= Clientes / Acessos =================
function ClientesAcessos({ clientes, books, entitlements, onLiberar, onAlternar }) {
  const [email, setEmail] = useState('');
  const [confirmando, setConfirmando] = useState(null);
  const [liberando, setLiberando] = useState(false);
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
          const em = email.trim().toLowerCase();
          if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) setConfirmando({ email: em, scope, book_id: bookId, collection });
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

      {confirmando && (
        <div className="modal-backdrop" role="presentation" onClick={() => !liberando && setConfirmando(null)}>
          <div className="modal admin-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirmar-acesso-titulo"
               onClick={(e) => e.stopPropagation()}>
            <h3 id="confirmar-acesso-titulo">🔑 Liberar este acesso?</h3>
            <p>Cliente: <strong>{confirmando.email}</strong></p>
            <p>Acesso: <strong>{confirmando.scope === 'catalog' ? 'Catálogo completo'
              : confirmando.scope === 'collection' ? 'Coleção: ' + colecaoNome(confirmando.collection)
              : 'Livro: ' + (books.find((b) => Number(b.id) === Number(confirmando.book_id))?.title || ('Vol. ' + confirmando.book_id))}</strong></p>
            <p>Confira o e-mail letra por letra: é com ele que o cliente entra na Minha Biblioteca.</p>
            <div className="admin-confirm-actions">
              <button type="button" className="btn btn-ghost" disabled={liberando} onClick={() => setConfirmando(null)}>Voltar</button>
              <button type="button" className="btn btn-gold" disabled={liberando} onClick={async () => {
                setLiberando(true);
                const ok = await onLiberar(confirmando);
                setLiberando(false);
                if (ok) { setConfirmando(null); setEmail(''); }
              }}>{liberando ? 'Liberando...' : 'Sim, liberar acesso'}</button>
            </div>
          </div>
        </div>
      )}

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
                <td>{origemAcesso(e.source)}</td><td>{dataFmt(e.created_at)}</td>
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
function LeadsQuiz({ leads, quiz, chat = [] }) {
  const [sub, setSub] = useState('leads');
  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState(null);
  const conversas = useMemo(() => {
    const grupos = new Map();
    [...chat].sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).forEach((m) => {
      if (!grupos.has(m.session_id)) grupos.set(m.session_id, []);
      grupos.get(m.session_id).push(m);
    });
    return [...grupos.entries()].map(([session_id, mensagens]) => {
      const ultima = mensagens[mensagens.length - 1];
      const leadMeta = mensagens.find((m) => m.metadata?.lead)?.metadata?.lead;
      const lead = leadMeta || leads.find((l) => l.source === 'chatbot'
        && mensagens.some((m) => m.intent === 'lead-capturado')
        && Math.abs(new Date(l.created_at) - new Date(ultima.created_at)) < 10 * 60 * 1000);
      return { session_id, mensagens, ultima, lead,
        dor: mensagens.find((m) => m.metadata?.pain)?.metadata?.pain || mensagens.find((m) => m.role === 'user')?.message || '—',
        humano: mensagens.some((m) => String(m.intent || '').includes('humano') || /humano|reembolso|não liberou/i.test(m.message || '')),
      };
    }).sort((a, b) => new Date(b.ultima.created_at) - new Date(a.ultima.created_at));
  }, [chat, leads]);
  const termo = normalizarBusca(busca);
  const conversasFiltradas = conversas.filter((c) => !termo
    || normalizarBusca([c.dor, c.lead?.name, c.lead?.email, c.lead?.whatsapp,
      ...c.mensagens.map((m) => m.message)].join(' ')).includes(termo));
  const chatCSV = chat.map((m) => ({ sessao: m.session_id, papel: m.role, mensagem: m.message,
    intencao: m.intent || '', livro: m.book_id || '', data: m.created_at }));
  const whatsappLead = (lead) => {
    let numero = apenasDigitos(lead?.whatsapp);
    if (numero.length === 10 || numero.length === 11) numero = `55${numero}`;
    return numero.length >= 12 && numero.length <= 13
      ? `https://wa.me/${numero}?text=${encodeURIComponent(`Olá, ${String(lead.name || '').split(/\s+/)[0]}! Aqui é da AppFácil Livros. Vi sua conversa no chatbot e posso te ajudar a escolher seu livro.`)}`
      : null;
  };
  return (
    <>
      <div className="chips admin-tabs">
        <button className={sub === 'leads' ? 'chip active' : 'chip'} onClick={() => setSub('leads')}>👥 Leads ({leads.length})</button>
        <button className={sub === 'chat' ? 'chip active' : 'chip'} onClick={() => setSub('chat')}>💬 Chatbot ({conversas.length})</button>
        <button className={sub === 'quiz' ? 'chip active' : 'chip'} onClick={() => setSub('quiz')}>🧭 Quiz ({quiz.length})</button>
        <button className="chip" onClick={() => downloadCSV('leads-appfacil-livros.csv', leads)}>⬇️ CSV leads</button>
        <button className="chip" onClick={() => downloadCSV('chatbot-appfacil-livros.csv', chatCSV)}>⬇️ CSV chat</button>
      </div>
      {sub === 'leads' ? (
        <Tabela cols={['Nome', 'E-mail', 'WhatsApp', 'Coleção', 'Origem', 'Data']}
                linhas={leads.map((l) => [l.name, l.email || '—', l.whatsapp || '—', l.collection ? colecaoNome(l.collection) : 'todas', l.source || 'funil', dataFmt(l.created_at)])}
                vazio="Nenhum lead ainda." />
      ) : sub === 'chat' ? (
        <div className="admin-card">
          <h3>💬 Conversas do chatbot</h3>
          <p className="section-sub">Histórico real agrupado por cliente. Contato só aparece quando a pessoa autorizou guardar.</p>
          <label className="admin-search">Buscar conversa
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome, dor, e-mail, WhatsApp ou palavra da conversa" />
          </label>
          {!chat.length && <div className="notice">Nenhuma conversa registrada ainda. Se a loja já recebeu mensagens, rode a migration 09 do chatbot no Supabase.</div>}
          <div className="admin-chat-list">
            {conversasFiltradas.map((c) => {
              const wa = whatsappLead(c.lead);
              const expandida = aberta === c.session_id;
              return (
                <article key={c.session_id} className="admin-chat-card">
                  <header>
                    <div>
                      <strong>{c.lead?.name || 'Visitante do chatbot'}</strong>
                      <small>{dataFmt(c.ultima.created_at)} · {c.mensagens.length} mensagens{c.humano ? ' · ⚠️ pediu/precisa humano' : ''}</small>
                      <p><b>Dor:</b> {c.dor}</p>
                      {c.lead && <p>{c.lead.email || ''}{c.lead.email && c.lead.whatsapp ? ' · ' : ''}{c.lead.whatsapp || ''}</p>}
                    </div>
                    <div className="admin-chat-actions">
                      {wa && <a className="btn btn-ghost btn-small" href={wa} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
                      <button className="btn btn-ghost btn-small" onClick={() => setAberta(expandida ? null : c.session_id)}>
                        {expandida ? 'Fechar' : 'Ver conversa'}
                      </button>
                    </div>
                  </header>
                  {expandida && (
                    <div className="admin-chat-transcript">
                      {c.mensagens.map((m) => (
                        <p key={m.id} className={m.role}>
                          <b>{m.role === 'user' ? 'Cliente' : m.role === 'bot' ? 'Assistente' : 'Sistema'}:</b> {m.message}
                          <small>{dataFmt(m.created_at)}{m.intent ? ` · ${m.intent}` : ''}</small>
                        </p>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
            {chat.length > 0 && !conversasFiltradas.length && <p>Nenhuma conversa encontrada para essa busca.</p>}
          </div>
        </div>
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

// ================= Lembretes de leitura =================
function Lembretes({ dados, modoLocal, dizer, adminToken, criar, salvar }) {
  const [nome,setNome]=useState('');
  const [dias,setDias]=useState(2);
  const [canais,setCanais]=useState({push:true,email:true,whatsapp:false});
  const [rodando,setRodando]=useState(false);
  const [resultado,setResultado]=useState('');
  const campaigns=dados.reminderCampaigns||[];
  const prefs=dados.reminderPrefs||[];
  const deliveries=dados.reminderDeliveries||[];
  const progress=dados.readingProgress||[];
  const titulo=(id)=>dados.books.find((b)=>Number(b.id)===Number(id))?.title||catalogo.books.find((b)=>b.id===Number(id))?.title||('Volume '+id);
  const parados=progress.filter((x)=>(x.percent||0)>0&&(x.percent||0)<100)
    .map((x)=>({...x,dias:Math.floor((Date.now()-new Date(x.last_read_at||x.updated_at).getTime())/86400000)}))
    .filter((x)=>x.dias>=2).sort((a,b)=>b.dias-a.dias);
  const consentiram=prefs.filter((x)=>x.enabled!==false&&(x.push_consent||x.email_consent||x.whatsapp_consent));
  const nova=async(e)=>{
    e.preventDefault();
    const lista=Object.entries(canais).filter(([,v])=>v).map(([k])=>k);
    if(!nome.trim()||!lista.length){dizer('⚠️ Dê um nome à campanha e escolha pelo menos um canal.');return;}
    try{ await criar({id:uuid(),name:nome.trim(),inactivity_days:Number(dias)||2,channels:lista,active:true});
      setNome(''); dizer('✅ Campanha criada e ativa. O cron diário cuida do resto, sem spam.'); }
    catch{ dizer('⚠️ Não consegui criar. Confira se a migration 10 já rodou no Supabase.'); }
  };
  const rodar=async(dry)=>{
    if(modoLocal||!adminToken){dizer('⚠️ Rodar de verdade precisa do Supabase conectado e você logado como admin.');return;}
    setRodando(true); setResultado('');
    try{
      const res=await fetch('/api/reminders/run'+(dry?'?dry_run=1':''),{method:'POST',headers:{Authorization:'Bearer '+adminToken}});
      const data=await res.json().catch(()=>({}));
      if(!res.ok) throw new Error(data.error||('Erro '+res.status));
      setResultado((dry?'🔎 Simulação: ':'✅ Rodada feita: ')+data.avaliados+' avaliado(s), '+data.enviados+' enviado(s), '+data.enfileirados+' na fila (canal sem provedor). Atualize a página para ver o histórico.');
    }catch(e){ setResultado('⚠️ '+e.message); }
    finally{ setRodando(false); }
  };
  const waManual=(d)=>{
    const pref=prefs.find((x)=>(x.user_email||'').toLowerCase()===(d.user_email||'').toLowerCase());
    let numero=apenasDigitos(pref?.whatsapp);
    if(numero.length===10||numero.length===11)numero='55'+numero;
    if(numero.length<12)return null;
    const texto='Olá! Aqui é da AppFácil Livros 📖 Você parou na página '+(d.page||'?')+' de “'+titulo(d.book_id)+'”. Que tal 10 minutinhos hoje para continuar de onde parou? '+window.location.origin+'/ler/'+d.book_id;
    return 'https://wa.me/'+numero+'?text='+encodeURIComponent(texto);
  };
  return (<div className="admin-card">
    <h3>🔔 Lembretes de leitura</h3>
    <p className="section-sub">Quem parou no meio do livro recebe um toque carinhoso com a página onde parou. Só com consentimento, no máximo 3 vezes por livro, intervalo mínimo de 72h e nada entre 21h e 8h. O cron roda todo dia às 9h (Recife).</p>
    {dados.reminderFonte==='sem-tabela'&&<div className="notice notice-erro">⚠️ Tabelas de lembrete ainda não existem no banco. Rode a migration <strong>20261217_10_lembrete_leitura.sql</strong> no Supabase para ativar.</div>}
    <div className="admin-stats">
      <article><strong>{consentiram.length}</strong><span>consentiram receber</span></article>
      <article><strong>{(dados.pushSubs||[]).filter((x)=>x.active!==false).length}</strong><span>aparelhos com push</span></article>
      <article><strong>{parados.length}</strong><span>parados há 2+ dias</span></article>
      <article><strong>{deliveries.filter((x)=>x.status==='sent').length}</strong><span>lembretes enviados</span></article>
    </div>
    <div className="admin-actions">
      <button type="button" className="btn btn-ghost" disabled={rodando} onClick={()=>rodar(true)}>🔎 Simular agora</button>
      <button type="button" className="btn btn-gold" disabled={rodando} onClick={()=>rodar(false)}>{rodando?'Rodando...':'▶️ Rodar lembretes agora'}</button>
    </div>
    {resultado&&<p className="notice" role="status">{resultado}</p>}
    <h4>Campanhas</h4>
    {campaigns.length===0?<p className="section-sub">Nenhuma campanha ainda. Crie a primeira abaixo.</p>:
      campaigns.map((c)=>(<div key={c.id} className="admin-reminder-row">
        <div><strong>{c.name}</strong><small>Após {c.inactivity_days} dia(s) sem ler · canais: {(c.channels||[]).join(', ')||'—'}</small></div>
        <button type="button" className="btn btn-ghost btn-small" onClick={async()=>{try{await salvar(c.id,{active:c.active===false});dizer(c.active===false?'✅ Campanha ativada.':'⏸️ Campanha pausada. Ninguém recebe até reativar.');}catch{dizer('⚠️ Não consegui salvar.');}}}>
          {c.active===false?'▶️ Ativar':'⏸️ Pausar'}</button>
      </div>))}
    <form className="form admin-reminder-form" onSubmit={nova}>
      <label>Nome da campanha<input value={nome} onChange={(e)=>setNome(e.target.value)} placeholder="Ex.: Volte a ler — janeiro" /></label>
      <label>Dias sem ler para lembrar<input type="number" min="1" max="60" value={dias} onChange={(e)=>setDias(e.target.value)} /></label>
      <div className="admin-reminder-channels">
        {['push','email','whatsapp'].map((c)=>(<label key={c}><input type="checkbox" checked={canais[c]} onChange={(e)=>setCanais({...canais,[c]:e.target.checked})} /> {c==='push'?'🔔 Push':c==='email'?'✉️ E-mail':'💬 WhatsApp'}</label>))}
      </div>
      <button className="btn btn-gold">Criar campanha</button>
    </form>
    <h4>Quem parou de ler (2+ dias)</h4>
    {parados.length===0?<p className="section-sub">Ninguém parado agora. 🎉</p>:parados.slice(0,30).map((x,i)=>(<div key={i} className="admin-reminder-row">
      <div><strong>{titulo(x.book_id)}</strong><small>{x.user_email} · página {x.page||'?'} de {x.total_pages||'?'} · {x.percent||0}% · há {x.dias} dia(s)</small></div>
    </div>))}
    <h4>Histórico de envios</h4>
    {deliveries.length===0?<p className="section-sub">Nenhum lembrete enviado ainda.</p>:deliveries.slice(0,50).map((d)=>{
      const wa=d.channel==='whatsapp'&&d.status==='queued'?waManual(d):null;
      return (<div key={d.id} className="admin-reminder-row">
        <div><strong>{titulo(d.book_id)}</strong><small>{d.user_email} · {d.channel} · etapa {d.stage} · pág. {d.page||'?'} · {d.status}{d.detail?' · '+d.detail:''} · {dataFmt(d.sent_at||d.created_at)}</small></div>
        {wa&&<a className="btn btn-ghost btn-small" href={wa} target="_blank" rel="noreferrer">💬 Enviar manual</a>}
      </div>);})}
    <p className="fineprint">Push precisa das chaves VAPID, e-mail do Resend e WhatsApp automático da API oficial da Meta (template aprovado). Sem provedor, o lembrete fica na fila aqui — nunca é fingido como enviado.</p>
  </div>);
}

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
    { indicador: 'Conversas chatbot', valor: new Set((dados.chat || []).map((m) => m.session_id)).size },
    { indicador: 'Cliques', valor: dados.clicksCount },
  ];
  const botoes = [
    ['📊 Resumo geral', 'resumo-appfacil-livros.csv', resumo],
    ['🛒 Pedidos', 'pedidos-appfacil-livros.csv', dados.orders],
    ['🧑 Clientes', 'clientes-appfacil-livros.csv', clientes],
    ['🔑 Acessos', 'acessos-appfacil-livros.csv', dados.entitlements || []],
    ['👥 Leads', 'leads-appfacil-livros.csv', dados.leads],
    ['🧭 Quiz', 'quiz-appfacil-livros.csv', dados.quiz],
    ['💬 Chatbot', 'chatbot-appfacil-livros.csv', dados.chat || []],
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
function Configuracoes({ settings, fonte, modoLocal, dizer, salvar, adminEmail, adminToken }) {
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
          <label className="admin-span2">Texto do topo da loja (vazio = texto atual)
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
      {!modoLocal && adminToken && <DefinirSenha adminEmail={adminEmail} adminToken={adminToken} dizer={dizer} />}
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

function DefinirSenha({ adminEmail, adminToken, dizer }) {
  const [nova, setNova] = useState('');
  const [nova2, setNova2] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erroSenha, setErroSenha] = useState('');
  const enviar = async (e) => {
    e.preventDefault(); setErroSenha('');
    if (nova.length < 8) { setErroSenha('Use pelo menos 8 caracteres, misturando letras e números.'); return; }
    if (nova !== nova2) { setErroSenha('As duas senhas não são iguais. Digite a mesma senha nos dois campos.'); return; }
    setSalvando(true);
    try {
      await updatePassword(adminToken, nova);
      setNova(''); setNova2('');
      dizer(`✅ Senha definida para ${adminEmail || 'seu e-mail'}! Da próxima vez, entre em /admin com e-mail e essa senha.`, 7000);
    } catch (err) { setErroSenha(err.message); } finally { setSalvando(false); }
  };
  return (
    <form className="card admin-form" onSubmit={enviar}>
      <h3>🔑 Definir / trocar minha senha</h3>
      <p className="fineprint">
        Você está logado como <strong>{adminEmail || 'administrador'}</strong>. Crie aqui a senha
        que você quer usar para entrar no painel com e-mail + senha (vale também se você entrou
        pelo link do e-mail). A senha fica só com você — não mande para ninguém.
      </p>
      <div className="admin-form-grid">
        <label>Nova senha (mínimo 8 caracteres)
          <input type="password" autoComplete="new-password" value={nova}
                 onChange={(e) => setNova(e.target.value)} required placeholder="Sua nova senha" />
        </label>
        <label>Repita a nova senha
          <input type="password" autoComplete="new-password" value={nova2}
                 onChange={(e) => setNova2(e.target.value)} required placeholder="Repita a mesma senha" />
        </label>
      </div>
      {erroSenha && <p className="erro" role="alert">{erroSenha}</p>}
      <div className="admin-form-actions">
        <button className="btn btn-gold" disabled={salvando}>{salvando ? 'Salvando senha...' : '✅ Salvar minha senha'}</button>
      </div>
    </form>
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
