// GET /api/admin — live orders + Wise Members for the owner's Orders page.
// Protected by ADMIN_PASSWORD (set in .env locally and in Vercel).
import { withErrors } from '../lib/http.js';
import { bad } from '../lib/validate.js';
import { requireAdmin } from '../lib/admin-auth.js';
import { squareFetch, loadSquareIds, clubPlanPrice } from '../lib/square.js';
import { CLUB_TIERS, FREQUENCIES, ITEMS, SIZES } from '../config/products.js';
import { COSTS, MARKETS } from '../config/business.js';
import { TIMEZONE, bakeMondayFor, todayInLA, addDays } from '../public/js/schedule.js';
import { getClubBoxes, getClubStages, boxFromNote, billingDays, boxDay } from '../lib/clubboxes.js';
import { addressText } from '../public/js/shipping.js';
import { describeOrder, chargeDueHolds } from '../lib/orders.js';

let lastCharge = 0; // the page refreshes every 15 s; check holds at most every 5 minutes

async function handler(req, res) {
  requireAdmin(req);
  const locationId = process.env.SQUARE_LOCATION_ID;
  if (!locationId) throw bad('SQUARE_LOCATION_ID is missing.', 503);

  const ids = loadSquareIds() || { variations: {}, planVariations: {} };
  // Current Member plans, plus older versions from price changes (members can still be on those).
  const planByVariation = {
    ...(ids.retiredPlans || {}),
    ...Object.fromEntries(Object.entries(ids.planVariations || {}).map(([k, v]) => [v, k]))
  };

  // Backup for the Monday cron: charge held cards whose deadline has passed.
  let charging = { charged: 0, failed: [] };
  if (Date.now() - lastCharge > 5 * 60 * 1000) {
    lastCharge = Date.now();
    try { charging = await chargeDueHolds(); } catch (err) { console.warn('[admin] charging holds:', err.message); }
  }

  // ---- pickup + shipping orders (newest first) ----
  // ?from=ISO&to=ISO: only orders PLACED in that time (the Orders page "Placed" picker,
  // e.g. since last Monday 6 AM). Without it: the newest 100 orders.
  const isTime = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));
  const { from, to } = req.query || {};
  const placed = isTime(from) ? { start_at: new Date(from).toISOString(), ...(isTime(to) ? { end_at: new Date(to).toISOString() } : {}) } : null;
  const found = [];
  let cursor;
  do {
    const page = await squareFetch('POST', '/v2/orders/search', {
      location_ids: [locationId],
      limit: placed ? 500 : 100,
      cursor,
      query: {
        filter: {
          fulfillment_filter: { fulfillment_types: ['PICKUP', 'SHIPMENT'] },
          state_filter: { states: ['OPEN', 'COMPLETED'] },
          ...(placed ? { date_time_filter: { created_at: placed } } : {})
        },
        sort: { sort_field: 'CREATED_AT', sort_order: 'DESC' }
      }
    });
    found.push(...(page.orders || []));
    cursor = placed ? page.cursor : null;
  } while (cursor && found.length < 1000);

  const orders = found.map((o) => {
    const v = describeOrder(o, ids);
    return {
      ...v,
      customer: v.customer.name,
      email: v.customer.email,
      phone: v.customer.phone,
      pickupDate: v.date,
      market: v.type === 'ship' ? 'Shipping' : (v.market ? v.market.name : ''),
      shipTo: v.type === 'ship' ? addressText(v.address) : '',
      paid: v.pay === 'charged',
      held: v.pay === 'held'
    };
  });

  // ---- Wise Members ----
  let members = [];
  try {
    const subs = await squareFetch('POST', '/v2/subscriptions/search', {
      limit: 100,
      query: { filter: { location_ids: [locationId] } }
    });
    const list = subs.subscriptions || [];
    const customerIds = [...new Set(list.map((s) => s.customer_id))];
    let customers = {};
    if (customerIds.length) {
      const bulk = await squareFetch('POST', '/v2/customers/bulk-retrieve', { customer_ids: customerIds.slice(0, 100) });
      for (const [cid, r] of Object.entries(bulk.responses || {})) if (r.customer) customers[cid] = r.customer;
    }
    const saved = await getClubBoxes();
    members = list.map((s) => {
      const [tierId, freqId, shipKey] = (planByVariation[s.plan_variation_id] || '').split(':');
      const tier = CLUB_TIERS.find((t) => t.id === tierId);
      const freq = FREQUENCIES.find((f) => f.id === freqId);
      const ship = shipKey === 'ship';
      const c = customers[s.customer_id] || {};
      const a = c.address || {};
      // Flavors: saved at sign-up, or (older members) read from the customer note.
      const rec = saved[s.id];
      const boxItems = (rec && rec.box) || boxFromNote(c.note);
      const marketId = (rec && rec.marketId) || (MARKETS.find((m) => String(c.note || '').includes(m.name)) || {}).id || null;
      return {
        boxItems: boxItems.map((l) => ({ ...l, name: (ITEMS.find((i) => i.id === l.itemId) || {}).short || l.itemId, clubOnly: Boolean((ITEMS.find((i) => i.id === l.itemId) || {}).subscriberOnly), size: SIZES[l.sizeId] ? SIZES[l.sizeId].label : l.sizeId, oz: SIZES[l.sizeId] ? SIZES[l.sizeId].oz : 0 })),
        marketId,
        id: s.id,
        status: s.status,
        name: [c.given_name, c.family_name].filter(Boolean).join(' ') || c.email_address || s.customer_id,
        email: c.email_address || '',
        tierId: tier ? tier.id : null,
        box: tier ? tier.name : 'Wise Member box',
        frequency: freq ? freq.label : '',
        // planPrice: the box (+ shipping) plan; price: what Square bills this member,
        // which is higher when they picked Pumpkin Spice / Acai (their own price).
        planPrice: (ids.retiredPrices || {})[s.plan_variation_id] ?? (tier ? clubPlanPrice(tier, ship ? 'ship' : 'pickup') : null),
        price: (s.price_override_money && s.price_override_money.amount) ??
          (ids.retiredPrices || {})[s.plan_variation_id] ?? (tier ? clubPlanPrice(tier, ship ? 'ship' : 'pickup') : null),
        delivery: ship ? 'ship' : 'pickup',
        shipTo: ship ? addressText({ line1: a.address_line_1, line2: a.address_line_2, city: a.locality, state: a.administrative_district_level_1, zip: a.postal_code }) : '',
        startDate: s.start_date,
        // Boxes start on the first box's Monday; Square's charges start later for prepaid members.
        scheduleStart: (rec && rec.firstBoxMonday) || s.start_date,
        prepaid: s.status === 'PENDING' && Boolean(rec && rec.prepaidBoxes),
        canceledDate: s.canceled_date || null,
        chargedThrough: s.charged_through_date || null,
        details: c.note || ''
      };
    });
  } catch (err) {
    console.warn('[admin] subscriptions:', err.message);
  }

  // ---- Wise Member boxes due: last week through 3 weeks ahead, with their bake status ----
  const stages = await getClubStages();
  // ?week=YYYY-MM-DD (a Monday): look around that week instead of this one.
  const weekParam = String((req.query || {}).week || '');
  const thisMonday = /^\d{4}-\d{2}-\d{2}$/.test(weekParam) ? bakeMondayFor(weekParam) : bakeMondayFor(todayInLA());
  const clubBoxes = [];
  for (const mem of members) {
    if (!['ACTIVE', 'PENDING', 'CANCELED'].includes(mem.status)) continue;
    for (const billed of billingDays({ ...mem, startDate: mem.scheduleStart }, addDays(thisMonday, -7), addDays(thisMonday, 27))) {
      const date = boxDay(billed, mem.delivery, mem.marketId);
      const market = mem.delivery === 'ship' ? null : MARKETS.find((m) => m.id === mem.marketId) || MARKETS[0];
      clubBoxes.push({
        memberId: mem.id, name: mem.name, email: mem.email, box: mem.box, items: mem.boxItems,
        date, billed, delivery: mem.delivery, market: market ? market.name : 'Shipping', shipTo: mem.shipTo,
        price: mem.price, stage: stages[`${mem.id}|${date}`] || 'new'
      });
    }
  }
  clubBoxes.sort((a, b) => a.date.localeCompare(b.date));

  res.status(200).json({
    now: new Date().toISOString(),
    timezone: TIMEZONE,
    environment: process.env.SQUARE_ENVIRONMENT || 'sandbox',
    orders,
    members,
    clubBoxes,
    charging,
    costs: COSTS
  });
}

export default withErrors(handler, { owner: true });
