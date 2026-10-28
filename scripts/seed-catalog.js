// =====================================================================
// npm run seed — creates your products, sizes, prices, photos and the
// Wise Members subscription plans in Square, then saves the Square IDs to
// config/square-ids.json (the website reads that file).
//
//   npm run seed              first time
//   npm run seed -- --force   after changing prices/sizes in config/products.js
//                             (creates a fresh set; delete old items in the
//                              Square Dashboard if you want a clean list)
// =====================================================================

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ITEMS, SIZES, CLUB_TIERS, FREQUENCIES, priceOf } from '../config/products.js';
import { applyPriceOverrides } from '../lib/prices.js';
import { squareFetch, uploadCatalogImage, newKey, squareEnv, loadSquareIds, IDS_FILE_URL, CLUB_DELIVERY, clubPlanPrice, clubPlanKey } from '../lib/square.js';

const force = process.argv.includes('--force');
const IMAGES_DIR = new URL('./images/', import.meta.url);

if (loadSquareIds() && !force) {
  console.log('\nSquare is already set up for this environment (config/square-ids.json).');
  console.log('To create a fresh set after changing prices, run:  npm run seed -- --force\n');
  process.exit(0);
}

function findImage(base) {
  if (!existsSync(IMAGES_DIR)) return null;
  const file = readdirSync(IMAGES_DIR).find((f) => /\.(jpe?g|png)$/i.test(f) && f.replace(/\.(jpe?g|png)$/i, '') === base);
  return file ? { file, buffer: readFileSync(new URL(file, IMAGES_DIR)) } : null;
}

async function main() {
  // Use prices changed from the Orders page (if any), not just the config defaults.
  await applyPriceOverrides({ force: true });
  console.log(`\nSetting up Square (${squareEnv()})...\n`);

  // 1. Products (one item per flavor, one variation per size)
  const objects = ITEMS.map((item) => ({
    type: 'ITEM',
    id: `#${item.id}`,
    present_at_all_locations: true,
    item_data: {
      name: item.name,
      description: item.description,
      variations: item.sizes.map((sizeId) => ({
        type: 'ITEM_VARIATION',
        id: `#${item.id}_${sizeId}`,
        present_at_all_locations: true,
        item_variation_data: {
          item_id: `#${item.id}`,
          name: SIZES[sizeId].label,
          sku: `WGG-${item.id}-${sizeId}`.toUpperCase(),
          pricing_type: 'FIXED_PRICING',
          price_money: { amount: priceOf(item.id, sizeId), currency: 'USD' }
        }
      }))
    }
  }));

  const upsert = await squareFetch('POST', '/v2/catalog/batch-upsert', {
    idempotency_key: newKey(),
    batches: [{ objects }]
  });
  const realId = Object.fromEntries((upsert.id_mappings || []).map((m) => [m.client_object_id, m.object_id]));

  const ids = { environment: squareEnv(), createdAt: new Date().toISOString(), items: {}, variations: {}, planVariations: {}, planPrices: {} };
  for (const item of ITEMS) {
    ids.items[item.id] = realId[`#${item.id}`];
    for (const sizeId of item.sizes) ids.variations[`${item.id}:${sizeId}`] = realId[`#${item.id}_${sizeId}`];
  }
  console.log(`  ✓ ${ITEMS.length} products with ${Object.keys(ids.variations).length} sizes`);

  // 2. Photos (optional). Put files in scripts/images/ named like:
  //    original.jpg  (whole product)   or  original_bag12.jpg  (one size)
  let uploaded = 0;
  for (const item of ITEMS) {
    const main = findImage(item.id);
    if (main) { await uploadCatalogImage(ids.items[item.id], main.buffer, main.file, item.name); uploaded++; }
    for (const sizeId of item.sizes) {
      const img = findImage(`${item.id}_${sizeId}`);
      if (img) { await uploadCatalogImage(ids.variations[`${item.id}:${sizeId}`], img.buffer, img.file, `${item.short} ${SIZES[sizeId].label}`); uploaded++; }
    }
  }
  console.log(`  ✓ ${uploaded} photo(s) uploaded${uploaded ? '' : ' (add photos later in the Square Dashboard)'}`);

  // 3. Wise Members plan + one variation per box per frequency
  const plan = await squareFetch('POST', '/v2/catalog/object', {
    idempotency_key: newKey(),
    object: { type: 'SUBSCRIPTION_PLAN', id: '#pickup_club', subscription_plan_data: { name: 'Wise Members' } }
  });
  ids.plan = plan.catalog_object.id;

  // Shipped boxes get their own variations: the box price plus shipping.
  for (const tier of CLUB_TIERS) {
    for (const type of CLUB_DELIVERY) {
      const price = clubPlanPrice(tier, type);
      for (const freq of FREQUENCIES) {
        const v = await squareFetch('POST', '/v2/catalog/object', {
          idempotency_key: newKey(),
          object: {
            type: 'SUBSCRIPTION_PLAN_VARIATION',
            id: '#variation',
            subscription_plan_variation_data: {
              name: `${tier.name} box — ${freq.label}${type === 'ship' ? ' — shipped' : ''}`,
              subscription_plan_id: ids.plan,
              phases: [{
                cadence: freq.cadence,
                ordinal: 0,
                pricing: { type: 'STATIC', price: { amount: price, currency: 'USD' } }
              }]
            }
          }
        });
        ids.planVariations[`${tier.id}:${freq.id}${type === 'ship' ? ':ship' : ''}`] = v.catalog_object.id;
      }
      ids.planPrices[clubPlanKey(tier.id, type)] = price;
    }
  }
  console.log(`  ✓ Wise Members plan with ${Object.keys(ids.planVariations).length} box options`);

  writeFileSync(IDS_FILE_URL, JSON.stringify(ids, null, 2));
  console.log('\nDone! Saved Square IDs to config/square-ids.json');
  console.log('Restart the site (Ctrl+C, then npm start) to use them.\n');
}

main().catch((err) => {
  console.error('\nSetup failed:', err.message);
  if (err.errors) console.error(JSON.stringify(err.errors, null, 2));
  process.exit(1);
});
