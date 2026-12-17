// GET/POST /api/reminders/run — lembrete de leitura (cron da Vercel ou admin).
// Autorização: Bearer CRON_SECRET (cron) OU token do admin logado (app_admins).
// Regras/anti-spam: src/reminders.js (mesma do front e dos testes).
// Canais: push (VAPID), e-mail (Resend) e WhatsApp (Meta Cloud API, template).
// Canal sem provedor configurado fica 'queued' com o motivo — nunca finge envio.
import webpush from 'web-push';
import { reminderDecision, reminderMessage, normalizeWhatsapp } from '../../src/reminders.js';

const supabaseUrl = () => (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const serviceKey = () => (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const siteUrl = () => (process.env.SITE_URL || 'https://serie-appfacil-funil.vercel.app').replace(/\/$/, '');

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function sb(path, { method = 'GET', body, prefer } = {}) {
  const key = serviceKey();
  const res = await fetch(`${supabaseUrl()}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

async function autorizado(req) {
  const auth = String(req.headers.authorization || '');
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  if (process.env.CRON_SECRET && token === process.env.CRON_SECRET) return true;
  // Admin logado: valida o token no Supabase Auth e confere app_admins.
  try {
    const userRes = await fetch(`${supabaseUrl()}/auth/v1/user`, {
      headers: { apikey: serviceKey(), Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!userRes.ok) return false;
    const user = await userRes.json().catch(() => null);
    if (!user?.id) return false;
    const { ok, data } = await sb(`app_admins?select=user_id&user_id=eq.${encodeURIComponent(user.id)}`);
    return ok && Array.isArray(data) && data.length > 0;
  } catch { return false; }
}

async function enviarPush(subs, payload) {
  const pub = (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
  const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (!pub || !priv) return { status: 'queued', detail: 'push_sem_vapid_configurado' };
  if (!subs.length) return { status: 'queued', detail: 'sem_assinatura_push_neste_aparelho' };
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || `mailto:${process.env.REMINDER_FROM_EMAIL || 'contato@appfacil.local'}`, pub, priv);
  let sent = 0; let lastError = '';
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload), { TTL: 24 * 60 * 60 },
      );
      sent += 1;
    } catch (e) {
      lastError = `push_${e.statusCode || 'erro'}`;
      if (e.statusCode === 404 || e.statusCode === 410) {
        await sb(`push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}`,
          { method: 'PATCH', body: { active: false, updated_at: new Date().toISOString() }, prefer: 'return=minimal' }).catch(() => {});
      }
    }
  }
  return sent ? { status: 'sent', detail: `${sent} aparelho(s)` } : { status: 'failed', detail: lastError || 'push_falhou' };
}

async function enviarEmail(email, msg, url) {
  const key = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.REMINDER_FROM_EMAIL || '').trim();
  if (!key || !from) return { status: 'queued', detail: 'email_sem_provedor_configurado' };
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to: [email], subject: msg.title,
      text: `${msg.body}\n\nContinue lendo: ${url}\n\nPara desligar os lembretes, entre em Minha Biblioteca e desmarque o canal.`,
      html: `<p>${msg.body}</p><p><a href="${url}">📖 Continuar de onde parei</a></p>`
        + '<p style="color:#666;font-size:13px">Para desligar os lembretes, entre em Minha Biblioteca e desmarque o canal.</p>',
    }),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  return res?.ok ? { status: 'sent', detail: 'resend' } : { status: 'failed', detail: `resend_${res?.status || 'rede'}` };
}

async function enviarWhatsapp(numero, msg, url, bookTitle) {
  const token = (process.env.WHATSAPP_CLOUD_TOKEN || '').trim();
  const phoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const template = (process.env.WHATSAPP_REMINDER_TEMPLATE || '').trim();
  const to = normalizeWhatsapp(numero);
  if (!to) return { status: 'failed', detail: 'whatsapp_invalido' };
  if (!token || !phoneId || !template) {
    // Sem API oficial configurada: fica na fila para envio manual pelo admin (wa.me).
    return { status: 'queued', detail: 'whatsapp_sem_api_oficial_envio_manual_admin' };
  }
  const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to, type: 'template',
      template: {
        name: template, language: { code: 'pt_BR' },
        components: [{ type: 'body', parameters: [
          { type: 'text', text: bookTitle }, { type: 'text', text: msg.body }, { type: 'text', text: url },
        ] }],
      },
    }),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  return res?.ok ? { status: 'sent', detail: 'whatsapp_cloud_api' } : { status: 'failed', detail: `whatsapp_${res?.status || 'rede'}` };
}

export default async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return json(res, 405, { error: 'Método não permitido.' });
  if (!supabaseUrl() || !serviceKey()) return json(res, 503, { error: 'Supabase do servidor não configurado (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY).' });
  if (!(await autorizado(req))) return json(res, 401, { error: 'Não autorizado.' });

  const dryRun = new URL(req.url, 'https://x').searchParams.get('dry_run') === '1';
  const now = Date.now();
  const [campaignsR, prefsR, progressR, booksR, deliveriesR, subsR] = await Promise.all([
    sb('reading_reminder_campaigns?select=*&active=eq.true&order=created_at.asc'),
    sb('reading_reminder_preferences?select=*&enabled=eq.true&limit=1000'),
    sb('reading_progress?select=*&percent=lt.100&order=last_read_at.asc&limit=1000'),
    sb('books?select=id,title&limit=500'),
    sb('reading_reminder_deliveries?select=*&order=created_at.desc&limit=2000'),
    sb('push_subscriptions?select=*&active=eq.true&limit=2000'),
  ]);
  if (!campaignsR.ok || !prefsR.ok || !progressR.ok) {
    return json(res, 502, { error: 'Banco sem as tabelas de lembrete. Rode a migration 20261217_10_lembrete_leitura.sql.' });
  }
  const campaign = (campaignsR.data || [])[0] || null;
  if (!campaign) return json(res, 200, { ok: true, dry_run: dryRun, avaliados: 0, enviados: 0, motivo: 'nenhuma_campanha_ativa' });

  const prefsByEmail = new Map((prefsR.data || []).map((p) => [String(p.user_email).toLowerCase(), p]));
  const bookTitle = new Map((booksR.data || []).map((b) => [Number(b.id), b.title]));
  const deliveries = deliveriesR.data || [];
  const subsByEmail = new Map();
  (subsR.data || []).forEach((s) => {
    const k = String(s.user_email).toLowerCase();
    subsByEmail.set(k, [...(subsByEmail.get(k) || []), s]);
  });

  // Um lembrete por pessoa por rodada: o livro parado há mais tempo.
  const porPessoa = new Map();
  (progressR.data || []).forEach((p) => {
    const email = String(p.user_email || '').toLowerCase();
    if (!prefsByEmail.has(email)) return;
    const atual = porPessoa.get(email);
    if (!atual || new Date(p.last_read_at || p.updated_at) < new Date(atual.last_read_at || atual.updated_at)) porPessoa.set(email, p);
  });

  let avaliados = 0; let enviados = 0; let enfileirados = 0; const detalhes = [];
  for (const [email, progress] of porPessoa) {
    avaliados += 1;
    const prefs = prefsByEmail.get(email);
    const minhas = deliveries.filter((d) => String(d.user_email).toLowerCase() === email);
    const decisao = reminderDecision({ progress, prefs, deliveries: minhas, now, campaign });
    if (!decisao.eligible) { detalhes.push({ email, book_id: progress.book_id, resultado: decisao.reason }); continue; }
    const canais = decisao.channels.filter((c) => !campaign.channels?.length || campaign.channels.includes(c));
    if (!canais.length) { detalhes.push({ email, book_id: progress.book_id, resultado: 'canal_fora_da_campanha' }); continue; }
    // Um canal por rodada (push > e-mail > WhatsApp): menos cobrança, mesmo efeito.
    const channel = ['push', 'email', 'whatsapp'].find((c) => canais.includes(c));
    const titulo = bookTitle.get(Number(progress.book_id)) || `Volume ${progress.book_id}`;
    const msg = reminderMessage({
      name: prefs.name, bookTitle: titulo, page: progress.page, totalPages: progress.total_pages,
      percent: progress.percent, daysInactive: decisao.daysInactive, stage: decisao.stage,
    });
    const url = `${siteUrl()}/ler/${progress.book_id}`;
    const dedupe = `${campaign.id}:${email}:${progress.book_id}:${decisao.stage}:${new Date(now).toISOString().slice(0, 10)}`;
    if (dryRun) { detalhes.push({ email, book_id: progress.book_id, resultado: `enviaria_${channel}`, stage: decisao.stage }); continue; }

    const envio = channel === 'push'
      ? await enviarPush(subsByEmail.get(email) || [], { title: msg.title, body: msg.body, url, tag: `livro-${progress.book_id}` })
      : channel === 'email'
        ? await enviarEmail(email, msg, url)
        : await enviarWhatsapp(prefs.whatsapp, msg, url, titulo);
    const registro = await sb('reading_reminder_deliveries?on_conflict=dedupe_key', {
      method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal',
      body: {
        dedupe_key: dedupe, campaign_id: campaign.id, user_email: email, book_id: progress.book_id,
        channel, stage: decisao.stage, page: progress.page, percent: progress.percent,
        days_inactive: decisao.daysInactive, status: envio.status, detail: envio.detail,
        sent_at: envio.status === 'sent' ? new Date().toISOString() : null,
      },
    });
    if (envio.status === 'sent') enviados += 1;
    if (envio.status === 'queued') enfileirados += 1;
    detalhes.push({ email, book_id: progress.book_id, channel, resultado: envio.status, detail: envio.detail, registrado: registro.ok });
  }
  return json(res, 200, { ok: true, dry_run: dryRun, campaign: campaign.name, avaliados, enviados, enfileirados, detalhes });
}
