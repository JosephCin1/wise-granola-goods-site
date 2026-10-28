// POST /api/subscribe — join Wise Members (Square Subscriptions, saved card).
// Boxes are picked up at a market or shipped. Either way the saved card is
// charged automatically every cycle, so the member never has to reorder.
import { withErrors } from '../lib/http.js';
import { saveClubBox } from '../lib/clubboxes.js';
import { ITEMS, CLUB_TIERS, FREQUENCIES, SIZES, clubExtraFor } from '../config/products.js';
import { BUSINESS, FEATURES, SHIPPING } from '../config/business.js';
import { squareFetch, loadSquareIds, plansMatchPrices, clubPlanPrice, squareAddress, newKey, findOrCreateCustomer, NOTE_MAX } from '../lib/square.js';
import { bad, checkCustomer, checkDelivery, checkQty } from '../lib/validate.js';
import { bakeMondayFor, formatDate, formatHour, TIMEZONE } from '../public/js/schedule.js';
import { addressText, arrivalText } from '../public/js/shipping.js';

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
  if (!body.acceptAutoRenew) throw bad('Please agree to the automatic billing terms.');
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

  // 3. Subscription. Billing starts on the Monday of the first box week,
  //    the day ingredients are bought, then repeats on the saved card.
  const startDate = bakeMondayFor(delivery.date);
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

  // Remember the flavors (Square only knows the box size) for the Orders and Costs pages.
  await saveClubBox(subscription.id, {
    tierId: tier.id,
    frequency: freq.id,
    delivery: delivery.type,
    marketId: m ? m.id : null,
    box: body.box.map((l) => ({ itemId: l.itemId, sizeId: l.sizeId, qty: Number(l.qty) }))
  });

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
    firstCharge: startDate,
    card: `${card.card_brand} •••• ${card.last_4}`,
    delivery: ship
      ? { type: 'ship', date: delivery.date, address: addressText(delivery.address), name: customer.name, arrival: arrivalText(delivery.date, SHIPPING), carrier: SHIPPING.carrier }
      : { type: 'pickup', date: delivery.date, market: m.name, address: m.address, window: `${formatDate(delivery.date)}, ${window}` },
    holdWeeks: BUSINESS.holdWeeks
  });
}

export default withErrors(handler);
