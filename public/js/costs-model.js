// =====================================================================
// costs-model.js — what one order brings in, what it costs us, what Square
// takes, and what's left. Used by the owner's Costs page (/costs).
// All money is in cents. Cost numbers come from COSTS in config/business.js.
// =====================================================================

// USPS label estimate: first pound, then each extra pound (mailer weight included).
export function labelCost(oz, c) {
  const lb = Math.max(1, Math.ceil((oz + c.packageOz) / 16));
  return c.labelFirstLb + (lb - 1) * c.labelExtraLb;
}

// o: { goods, shipping, oz, bags, shipped, card, special }
//   goods    = what the customer pays for granola (after any Member discount, plus flavor extras)
//   shipping = shipping the customer pays
//   card     = false for cash / pay-at-pickup (no Square fee)
//   special  = Pumpkin Spice / Acai bags (their ingredients cost a bit more)
export function economics(o, c) {
  const revenue = o.goods + o.shipping;
  const ingredients = Math.round(o.oz * c.ingredientsPerOz) + (o.special || 0) * (c.clubFlavorExtra || 0);
  const packaging = o.bags * c.bagEach + (o.shipped ? c.packingShip : 0);
  const label = o.shipped ? labelCost(o.oz, c) : 0;
  const costs = ingredients + packaging + label;
  const fees = o.card === false || revenue <= 0 ? 0 : Math.round((revenue * c.squarePct) / 100) + c.squareFixed;
  return { revenue, ingredients, packaging, label, costs, fees, profit: revenue - costs - fees };
}

const FIELDS = ['revenue', 'ingredients', 'packaging', 'label', 'costs', 'fees', 'profit'];

export function times(e, n) {
  return Object.fromEntries(FIELDS.map((f) => [f, e[f] * n]));
}

export function addUp(list) {
  return Object.fromEntries(FIELDS.map((f) => [f, list.reduce((s, e) => s + e[f], 0)]));
}
