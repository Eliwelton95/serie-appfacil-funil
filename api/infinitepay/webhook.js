// POST /api/infinitepay/webhook — aviso da InfinitePay.
// Não confia só no aviso: confirma via /payment_check antes de marcar pago.
import { json, readBody, paymentCheck, markOrderPaid } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Método não permitido.' });
  const body = await readBody(req);
  const order_nsu = String(body.order_nsu || body.orderNsu || '').trim();
  const transaction_nsu = String(body.transaction_nsu || body.transactionNsu || '').trim() || undefined;
  const slug = String(body.slug || '').trim() || undefined;
  if (!order_nsu) return json(res, 200, { received: true, paid: false });

  try {
    const { paid } = await paymentCheck({ order_nsu, transaction_nsu, slug });
    if (paid) await markOrderPaid(order_nsu);
    return json(res, 200, { received: true, paid });
  } catch {
    // 200 para a InfinitePay não ficar reenviando; confirmação pode ser refeita no retorno/admin.
    return json(res, 200, { received: true, paid: false });
  }
}
