// =====================================================================
// membership.js — Wise Members prepayment, cancellation and refunds.
//
// How a membership is set up in Square (api/subscribe.js):
//   1. A Square subscription is created that starts AFTER the prepaid boxes
//      (status PENDING until then), so Square never bills the prepaid months.
//   2. One payment covers the prepaid boxes. It's attached to an order whose
//      source is "Wise Members prepay" and whose metadata records the
//      subscription, the first pickup date and the customer's consent
//      (wording version, fingerprint, time, IP) — kept in Square for good.
// =====================================================================

import { MEMBERSHIP } from '../config/business.js';
import { squareFetch, newKey } from './square.js';
import { canRefundPrepay } from '../public/js/terms.js';

export const PREPAY_SOURCE = 'Wise Members prepay';

export async function createPrepayOrder({ customerId, subscriptionId, tier, freq, boxes, boxPrice, firstPickupDate, renewalStart, consent }) {
  const meta = {
    subscription_id: subscriptionId,
    tier: tier.id,
    frequency: freq.id,
    boxes: String(boxes),
    first_pickup: firstPickupDate,
    renewal_start: renewalStart,
    consent_version: MEMBERSHIP.termsVersion,
    consent_fingerprint: consent.fingerprint,
    consent_at: consent.at,
    consent_ip: String(consent.ip || '').slice(0, 60)
  };
  const { order } = await squareFetch('POST', '/v2/orders', {
    idempotency_key: newKey(),
    order: {
      location_id: process.env.SQUARE_LOCATION_ID,
      customer_id: customerId,
      reference_id: `PRE-${subscriptionId}`.slice(0, 40),
      source: { name: PREPAY_SOURCE },
      metadata: meta,
      line_items: [{
        name: `${tier.name} box (${freq.label.toLowerCase()}) — prepaid`,
        quantity: String(boxes),
        base_price_money: { amount: boxPrice, currency: 'USD' },
        note: `First ${MEMBERSHIP.minCommitMonths} months of a Wise Membership. First pickup ${firstPickupDate}. Renews ${renewalStart}.`
      }]
    }
  });
  return order;
}

export async function chargePrepay({ order, cardId, customerId, email, note }) {
  const { payment } = await squareFetch('POST', '/v2/payments', {
    idempotency_key: newKey(),
    source_id: cardId,
    amount_money: order.total_money,
    order_id: order.id,
    customer_id: customerId,
    location_id: process.env.SQUARE_LOCATION_ID,
    buyer_email_address: email,
    autocomplete: true,
    note: String(note || '').slice(0, 500)
  });
  return payment;
}

export async function cancelSubscription(subscriptionId) {
  const { subscription } = await squareFetch('POST', `/v2/subscriptions/${subscriptionId}/cancel`);
  return subscription;
}

// The prepay order for one subscription (null for members who joined before prepay).
export async function findPrepayOrder(customerId, subscriptionId) {
  let cursor;
  do {
    const page = await squareFetch('POST', '/v2/orders/search', {
      location_ids: [process.env.SQUARE_LOCATION_ID],
      limit: 100,
      cursor,
      query: { filter: { customer_filter: { customer_ids: [customerId] } } }
    });
    const hit = (page.orders || []).find((o) =>
      (o.metadata && o.metadata.subscription_id === subscriptionId) || o.reference_id === `PRE-${subscriptionId}`.slice(0, 40));
    if (hit) return hit;
    cursor = page.cursor;
  } while (cursor);
  return null;
}

async function refundOrderPayments(order, reason) {
  let refunded = 0;
  for (const t of order.tenders || []) {
    if (!t.payment_id || !t.amount_money) continue;
    await squareFetch('POST', '/v2/refunds', {
      idempotency_key: newKey(),
      payment_id: t.payment_id,
      amount_money: t.amount_money,
      reason: String(reason).slice(0, 192)
    });
    refunded += t.amount_money.amount || 0;
  }
  return refunded;
}

// Cancels a membership the customer owns. Before the first box's deadline the
// prepayment is refunded in full; after it, the prepaid boxes are still made
// and nothing more is charged.
export async function cancelMembership({ customerId, subscriptionId }) {
  const { subscription } = await squareFetch('GET', `/v2/subscriptions/${encodeURIComponent(subscriptionId)}`);
  if (!subscription || subscription.customer_id !== customerId) {
    throw Object.assign(new Error('That membership was not found.'), { status: 404, expose: true });
  }
  if (subscription.status === 'CANCELED' || subscription.canceled_date) {
    return { alreadyCanceled: true, refunded: 0, subscription };
  }
  const prepay = await findPrepayOrder(customerId, subscriptionId);
  const firstPickup = prepay && prepay.metadata ? prepay.metadata.first_pickup : null;
  let refunded = 0;
  if (prepay && firstPickup && canRefundPrepay(firstPickup)) {
    refunded = await refundOrderPayments(prepay, 'Wise Membership cancelled before the first box deadline');
  }
  const canceled = await cancelSubscription(subscriptionId);
  return { alreadyCanceled: false, refunded, subscription: canceled, firstPickup };
}
