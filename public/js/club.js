// =====================================================================
// club.js — figures out whether the bag matches a Wise Member box,
// and what to add to get there. Shared by the browser and the server.
// =====================================================================

// Count the box-eligible bags in a cart, e.g. { bag8: 1, bag12: 1 }
// cart line: { itemId, sizeId, qty }
export function analyzeCart(cart, items, tiers) {
  const itemById = Object.fromEntries(items.map((i) => [i.id, i]));
  const boxSizes = new Set(tiers.flatMap((t) => Object.keys(t.contents)));

  const counts = {};
  const extras = [];
  for (const line of cart) {
    const item = itemById[line.itemId];
    if (item && item.boxEligible !== false && boxSizes.has(line.sizeId)) {
      counts[line.sizeId] = (counts[line.sizeId] || 0) + line.qty;
    } else {
      extras.push(line);
    }
  }

  const totalBags = Object.values(counts).reduce((a, b) => a + b, 0);
  const sameAs = (t) =>
    [...boxSizes].every((s) => (counts[s] || 0) === (t.contents[s] || 0));

  const exact = totalBags > 0 ? tiers.find(sameAs) || null : null;

  // Boxes the customer can still reach by ADDING bags (never removing).
  const suggestions = tiers
    .map((t) => {
      const missing = {};
      let fits = true;
      let missingCount = 0;
      for (const s of boxSizes) {
        const need = (t.contents[s] || 0) - (counts[s] || 0);
        if (need < 0) fits = false;
        if (need > 0) { missing[s] = need; missingCount += need; }
      }
      return { tier: t, missing, missingCount, fits };
    })
    .filter((x) => x.fits && x.missingCount > 0)
    .sort((a, b) => a.missingCount - b.missingCount || a.tier.price - b.tier.price);

  return { counts, totalBags, extras, exact, suggestions };
}

export function tierContentsText(tier, sizes) {
  return Object.entries(tier.contents)
    .map(([s, n]) => `${n} × ${sizes[s].label}`)
    .join(' + ');
}
