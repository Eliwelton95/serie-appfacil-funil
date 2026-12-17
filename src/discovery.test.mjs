import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalize, recommendBooks, searchBooks, suggestBooks } from './discovery.js';

const catalogo = JSON.parse(readFileSync(new URL('./catalogo.json', import.meta.url), 'utf8'));
const books = catalogo.books;

assert.equal(normalize('Fé e Oração!'), 'fe e oracao');
assert.equal(books.length, 51);

// Intenção, não só palavra exata do título.
assert.ok(searchBooks(books, 'quero vender mais pelo celular').some(({ book }) => book.id === 4));
assert.ok(searchBooks(books, 'sair das dívidas').some(({ book }) => book.id === 43));
assert.ok(searchBooks(books, 'ansiedade e fé').some(({ book }) => book.id === 38));
assert.ok(suggestBooks(books, 'whats').length > 0);
assert.equal(searchBooks(books, 'xyzzy inexistente').length, 0);

// Recomendação nunca repete a semente e prioriza a mesma coleção.
const rec = recommendBooks(books, [4], { limit: 6 });
assert.ok(rec.length > 0 && !rec.some((b) => b.id === 4));
assert.equal(rec[0].collection, 'vendas');

console.log('discovery: busca por intenção e recomendações OK');
