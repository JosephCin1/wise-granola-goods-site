// =====================================================================
// prices.js — prices changed from the Orders page (owner only).
//
// config/products.js and config/business.js hold the DEFAULT prices.
// Prices saved from the Orders page are kept in storage (lib/store.js)
// and applied on top of the defaults at the start of every API request
// (lib/http.js), so the website, the server's price checks and Club math
// all use the same numbers.
//
// Saving updates Square first:
//   - one-time products: the catalog variation prices are edited in place
//   - Wise Member boxes: Square can't change a plan's price, so new plans are made
//     at the new prices for new sign-ups (and, if you choose, existing
//     members are moved to them from their next charge)
// Only when Square succeeds are the new prices saved for the website.
// =====================================================================

import { SIZES, ITEMS, CLUB_TIERS, FREQUENCIES, recomputeClubTiers } from '../config/products.js';
import { SHIPPING } from '../config/business.js';
import { getJson, setJson, storeKind } from './store.js';
import { copyClubBox } from './clubboxes.js';
import { squareFetch, loadSquareIds, setPlanOverride, newKey, CLUB_DELIVERY, clubPlanKey } from './square.js';

const KEY = 'prices';
const CACHE_MS = 30 * 1000; // other server instances pick up a change within 30 seconds

// The prices in the config files, captured before anything is applied.
const DEFAULTS = {
  sizes: Object.fromEntries(Object.entries(SIZES).map(([id, s]) => [id, s.price])),
  items: Object.fromEntries(ITEMS.filter((i) => i.prices).map((i) => [i.id, { ...i.prices }])),
  percents: Object.fromEntries(CLUB_TIERS.map((t) => [t.id, t.percent])),
  shipping: { fee: SHIPPING.fee, freeOver: SHIPPING.freeOver },
  // Member flavor extras per bag (Pumpkin Spice, Acai). Only new sign-ups use a change.
  extras: Object.fromEntries(ITEMS.filter((i) => i.clubExtra != null).map((i) => [i.id, i.clubExtra]))
};

let loadedAt = 0;
let saved = null; // what's in storage: { sizes, items, percents, shipping, updatedAt, plans }

// Defaults with saved changes on top.
function effective(p) {
  return {
    sizes: { ...DEFAULTS.sizes, ...(p && p.sizes) },
    items: Object.fromEntries(Object.entries(DEFAULTS.items).map(([id, pr]) => [id, { ...pr, ...(p && p.items && p.items[id]) }])),
    percents: { ...DEFAULTS.percents, ...(p && p.percents) },
    shipping: { ...DEFAULTS.shipping, ...(p && p.shipping) },
    extras: { ...DEFAULTS.extras, ...(p && p.extras) }
  };
}

// Writes a price set into the shared config objects everything reads.
function applyToConfig(e) {
  for (const [id, cents] of Object.entries(e.sizes)) if (SIZES[id]) SIZES[id].price = cents;
  for (const item of ITEMS) if (e.items[item.id]) item.prices = { ...e.items[item.id] };
  for (const item of ITEMS) if (e.extras[item.id] != null) item.clubExtra = e.extras[item.id];
  for (const t of CLUB_TIERS) if (e.percents[t.id] != null) t.percent = e.percents[t.id];
  recomputeClubTiers();
  SHIPPING.fee = e.shipping.fee;
  SHIPPING.freeOver = e.shipping.freeOver;
}

// Called by lib/http.js before every API request (cached for 30 s).
export async function applyPriceOverrides({ force = false } = {}) {
  if (!force && Date.now() - loadedAt < CACHE_MS) return;
  try {
    saved = await getJson(KEY, null);
  } catch (err) {
    console.warn('[prices] could not read saved prices, keeping the last ones:', err.message);
    return;
  }
  loadedAt = Date.now();
  applyToConfig(effective(saved));
  setPlanOverride(saved && saved.plans);
}

// ---------- prices for a candidate set (nothing applied yet) ----------
const priceIn = (e, itemId, sizeId) => (e.items[itemId] && e.items[itemId][sizeId]) ?? e.sizes[sizeId];
function tierPriceIn(e, t) {
  const regular = Object.entries(t.contents).reduce((sum, [s, n]) => sum + e.sizes[s] * n, 0);
  return regular - Math.round((regular * e.percents[t.id]) / 100);
}
function planPriceIn(e, t, type) {
  const box = tierPriceIn(e, t);
  return box + (type === 'ship' && box < e.shipping.freeOver ? e.shipping.fee : 0);
}

// ---------- for the Orders page ----------
export async function priceSettings() {
  await applyPriceOverrides({ force: true });
  const ids = loadSquareIds();
  return {
    current: effective(saved),
    defaults: DEFAULTS,
    updatedAt: (saved && saved.updatedAt) || null,
    storage: storeKind(),
    members: await membersByPlan(ids)
  };
}

// Active Wise Members per box + delivery, e.g. { "duo:ship": 2 }
async function membersByPlan(ids) {
  if (!ids || !ids.planVariations || !process.env.SQUARE_LOCATION_ID) return {};
  const keyOf = planKeyLookup(ids);
  const counts = {};
  for (const s of await activeSubscriptions()) {
    const k = keyOf[s.plan_variation_id];
    if (!k) continue;
    const [tierId, , ship] = k.split(':');
    const key = `${tierId}:${ship ? 'ship' : 'pickup'}`;
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

// plan variation id -> "duo:biweekly" / "duo:biweekly:ship" (current and retired versions)
function planKeyLookup(ids) {
  return {
    ...Object.fromEntries(Object.entries(ids.retiredPlans || {})),
    ...Object.fromEntries(Object.entries(ids.planVariations || {}).map(([k, v]) => [v, k]))
  };
}

async function activeSubscriptions() {
  const out = [];
  let cursor;
  do {
    const page = await squareFetch('POST', '/v2/subscriptions/search', {
      limit: 200, cursor, query: { filter: { location_ids: [process.env.SQUARE_LOCATION_ID] } }
    });
    out.push(...(page.subscriptions || []).filter((s) => ['ACTIVE', 'PENDING'].includes(s.status) && !s.canceled_date));
    cursor = page.cursor;
  } while (cursor && out.length < 2000);
  return out;
}

// ---------- check what the owner sent ----------
function cents(v, label) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100000) throw fail(`${label}: enter a price between $0 and $1,000.`);
  return n;
}

function cleanInput(body) {
  const e = effective(saved);
  const sizes = { ...e.sizes };
  for (const [id, v] of Object.entries(body.sizes || {})) {
    if (!SIZES[id]) throw fail('Unknown size.');
    sizes[id] = cents(v, SIZES[id].label);
    if (sizes[id] === 0) throw fail(`${SIZES[id].label}: the price can't be $0.`);
  }
  const items = JSON.parse(JSON.stringify(e.items));
  for (const [itemId, pr] of Object.entries(body.items || {})) {
    if (!items[itemId]) throw fail('Unknown product.');
    for (const [sizeId, v] of Object.entries(pr || {})) {
      if (!(sizeId in items[itemId])) throw fail('Unknown product size.');
      items[itemId][sizeId] = cents(v, `${ITEMS.find((i) => i.id === itemId).short} ${SIZES[sizeId].label}`);
      if (items[itemId][sizeId] === 0) throw fail('A price can\'t be $0.');
    }
  }
  const percents = { ...e.percents };
  for (const [id, v] of Object.entries(body.percents || {})) {
    const t = CLUB_TIERS.find((x) => x.id === id);
    const n = Number(v);
    if (!t) throw fail('Unknown Wise Member box.');
    if (!Number.isFinite(n) || n < 0 || n > 90) throw fail(`${t.name} box: the discount must be between 0% and 90%.`);
    percents[id] = Math.round(n * 10) / 10;
  }
  const shipping = {
    fee: body.shipping && body.shipping.fee != null ? cents(body.shipping.fee, 'Shipping fee') : e.shipping.fee,
    freeOver: body.shipping && body.shipping.freeOver != null ? cents(body.shipping.freeOver, 'Free shipping amount') : e.shipping.freeOver
  };
  const extras = { ...e.extras };
  for (const [id, v] of Object.entries(body.extras || {})) {
    if (!(id in extras)) throw fail('Unknown flavor.');
    extras[id] = cents(v, `${ITEMS.find((i) => i.id === id).short} extra`);
  }
  return { sizes, items, percents, shipping, extras };
}

// ---------- save: Square first, then the website ----------
export async function savePrices(body) {
  if (storeKind() === 'none') {
    throw fail('Live price changes need storage on this server. Connect Upstash for Redis in Vercel (README, "C. Turn on live closed days"), or edit config/products.js.', 503);
  }
  const ids = loadSquareIds();
  if (!ids || !ids.items) throw fail('Square isn\'t set up yet. Run "npm run seed" first.', 503);
  await applyPriceOverrides({ force: true });

  const before = effective(saved);
  const after = cleanInput(body);
  const moveMembers = Boolean(body.moveMembers);

  // 1. One-time products: every catalog variation whose price changes.
  const variationPrice = {};
  for (const item of ITEMS) {
    for (const sizeId of item.sizes) {
      const oldP = priceIn(before, item.id, sizeId);
      const newP = priceIn(after, item.id, sizeId);
      const vid = ids.variations[`${item.id}:${sizeId}`];
      if (vid && oldP !== newP) variationPrice[vid] = newP;
    }
  }
  let catalogUndo = null;
  if (Object.keys(variationPrice).length) catalogUndo = await setVariationPrices(ids, variationPrice);

  // 2. Wise Member boxes: a new Square plan for each box + delivery whose price changes.
  const plans = (saved && saved.plans && saved.plans.baseCreatedAt === ids.createdAt)
    ? JSON.parse(JSON.stringify(saved.plans))
    : { baseCreatedAt: ids.createdAt, planVariations: {}, planPrices: {}, retiredPlans: {}, retiredPrices: {} };
  plans.retiredPrices = plans.retiredPrices || {};
  const replaced = {}; // old variation id -> new variation id
  let created = 0;
  const stamp = new Date().toISOString().slice(0, 10);
  try {
    for (const t of CLUB_TIERS) {
      for (const type of CLUB_DELIVERY) {
        const newPrice = planPriceIn(after, t, type);
        const priceKey = clubPlanKey(t.id, type);
        const oldPrice = (ids.planPrices || {})[priceKey];
        if (oldPrice === newPrice) continue;
        for (const freq of FREQUENCIES) {
          const key = `${t.id}:${freq.id}${type === 'ship' ? ':ship' : ''}`;
          const v = await squareFetch('POST', '/v2/catalog/object', {
            idempotency_key: newKey(),
            object: {
              type: 'SUBSCRIPTION_PLAN_VARIATION',
              id: '#variation',
              subscription_plan_variation_data: {
                name: `${t.name} box — ${freq.label}${type === 'ship' ? ' — shipped' : ''} (from ${stamp})`,
                subscription_plan_id: ids.plan,
                phases: [{ cadence: freq.cadence, ordinal: 0, pricing: { type: 'STATIC', price: { amount: newPrice, currency: 'USD' } } }]
              }
            }
          });
          created++;
          const oldId = ids.planVariations[key];
          if (oldId) {
            plans.retiredPlans[oldId] = key;
            if (oldPrice != null) plans.retiredPrices[oldId] = oldPrice;
            replaced[oldId] = { to: v.catalog_object.id, oldPrice, newPrice };
          }
          plans.planVariations[key] = v.catalog_object.id;
        }
        plans.planPrices[priceKey] = newPrice;
      }
    }
  } catch (err) {
    if (catalogUndo) await setVariationPrices(ids, catalogUndo).catch(() => {});
    throw err;
  }

  // 3. Save for the website. If that fails, put Square's product prices back.
  const record = { ...after, plans, updatedAt: new Date().toISOString() };
  try {
    await setJson(KEY, record);
  } catch (err) {
    if (catalogUndo) await setVariationPrices(ids, catalogUndo).catch(() => {});
    throw fail(`Couldn't save the new prices (${err.message}). Square was put back to the old prices.`, 503);
  }
  await applyPriceOverrides({ force: true });

  // 4. Optionally move existing members to the new plans (from their next charge).
  let moved = 0;
  const moveErrors = [];
  if (moveMembers && Object.keys(replaced).length) {
    for (const s of await activeSubscriptions()) {
      const r = replaced[s.plan_variation_id];
      if (!r) continue;
      // Members with Pumpkin Spice / Acai pay their own price (plan + flavor extras).
      // Keep the extras on top of the new plan price.
      const own = s.price_override_money && s.price_override_money.amount;
      const newOwn = own != null && r.oldPrice != null ? r.newPrice + Math.max(0, own - r.oldPrice) : null;
      try {
        if (s.status === 'ACTIVE') {
          // Square switches the plan from the member's next charge.
          await squareFetch('POST', `/v2/subscriptions/${s.id}/swap-plan`, { new_plan_variation_id: r.to });
          if (newOwn != null) {
            await squareFetch('PUT', `/v2/subscriptions/${s.id}`, { subscription: { price_override_money: { amount: newOwn, currency: 'USD' } } });
          }
        } else {
          await replacePending(s, r.to, newOwn);
        }
        moved++;
      } catch (err) {
        moveErrors.push(err.message);
      }
    }
  }

  return {
    changedProducts: Object.keys(variationPrice).length,
    newClubPlans: created,
    moved,
    moveErrors,
    updatedAt: record.updatedAt
  };
}

// Square only swaps plans on ACTIVE subscriptions. A member whose first charge
// hasn't happened yet (PENDING) gets a new subscription on the new plan with the
// same card and start date, then the old one is canceled. If canceling fails,
// the new one is canceled so nobody is billed twice.
async function replacePending(s, planVariationId, ownPrice = null) {
  const { subscription: fresh } = await squareFetch('POST', '/v2/subscriptions', {
    idempotency_key: newKey(),
    location_id: s.location_id,
    plan_variation_id: planVariationId,
    price_override_money: ownPrice != null ? { amount: ownPrice, currency: 'USD' } : undefined,
    customer_id: s.customer_id,
    card_id: s.card_id,
    start_date: s.start_date,
    timezone: s.timezone,
    source: { name: 'Wise Granola Goods website (price change)' }
  });
  try {
    await squareFetch('POST', `/v2/subscriptions/${s.id}/cancel`, {});
  } catch (err) {
    await squareFetch('POST', `/v2/subscriptions/${fresh.id}/cancel`, {}).catch(() => {});
    throw err;
  }
  await copyClubBox(s.id, fresh.id); // keep their flavors
}

// Sets catalog variation prices; returns the old prices (to undo).
async function setVariationPrices(ids, priceById) {
  const { objects = [] } = await squareFetch('POST', '/v2/catalog/batch-retrieve', { object_ids: Object.values(ids.items) });
  const undo = {};
  const changed = [];
  for (const obj of objects) {
    let touched = false;
    for (const v of (obj.item_data && obj.item_data.variations) || []) {
      if (priceById[v.id] == null) continue;
      undo[v.id] = v.item_variation_data.price_money ? v.item_variation_data.price_money.amount : null;
      v.item_variation_data.price_money = { amount: priceById[v.id], currency: 'USD' };
      touched = true;
    }
    if (touched) changed.push(obj);
  }
  if (changed.length) {
    await squareFetch('POST', '/v2/catalog/batch-upsert', { idempotency_key: newKey(), batches: [{ objects: changed }] });
  }
  return undo;
}

function fail(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}
