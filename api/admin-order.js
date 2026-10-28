// POST /api/admin-order — owner actions from the Orders page.
//   { action: 'create', customer, marketId, pickupDate, cart, payment, paidVia, allowLate, note }
//        payment: 'pickup' (pay at pickup) | 'cash' | 'other' (Venmo, Zelle... -> paidVia)
//   { action: 'pay',    orderId, payment: 'cash' | 'other', paidVia }
//   { action: 'status', orderId, status: 'new' | 'baking' | 'baked' | 'ready' | 'picked_up' | 'shipped' | 'canceled' }
//   { action: 'club-stage', subscriptionId, date, stage: 'new' | 'baking' | 'baked' | 'done' }
import { withErrors } from '../lib/http.js';
import { requireAdmin } from '../lib/admin-auth.js';
import { loadSquareIds, findOrCreateCustomer } from '../lib/square.js';
import { bad, checkCustomer, checkPickup } from '../lib/validate.js';
import { lineItemsFor, createPickupOrder, recordOfflinePayment, getOrder, setPickupStatus } from '../lib/orders.js';
import { setClubStage } from '../lib/clubboxes.js';

const PAY_LABEL = { pickup: 'PAY IN PERSON AT PICKUP', cash: 'Paid cash', other: 'Paid' };

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  requireAdmin(req);
  const body = req.body || {};
  if (!process.env.SQUARE_LOCATION_ID) throw bad('SQUARE_LOCATION_ID is missing.', 503);

  if (body.action === 'create') {
    const ids = loadSquareIds();
    if (!ids) throw bad('Run "npm run seed" first so the products exist in Square.', 503);
    const customer = checkCustomer(body.customer, { emailOptional: true });
    const market = await checkPickup(body.marketId, body.pickupDate, { owner: true, allowLate: Boolean(body.allowLate) });
    const payment = PAY_LABEL[body.payment] ? body.payment : 'pickup';
    const via = String(body.paidVia || '').trim().slice(0, 50);
    if (payment === 'other' && !via) throw bad('How did they pay? (e.g. Venmo)');
    const lineItems = lineItemsFor(body.cart, ids, { owner: true });

    const sqCustomer = await findOrCreateCustomer(customer);
    const order = await createPickupOrder({
      customer,
      customerId: sqCustomer.id,
      market,
      date: body.pickupDate,
      cart: body.cart,
      lineItems,
      payLabel: payment === 'other' ? `Paid via ${via}` : PAY_LABEL[payment],
      extraNote: String(body.note || '').trim().slice(0, 150) || 'Added by owner',
      prefix: 'OWN'
    });
    if (payment !== 'pickup') await recordOfflinePayment(order, { method: payment, via });
    return res.status(200).json({ ok: true, orderId: order.id, reference: order.reference_id, total: order.total_money.amount });
  }

  if (body.action === 'pay') {
    const method = body.payment === 'other' ? 'other' : 'cash';
    const via = String(body.paidVia || '').trim();
    if (method === 'other' && !via) throw bad('How did they pay? (e.g. Venmo)');
    const order = await getOrder(body.orderId);
    await recordOfflinePayment(order, { method, via });
    return res.status(200).json({ ok: true });
  }

  if (body.action === 'status') {
    const order = await setPickupStatus(body.orderId, body.status);
    return res.status(200).json({ ok: true, state: order.state });
  }

  if (body.action === 'club-stage') {
    if (!body.subscriptionId || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.date || ''))) throw bad('Which Wise Member box?');
    await setClubStage(String(body.subscriptionId), body.date, body.stage);
    return res.status(200).json({ ok: true });
  }

  throw bad('Unknown action.');
}

export default withErrors(handler, { owner: true });
