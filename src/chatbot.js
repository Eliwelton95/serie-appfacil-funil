// Chatbot da AppFácil Livros — motor de respostas 100% baseado no catálogo.
//
// Sem IA externa e sem inventar: preços, páginas, coleções e sinopses vêm
// dos dados reais passados pela loja (catálogo embutido mesclado com o
// Supabase). O que o robô não sabe (reembolso, desconto fora das ofertas,
// prazo de resposta humana etc.), ele encaminha para o WhatsApp humano.

import { normalize, searchBooks } from './discovery.js';

export const fmtChatBRL = (v) =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const CHAT_CHIPS = [
  'Quero vender mais',
  'Preciso sair das dívidas',
  'Livros de fé e família',
  'Quanto custa?',
  'Como recebo o livro?',
  'Falar com humano',
];

const has = (text, ...terms) => terms.some((t) => text.includes(t));

export function createChatState(context = {}) {
  return {
    version: 2, stage: 'descoberta', turns: 0, name: '', pain: '', goal: '',
    urgency: '', budget: '', recommendedIds: [], selectedBookId: Number(context.bookId) || null,
    lastIntent: '', objections: [], awaiting: null,
    contact: { name: '', email: '', whatsapp: '' }, consent: false, leadCaptured: false,
  };
}
const cloneState = (state, context) => ({ ...createChatState(context), ...(state || {}),
  contact: { ...createChatState().contact, ...(state?.contact || {}) },
  recommendedIds: [...(state?.recommendedIds || [])], objections: [...(state?.objections || [])] });
const firstName = (state) => String(state.name || '').trim().split(/\s+/)[0] || '';
const hello = (state) => firstName(state) ? `${firstName(state)}, ` : '';
const parseEmail = (raw) => String(raw || '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0].toLowerCase() || '';
const parsePhone = (raw) => {
  const d = String(raw || '').replace(/\D/g, '');
  const local = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
  return local.length === 10 || local.length === 11 ? local : '';
};
const parseName = (raw) => {
  const m = String(raw || '').trim().match(/(?:meu nome (?:é|eh)|me chamo|sou (?:o|a)?)\s+([A-Za-zÀ-ÖØ-öø-ÿ]+(?:\s+[A-Za-zÀ-ÖØ-öø-ÿ]+){0,2})/i);
  if (m) return m[1].trim();
  const clean = String(raw || '').trim();
  return /^[A-Za-zÀ-ÖØ-öø-ÿ]+(?:\s+[A-Za-zÀ-ÖØ-öø-ÿ]+){0,2}$/.test(clean) && clean.length >= 2 ? clean : '';
};
const isYes = (t) => /^(sim|pode|quero|autorizo|aceito|ok|beleza|isso|esse|essa|manda|envia)(\b|!|\.)/.test(t);
const isNo = (t) => /^(nao|não|agora nao|depois|prefiro nao|sem contato)(\b|!|\.)/.test(t);

const words = (text) => new Set(text.split(' ').filter(Boolean));

function offerById(offers, id) {
  return (offers || []).find((o) => o.id === id && o.active !== false);
}

function bookActions(book) {
  return [
    { label: '👀 Ver prévia grátis', href: `/livro/${book.id}?previa=1`, kind: 'preview' },
    { label: `🛒 Comprar · ${fmtChatBRL(book.price)}`, href: `/livro/${book.id}?comprar=1`, kind: 'buy' },
  ];
}

function recommend(text, books, intro, state) {
  const found = searchBooks(books.filter((b) => b.active !== false), text)
    .slice(0, 3)
    .map((item) => item.book);
  if (!found.length) return null;
  if (state) {
    state.recommendedIds = found.map((b) => b.id);
    state.selectedBookId = found[0]?.id || state.selectedBookId;
    state.stage = 'recomendacao'; state.awaiting = 'escolha'; state.lastIntent = 'recomendacao';
  }
  const first = found[0];
  return {
    text: intro || `${state ? hello(state) : ''}entendi sua dor. Para não te confundir, minha indicação é começar por 1 livro só: "${first.title}" (${first.pages} páginas, ${fmtChatBRL(first.price)}).\nFolheie a prévia gratuita; se fizer sentido, você compra esse e já começa. Deixei outras opções abaixo só como alternativa.`,
    books: found,
    actions: [],
    chips: ['Ver prévia do primeiro', 'Comprar o primeiro', 'Achei caro', 'Outro tema'],
  };
}

/**
 * Responde uma mensagem do visitante.
 * @param {string} input texto livre ou chip tocado
 * @param {{books:Array,offers:Array,collections:Array,autor:string}} data catálogo real da loja
 * @param {{bookId?:number}} context livro da página atual, se houver
 * @returns {{text:string,books:Array,actions:Array,chips:Array}}
 */
function answerChatBase(input, data, context = {}) {
  const state = context.state || createChatState(context);
  const books = (data?.books || []).filter((b) => b.active !== false);
  const offers = data?.offers || [];
  const collections = data?.collections || [];
  const text = normalize(input);
  const current = books.find((b) => b.id === Number(context.bookId || state.selectedBookId));
  const avulso = offerById(offers, 'avulso');
  const bundle = offerById(offers, 'catalogo-completo');
  const human = {
    label: '💬 Falar com humano no WhatsApp',
    href: '__WHATSAPP__',
    kind: 'whatsapp',
  };

  if (!text) {
    return {
      text: 'Me conta sua maior dor hoje — vender mais, organizar o dinheiro, fé e família, tecnologia — que eu indico o livro certo para você.',
      books: [], actions: [], chips: CHAT_CHIPS,
    };
  }

  // Humano / suporte que o robô não deve inventar.
  if (has(text, 'humano', 'atendente', 'pessoa de verdade', 'whatsapp', 'reembolso', 'devolucao', 'estorno', 'cancelar compra', 'problema no pagamento', 'paguei e nao', 'nao liberou', 'nao chegou', 'cupom', 'desconto fora')) {
    return {
      text: 'Isso eu prefiro que uma pessoa resolva com você, sem chute. Toque abaixo e fale direto com a AppFácil Livros no WhatsApp — se for sobre uma compra, já mande o comprovante e o e-mail usado.',
      books: [], actions: [human], chips: ['Quanto custa?', 'Como recebo o livro?'],
    };
  }

  // Saudação.
  if (words(text).size <= 3 && has(text, 'oi', 'ola', 'bom dia', 'boa tarde', 'boa noite', 'hey')) {
    return {
      text: `Olá${firstName(state) ? ', ' + firstName(state) : ''}! 👋 Sou o assistente da AppFácil Livros. São ${books.length} livros práticos em ${collections.length} coleções, com prévia gratuita em todos. Qual é a sua maior dor hoje?`,
      books: [], actions: [], chips: CHAT_CHIPS,
    };
  }

  // Preços e ofertas — sempre dos dados reais.
  if (has(text, 'quanto custa', 'preco', 'valor', 'quanto e', 'promocao', 'oferta', 'colecao completa', 'catalogo completo', 'todos os livros', 'pacote')) {
    const linhas = [];
    if (avulso) linhas.push(`• Livro avulso: ${fmtChatBRL(avulso.price)}`);
    for (const offer of offers.filter((o) => o.kind === 'collection' && o.active !== false)) {
      linhas.push(`• ${offer.title}: ${fmtChatBRL(offer.price)}${offer.compare_at ? ` (de ${fmtChatBRL(offer.compare_at)})` : ''}`);
    }
    if (bundle) {
      const porLivro = books.length ? bundle.price / books.length : 0;
      linhas.push(`• ${bundle.title}: ${fmtChatBRL(bundle.price)}${bundle.compare_at ? ` (de ${fmtChatBRL(bundle.compare_at)})` : ''} — ${fmtChatBRL(porLivro)} por livro`);
    }
    return {
      text: `Preços de hoje, sem pegadinha:\n${linhas.join('\n')}\nPagamento no Pix ou cartão em até 12x pela InfinitePay. Quer que eu indique por onde começar?`,
      books: [],
      actions: [{ label: '🏷️ Ver ofertas na loja', href: '/#ofertas', kind: 'link' }],
      chips: ['Quero vender mais', 'Livros de fé e família', 'Como recebo o livro?'],
    };
  }

  // Pagamento.
  if (has(text, 'pix', 'cartao', 'parcela', 'parcelar', 'pagar', 'pagamento', 'boleto')) {
    return {
      text: `O pagamento é pela InfinitePay: Pix ou cartão em até 12x${avulso ? `, e o livro avulso sai por ${fmtChatBRL(avulso.price)}` : ''}. Você escolhe o livro, toca em Comprar, informa nome e e-mail e conclui no checkout seguro. Se preferir, também dá para concluir pelo WhatsApp humano.`,
      books: current ? [current] : [],
      actions: current ? bookActions(current) : [{ label: '📚 Ver o catálogo', href: '/#catalogo', kind: 'link' }, human],
      chips: ['Quanto custa?', 'Como recebo o livro?'],
    };
  }

  // Entrega / biblioteca / formato.
  if (has(text, 'como recebo', 'entrega', 'biblioteca', 'pdf', 'baixar', 'download', 'fisico', 'impresso', 'correio', 'frete', 'onde leio', 'como leio', 'acesso')) {
    return {
      text: 'É tudo digital, sem frete e sem esperar correio: você paga, a confirmação chega e o livro é liberado na sua Minha Biblioteca, para ler no celular ou computador com o progresso salvo. Não enviamos o PDF final — a leitura é dentro da plataforma, protegida. E antes de comprar, todo livro tem prévia gratuita.',
      books: [],
      actions: [
        { label: '📖 Abrir Minha Biblioteca', href: '/minha-biblioteca', kind: 'link' },
        { label: '📚 Ver livros com prévia', href: '/#catalogo', kind: 'link' },
      ],
      chips: ['Quanto custa?', 'Quero vender mais', 'Falar com humano'],
    };
  }

  // Prévia.
  if (has(text, 'previa', 'amostra', 'degustacao', 'ler antes', 'trecho', 'folhear', 'primeiras paginas')) {
    if (current) {
      return {
        text: `Tem prévia gratuita sim — e é das páginas reais de "${current.title}" (${current.pages} páginas). Toque abaixo para folhear o começo e sentir o gostinho antes de comprar.`,
        books: [current],
        actions: bookActions(current),
        chips: ['Quanto custa?', 'Como recebo o livro?'],
      };
    }
    return {
      text: 'Todos os livros têm prévia gratuita com trechos e primeiras páginas reais — você folheia antes de pagar. Me diga o tema que eu já trago os certos para você provar.',
      books: [],
      actions: [{ label: '📚 Ver livros com prévia', href: '/#catalogo', kind: 'link' }],
      chips: CHAT_CHIPS.slice(0, 4),
    };
  }

  // Comprar (com ou sem livro da página atual).
  if (has(text, 'comprar', 'quero esse', 'quero este', 'fechar pedido', 'finalizar')) {
    if (current) {
      return {
        text: `Boa escolha: "${current.title}" (Vol. ${current.id}, ${current.pages} páginas) sai por ${fmtChatBRL(current.price)} no Pix ou cartão em até 12x. Toque em Comprar e eu abro o checkout para você.`,
        books: [current],
        actions: bookActions(current),
        chips: ['Como recebo o livro?', 'Falar com humano'],
      };
    }
    const rec = recommend(text.replace(/comprar|quero|esse|este/g, ' '), books, null, state);
    if (rec) return rec;
    return {
      text: 'Vamos lá! Me diga o tema ou a dor — vender mais, dívidas, fé, foco — que eu trago o livro certo com o botão de compra. Se já sabe qual quer, toque em um tema abaixo.',
      books: [], actions: [], chips: CHAT_CHIPS.slice(0, 4),
    };
  }

  // Coleções.
  if (has(text, 'colecoes', 'categorias', 'quais temas', 'assuntos')) {
    const linhas = collections.map((c) => {
      const qtd = books.filter((b) => b.collection === c.id).length;
      const offer = offerById(offers, 'colecao-' + c.id);
      return `• ${c.icone || '📚'} ${c.nome} — ${qtd} livros${offer ? ` · coleção por ${fmtChatBRL(offer.price)}` : ''}`;
    });
    return {
      text: `São ${collections.length} coleções:\n${linhas.join('\n')}\nQual dessas conversa com o seu momento?`,
      books: [],
      actions: [{ label: '📚 Ver o catálogo', href: '/#catalogo', kind: 'link' }],
      chips: CHAT_CHIPS.slice(0, 4),
    };
  }

  // Autor / confiança.
  if (has(text, 'autor', 'quem escreveu', 'quem e voce', 'confiavel', 'seguro')) {
    return {
      text: `Os livros são de ${data?.autor || 'Eliwelton Severino dos Santos'}, autor identificado na loja, com WhatsApp comercial para falar com humano. O pagamento é pela InfinitePay (Pix ou cartão em até 12x) e todo livro tem prévia gratuita para você conferir antes de pagar.`,
      books: [], actions: [human], chips: ['Quanto custa?', 'Quero vender mais'],
    };
  }

  // Volume específico: "volume 12", "vol 43", "livro 7".
  const volMatch = text.match(/\b(?:volume|vol|livro)\s*(\d{1,2})\b/);
  if (volMatch) {
    const book = books.find((b) => b.id === Number(volMatch[1]));
    if (book) {
      return {
        text: `O Vol. ${book.id} é "${book.title}" (${book.collection_name}, ${book.pages} páginas, ${fmtChatBRL(book.price)}). ${book.description}`,
        books: [book],
        actions: bookActions(book),
        chips: ['Como recebo o livro?', 'Quanto custa?'],
      };
    }
    return {
      text: `Esse volume não existe: o catálogo vai do Vol. 1 ao Vol. ${books.length}. Me diga o tema que eu indico o certo.`,
      books: [], actions: [], chips: CHAT_CHIPS.slice(0, 4),
    };
  }

  // Dor / tema / título: busca por intenção do motor de descoberta.
  const rec = recommend(input, books, null, state);
  if (rec) return rec;

  // Não entendeu: não inventa, oferece caminhos e humano.
  return {
    text: 'Não quero te indicar qualquer coisa. Me conta com outras palavras qual é a dor — por exemplo "vender mais pelo celular", "sair das dívidas" ou "fortalecer a fé" — ou toque em um tema abaixo. Se preferir, chamo um humano no WhatsApp.',
    books: [],
    actions: [human],
    chips: CHAT_CHIPS,
  };
}

/**
 * Conversa com memória: entende contexto, objeções e captura lead com
 * consentimento explícito. O estado é serializável e fica no aparelho;
 * o histórico/lead são persistidos pela camada da interface.
 */
export function answerChat(input, data, context = {}, previousState = null) {
  const state = cloneState(previousState, context);
  const raw = String(input || '').trim();
  const text = normalize(raw);
  const books = (data?.books || []).filter((b) => b.active !== false);
  const offers = data?.offers || [];
  const avulso = offerById(offers, 'avulso');
  const bundle = offerById(offers, 'catalogo-completo');
  const human = { label: '💬 Falar com humano no WhatsApp', href: '__WHATSAPP__', kind: 'whatsapp' };
  const selected = () => books.find((b) => b.id === Number(state.selectedBookId));
  const finish = (reply, intent = 'conversa') => {
    state.lastIntent = intent;
    return { books: [], actions: [], chips: CHAT_CHIPS, ...reply, intent, state };
  };
  state.turns += 1;
  if (context.bookId) state.selectedBookId = Number(context.bookId);

  // Captura de contato: nunca salva sem consentimento explícito.
  if (state.awaiting === 'contato') {
    const email = parseEmail(raw);
    const whatsapp = parsePhone(raw);
    const nome = parseName(raw.replace(email, '').replace(/[\d()+\-\s]{8,}/g, ' '));
    if (nome) { state.name = nome; state.contact.name = nome; }
    if (email) state.contact.email = email;
    if (whatsapp) state.contact.whatsapp = whatsapp;
    if (!email && !whatsapp) {
      return finish({
        text: 'Não consegui identificar um e-mail ou WhatsApp válido. Pode mandar só um dos dois? Exemplo: nome@email.com ou (81) 99999-9999.',
        chips: ['Falar com humano', 'Não quero deixar contato'],
      }, 'captura-contato');
    }
    state.awaiting = 'consentimento';
    return finish({
      text: `Perfeito${state.name ? ', ' + firstName(state) : ''}. Posso guardar seu contato para a AppFácil Livros te enviar esta recomendação e te ajudar na compra? Sem spam e sem vender seus dados.`,
      chips: ['Sim, autorizo guardar', 'Não quero deixar contato'],
    }, 'consentimento');
  }
  if (state.awaiting === 'consentimento') {
    if (isYes(text)) {
      state.consent = true; state.leadCaptured = true; state.awaiting = null; state.stage = 'lead';
      const book = selected();
      return finish({
        text: `Pronto, ${firstName(state) || 'obrigado'}! Guardei sua recomendação${book ? ` de "${book.title}"` : ''}. Se quiser, já pode folhear a prévia ou comprar agora; um humano também pode continuar com você no WhatsApp.`,
        books: book ? [book] : [], actions: book ? bookActions(book) : [human],
        chips: ['Como recebo o livro?', 'Quanto custa?', 'Falar com humano'],
        lead: {
          name: state.contact.name || state.name || 'Cliente do chatbot',
          email: state.contact.email || null, whatsapp: state.contact.whatsapp || null,
          collection: book?.collection || null, source: 'chatbot', consent: true,
          pain: state.pain, recommendedIds: state.recommendedIds, selectedBookId: state.selectedBookId,
        },
      }, 'lead-capturado');
    }
    state.awaiting = null; state.contact = { name: state.name, email: '', whatsapp: '' };
    return finish({
      text: 'Sem problema, não guardei seu contato. A gente continua por aqui: quer ver a prévia, saber o preço ou falar com humano?',
      books: selected() ? [selected()] : [], chips: ['Ver prévia grátis', 'Quanto custa?', 'Falar com humano'],
    }, 'sem-consentimento');
  }
  if (has(text, 'nao quero deixar contato', 'sem contato')) {
    state.awaiting = null;
    return finish({ text: 'Tudo bem, sem contato e sem insistência. Como posso te ajudar por aqui?', chips: CHAT_CHIPS }, 'sem-contato');
  }
  if (has(text, 'salvar recomendacao', 'manda pra mim', 'me manda', 'quero receber', 'me chama', 'guardar recomendacao')) {
    if (state.leadCaptured) return finish({ text: 'Sua recomendação já está guardada. Quer ver a prévia ou concluir a compra?', books: selected() ? [selected()] : [], actions: selected() ? bookActions(selected()) : [] }, 'lead-existente');
    state.awaiting = 'contato'; state.stage = 'captura';
    return finish({
      text: `${hello(state)}me passa seu nome e um WhatsApp ou e-mail que eu guardo esta recomendação para você. Só uso com sua autorização na próxima mensagem.`,
      chips: ['Falar com humano', 'Não quero deixar contato'],
    }, 'captura-contato');
  }

  // Nome apresentado naturalmente.
  const nomeApresentado = parseName(raw);
  if (nomeApresentado && has(text, 'meu nome', 'me chamo', 'sou ')) {
    state.name = nomeApresentado; state.contact.name = nomeApresentado;
    if (!state.pain) return finish({
      text: `Prazer, ${firstName(state)}! Para eu não indicar qualquer livro: hoje sua maior dor é vender mais, organizar dinheiro, fé/família ou tecnologia?`,
      chips: ['Quero vender mais', 'Preciso sair das dívidas', 'Livros de fé e família', 'Quero usar IA'],
    }, 'descoberta');
  }

  // Saída fácil e respeitosa: não insiste depois do não.
  if (has(text, 'so estou olhando', 'só estou olhando', 'agora nao', 'agora não', 'quero olhar sozinho', 'deixa eu olhar')) {
    state.stage = 'pausa'; state.awaiting = null;
    return finish({
      text: 'Perfeito, fique à vontade. Não vou insistir. Se travar na escolha, toque no botão do chat que eu te ajudo a achar 1 livro pela sua dor.',
      chips: [],
    }, 'pausa');
  }
  // Fechamento direto do livro já escolhido/recomendado.
  if (selected() && has(text, 'comprar esse livro', 'comprar este livro', 'quero comprar esse', 'comprar agora')) {
    const book = selected();
    state.stage = 'checkout'; state.awaiting = null;
    return finish({
      text: `Ótimo. Vamos fechar só "${book.title}" por ${fmtChatBRL(book.price)} no Pix ou cartão em até 12x. Toque em Comprar abaixo; depois da confirmação, ele libera na sua Minha Biblioteca.`,
      books: [book], actions: bookActions(book),
      chips: ['Ver prévia grátis', 'Como recebo o livro?', 'Falar com humano'],
    }, 'checkout');
  }

  // Escolhas contextuais sobre recomendações anteriores.
  const ordem = text.match(/\b(primeiro|segundo|terceiro|1|2|3)\b/);
  if (state.recommendedIds.length && (ordem || has(text, 'esse ai', 'esse mesmo', 'este mesmo', 'o primeiro'))) {
    const idx = ordem ? ({ primeiro: 0, segundo: 1, terceiro: 2, 1: 0, 2: 1, 3: 2 }[ordem[1]] || 0) : 0;
    const book = books.find((b) => b.id === state.recommendedIds[idx]) || selected();
    if (book) {
      state.selectedBookId = book.id; state.awaiting = null; state.stage = 'decisao';
      const querPrevia = has(text, 'previa', 'folhear', 'ler antes');
      const querComprar = has(text, 'comprar', 'fechar', 'checkout');
      if (querComprar) state.stage = 'checkout';
      return finish({
        text: querComprar
          ? `Perfeito. Toque em Comprar para fechar só "${book.title}" por ${fmtChatBRL(book.price)} no Pix ou cartão em até 12x. Após a confirmação, ele entra na sua Minha Biblioteca.`
          : querPrevia
            ? `Boa, ${hello(state)}vamos de "${book.title}". A prévia é gratuita e mostra páginas reais antes de você pagar. Se gostar, volte e toque em Comprar esse livro.`
            : `Boa escolha${state.name ? ', ' + firstName(state) : ''}: "${book.title}" tem ${book.pages} páginas e sai por ${fmtChatBRL(book.price)}. Quer folhear a prévia ou já comprar?`,
        books: [book], actions: bookActions(book),
        chips: querPrevia ? ['Comprar esse livro', 'Achei caro', 'Outro tema'] : ['Salvar recomendação', 'Como recebo o livro?', 'Falar com humano'],
      }, querComprar ? 'checkout' : querPrevia ? 'previa' : 'escolha');
    }
  }
  if (state.stage === 'recomendacao' && isYes(text)) {
    const book = selected();
    if (book) return finish({
      text: `Então vamos pelo caminho seguro: folheie a prévia de "${book.title}" e só compre se fizer sentido para você.`,
      books: [book], actions: bookActions(book), chips: ['Comprar esse livro', 'Achei caro', 'Outro tema'],
    }, 'previa');
  }
  if (state.stage === 'recomendacao' && isNo(text)) {
    return finish({
      text: 'Entendi. O que pesou mais: preço, falta de tempo, formato digital ou não era esse o tema?',
      chips: ['Achei caro', 'Não tenho tempo', 'Prefiro livro físico', 'Outro tema'],
    }, 'objecao-descoberta');
  }
  if (has(text, 'outro tema', 'outra opcao', 'outro livro', 'nao era isso')) {
    state.stage = 'descoberta'; state.awaiting = null; state.recommendedIds = [];
    return finish({
      text: 'Sem problema, a gente muda a rota. Qual resultado você quer primeiro: vender mais, sair do aperto, fortalecer fé/família ou ganhar tempo com tecnologia?',
      chips: ['Quero vender mais', 'Preciso sair das dívidas', 'Livros de fé e família', 'Quero usar IA'],
    }, 'descoberta');
  }

  // Objeções reais, sem promessa milagrosa e sem inventar política.
  const objection = (key, reply) => {
    if (!state.objections.includes(key)) state.objections.push(key);
    state.stage = 'objecao';
    return finish(reply, 'objecao-' + key);
  };
  if (has(text, 'caro', 'sem dinheiro', 'nao tenho dinheiro', 'fora do orcamento', 'mais barato')) {
    const book = selected();
    return objection('preco', {
      text: `${hello(state)}entendo. Você não precisa começar pelo pacote: um livro avulso é ${avulso ? fmtChatBRL(avulso.price) : 'o menor valor da loja'}, com prévia gratuita antes e Pix ou cartão em até 12x. ${bundle ? `O catálogo completo só vale a pena se você for usar vários temas (${fmtChatBRL(bundle.price)}).` : ''} Quer começar por um só?`,
      books: book ? [book] : [], actions: book ? bookActions(book) : [{ label: '📚 Ver livros', href: '/#catalogo', kind: 'link' }],
      chips: ['Ver prévia grátis', 'Salvar recomendação', 'Falar com humano'],
    });
  }
  if (has(text, 'sem tempo', 'nao tenho tempo', 'muito ocupado', 'nao consigo ler', 'leitura longa')) {
    const curto = [...books].sort((a, b) => (a.pages || 999) - (b.pages || 999))[0];
    const book = selected() || curto;
    return objection('tempo', {
      text: `Faz sentido. A proposta é leitura prática em passos curtos, no celular e com progresso salvo — dá para ler um capítulo por vez, sem compromisso de terminar de uma vez. ${book ? `"${book.title}" tem ${book.pages} páginas; folheie a prévia e veja se o ritmo combina com você.` : ''}`,
      books: book ? [book] : [], actions: book ? bookActions(book) : [],
      chips: ['Ver prévia grátis', 'Salvar recomendação', 'Outro tema'],
    });
  }
  if (has(text, 'livro fisico', 'prefiro fisico', 'papel', 'impresso', 'nao gosto de digital', 'pdf')) {
    return objection('formato', {
      text: 'Aqui a entrega é digital na Minha Biblioteca, para ler no celular ou computador com progresso salvo; Não enviamos o PDF final nem livro físico pelo correio. Se isso não combina com você, melhor saber agora do que comprar frustrado. Quer testar a prévia no celular ou falar com humano?',
      books: selected() ? [selected()] : [], actions: [...(selected() ? bookActions(selected()) : []), human],
      chips: ['Ver prévia grátis', 'Falar com humano'],
    });
  }
  if (has(text, 'funciona mesmo', 'sera que funciona', 'resultado', 'garantia', 'vale a pena', 'confiavel', 'golpe', 'medo')) {
    return objection('confianca', {
      text: 'Não vou prometer milagre: livro ajuda quando vira ação. Por isso todo título tem prévia gratuita, preço aberto, autor identificado e pagamento pela InfinitePay. Folheie antes, veja se a linguagem combina com você e só compre se fizer sentido. Para garantia/reembolso, um humano confirma a política vigente sem chute.',
      books: selected() ? [selected()] : [], actions: [...(selected() ? bookActions(selected()) : []), human],
      chips: ['Ver prévia grátis', 'Falar com humano', 'Quanto custa?'],
    });
  }
  if (has(text, 'vou pensar', 'depois eu vejo', 'mais tarde', 'agora nao')) {
    return objection('adiamento', {
      text: 'Claro, sem pressão. Quer que eu guarde esta recomendação para você não perder o fio? Aí você decide com calma.',
      books: selected() ? [selected()] : [], chips: ['Salvar recomendação', 'Ver prévia grátis', 'Falar com humano'],
    });
  }
  if (has(text, 'ja tenho livro', 'ja comprei', 'tenho muitos livros', 'nao preciso')) {
    return objection('ja-tem', {
      text: 'Então não faz sentido empurrar outro. Se um dia travar numa dor específica, me chama que indico só o livro daquele problema — e você confere a prévia antes.',
      chips: CHAT_CHIPS,
    });
  }

  // Descoberta quando a dor ainda está vaga.
  if (has(text, 'melhorar de vida', 'ter sucesso', 'mudar de vida', 'nao sei', 'me ajuda a escolher', 'qual livro')) {
    state.stage = 'descoberta';
    return finish({
      text: `${hello(state)}vamos afinar para eu acertar: hoje o que mais pesa — dinheiro/vendas, dívidas, fé/família, foco ou tecnologia?`,
      chips: ['Quero vender mais', 'Preciso sair das dívidas', 'Livros de fé e família', 'Preciso de foco', 'Quero usar IA'],
    }, 'descoberta');
  }

  const reply = answerChatBase(raw, data, { ...context, bookId: context.bookId || state.selectedBookId, state });
  if (reply.books?.length && !state.pain) state.pain = raw.slice(0, 160);
  if (reply.books?.length) {
    state.recommendedIds = reply.books.map((b) => b.id);
    state.selectedBookId = reply.books[0].id;
    if (!state.pain) state.pain = raw.slice(0, 160);
  }
  return finish(reply, reply.books?.length ? 'recomendacao' : 'conversa');
}
