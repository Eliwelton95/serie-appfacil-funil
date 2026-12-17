// Testes do chatbot contra o catálogo real (51 livros).
// Rodar: node src/chatbot.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerChat } from './chatbot.js';

const catalogo = JSON.parse(readFileSync(new URL('./catalogo.json', import.meta.url), 'utf8'));
const data = {
  books: catalogo.books,
  offers: catalogo.offers,
  collections: catalogo.collections,
  autor: catalogo.autor,
};
assert.equal(data.books.length, 51, 'catálogo precisa ter 51 livros');

// Dor -> recomendação real
let r = answerChat('Preciso sair das dívidas', data);
assert.ok(r.books.some((b) => b.id === 43), 'dívidas deve indicar o Vol. 43');
r = answerChat('quero vender mais pelo celular', data);
assert.ok(r.books.length >= 1 && r.books.every((b) => data.books.includes(b)), 'vender indica livros reais');
r = answerChat('livros de fé e família', data);
assert.ok(r.books.length >= 1, 'fé/família indica livros');

// Preços vêm das ofertas reais, sem inventar
r = answerChat('quanto custa?', data);
assert.match(r.text, /29,90/);
assert.match(r.text, /697,00/);
assert.match(r.text, /299,90/);

// Prévia e compra na página do livro
r = answerChat('tem prévia?', data, { bookId: 12 });
assert.equal(r.books[0].id, 12);
assert.ok(r.actions.some((a) => a.href === '/livro/12?previa=1'));
r = answerChat('quero comprar esse', data, { bookId: 12 });
assert.ok(r.actions.some((a) => a.href === '/livro/12?comprar=1'));

// Biblioteca / formato digital
r = answerChat('como recebo o livro? vem PDF?', data);
assert.match(r.text, /Minha Biblioteca/);
assert.match(r.text, /Não enviamos o PDF/);

// Humano e assuntos que o robô não inventa
for (const q of ['falar com humano', 'quero reembolso', 'paguei e não liberou']) {
  r = answerChat(q, data);
  assert.ok(r.actions.some((a) => a.kind === 'whatsapp'), q + ' deve ir para o WhatsApp humano');
}

// Volume específico e inexistente
r = answerChat('o que é o volume 43?', data);
assert.equal(r.books[0].id, 43);
r = answerChat('volume 99', data);
assert.match(r.text, /não existe/);
assert.equal(r.books.length, 0);

// Desconhecido: não inventa livro nem preço
r = answerChat('xyzabc qwerty', data);
assert.equal(r.books.length, 0);
assert.ok(r.actions.some((a) => a.kind === 'whatsapp'));

console.log('chatbot.test.mjs: todos os testes passaram ✅');

// Conversa com memória, objeção e lead com consentimento
let conversa = answerChat('Meu nome é Maria', data);
assert.equal(conversa.state.name, 'Maria');
conversa = answerChat('Preciso sair das dívidas', data, {}, conversa.state);
assert.equal(conversa.state.selectedBookId, 43);
conversa = answerChat('Achei caro', data, {}, conversa.state);
assert.match(conversa.text, /Maria/);
assert.ok(conversa.state.objections.includes('preco'));
conversa = answerChat('Salvar recomendação', data, {}, conversa.state);
assert.equal(conversa.state.awaiting, 'contato');
conversa = answerChat('Maria Silva (81) 99999-8888', data, {}, conversa.state);
assert.equal(conversa.state.awaiting, 'consentimento');
assert.equal(conversa.lead, undefined, 'não captura antes do consentimento');
conversa = answerChat('Sim, autorizo guardar', data, {}, conversa.state);
assert.equal(conversa.lead.whatsapp, '81999998888');
assert.equal(conversa.lead.consent, true);
conversa = answerChat('Ver prévia do primeiro', data, {}, conversa.state);
assert.ok(conversa.actions.some((a) => a.href === '/livro/43?previa=1'));


// Funil ético: dor -> 1 livro -> prévia -> checkout; saída sem insistência
let funil = answerChat('Preciso sair das dívidas', data);
assert.match(funil.text, /começar por 1 livro só/);
assert.equal(funil.state.selectedBookId, 43);
funil = answerChat('Ver prévia do primeiro', data, {}, funil.state);
assert.ok(funil.actions.some((a) => a.href === '/livro/43?previa=1'));
assert.ok(funil.chips.includes('Comprar esse livro'));
funil = answerChat('Comprar esse livro', data, {}, funil.state);
assert.equal(funil.intent, 'checkout');
assert.ok(funil.actions.some((a) => a.href === '/livro/43?comprar=1'));
let compraDireta = answerChat('Quero vender mais', data);
compraDireta = answerChat('Comprar o primeiro', data, {}, compraDireta.state);
assert.equal(compraDireta.intent, 'checkout');
assert.ok(compraDireta.actions.some((a) => a.kind === 'buy'));
const pausa = answerChat('Só estou olhando', data);
assert.equal(pausa.intent, 'pausa');
assert.equal(pausa.books.length, 0);
assert.match(pausa.text, /Não vou insistir/);
