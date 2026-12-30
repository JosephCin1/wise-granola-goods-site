// POST /api/subscribe — join Wise Members (Square Subscriptions, saved card).
// Boxes are picked up at a market or shipped.
//
// Jan 2027: the first months are PREPAID at checkout (MEMBERSHIP in
// config/business.js). The Square subscription starts AFTER the prepaid boxes,
// one payment covers them (order "PRE-<subscription id>"), and if that payment
// fails the subscription is cancelled again. Then it renews automatically
// until the member cancels at /manage.
import { withErrors, siteOrigin } from '../lib/http.js';
import { saveClubBox } from '../lib/clubboxes.js';
import { ITEMS, CLUB_TIERS, FREQUENCIES, SIZES, clubExtraFor } from '../config/products.js';
import { BUSINESS, FEATURES, SHIPPING, MEMBERSHIP } from '../config/business.js';
import { squareFetch, loadSquareIds, plansMatchPrices, clubPlanPrice, squareAddress, newKey, findOrCreateCustomer, NOTE_MAX } from '../lib/square.js';
import { bad, checkCustomer, checkDelivery, checkQty } from '../lib/validate.js';
import { bakeMondayFor, formatDate, formatHour, TIMEZONE } from '../public/js/schedule.js';
import { addressText, arrivalText } from '../public/js/shipping.js';
import { prepayBoxes, renewalStartDate, consentPlain, textFingerprint, firstBoxDeadline } from '../public/js/terms.js';
import { createPrepayOrder, chargePrepay, cancelSubscription } from '../lib/membership.js';
import { sendEmail, simpleHtml } from '../lib/email.js';
import { addSubscriber } from '../lib/newsletter.js';
import { saveConsentRecord } from '../lib/consent.js';

const money = (c) => '$' + (c / 100).toFixed(2);

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!FEATURES.subscriptions) throw bad('Wise Members is not open yet.', 403);
  const body = req.body || {};

  const ids = loadSquareIds();
  if (!ids || !ids.planVariations || !process.env.SQUARE_LOCATION_ID) {
    throw bad('Subscriptions aren\'t connected to Square yet. (Owner: run "npm run seed".)', 503);
  }

  // 1. Checks
  const customer = checkCustomer(body.customer);
  const delivery = await checkDelivery(body, { allowShip: FEATURES.shipping });
  const ship = delivery.type === 'ship';
  if (!body.acceptPickupPolicy) throw bad(`Please agree to the ${ship ? 'shipping' : 'pickup'} policy.`);
  if (!body.acceptAutoRenew) throw bad('Please tick the box to agree to the membership terms.');
  if (!body.sourceId) throw bad('Card details are missing.');

  const tier = CLUB_TIERS.find((t) => t.id === body.tierId);
  const freq = FREQUENCIES.find((f) => f.id === body.frequency);
  if (!tier) throw bad('Please choose a Wise Member box.');
  if (!freq) throw bad('Please choose how often.');

  // The bags (with flavors) must exactly match the box.
  if (!Array.isArray(body.box) || body.box.length === 0) throw bad('Your box is empty.');
  const counts = {};
  const flavorLines = [];
  for (const line of body.box) {
    const item = ITEMS.find((i) => i.id === line.itemId);
    if (!item || item.boxEligible === false) throw bad('Wise Member boxes can only contain granola bags.');
    if (!tier.contents[line.sizeId]) throw bad(`A ${tier.name} box doesn't include ${SIZES[line.sizeId]?.label || 'that size'}.`);
    const qty = checkQty(line.qty);
    counts[line.sizeId] = (counts[line.sizeId] || 0) + qty;
    flavorLines.push(`${qty}× ${SIZES[line.sizeId].label} ${item.short}`);
  }
  const matches = Object.keys(tier.contents).every((s) => counts[s] === tier.contents[s]) &&
    Object.keys(counts).every((s) => tier.contents[s]);
  if (!matches) throw bad(`Your bags don't match the ${tier.name} box.`);

  const planVariationId = ids.planVariations[`${tier.id}:${freq.id}${ship ? ':ship' : ''}`];
  if (!planVariationId) throw bad('That box isn\'t set up in Square yet. (Owner: run "npm run seed -- --force".)', 503);
  // Square bills the price saved on the plan, so never sign someone up at an old price.
  if (!plansMatchPrices(ids)) throw bad('Member prices changed and Square isn\'t updated yet. (Owner: run "npm run seed -- --force".)', 503);
  const planPrice = clubPlanPrice(tier, delivery.type);
  const shipping = planPrice - tier.price;
  // Pumpkin Spice / Acai cost a little more per bag (clubExtra). The plan has a
  // fixed price, so this member's subscription is billed its own total instead.
  const extra = clubExtraFor(body.box);
  const perBox = planPrice + extra;

  // Prepaid boxes + the wording the customer agreed to (same functions the checkout page used).
  const boxes = prepayBoxes(MEMBERSHIP, freq.id);
  const renewalStart = renewalStartDate(MEMBERSHIP, freq.id, delivery.date);
  const manageUrl = `${siteOrigin(req)}${MEMBERSHIP.manageUrl}`;
  const termsText = consentPlain({
    membership: MEMBERSHIP, tierName: tier.name, frequencyId: freq.id, frequencyLabel: freq.label,
    boxPriceCents: perBox, firstPickupDate: delivery.date, email: BUSINESS.email, manageUrl, shipping: ship && shipping > 0
  });
  const fingerprint = textFingerprint(termsText);
  if (body.termsFingerprint && body.termsFingerprint !== fingerprint) {
    throw bad('The membership terms were just updated. Please review them and tick the box again.', 409);
  }

  // 2. Customer (+ shipping address) + saved card
  const m = delivery.market;
  const window = m ? `${formatHour(m.startHour)}–${formatHour(m.endHour)}` : '';
  const where = ship
    ? `SHIP Thursdays to ${addressText(delivery.address)}. First ship date ${formatDate(delivery.date)}.`
    : `${m.name} ${window}. First pickup ${formatDate(delivery.date)}.`;
  const summary = (`CLUB: ${tier.name}, ${freq.label}. ${where} Box: ${flavorLines.join(', ')}`).slice(0, NOTE_MAX);

  const sqCustomer = await findOrCreateCustomer({ ...customer, note: summary });
  // Keep the latest box details (and where to ship) on the customer profile.
  const update = {};
  if (sqCustomer.note !== summary) update.note = summary;
  if (ship) update.address = squareAddress(delivery.address);
  if (Object.keys(update).length) {
    await squareFetch('PUT', `/v2/customers/${sqCustomer.id}`, { ...update, version: sqCustomer.version });
  }

  const { card } = await squareFetch('POST', '/v2/cards', {
    idempotency_key: newKey(),
    source_id: body.sourceId,
    card: { customer_id: sqCustomer.id, cardholder_name: customer.name, billing_address: ship ? squareAddress(delivery.address) : undefined }
  });

  // 3. Subscription. Square's automatic charges start after the prepaid boxes
  //    (on a Monday for every-2-weeks; same day of the month for monthly).
  const firstBoxMonday = bakeMondayFor(delivery.date);
  const startDate = renewalStart;
  const { subscription } = await squareFetch('POST', '/v2/subscriptions', {
    idempotency_key: newKey(),
    location_id: process.env.SQUARE_LOCATION_ID,
    plan_variation_id: planVariationId,
    price_override_money: extra ? { amount: perBox, currency: 'USD' } : undefined,
    customer_id: sqCustomer.id,
    card_id: card.id,
    start_date: startDate,
    timezone: TIMEZONE,
    source: { name: 'Wise Granola Goods website' }
  });

  // 4. Charge the prepaid boxes now. If this fails, undo the subscription.
  const consent = {
    at: new Date().toISOString(),
    ip: String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim(),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
    fingerprint
  };
  let payment;
  let order;
  try {
    order = await createPrepayOrder({
      customerId: sqCustomer.id, subscriptionId: subscription.id, tier, freq, boxes,
      boxPrice: perBox, firstPickupDate: delivery.date, renewalStart, consent
    });
    payment = await chargePrepay({
      order, cardId: card.id, customerId: sqCustomer.id, email: customer.email,
      note: `Wise Members prepay: ${boxes} × ${tier.name} (${freq.label}${ship ? ', shipped' : ''}). Auto-renew terms ${MEMBERSHIP.termsVersion} accepted ${consent.at}.`
    });
  } catch (err) {
    await cancelSubscription(subscription.id).catch((e) => console.error('[subscribe] could not undo subscription', subscription.id, e.message));
    throw err;
  }

  // Remember the flavors (Square only knows the box size) for the Orders and Costs pages.
  // firstBoxMonday: boxes start here, even though Square's charges start later (prepaid).
  await saveClubBox(subscription.id, {
    tierId: tier.id,
    frequency: freq.id,
    delivery: delivery.type,
    marketId: m ? m.id : null,
    firstBoxMonday,
    prepaidBoxes: boxes,
    box: body.box.map((l) => ({ itemId: l.itemId, sizeId: l.sizeId, qty: Number(l.qty) }))
  });

  // 5. Proof of consent, the terms by email, newsletter. None of these can fail the signup.
  await saveConsentRecord({
    subscriptionId: subscription.id, customerId: sqCustomer.id, email: customer.email, name: customer.name,
    tier: tier.id, frequency: freq.id, delivery: delivery.type, boxPrice: perBox, prepaidBoxes: boxes,
    prepaidTotal: order.total_money.amount, firstBox: delivery.date, renewalStart, paymentId: payment.id, orderId: order.id,
    termsVersion: MEMBERSHIP.termsVersion, termsText, ...consent
  }).catch((e) => console.warn('[subscribe] consent record:', e.message));

  const deadline = firstBoxDeadline(delivery.date).toLocaleString('en-US', { timeZone: TIMEZONE, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' PT';
  const firstBoxLine = ship ? `First ship date: ${formatDate(delivery.date)} to ${addressText(delivery.address)}` : `First pickup: ${formatDate(delivery.date)}, ${window} at ${m.name}`;
  const facts = [
    `Box: ${tier.name} (${flavorLines.join(', ')}), ${freq.label.toLowerCase()}${ship ? ', shipped' : ''}`,
    `Paid today: ${money(order.total_money.amount)} for your first ${MEMBERSHIP.minCommitMonths} months (${boxes} boxes)`,
    `After that: ${money(perBox)} per box, charged automatically starting ${formatDate(renewalStart)}, until you cancel`,
    firstBoxLine
  ];
  const refundLine = `Cancel before ${deadline} for a full refund of your prepayment. After that, your prepaid boxes are still made and nothing more is charged.`;
  const emailResult = await sendEmail({
    to: customer.email,
    subject: 'Your Wise Membership: what you signed up for',
    text: [`Thanks for joining Wise Members! Here's your membership in writing.`, '', ...facts, '', `Cancel anytime: ${manageUrl}`, refundLine, '', 'The terms you agreed to:', termsText, '', `Questions? Reply to this email or write ${BUSINESS.email}.`].join('\n'),
    html: simpleHtml([`Thanks for joining Wise Members! Here's your membership in writing.`, facts, refundLine, { link: manageUrl, label: 'Manage or cancel my membership' }, 'The terms you agreed to:', termsText, `Questions? Reply to this email or write ${BUSINESS.email}.`]),
    replyTo: BUSINESS.email
  });

  if (body.joinNewsletter) {
    await addSubscriber({ email: customer.email, name: customer.name, source: 'checkout' }).catch(() => {});
  }

  res.status(200).json({
    ok: true,
    subscriptionId: subscription.id,
    status: subscription.status,
    tier: tier.name,
    frequency: freq.label,
    price: perBox,
    boxPrice: tier.price,
    extra,
    shipping,
    regular: tier.regular,
    discount: tier.discount,
    discountPercent: tier.percent,
    firstCharge: startDate,            // first AUTOMATIC charge (after the prepaid boxes)
    renewalStart,
    prepaidBoxes: boxes,
    prepaidTotal: order.total_money.amount,
    paymentStatus: payment.status,
    receiptUrl: payment.receipt_url || null,
    refundDeadline: deadline,
    manageUrl,
    termsText,
    emailSent: emailResult.sent,
    card: `${card.card_brand} •••• ${card.last_4}`,
    delivery: ship
      ? { type: 'ship', date: delivery.date, address: addressText(delivery.address), name: customer.name, arrival: arrivalText(delivery.date, SHIPPING), carrier: SHIPPING.carrier }
      : { type: 'pickup', date: delivery.date, market: m.name, address: m.address, window: `${formatDate(delivery.date)}, ${window}` },
    holdWeeks: BUSINESS.holdWeeks
  });
}

export default withErrors(handler);
