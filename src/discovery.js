// Descoberta inteligente da AppFácil Livros.
// Funções puras (sem rede e sem inventar avaliações): a busca entende
// intenção em português, recomenda a partir do que a pessoa viu/colocou
// no carrinho neste aparelho e compara livros pelos dados reais do catálogo.

export const normalize = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const STOP = new Set(['a','o','as','os','de','do','da','dos','das','e','em','para','pra','com','sem','um','uma','que','como','meu','minha','quero','preciso','livro','livros']);

// Intenção -> termos que aparecem nos títulos/sinopses reais do catálogo.
const SYNONYMS = {
  vender: ['vendas','venda','clientes','whatsapp','marketing','anuncios','copywriting','atendimento','negociacao'],
  venda: ['vendas','clientes','whatsapp','marketing','anuncios'],
  cliente: ['clientes','atendimento','vendas','fideliza','whatsapp'],
  clientes: ['atendimento','vendas','fideliza','whatsapp'],
  dinheiro: ['lucro','financas','financeiro','caixa','precificacao','markup','dividas','gestao'],
  lucro: ['markup','precificacao','financeiro','caixa','gestao'],
  preco: ['precificacao','markup','lucro'],
  divida: ['dividas','financeiro','caixa','controle'],
  dividas: ['financeiro','caixa','controle'],
  anuncio: ['anuncios','facebook','ads','trafego','marketing'],
  anuncios: ['facebook','ads','trafego','marketing'],
  instagram: ['instagram','marketing','trafego','copywriting'],
  ia: ['inteligencia','artificial','chatgpt','automacao','produtos','digitais'],
  inteligencia: ['artificial','chatgpt','automacao'],
  robo: ['automacao','chatgpt','inteligencia','artificial'],
  site: ['sites','lojas','virtuais','github','vercel'],
  loja: ['lojas','virtuais','sites','estoque','vendas'],
  deus: ['fe','oracao','devocional','proposito','gratidao','familia'],
  fe: ['deus','oracao','devocional','proposito'],
  oracao: ['deus','fe','devocional'],
  ansiedade: ['emocional','fe','saude','habitos','foco'],
  familia: ['casamento','filhos','valores','abencoada'],
  casamento: ['familia','filhos','valores'],
  filhos: ['familia','valores','casamento'],
  habito: ['habitos','disciplina','foco','produtividade'],
  habitos: ['disciplina','foco','produtividade','saude'],
  foco: ['produtividade','disciplina','tempo','habitos'],
  tempo: ['gestao','produtividade','foco','disciplina'],
  comecar: ['comecar','pouco','dinheiro','mentalidade','formalizar'],
  negocio: ['pequeno','gestao','administracao','escalar','marca'],
  crescer: ['escalar','crescimento','marca','planejamento','lideranca'],
  saude: ['energia','qualidade','vida','habitos','emocional'],
  lideranca: ['negociacao','gestao','comunicacao','equipe'],
  marca: ['identidade','reputacao','marketing','comunicacao'],
};

export function queryTerms(query) {
  const raw = normalize(query).split(' ').filter(Boolean);
  const terms = [];
  for (const token of raw) {
    if (!STOP.has(token)) terms.push({ term: token, weight: 1 });
    for (const synonym of SYNONYMS[token] || []) {
      if (!raw.includes(synonym)) terms.push({ term: synonym, weight: 0.55 });
    }
  }
  return terms;
}

function fieldScore(text, term, weight) {
  const haystack = normalize(text);
  if (!haystack || !term) return 0;
  if (haystack === term) return weight * 12;
  if (haystack.split(' ').includes(term)) return weight * 8;
  if (haystack.startsWith(term)) return weight * 5;
  if (haystack.includes(term)) return weight * 3;
  // Prefixo útil para digitação incompleta ("whats", "insta", "precif").
  if (term.length >= 4 && haystack.split(' ').some((word) => word.startsWith(term.slice(0, Math.max(4, term.length - 2))))) return weight * 1.5;
  return 0;
}

export function scoreBook(book, query) {
  const terms = queryTerms(query);
  if (!terms.length) return 0;
  let score = 0;
  let matchedCore = 0;
  for (const { term, weight } of terms) {
    const points =
      fieldScore(book.title, term, weight * 5) +
      fieldScore(book.collection_name, term, weight * 2.2) +
      fieldScore((book.learn || []).join(' '), term, weight * 2.4) +
      fieldScore(book.description, term, weight * 1.8) +
      fieldScore(book.audience, term, weight * 1.4) +
      fieldScore(book.synopsis, term, weight * 0.8) +
      (String(book.id) === term ? 30 : 0);
    score += points;
    if (weight === 1 && points > 0) matchedCore += 1;
  }
  // Quem casa com todas as palavras principais sobe, sem esconder o resto.
  const core = terms.filter((t) => t.weight === 1).length;
  if (core > 1 && matchedCore === core) score *= 1.35;
  return score;
}

export function searchBooks(books, query, collection = 'todas') {
  const pool = books.filter((b) => collection === 'todas' || b.collection === collection);
  if (!normalize(query)) return pool.map((book) => ({ book, score: 0 }));
  return pool
    .map((book) => ({ book, score: scoreBook(book, query) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.book.id - b.book.id);
}

export function suggestBooks(books, query, limit = 6) {
  return searchBooks(books, query).slice(0, limit).map((item) => item.book);
}

const wordsOf = (book) => new Set(normalize([
  book.title,
  book.description,
  book.collection_name,
  ...(book.learn || []),
].join(' ')).split(' ').filter((w) => w.length > 3 && !STOP.has(w)));

/**
 * Recomendação explicável: mesma coleção pesa mais, palavras em comum
 * aproximam temas de coleções diferentes e nada é apresentado como
 * "mais vendido" sem dado real de venda.
 */
export function recommendBooks(books, seedIds = [], { limit = 8, excludeIds = [] } = {}) {
  const seeds = books.filter((b) => seedIds.includes(b.id));
  const excluded = new Set([...seedIds, ...excludeIds]);
  if (!seeds.length) return [];
  const seedCollections = new Map();
  const seedWords = new Set();
  for (const seed of seeds) {
    seedCollections.set(seed.collection, (seedCollections.get(seed.collection) || 0) + 1);
    wordsOf(seed).forEach((w) => seedWords.add(w));
  }
  return books
    .filter((b) => !excluded.has(b.id) && b.active !== false)
    .map((book) => {
      const shared = [...wordsOf(book)].filter((w) => seedWords.has(w)).length;
      const score = (seedCollections.get(book.collection) || 0) * 10 + shared * 1.6;
      return { book, score, shared };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.book.id - b.book.id)
    .slice(0, limit)
    .map((item) => item.book);
}

export function readingEstimate(pages) {
  const minutes = Math.max(15, Math.round(Number(pages || 0) * 1.6 / 5) * 5);
  if (minutes < 60) return `cerca de ${minutes} min de leitura`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `cerca de ${hours}h${rest ? ` ${rest}min` : ''} de leitura`;
}

const storageList = (key) => {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value : [];
  } catch { return []; }
};

export const VIEWED_KEY = 'appfacil-viewed-v1';
export const RECENT_SEARCH_KEY = 'appfacil-recent-search-v1';
export const COMPARE_KEY = 'appfacil-compare-v1';

export function rememberViewed(id) {
  try {
    const next = [id, ...storageList(VIEWED_KEY).filter((x) => x !== id)].slice(0, 12);
    localStorage.setItem(VIEWED_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event('appfacil-viewed'));
  } catch { /* aparelho sem armazenamento: a loja continua igual */ }
}
export const readViewed = () => storageList(VIEWED_KEY).filter(Number.isFinite);

export function rememberSearch(query) {
  const clean = String(query || '').trim();
  if (clean.length < 2) return;
  try {
    const next = [clean, ...storageList(RECENT_SEARCH_KEY).filter((x) => normalize(x) !== normalize(clean))].slice(0, 6);
    localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
  } catch { /* idem */ }
}
export const readRecentSearches = () => storageList(RECENT_SEARCH_KEY).filter((x) => typeof x === 'string');

export const readCompare = () => storageList(COMPARE_KEY).filter(Number.isFinite).slice(0, 3);
export function writeCompare(ids) {
  try { localStorage.setItem(COMPARE_KEY, JSON.stringify([...new Set(ids)].slice(0, 3))); } catch { /* idem */ }
  window.dispatchEvent(new Event('appfacil-compare'));
}
