// Lembrete de leitura — regras puras (front, servidor e testes usam a mesma).
// Ideia: cobrar com carinho quem parou no meio do livro, sem virar spam.
// - Só lembra quem começou (página > 1), não terminou e deu consentimento.
// - Escada gentil: 2 dias, 5 dias, 10 dias sem ler. Depois, pausa longa.
// - Anti-spam: no máximo 1 lembrete a cada 72h por pessoa (qualquer canal),
//   no máximo 3 por livro, depois 30 dias de silêncio naquele livro.
// - Horário de silêncio: nada entre 21h e 8h no fuso da pessoa.

export const REMINDER_STAGES_DAYS = [2, 5, 10];
export const REMINDER_MIN_GAP_HOURS = 72;
export const REMINDER_MAX_PER_BOOK = 3;
export const REMINDER_PAUSE_DAYS = 30;
export const QUIET_START_HOUR = 21;
export const QUIET_END_HOUR = 8;

const DAY = 24 * 60 * 60 * 1000;
const toTime = (v) => {
  const t = v instanceof Date ? v.getTime() : new Date(v || 0).getTime();
  return Number.isFinite(t) && t > 0 ? t : null;
};

export function daysInactive(progress, now = Date.now()) {
  const last = toTime(progress?.last_read_at || progress?.updated_at);
  if (!last) return null;
  return Math.floor((now - last) / DAY);
}

export function hourInTimezone(now = Date.now(), timeZone = 'America/Recife') {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone })
      .formatToParts(new Date(now));
    const h = Number(parts.find((p) => p.type === 'hour')?.value);
    return Number.isFinite(h) ? h % 24 : null;
  } catch { return null; }
}

export function isQuietHour(now = Date.now(), timeZone = 'America/Recife') {
  const h = hourInTimezone(now, timeZone);
  if (h === null) return false;
  return h >= QUIET_START_HOUR || h < QUIET_END_HOUR;
}

// deliveries: lembretes já enviados (status sent/queued) desta pessoa.
export function reminderDecision({ progress, prefs, deliveries = [], now = Date.now(), campaign = null } = {}) {
  const nao = (reason) => ({ eligible: false, reason });
  if (!progress || !prefs) return nao('sem_progresso_ou_preferencia');
  if (prefs.enabled === false) return nao('lembretes_desligados');
  const canais = ['push', 'email', 'whatsapp'].filter((c) => prefs[`${c}_consent`] === true);
  if (!canais.length) return nao('sem_consentimento');
  const percent = Number(progress.percent || 0);
  const page = Number(progress.page || 0);
  if (percent >= 100 || progress.finished_at) return nao('livro_concluido');
  if (page < 2 && percent < 2) return nao('ainda_nao_comecou');
  const dias = daysInactive(progress, now);
  if (dias === null) return nao('sem_data_de_leitura');
  const limite = Math.max(1, Number(campaign?.inactivity_days) || REMINDER_STAGES_DAYS[0]);
  if (dias < limite) return nao('leu_recentemente');
  if (isQuietHour(now, prefs.timezone || 'America/Recife')) return nao('horario_de_silencio');

  const enviados = (deliveries || []).filter((d) => ['sent', 'queued'].includes(d.status));
  const ultimo = enviados.map((d) => toTime(d.sent_at || d.created_at)).filter(Boolean).sort((a, b) => b - a)[0];
  if (ultimo && now - ultimo < REMINDER_MIN_GAP_HOURS * 60 * 60 * 1000) return nao('anti_spam_intervalo_minimo');
  const doLivro = enviados.filter((d) => Number(d.book_id) === Number(progress.book_id));
  if (doLivro.length >= REMINDER_MAX_PER_BOOK) {
    const ultimoLivro = doLivro.map((d) => toTime(d.sent_at || d.created_at)).filter(Boolean).sort((a, b) => b - a)[0];
    if (ultimoLivro && now - ultimoLivro < REMINDER_PAUSE_DAYS * DAY) return nao('anti_spam_pausa_do_livro');
    // Passou a pausa e continua sem ler: não insiste mais neste livro.
    return nao('limite_de_lembretes_do_livro');
  }
  const stage = Math.min(doLivro.length + 1, REMINDER_STAGES_DAYS.length);
  return { eligible: true, reason: null, channels: canais, daysInactive: dias, stage };
}

export function reminderMessage({ name, bookTitle, page, totalPages, percent, daysInactive: dias, stage = 1 } = {}) {
  const primeiro = String(name || '').trim().split(/\s+/)[0];
  const oi = primeiro ? `${primeiro}, ` : '';
  const onde = page && totalPages
    ? `Você parou na página ${page} de ${totalPages} (${percent || 0}%)`
    : `Você já leu ${percent || 0}%`;
  const aberturas = [
    `${oi}seu livro está te esperando 📖`,
    `${oi}que tal retomar sua leitura hoje? 📚`,
    `${oi}último toque carinhoso sobre seu livro 💛`,
  ];
  const title = aberturas[Math.min(stage, 3) - 1] || aberturas[0];
  const body = `${onde} de “${bookTitle}”${dias ? ` e faz ${dias} dia${dias === 1 ? '' : 's'} que não abre` : ''}. `
    + 'Dez minutinhos hoje já colocam você de volta no caminho — continue de onde parou na sua biblioteca.';
  return { title, body, text: `${title}\n${body}` };
}

export function normalizeWhatsapp(value) {
  let n = String(value || '').replace(/\D/g, '');
  if (n.length === 10 || n.length === 11) n = `55${n}`;
  return n.length >= 12 && n.length <= 13 ? n : null;
}
