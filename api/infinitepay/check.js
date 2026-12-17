// POST /api/infinitepay/check — confirma pagamento no retorno do checkout.
// Body: { order_nsu, transaction_nsu?, slug? }. Não libera acesso sozinho:
// só informa paid; quem libera é o admin (ou o webhook marcando o pedido).
import { json, readBody, paymentCheck, markOrderPaid } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') return json(res, 405, { error: 'Método não permitido.' });
  const body = req.method === 'POST' ? await readBody(req) : {};
  const q = new URL(req.url, 'https://x').searchParams;
  const order_nsu = String(body.order_nsu || q.get('order_nsu') || '').trim();
  const transaction_nsu = String(body.transaction_nsu || q.get('transaction_nsu') || '').trim() || undefined;
  const slug = String(body.slug || q.get('slug') || '').trim() || undefined;
  if (!order_nsu) return json(res, 400, { error: 'Pedido não informado.', paid: false });

  try {
    const { paid, configured } = await paymentCheck({ order_nsu, transaction_nsu, slug });
    if (paid) await markOrderPaid(order_nsu);
    return json(res, 200, { paid, configured, order_nsu });
  } catch {
    return json(res, 200, { paid: false, configured: true, order_nsu, error: 'Não foi possível confirmar agora.' });
  }
}
