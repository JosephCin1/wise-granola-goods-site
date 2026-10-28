// POST /api/order — one-time order: market pickup or shipping.
// Pay online (held until the Monday deadline when possible), or pay in person at pickup.
import { withErrors } from '../lib/http.js';
import { FEATURES } from '../config/business.js';
import { loadSquareIds, findOrCreateCustomer } from '../lib/square.js';
import { bad, checkCustomer, checkDelivery } from '../lib/validate.js';
import { lineItemsFor, createOrder, payOrder, getOrder, describeOrder, cancelOrder, deliveryText } from '../lib/orders.js';
import { sendOrderEmail, manageUrlFor } from '../lib/email.js';

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  const body = req.body || {};

  // 1. Check everything before touching Square.
  const ids = loadSquareIds();
  if (!ids || !process.env.SQUARE_LOCATION_ID) {
    throw bad('The shop isn\'t connected to Square yet. (Owner: run "npm run seed", see README.)', 503);
  }
  const customer = checkCustomer(body.customer);
  const delivery = await checkDelivery(body, { allowShip: FEATURES.shipping });
  if (!body.acceptPickupPolicy) throw bad(delivery.type === 'ship' ? 'Please agree to the order policy.' : 'Please agree to the pickup policy.');

  const payMode = body.payMode === 'in_person' && delivery.type === 'pickup' ? 'in_person' : 'online';
  if (payMode === 'in_person' && !FEATURES.payInPerson) throw bad('Please pay online.');
  if (payMode === 'online' && !body.sourceId) throw bad('Payment details are missing.');

  const lineItems = lineItemsFor(body.cart, ids);

  // 2. Customer profile in Square (found by email, created if new).
  const sqCustomer = await findOrCreateCustomer(customer);

  // 3. Create the order (Square prices it from its own catalog, plus our shipping fee).
  let order = await createOrder({
    customer,
    customerId: sqCustomer.id,
    delivery,
    cart: body.cart,
    lineItems,
    payLabel: payMode === 'in_person' ? 'PAY IN PERSON AT PICKUP' : 'Paid online',
    prefix: 'WEB'
  });

  // 4. Pay: held until the deadline for cards and wallets, charged now otherwise.
  let payment = null;
  if (payMode === 'online') {
    try {
      payment = await payOrder({
        order, amount: order.total_money.amount, sourceId: body.sourceId, method: body.method,
        customer, customerId: sqCustomer.id, delivery
      });
    } catch (err) {
      await cancelOrder(order).catch(() => {}); // don't leave an unpaid order on the Orders page
      throw err;
    }
    order = await getOrder(order.id);
  }

  const view = describeOrder(order, ids);
  const manageUrl = manageUrlFor(req, view.reference);
  await sendOrderEmail(view, { kind: 'placed', manageUrl });

  res.status(200).json({
    ok: true,
    order: view,
    payMode,
    paymentStatus: payment ? (payment.status === 'APPROVED' ? 'HELD' : payment.status) : 'PAY_AT_PICKUP',
    receiptUrl: payment && payment.status === 'COMPLETED' ? payment.receipt_url : null,
    deliveryText: deliveryText(delivery),
    manageUrl
  });
}

export default withErrors(handler);
