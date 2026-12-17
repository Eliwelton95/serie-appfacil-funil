import assert from 'node:assert/strict';
import { reminderDecision, reminderMessage, normalizeWhatsapp, isQuietHour } from './reminders.js';

const now = new Date('2026-12-20T15:00:00Z').getTime(); // 12h em Recife
const diasAtras = (d) => new Date(now - d * 86400000).toISOString();
const progress = { book_id: 43, page: 15, total_pages: 120, percent: 13, last_read_at: diasAtras(3) };
const prefs = { enabled: true, push_consent: true, email_consent: false, whatsapp_consent: false, timezone: 'America/Recife' };

// Elegível: parou na página 15 há 3 dias, com consentimento push.
let d = reminderDecision({ progress, prefs, deliveries: [], now });
assert.equal(d.eligible, true);
assert.deepEqual(d.channels, ['push']);
assert.equal(d.daysInactive, 3);

// Sem consentimento não lembra.
assert.equal(reminderDecision({ progress, prefs: { ...prefs, push_consent: false }, now }).reason, 'sem_consentimento');
// Leu ontem: ainda não.
assert.equal(reminderDecision({ progress: { ...progress, last_read_at: diasAtras(1) }, prefs, now }).reason, 'leu_recentemente');
// Livro concluído ou não começado: não cobra.
assert.equal(reminderDecision({ progress: { ...progress, percent: 100 }, prefs, now }).reason, 'livro_concluido');
assert.equal(reminderDecision({ progress: { ...progress, page: 1, percent: 0 }, prefs, now }).reason, 'ainda_nao_comecou');
// Anti-spam: lembrete ontem bloqueia; 3 no livro encerra a escada.
assert.equal(reminderDecision({ progress, prefs, now, deliveries: [{ book_id: 9, status: 'sent', sent_at: diasAtras(1) }] }).reason, 'anti_spam_intervalo_minimo');
const tres = [20, 14, 8].map((x) => ({ book_id: 43, status: 'sent', sent_at: diasAtras(x) }));
assert.equal(reminderDecision({ progress, prefs, now, deliveries: tres }).reason, 'anti_spam_pausa_do_livro');
// Horário de silêncio (23h em Recife = 02h UTC).
assert.equal(isQuietHour(new Date('2026-12-21T02:00:00Z').getTime()), true);
assert.equal(isQuietHour(now), false);

// Mensagem personalizada com página e próximo passo pequeno.
const msg = reminderMessage({ name: 'Maria Silva', bookTitle: 'Como Sair das Dívidas', page: 15, totalPages: 120, percent: 13, daysInactive: 3 });
assert.match(msg.text, /Maria/);
assert.match(msg.text, /página 15 de 120 \(13%\)/);
assert.match(msg.text, /Dez minutinhos/);

assert.equal(normalizeWhatsapp('(81) 99999-0000'), '5581999990000');
assert.equal(normalizeWhatsapp('123'), null);
console.log('reminders.test.mjs OK');
