// =====================================================================
// business.js — markets, shipping, policies and on/off switches.
//
// The weekly rhythm: orders close Monday 6 AM (California time), we buy
// ingredients Monday, bake Wednesday, ship Thursday morning, and markets
// pick up Thursday and Friday.
// =====================================================================

export const BUSINESS = {
  name: 'Wise Granola Goods',
  email: 'hello@wisegranolagoods.com',     // [PLACEHOLDER] confirm
  weeksAhead: 4,                            // how many weeks of pickup dates to show (shipping: SHIPPING.weeksAhead)
  holdWeeks: 2                              // unclaimed orders are kept this long
};

// weekday: 4 = Thursday, 5 = Friday. Hours are 24h, California time.
export const MARKETS = [
  {
    id: 'market-thursday',
    name: 'Market Thursday',
    weekday: 4, startHour: 15, endHour: 19,
    address: '[MARKET THURSDAY ADDRESS]'    // [PLACEHOLDER]
  },
  {
    id: 'la-mesa-village',
    name: 'La Mesa Village Farmers Market',
    weekday: 5, startHour: 15, endHour: 19,
    address: 'La Mesa Blvd between 4th St & Palm Ave, La Mesa, CA 91942'
  }
];

// Shipping (one-time orders). Baked Wednesday, handed to USPS Thursday morning.
// Prices are in cents. freeOver: orders with a granola subtotal at or above this ship free.
//
// Why $9 / free over $45 (estimates — redo with your real costs):
//   product cost ~30% of price, mailer + filler ~$1.50, Square fee 2.9% + 30¢,
//   USPS Ground Advantage from San Diego averages ~$6.50 (1 lb) to ~$11.50 (4 lb).
//   At $45+ we pay shipping ourselves and every typical order still keeps ~40% margin
//   (35% is the floor). Below $45 the $9 fee covers the label and mailer.
//   $45 is about three bags, so "add one more bag for free shipping" is a small nudge.
export const SHIPPING = {
  weekday: 4,                     // ships Thursday
  shipHour: 9,                    // morning drop-off (used for Square's "expected ship" time)
  fee: 900,                       // $9.00
  freeOver: 4500,                 // free shipping at $45+
  carrier: 'USPS Ground Advantage',
  arrivalDays: [2, 10],           // arrives 2–10 days after the ship date, depending on distance from San Diego
  weeksAhead: 12,                 // ship dates customers can pick (up to 12 Thursdays ahead)
  country: 'US'                   // US addresses only
};

// Operating-cost ESTIMATES for the owner's Costs page (/costs). Cents unless noted.
// Replace them with your real numbers; the page's playground can also try other values.
// Ingredient cost is per ounce, so it doesn't change when you change a price.
export const COSTS = {
  ingredientsPerOz: 74,     // oats, honey, nuts, seeds… (worked back from the old prices keeping 35–40%)
  bagEach: 40,              // pouch + label + sticker, per bag
  clubFlavorExtra: 50,      // Pumpkin Spice / Acai: extra ingredient cost per bag (pumpkin, spices, acai powder)
  packingShip: 150,         // mailer + filler, per shipped order
  labelFirstLb: 650,        // USPS Ground Advantage from San Diego, first pound (average across zones)
  labelExtraLb: 170,        // each extra pound
  packageOz: 4,             // mailer + filler weight added to the granola
  squarePct: 2.9,           // Square online card fee (percent)…
  squareFixed: 30           // …plus 30¢ per payment
};

// Days with NO pickup or shipping (holidays, vacations, rained-out markets).
// market: 'all' closes every market AND shipping that day; use a market id from
// MARKETS above, or 'shipping' to stop only shipping.
// Customers can't pick these dates; the calendar shows them as "Closed".
// You can also add/remove closed days live from the Orders page (/admin) —
// those are saved in storage (see README, "Closed days"). This list is the permanent backup.
// Delete a line to reopen that day.
export const CLOSED_DATES = [
  { date: '2026-11-26', market: 'all', reason: 'Thanksgiving' },
  { date: '2026-12-25', market: 'all', reason: 'Christmas' },
  { date: '2027-01-01', market: 'all', reason: "New Year's Day" }
];

// ---------------------------------------------------------------------
// FIRST BATCH — customers can't pick any week before this Monday's deadline.
// Set firstBatchMonday to '' once you're past it. note: '' hides the banner.
// ---------------------------------------------------------------------
export const LAUNCH = {
  firstBatchMonday: '2027-01-18',
  note: 'Our first batch of 2027: order by Mon, Jan 18 for pickup Jan 21–22 or shipping Jan 21'
};

// ---------------------------------------------------------------------
// WISE MEMBERS — new members prepay their first months (a minimum purchase),
// then the box renews automatically until they cancel online at /manage.
// ---------------------------------------------------------------------
export const MEMBERSHIP = {
  minCommitMonths: 2,
  prepayBoxes: { biweekly: 4, monthly: 2 },   // boxes charged at checkout = 2 months
  termsVersion: '2027-01',                    // change when you change the wording
  manageUrl: '/manage'
};

// ---------------------------------------------------------------------
// NEWSLETTER — card after scrolling, checkout box, thank-you button.
// saveToSquare also puts signups in a Square customer group.
// ---------------------------------------------------------------------
export const NEWSLETTER = {
  enabled: true,
  scrollPercent: 50,
  title: "Be first to taste what's next.",
  text: 'New gourmet flavors, market days and member perks, about once a month.',
  saveToSquare: true,
  squareGroupName: 'Newsletter'
};

// ---------------------------------------------------------------------
// NAVORE MARKET — status 'coming_soon' or 'live' (live needs url). enabled:false hides it.
// ---------------------------------------------------------------------
export const NAVORE = {
  enabled: true,
  status: 'coming_soon',
  url: '',
  hubNote: 'the Mission Valley YMCA on Sundays, 12–4 PM'
};

// Turn features on/off without touching code.
export const FEATURES = {
  payInPerson: true,       // allow "Pay in person at pickup" for one-time pickup orders
  subscriptions: true,     // Wise Members
  shipping: true,          // "Ship to me" for one-time orders
  // Payment methods offered for one-time orders (Wise Member boxes are always charged to a card).
  // Remove any you don't want. Apple Pay only appears after domain verification (README).
  // Card, Google Pay and Apple Pay are held and charged at the Monday deadline, so
  // customers can change their order until then. The others are charged right away.
  paymentMethods: ['card', 'googlePay', 'applePay', 'cashAppPay', 'ach', 'giftCard']
};
