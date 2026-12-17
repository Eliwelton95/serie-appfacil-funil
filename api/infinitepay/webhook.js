// POST /api/infinitepay/webhook — aviso da InfinitePay.
// Não confia só no aviso: confirma via /payment_check; só paid === true
// marca o pedido como pago e libera o acesso automaticamente.
import { json, readBody, paymentCheck, confirmPaidOrder } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido.' });
  const body = await readBody(req);
  const order_nsu = String(body.order_nsu || body.orderNsu || '').trim();
  const transaction_nsu = String(body.transaction_nsu || body.transactionNsu || '').trim() || undefined;
  const slug = String(body.slug || '').trim() || undefined;
  if (!order_nsu) return json(res, 200, { received: true, paid: false });

  try {
    const { paid, data } = await paymentCheck({ order_nsu, transaction_nsu, slug });
    const result = paid ? await confirmPaidOrder(order_nsu, data) : null;
    return json(res, 200, {
      received: true,
      paid,
      access_released: Boolean(result && (result.released > 0 || result.already > 0) && !result.reviewRequired),
      review_required: Boolean(result?.reviewRequired),
    });
  } catch {
    // 200 para a InfinitePay não ficar reenviando; confirmação pode ser refeita no retorno/admin.
    console.error('webhook_confirmacao_falhou'); return json(res, 502, { received: false, paid: false });
  }
}
