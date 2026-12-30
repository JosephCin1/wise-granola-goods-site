// =====================================================================
// products.js — EDIT PRICES, SIZES, FLAVORS AND CLUB BOXES HERE.
// All prices are in cents (1200 = $12.00).
//
// After changing anything here, run:  npm run seed -- --force
// so Square's catalog matches (see README, "Changing prices").
// =====================================================================

// online: true  -> can be bought on the website
// online: false -> market only (glass jars and refills, to avoid mistakes)
// Standard prices (January 2027): 6.2 oz $8, 12 oz $16, 8 oz jar $12 / refill $10,
// 15 oz jar $23 / refill $20. Members get CLUB_DISCOUNT_PERCENT off every box.
export const SIZES = {
  bag6:     { label: '6.2 oz bag',               oz: 6.2, price: 800,  online: true,  container: 'bag' },
  bag12:    { label: '12 oz bag',                oz: 12,  price: 1600, online: true,  container: 'bag' },
  jar8:     { label: '8 oz glass jar',           oz: 8,   price: 1200, online: false, container: 'jar' },
  refill8:  { label: '8 oz refill (bring your jar)',  oz: 8,  price: 1000, online: false, container: 'refill' },
  jar15:    { label: '15 oz glass jar',          oz: 15,  price: 2300, online: false, container: 'jar' },
  refill15: { label: '15 oz refill (bring your jar)', oz: 15, price: 2000, online: false, container: 'refill' },
  jar32:    { label: '32 oz glass jar',          oz: 32,  price: 4500, online: false, container: 'jar' },
  // Gold Dust only (granola crumbs) — not a granola size.
  bag8:     { label: '8 oz bag',                 oz: 8,   price: 700,  online: true,  container: 'bag' }
};

// Sizes every granola flavor comes in (Gold Dust has its own list).
const ALL_SIZES = ['bag6', 'bag12', 'jar8', 'refill8', 'jar15', 'refill15', 'jar32'];

// subscriberOnly: true -> shown locked in the shop; can be chosen inside a Wise Member box.
// boxEligible: false   -> can't be part of a Wise Member box (one-time add-on only).
// clubExtra: cents     -> added to a Wise Member box for each bag of this flavor (e.g. 100 = $1).
//                         The member's Square subscription is billed the box price plus these extras.
export const ITEMS = [
  {
    id: 'original',
    name: 'Original Honey Granola',        // [PLACEHOLDER] rename to your core flavor
    short: 'Original Honey',
    description: 'Organic rolled oats, raw honey, nuts and seeds, toasted low and slow.',
    subscriberOnly: false,
    sizes: ALL_SIZES
  },
  {
    id: 'pumpkin',
    name: 'Pumpkin Spice Granola',
    short: 'Pumpkin Spice',
    description: 'Limited time. Warm spice, pumpkin seeds and honey.',
    subscriberOnly: true,
    limited: true,
    clubExtra: 100,                         // +$1.00 per bag of this flavor in a Wise Member box
    sizes: ALL_SIZES
  },
  {
    id: 'acai',
    name: 'Acai Granola',
    short: 'Acai',
    description: 'Limited time. Bright acai with toasted oats and honey.',
    subscriberOnly: true,
    limited: true,
    clubExtra: 100,                         // +$1.00 per bag of this flavor in a Wise Member box
    sizes: ALL_SIZES
  },
  {
    id: 'golddust',
    name: 'Gold Dust',
    short: 'Gold Dust',
    description: 'Granola crumbs from the bottom of the tray. Perfect on yogurt or ice cream.',
    subscriberOnly: false,
    boxEligible: false,
    sizes: ['bag8'],
    prices: { bag8: 700 }
  }
];

// Wise Members: each box is a percent off the one-time price of its bags
// (same price for both frequencies). A box without its own `percent` uses
// CLUB_DISCOUNT_PERCENT.
// Prices here are the defaults. You can also change prices (and Club percents)
// from the Orders page → Prices, which updates the website and Square together.
// If you edit this file instead, run npm run seed -- --force so Square matches.
export const CLUB_DISCOUNT_PERCENT = 15;

// regular = bags bought one at a time, discount = the percent of that, price = what the box costs.
// Boxes are built from the online bag sizes (6.2 oz and 12 oz). To give one box
// a different discount, add  percent: 20  to its line.
export const CLUB_TIERS = [
  { id: 'two-flavor', name: 'Two-Flavor', contents: { bag6: 2 } },
  { id: 'combo',      name: 'Combo',      contents: { bag6: 1, bag12: 1 } },
  { id: 'duo',        name: 'Duo',        contents: { bag12: 2 } },
  { id: 'family',     name: 'Family',     contents: { bag12: 3 } },
  { id: 'pantry',     name: 'Pantry',     contents: { bag12: 4 } }
].map((t) => ({ ...t, percent: t.percent ?? CLUB_DISCOUNT_PERCENT }));

// Fills in regular / discount / price from the current bag prices and percents.
// Runs now, and again whenever prices are changed from the Orders page.
export function recomputeClubTiers() {
  for (const t of CLUB_TIERS) {
    t.regular = Object.entries(t.contents).reduce((sum, [s, n]) => sum + SIZES[s].price * n, 0);
    t.discount = Math.round((t.regular * t.percent) / 100);
    t.price = t.regular - t.discount;
  }
}
recomputeClubTiers();

// Square billing cadences (verified against Square's SubscriptionCadence list).
export const FREQUENCIES = [
  { id: 'biweekly', label: 'Every 2 weeks', cadence: 'EVERY_TWO_WEEKS' },
  { id: 'monthly',  label: 'Monthly',       cadence: 'MONTHLY' }
];

// Flavor extras for a Wise Member box: lines [{ itemId, qty }] -> cents (e.g. 2 Acai bags -> 200).
export function clubExtraFor(lines, items = ITEMS) {
  return lines.reduce((sum, l) => sum + ((items.find((i) => i.id === l.itemId) || {}).clubExtra || 0) * Number(l.qty || 0), 0);
}

export function priceOf(itemId, sizeId) {
  const item = ITEMS.find((i) => i.id === itemId);
  if (!item || !item.sizes.includes(sizeId)) return null;
  return (item.prices && item.prices[sizeId]) ?? SIZES[sizeId].price;
}
