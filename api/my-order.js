// POST /api/my-order — customers change or cancel their own order before the Monday deadline.
//   { action: 'find',   reference, email }
//   { action: 'update', orderId, email, cart, delivery, marketId, pickupDate, shipDate, address, phone, sourceId?, method? }
//   { action: 'cancel', orderId, email }
//
// What can change depends on how the order was paid:
//   held (card on hold until the deadline) -> anything: bags, date, market, address
//   due  (pay in person at pickup)         -> bags, date, market
//   charged (paid right away)              -> date, market or address; cancel = full refund
// Switching between pickup and shipping makes a new order (Square allows one
// fulfillment per order), so the card is entered again and the old hold is released.
import { withErrors } from '../lib/http.js';
import { FEATURES, MARKETS, SHIPPING } from '../config/business.js';
import { squareFetch, loadSquareIds } from '../lib/square.js';
import { bad, checkCustomer, checkDelivery } from '../lib/validate.js';
import {
  lineItemsFor, cartSubtotal, createOrder, updateOrder, payOrder, getOrder, describeOrder, cancelOrder,
  heldPaymentIds, resizeHolds, releaseHolds, holdExpiry, refundAll
} from '../lib/orders.js';
import { shippingFee } from '../public/js/shipping.js';
import { deadlineFor, formatCutoff } from '../public/js/schedule.js';
import { sendOrderEmail, manageUrlFor } from '../lib/email.js';

const sameEmail = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

// What this customer may do with the order right now.
function rulesFor(view, now = new Date()) {
  const open = view.state === 'OPEN' && !['CANCELED', 'COMPLETED', 'PREPARED'].includes(view.fulfillment);
  const beforeDeadline = Boolean(view.deadline) && new Date(view.deadline) > now;
  const canEdit = open && beforeDeadline;
  let why = '';
  if (!open) why = view.fulfillment === 'CANCELED' || view.state === 'CANCELED' ? 'This order was canceled.' : 'This order is already being packed.';
  else if (!beforeDeadline) why = `Changes closed at the order deadline (${formatCutoff(view.deadline)}). Email us if something's wrong.`;
  return {
    canEdit,
    canChangeItems: canEdit && view.pay !== 'charged',
    canSwitchDelivery: canEdit && view.pay !== 'charged' && FEATURES.shipping,
    canCancel: canEdit,
    why
  };
}

// The order, checked against the customer's email.
async function loadOwned(orderId, email) {
  const order = await getOrder(orderId);
  const ids = loadSquareIds();
  const view = describeOrder(order, ids);
  if (!String(view.reference).startsWith('WEB-') || !sameEmail(view.customer.email, email)) {
    throw bad('We couldn\'t find that order. Check the order code and email.', 404);
  }
  return { order, view, ids };
}

async function find(reference, email) {
  const ref = String(reference || '').trim().toUpperCase();
  if (!/^WEB-[A-Z0-9]{4,20}$/.test(ref)) throw bad('Enter your order code. It looks like WEB-ABC123.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim())) throw bad('Enter the email you ordered with.');

  // Customer by email -> their recent orders.
  const { customers = [] } = await squareFetch('POST', '/v2/customers/search', {
    query: { filter: { email_address: { exact: String(email).trim() } } }
  });
  if (customers.length) {
    const since = new Date(Date.now() - 60 * 24 * 3600000).toISOString();
    const { orders = [] } = await squareFetch('POST', '/v2/orders/search', {
      location_ids: [process.env.SQUARE_LOCATION_ID],
      limit: 100,
      query: { filter: { customer_filter: { customer_ids: customers.map((c) => c.id).slice(0, 10) }, date_time_filter: { created_at: { start_at: since } } } }
    });
    const hit = orders.find((o) => String(o.reference_id || '').toUpperCase() === ref);
    if (hit) {
      // Search results can lag a few seconds behind; read the order itself.
      const view = describeOrder(await getOrder(hit.id), loadSquareIds());
      if (sameEmail(view.customer.email, email)) return view;
    }
  }
  throw bad('We couldn\'t find that order. Check the order code and email.', 404);
}

const cartKey = (cart) => cart.map((l) => `${l.itemId}:${l.sizeId}:${Number(l.qty)}`).sort().join('|');

async function update(req, body) {
  const { order, view, ids } = await loadOwned(body.orderId, body.email);
  const rules = rulesFor(view);
  if (!rules.canEdit) throw bad(rules.why);

  const customer = checkCustomer({ name: body.name || view.customer.name, email: view.customer.email, phone: body.phone ?? view.customer.phone });
  const delivery = await checkDelivery(body, { allowShip: FEATURES.shipping });
  const cart = Array.isArray(body.cart) ? body.cart : view.items;
  const itemsChanged = cartKey(cart) !== cartKey(view.items);
  const lineItems = lineItemsFor(cart, ids);
  const newTotal = cartSubtotal(cart) + (delivery.type === 'ship' ? shippingFee(cartSubtotal(cart), SHIPPING) : 0);
  const manageUrl = (ref) => manageUrlFor(req, ref);

  // ---- pickup <-> shipping: new order, new payment, old one released ----
  if (delivery.type !== view.type) {
    if (!rules.canSwitchDelivery) throw bad('This order is already paid, so it can\'t switch between pickup and shipping. Cancel it for a full refund and place a new order.');
    if (!body.sourceId) return { needsPayment: newTotal, full: true };
    let fresh = await createOrder({
      customer, customerId: order.customer_id, delivery, cart, lineItems,
      payLabel: 'Paid online', extraNote: `Replaces ${view.reference}`, prefix: 'WEB'
    });
    try {
      await payOrder({ order: fresh, amount: fresh.total_money.amount, sourceId: body.sourceId, method: body.method, customer, delivery });
    } catch (err) {
      await cancelOrder(fresh).catch(() => {});
      throw err;
    }
    await releaseHolds(order);
    await cancelOrder(await getOrder(order.id));
    fresh = await getOrder(fresh.id);
    const out = describeOrder(fresh, ids);
    await sendOrderEmail(out, { kind: 'changed', manageUrl: manageUrl(out.reference) });
    return { order: out, rules: rulesFor(out), replaced: view.reference };
  }

  // ---- same delivery type: change this order ----
  if (itemsChanged && !rules.canChangeItems) {
    throw bad('This order was paid right away, so the bags can\'t be changed online. You can still change the date or address, or cancel for a full refund.');
  }
  if (view.pay === 'held' && delivery.date > view.date) {
    const expires = await holdExpiry(order);
    if (expires && deadlineFor(delivery.date) > expires) {
      throw bad('Your card hold can\'t stretch to that week. Pick a date in the same week, or cancel and place a new order.');
    }
  }

  const heldTotal = view.pay === 'held' ? view.total : 0;
  const extra = view.pay === 'held' ? newTotal - heldTotal : 0;
  if (extra > 0 && !body.sourceId) return { needsPayment: extra, full: false };

  const payLabel = view.pay === 'due' ? 'PAY IN PERSON AT PICKUP' : 'Paid online';
  let updated = await updateOrder(order, { customer, delivery, cart, lineItems: itemsChanged ? lineItems : null, payLabel });

  if (view.pay === 'held') {
    if (extra < 0) await resizeHolds(updated, updated.total_money.amount);
    if (extra > 0) {
      try {
        await payOrder({ order: updated, amount: updated.total_money.amount - heldTotal, sourceId: body.sourceId, method: body.method, customer, delivery });
      } catch (err) {
        // Put the bags back the way they were.
        const back = await getOrder(order.id);
        await updateOrder(back, {
          customer: view.customer,
          delivery: view.type === 'ship' ? { type: 'ship', date: view.date, address: view.address } : { type: 'pickup', market: MARKETS.find((m) => m.id === (view.market && view.market.id)) || delivery.market, date: view.date },
          cart: view.items, lineItems: lineItemsFor(view.items, ids), payLabel
        }).catch((e) => console.warn('[my-order] revert failed:', e.message));
        throw err;
      }
    }
  }

  updated = await getOrder(order.id);
  const out = describeOrder(updated, ids);
  await sendOrderEmail(out, { kind: 'changed', manageUrl: manageUrl(out.reference) });
  return { order: out, rules: rulesFor(out) };
}

async function cancel(body) {
  const { order, view } = await loadOwned(body.orderId, body.email);
  const rules = rulesFor(view);
  if (!rules.canCancel) throw bad(rules.why);
  if (heldPaymentIds(order).length) await releaseHolds(order);
  if (view.pay === 'charged') await refundAll(order, 'Canceled by customer before the deadline');
  const o = await cancelOrder(await getOrder(order.id));
  const out = describeOrder(o, loadSquareIds());
  await sendOrderEmail(out, { kind: 'canceled' });
  return { order: out, rules: rulesFor(out), canceled: true, refunded: view.pay === 'charged' };
}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!process.env.SQUARE_LOCATION_ID) throw bad('The shop isn\'t connected to Square yet.', 503);
  const body = req.body || {};
  res.setHeader('Cache-Control', 'no-store');

  if (body.action === 'find') {
    const view = await find(body.reference, body.email);
    return res.status(200).json({ order: view, rules: rulesFor(view) });
  }
  if (body.action === 'update') return res.status(200).json(await update(req, body));
  if (body.action === 'cancel') return res.status(200).json(await cancel(body));
  throw bad('Unknown action.');
}

export default withErrors(handler);
