// POST /api/infinitepay/create — cria pedido + link de checkout InfinitePay.
// Body: { offer_id, book_id?, name, email, whatsapp? }  (preço é do servidor)
import { randomUUID } from 'node:crypto';
import { handle, json, readBody, origin, resolveOfferAsync, resolveCartAsync, infinitepay, insertOrder } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido.' });
  if (!handle()) {
    return json(res, 503, {
      error: 'Pagamento pela InfinitePay ainda não configurado. Fale com a gente no WhatsApp para concluir a compra.',
      code: 'infinitepay_not_configured',
    });
  }
  const body = await readBody(req);
  const name = String(body.name || '').trim().slice(0, 120);
  const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
  const whatsapp = String(body.whatsapp || '').trim().slice(0, 30) || null;
  if (name.length < 2) return json(res, 400, { error: 'Informe seu nome.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(res, 400, { error: 'Informe um e-mail válido para receber o acesso.' });

  const offer = body.offer_id==='carrinho' ? await resolveCartAsync(body.book_ids) : await resolveOfferAsync(body.offer_id, body.book_id);
  if (!offer) return json(res, 400, { error: 'Oferta ou livro inválido.' });

  const order_nsu = randomUUID();
  const base = origin(req);
  const payload = {
    handle: handle(),
    items: offer.items || [{ quantity: 1, price: offer.price_cents, description: offer.description }],
    order_nsu,
    redirect_url: `${base}/pagamento-concluido?order_nsu=${encodeURIComponent(order_nsu)}`,
    webhook_url: `${base}/api/infinitepay/webhook`,
    customer: { name, email, ...(whatsapp ? { phone_number: whatsapp } : {}) },
  };

  // Pedido PRIMEIRO: sem pedido gravado não há liberação automática.
  const order_saved = await insertOrder({
    id: order_nsu, customer_name: name, email, whatsapp,
    offer_id: offer.id, book_id: offer.book_id, book_ids: offer.book_ids || null,
    amount: offer.price_cents / 100, status: 'aguardando_pagamento',
    notes: `InfinitePay · ${offer.description}`,
  });
  if (!order_saved) return json(res, 503, { error: 'Não foi possível registrar seu pedido agora. Tente de novo ou chame no WhatsApp.' });
  let result;
  try { result = await infinitepay('/links', payload); }
  catch { return json(res, 502, { error: 'Não foi possível falar com a InfinitePay agora. Tente de novo ou chame no WhatsApp.' }); }
  const url = result.data?.url || result.data?.checkout_url || result.data?.link || '';
  if (!result.ok || !url || !/^https:\/\/checkout\.infinitepay\.io\//.test(url)) {
    return json(res, 502, { error: 'A InfinitePay não gerou o link de pagamento. Tente de novo ou chame no WhatsApp.' });
  }

  return json(res, 200, { url, order_nsu, amount_cents: offer.price_cents, order_saved });
}
