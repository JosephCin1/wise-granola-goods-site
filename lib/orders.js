// =====================================================================
// orders.js — pickup and shipping orders in Square, shared by the website
// checkout (api/order.js), the "Change my order" page (api/my-order.js) and
// the owner's Orders page (api/admin.js, api/admin-order.js).
//
// Payments for card / Google Pay / Apple Pay are HELD (authorized) at checkout
// and charged at the Monday 6 AM deadline, so customers can change the order
// until then. Square holds a payment for at most 7 days, so orders whose
// deadline is further away are charged right away.
// =====================================================================

import { ITEMS, SIZES, priceOf } from '../config/products.js';
import { BUSINESS, MARKETS, SHIPPING } from '../config/business.js';
import { squareFetch, newKey } from './square.js';
import { bad, checkQty } from './validate.js';
import { pickupStartISO, zonedTimeToDate, zonedParts, ymd, weekdayOf, deadlineFor, formatDate, formatHour } from '../public/js/schedule.js';
import { shippingFee, addressText } from '../public/js/shipping.js';

// ---------------------------------------------------------------------
// Bag lines
// ---------------------------------------------------------------------

// Bag lines -> Square line items.
// Customers: online sizes only, no Members-only flavors. Owner: anything in the catalog.
export function lineItemsFor(cart, ids, { owner = false } = {}) {
  if (!Array.isArray(cart) || cart.length === 0) throw bad(owner ? 'Add at least one item.' : 'Your bag is empty.');
  if (cart.length > 30) throw bad('Too many items in one order.');
  return cart.map((line) => {
    const item = ITEMS.find((i) => i.id === line.itemId);
    const size = SIZES[line.sizeId];
    if (!item || !size || !item.sizes.includes(line.sizeId)) throw bad('An item in your bag is no longer available.');
    if (!owner && !size.online) throw bad(`${size.label} is sold in person at the market only.`);
    if (!owner && item.subscriberOnly) throw bad(`${item.short} is a Wise Member flavor. Subscribe to a box to get it.`);
    const variationId = ids.variations[`${item.id}:${line.sizeId}`];
    if (!variationId) throw bad('This product isn\'t in Square yet. (Owner: run "npm run seed -- --force".)', 503);
    return { catalog_object_id: variationId, quantity: String(checkQty(line.qty)) };
  });
}

// Granola subtotal in cents, from our own price list (same prices the seed put in Square).
export function cartSubtotal(cart) {
  return cart.reduce((sum, l) => sum + (priceOf(l.itemId, l.sizeId) || 0) * Number(l.qty), 0);
}

// ---------------------------------------------------------------------
// Delivery (market pickup or shipping)
// ---------------------------------------------------------------------

export function pickupWindow(market, date) {
  return `${formatDate(date)}, ${formatHour(market.startHour)}–${formatHour(market.endHour)}`;
}

// One line for receipts, emails and Square notes.
export function deliveryText(delivery) {
  if (delivery.type === 'ship') return `Ships ${formatDate(delivery.date)} morning via ${SHIPPING.carrier} to ${addressText(delivery.address)}`;
  return `Pickup: ${delivery.market.name}, ${pickupWindow(delivery.market, delivery.date)}`;
}

function squareAddress(a) {
  return {
    address_line_1: a.line1,
    address_line_2: a.line2 || undefined,
    locality: a.city,
    administrative_district_level_1: a.state,
    postal_code: a.zip,
    country: SHIPPING.country
  };
}

function fromSquareAddress(a) {
  if (!a) return null;
  return {
    line1: a.address_line_1 || '',
    line2: a.address_line_2 || '',
    city: a.locality || '',
    state: a.administrative_district_level_1 || '',
    zip: a.postal_code || ''
  };
}

function recipientFor(customer, delivery) {
  return {
    display_name: customer.name,
    email_address: customer.email || undefined,
    phone_number: customer.phone || undefined,
    address: delivery.type === 'ship' ? squareAddress(delivery.address) : undefined
  };
}

function noteFor(delivery, payLabel, extraNote) {
  return [
    deliveryText(delivery),
    payLabel,
    extraNote,
    delivery.type === 'pickup' ? `Not picked up within ${BUSINESS.holdWeeks} weeks = discarded, no refund` : ''
  ].filter(Boolean).join(' | ').slice(0, 500);
}

// The details part of a fulfillment (no type/state), so it can also update an existing one.
function fulfillmentDetails(customer, delivery, note) {
  if (delivery.type === 'ship') {
    return {
      shipment_details: {
        recipient: recipientFor(customer, delivery),
        carrier: SHIPPING.carrier,
        expected_shipped_at: zonedTimeToDate(delivery.date, SHIPPING.shipHour).toISOString(),
        shipping_note: note
      }
    };
  }
  return {
    pickup_details: {
      schedule_type: 'SCHEDULED',
      pickup_at: pickupStartISO(delivery.date, delivery.market),
      note,
      recipient: recipientFor(customer, delivery)
    }
  };
}

// Square shows this as a "Shipping" line on the order and receipt.
function serviceChargesFor(delivery, subtotal) {
  const fee = delivery.type === 'ship' ? shippingFee(subtotal, SHIPPING) : 0;
  if (!fee) return [];
  return [{ name: 'Shipping', amount_money: { amount: fee, currency: 'USD' }, calculation_phase: 'TOTAL_PHASE', taxable: false }];
}

// Saved on the Square order so we can read the date/market back exactly.
// (Square rejects empty metadata values, so shipping orders have no market key.)
function metadataFor(delivery) {
  const md = { wgg_type: delivery.type, wgg_date: delivery.date };
  if (delivery.type === 'pickup') md.wgg_market = delivery.market.id;
  return md;
}

// ---------------------------------------------------------------------
// Create / update orders
// ---------------------------------------------------------------------

// Creates an order (pickup or shipping). Square prices it from the catalog.
// prefix: 'WEB' (website) or 'OWN' (added on the Orders page) — shown as the order reference.
export async function createOrder({ customer, customerId, delivery, cart, lineItems, payLabel, prefix = 'WEB', extraNote = '' }) {
  const note = noteFor(delivery, payLabel, extraNote);
  const { order } = await squareFetch('POST', '/v2/orders', {
    idempotency_key: newKey(),
    order: {
      location_id: process.env.SQUARE_LOCATION_ID,
      customer_id: customerId,
      reference_id: `${prefix}-${Date.now().toString(36).toUpperCase()}`,
      line_items: lineItems,
      service_charges: serviceChargesFor(delivery, cartSubtotal(cart)),
      metadata: metadataFor(delivery),
      fulfillments: [{
        type: delivery.type === 'ship' ? 'SHIPMENT' : 'PICKUP',
        state: 'PROPOSED',
        ...fulfillmentDetails(customer, delivery, note)
      }]
    }
  });
  return order;
}

// Owner orders from the Orders page are always market pickups.
export function createPickupOrder({ market, date, ...rest }) {
  return createOrder({ ...rest, delivery: { type: 'pickup', market, date } });
}

// Changes an OPEN order in place: date/market or address (same delivery type), and
// optionally the bags. Square only allows changing bags while the payment is held or unpaid.
export async function updateOrder(order, { customer, delivery, cart, lineItems, payLabel }) {
  const f = (order.fulfillments || [])[0];
  const note = noteFor(delivery, payLabel, '');
  const patch = {
    version: order.version,
    metadata: metadataFor(delivery),
    fulfillments: [{ uid: f.uid, ...fulfillmentDetails(customer, delivery, note) }]
  };
  const clear = [];
  if (lineItems) {
    patch.line_items = lineItems;
    patch.service_charges = serviceChargesFor(delivery, cartSubtotal(cart));
    clear.push(...(order.line_items || []).map((l) => `line_items[${l.uid}]`));
    clear.push(...(order.service_charges || []).map((s) => `service_charges[${s.uid}]`));
  }
  const { order: updated } = await squareFetch('PUT', `/v2/orders/${order.id}`, {
    idempotency_key: newKey(),
    order: patch,
    fields_to_clear: clear.length ? clear : undefined
  });
  return updated;
}

// ---------------------------------------------------------------------
// Payments: hold until the deadline, or charge now
// ---------------------------------------------------------------------

const HOLD_METHODS = new Set(['card', 'googlePay', 'applePay']);
const MAX_HOLD_HOURS = 168;  // Square's limit (7 days)
const HOLD_BUFFER_HOURS = 12; // time after the deadline to charge it

// "PT80H" if this payment can be held until after the deadline, otherwise null (charge now).
export function holdFor(date, method, now = new Date()) {
  if (!HOLD_METHODS.has(method)) return null;
  const hours = Math.ceil((deadlineFor(date) - now) / 3600000 + HOLD_BUFFER_HOURS);
  return hours > HOLD_BUFFER_HOURS && hours <= MAX_HOLD_HOURS ? `PT${hours}H` : null;
}

// Takes a payment for `amount` on the order. Held when possible (see holdFor).
export async function payOrder({ order, amount, sourceId, method, customer, customerId, delivery }) {
  const hold = holdFor(delivery.date, method);
  const { payment } = await squareFetch('POST', '/v2/payments', {
    idempotency_key: newKey(),
    source_id: sourceId,
    amount_money: { amount, currency: 'USD' },
    order_id: order.id,
    customer_id: customerId || order.customer_id || undefined,
    location_id: process.env.SQUARE_LOCATION_ID,
    buyer_email_address: customer.email || undefined,
    shipping_address: delivery.type === 'ship' ? squareAddress(delivery.address) : undefined,
    autocomplete: !hold,
    delay_duration: hold || undefined,
    note: delivery.type === 'ship' ? `Ships ${delivery.date}` : `Market pickup ${delivery.date}`
  });
  return payment;
}

const sumMoney = (list, pick) => list.reduce((s, x) => s + ((pick(x) && pick(x).amount) || 0), 0);
const isHeld = (t) => t.card_details && t.card_details.status === 'AUTHORIZED';
const isCounted = (t) => !(t.card_details && ['AUTHORIZED', 'VOIDED', 'FAILED'].includes(t.card_details.status));

// How much is still owed on an order, in cents (held payments don't count yet).
export function amountDue(order) {
  if (order.net_amount_due_money) return order.net_amount_due_money.amount || 0;
  const total = (order.total_money && order.total_money.amount) || 0;
  return Math.max(0, total - sumMoney((order.tenders || []).filter(isCounted), (t) => t.amount_money));
}

// 'charged' (fully paid), 'held' (card authorized, charged at the deadline) or 'due' (pay at pickup).
export function paymentState(order) {
  const due = amountDue(order);
  if (due === 0) return 'charged';
  const held = sumMoney((order.tenders || []).filter(isHeld), (t) => t.amount_money);
  return held > 0 && held >= due ? 'held' : 'due';
}

export const heldPaymentIds = (order) => (order.tenders || []).filter(isHeld).map((t) => t.payment_id).filter(Boolean);

// Charge held payments now (at the deadline, or when the owner marks it picked up / shipped).
export async function chargeHolds(order) {
  for (const id of heldPaymentIds(order)) {
    try {
      await squareFetch('POST', `/v2/payments/${id}/complete`, {});
    } catch (err) {
      if (!/already paid/i.test(err.message)) throw err;
    }
  }
  return getOrder(order.id);
}

// Release held payments (the customer is never charged).
export async function releaseHolds(order) {
  for (const id of heldPaymentIds(order)) {
    await squareFetch('POST', `/v2/payments/${id}/cancel`, {});
  }
}

// Changes the held amounts to match a new (lower or higher) total.
// Lowers from the newest hold first; a hold that drops to $0 is released.
export async function resizeHolds(order, newTotal) {
  const ids = heldPaymentIds(order);
  const payments = [];
  for (const id of ids) payments.push((await squareFetch('GET', `/v2/payments/${id}`)).payment);
  let excess = sumMoney(payments, (p) => p.amount_money) - newTotal;
  for (const p of payments.reverse()) {
    if (excess <= 0) break;
    const amt = p.amount_money.amount;
    if (amt <= excess) {
      await squareFetch('POST', `/v2/payments/${p.id}/cancel`, {});
      excess -= amt;
    } else {
      await squareFetch('PUT', `/v2/payments/${p.id}`, {
        idempotency_key: newKey(),
        payment: { amount_money: { amount: amt - excess, currency: 'USD' }, version_token: p.version_token }
      });
      excess = 0;
    }
  }
}

// Earliest time a held payment on this order would expire (Square cancels it then).
export async function holdExpiry(order) {
  let soonest = null;
  for (const id of heldPaymentIds(order)) {
    const { payment } = await squareFetch('GET', `/v2/payments/${id}`);
    const at = payment.delayed_until ? new Date(payment.delayed_until) : null;
    if (at && (!soonest || at < soonest)) soonest = at;
  }
  return soonest;
}

// Full refund of everything charged on an order (used when a customer cancels).
export async function refundAll(order, reason) {
  for (const t of (order.tenders || []).filter(isCounted)) {
    if (!t.payment_id || !t.amount_money || !t.amount_money.amount) continue;
    await squareFetch('POST', '/v2/refunds', {
      idempotency_key: newKey(),
      payment_id: t.payment_id,
      amount_money: t.amount_money,
      reason: String(reason || 'Canceled before the deadline').slice(0, 192)
    });
  }
}

// Charges every held payment whose order deadline has passed. Run by the Monday cron
// (api/capture.js) and each time the owner opens the Orders page.
export async function chargeDueHolds(now = new Date()) {
  const since = new Date(now.getTime() - 9 * 24 * 3600000).toISOString(); // holds last 7 days max
  const { orders = [] } = await squareFetch('POST', '/v2/orders/search', {
    location_ids: [process.env.SQUARE_LOCATION_ID],
    limit: 200,
    query: {
      filter: { state_filter: { states: ['OPEN'] }, date_time_filter: { created_at: { start_at: since } } },
      sort: { sort_field: 'CREATED_AT', sort_order: 'DESC' }
    }
  });
  let charged = 0;
  const failed = [];
  for (const found of orders) {
    const { date } = whenOf(found);
    if (!date || deadlineFor(date) > now) continue;
    try {
      const o = await getOrder(found.id); // search results can lag behind new payments
      if (!heldPaymentIds(o).length) continue;
      await chargeHolds(o);
      charged++;
    } catch (err) {
      failed.push(`${found.reference_id || found.id}: ${err.message}`);
    }
  }
  return { charged, failed };
}

// ---------------------------------------------------------------------
// Reading orders back
// ---------------------------------------------------------------------

// Date + delivery type + market for an order (from our metadata, or older orders' pickup time).
function whenOf(o) {
  const md = o.metadata || {};
  const f = (o.fulfillments || [])[0] || {};
  const type = md.wgg_type || (f.type === 'SHIPMENT' ? 'ship' : 'pickup');
  let date = md.wgg_date || null;
  if (!date) {
    const iso = (f.pickup_details && f.pickup_details.pickup_at) || (f.shipment_details && f.shipment_details.expected_shipped_at);
    if (iso) { const p = zonedParts(new Date(iso)); date = ymd(p.y, p.m, p.d); }
  }
  const market = type === 'pickup'
    ? MARKETS.find((m) => m.id === md.wgg_market) || (date ? MARKETS.find((m) => m.weekday === weekdayOf(date)) : null) || null
    : null;
  return { type, date, market };
}

// A Square order as plain data for our pages.
export function describeOrder(o, ids) {
  const keyByVariation = Object.fromEntries(Object.entries((ids && ids.variations) || {}).map(([k, v]) => [v, k]));
  const f = (o.fulfillments || [])[0] || {};
  const details = f.shipment_details || f.pickup_details || {};
  const r = details.recipient || {};
  const { type, date, market } = whenOf(o);
  const shipping = sumMoney(o.service_charges || [], (s) => s.applied_money || s.amount_money);
  const total = (o.total_money && o.total_money.amount) || 0;
  return {
    id: o.id,
    reference: o.reference_id || o.id.slice(-6),
    createdAt: o.created_at,
    state: o.state,
    fulfillment: f.state || null,
    // Bake status set on the Orders page (orders marked "Ready" before this existed count as baked).
    stage: (o.metadata && o.metadata.wgg_stage) || (f.state === 'PREPARED' ? 'baked' : 'new'),
    ownerAdded: String(o.reference_id || '').startsWith('OWN-'),
    type,
    date,
    market: market ? { id: market.id, name: market.name, address: market.address } : null,
    address: type === 'ship' ? fromSquareAddress(r.address) : null,
    customer: { name: r.display_name || '', email: r.email_address || '', phone: r.phone_number || '' },
    note: details.note || details.shipping_note || '',
    items: (o.line_items || []).map((li) => {
      const key = keyByVariation[li.catalog_object_id];
      // Orders made before the catalog was re-created (npm run seed --force) point at
      // old Square products: match those by name so they count with today's products.
      const [itemId, sizeId] = key ? key.split(':') : [
        (ITEMS.find((i) => i.name === li.name || i.short === li.name) || {}).id,
        Object.keys(SIZES).find((k) => SIZES[k].label === li.variation_name)
      ];
      const item = ITEMS.find((i) => i.id === itemId);
      return {
        itemId: itemId || null,
        sizeId: sizeId || null,
        qty: Number(li.quantity) || 0,
        name: item ? item.short : li.name,
        size: sizeId ? SIZES[sizeId].label : (li.variation_name || ''),
        oz: sizeId ? SIZES[sizeId].oz : 0
      };
    }),
    subtotal: total - shipping,
    shipping,
    total,
    pay: paymentState(o),
    deadline: date ? deadlineFor(date).toISOString() : null
  };
}

// ---------------------------------------------------------------------
// Owner actions
// ---------------------------------------------------------------------

// Records money the owner collected outside the website (cash, Venmo, Zelle...).
// method: 'cash' | 'other'   via: e.g. 'Venmo' (for 'other')
export async function recordOfflinePayment(order, { method, via }) {
  const due = amountDue(order);
  if (due <= 0) throw bad('This order is already paid.');
  if (paymentState(order) === 'held') throw bad('This order\'s card is on hold and will be charged at the deadline.');
  const money = { amount: due, currency: (order.total_money && order.total_money.currency) || 'USD' };
  const source = method === 'cash'
    ? { source_id: 'CASH', cash_details: { buyer_supplied_money: money } }
    : { source_id: 'EXTERNAL', external_details: { type: 'OTHER', source: String(via || 'Other').slice(0, 50) } };
  const { payment } = await squareFetch('POST', '/v2/payments', {
    idempotency_key: newKey(),
    ...source,
    amount_money: money,
    order_id: order.id,
    location_id: order.location_id || process.env.SQUARE_LOCATION_ID,
    autocomplete: true,
    note: method === 'cash' ? 'Cash at market' : `Paid via ${via || 'other'}`
  });
  return payment;
}

export async function getOrder(orderId) {
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) throw bad('Unknown order.');
  const { order } = await squareFetch('GET', `/v2/orders/${orderId}`);
  return order;
}

// Updates an order from its latest version. Refunds and payments change the version
// in the background, so a "version mismatch" is retried with a fresh copy.
// build(order) returns the change, or null if nothing is needed.
async function patchOrder(orderId, build) {
  for (let attempt = 1; ; attempt++) {
    const o = await getOrder(orderId);
    const patch = build(o);
    if (!patch) return o;
    try {
      const r = await squareFetch('PUT', `/v2/orders/${o.id}`, { idempotency_key: newKey(), order: { version: o.version, ...patch } });
      return r.order;
    } catch (err) {
      if (err.code !== 'VERSION_MISMATCH' || attempt >= 4) throw err;
      await new Promise((ok) => setTimeout(ok, 500 * attempt));
    }
  }
}

// Cancels the fulfillment, then the order. Square won't cancel an order that has
// refunded payments; a canceled fulfillment is enough to take it off the Orders page.
export async function cancelOrder(order) {
  let o = await patchOrder(order.id, (cur) => {
    const f = (cur.fulfillments || [])[0];
    return f && f.state !== 'CANCELED' ? { fulfillments: [{ uid: f.uid, state: 'CANCELED' }] } : null;
  });
  try {
    o = await patchOrder(order.id, (cur) => (cur.state === 'OPEN' ? { state: 'CANCELED' } : null));
  } catch (err) {
    if (!(order.tenders || []).length) throw err;
  }
  return o;
}

// Pickup / shipping progress, in Square's order. We step through each state so
// Square never sees a skipped step.
const STEPS = ['PROPOSED', 'RESERVED', 'PREPARED', 'COMPLETED'];
const TARGET = { ready: 'PREPARED', picked_up: 'COMPLETED', shipped: 'COMPLETED' };

// Bake status the owner can move back and forth from the Orders page
// (saved on the Square order as metadata wgg_stage). "Shipped" / "Picked up"
// completes the order in Square, which is final.
export const BAKE_STAGES = ['new', 'baking', 'baked'];

export async function setPickupStatus(orderId, status) {
  let order = await getOrder(orderId);
  const f = (order.fulfillments || [])[0];
  if (!f) throw bad('This order has no pickup or shipment.');
  if (BAKE_STAGES.includes(status)) {
    if (['CANCELED', 'FAILED'].includes(f.state)) throw bad('This order was canceled.');
    if (f.state === 'COMPLETED') throw bad('This order is already done (shipped or picked up).');
    return patchOrder(order.id, () => ({ metadata: { wgg_stage: status } }));
  }
  const put = async (patch) => {
    const r = await squareFetch('PUT', `/v2/orders/${order.id}`, {
      idempotency_key: newKey(),
      order: { version: order.version, ...patch }
    });
    order = r.order;
  };

  if (status === 'canceled') {
    if (paymentState(order) === 'charged' || amountDue(order) < ((order.total_money && order.total_money.amount) || 0)) {
      throw bad('This order has a payment. Refund it in the Square Dashboard (Transactions), then cancel it there.');
    }
    await releaseHolds(order);
    return cancelOrder(await getOrder(order.id));
  }

  const target = TARGET[status];
  if (!target) throw bad('Unknown status.');
  if (['CANCELED', 'FAILED'].includes(f.state)) throw bad('This order was canceled.');
  if (target === 'COMPLETED' && paymentState(order) === 'held') order = await chargeHolds(order);
  if (target === 'COMPLETED' && amountDue(order) > 0) {
    throw bad('Record the payment first (Paid: cash / other), then mark it picked up.');
  }

  let at = STEPS.indexOf(f.state);
  const to = STEPS.indexOf(target);
  while (at >= 0 && at < to) {
    at += 1;
    await put({ fulfillments: [{ uid: f.uid, state: STEPS[at] }] });
  }
  if (target === 'COMPLETED' && order.state === 'OPEN') await put({ state: 'COMPLETED' });
  return order;
}
