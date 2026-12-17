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

function recommend(text, books, intro) {
  const found = searchBooks(books.filter((b) => b.active !== false), text)
    .slice(0, 3)
    .map((item) => item.book);
  if (!found.length) return null;
  return {
    text: intro || 'Pelo que você me contou, estes são os que mais combinam com a sua dor agora. Toque em um para ver a prévia gratuita antes de decidir:',
    books: found,
    actions: [],
    chips: ['Quanto custa?', 'Como recebo o livro?', 'Falar com humano'],
  };
}

/**
 * Responde uma mensagem do visitante.
 * @param {string} input texto livre ou chip tocado
 * @param {{books:Array,offers:Array,collections:Array,autor:string}} data catálogo real da loja
 * @param {{bookId?:number}} context livro da página atual, se houver
 * @returns {{text:string,books:Array,actions:Array,chips:Array}}
 */
export function answerChat(input, data, context = {}) {
  const books = (data?.books || []).filter((b) => b.active !== false);
  const offers = data?.offers || [];
  const collections = data?.collections || [];
  const text = normalize(input);
  const current = books.find((b) => b.id === Number(context.bookId));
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
      text: `Olá! 👋 Sou o assistente da AppFácil Livros. São ${books.length} livros práticos em ${collections.length} coleções, com prévia gratuita em todos. Qual é a sua maior dor hoje?`,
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
    const rec = recommend(text.replace(/comprar|quero|esse|este/g, ' '), books);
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
  const rec = recommend(input, books);
  if (rec) return rec;

  // Não entendeu: não inventa, oferece caminhos e humano.
  return {
    text: 'Não quero te indicar qualquer coisa. Me conta com outras palavras qual é a dor — por exemplo "vender mais pelo celular", "sair das dívidas" ou "fortalecer a fé" — ou toque em um tema abaixo. Se preferir, chamo um humano no WhatsApp.',
    books: [],
    actions: [human],
    chips: CHAT_CHIPS,
  };
}
