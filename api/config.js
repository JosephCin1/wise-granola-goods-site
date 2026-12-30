// GET /api/config — everything the website needs to draw itself.
// Never includes the access token.
import { withErrors } from '../lib/http.js';
import { SIZES, ITEMS, CLUB_TIERS, FREQUENCIES } from '../config/products.js';
import { MARKETS, BUSINESS, FEATURES, SHIPPING, LAUNCH, MEMBERSHIP, NEWSLETTER, NAVORE } from '../config/business.js';
import { loadSquareIds, squareEnv, squareFetch, plansMatchPrices } from '../lib/square.js';
import { getClosures } from '../lib/closures.js';

// Product photos come live from Square, so changing a photo in the
// Square Dashboard shows on the site within 5 minutes.
let imageCache = { at: 0, images: {} };
const FIVE_MIN = 5 * 60 * 1000;

async function productImages(ids) {
  if (!ids || !process.env.SQUARE_ACCESS_TOKEN) return {};
  if (Date.now() - imageCache.at < FIVE_MIN) return imageCache.images;

  const images = {};
  try {
    const objectIds = Object.values(ids.items);
    const data = await squareFetch('POST', '/v2/catalog/batch-retrieve', {
      object_ids: objectIds,
      include_related_objects: true
    });
    const urlById = {};
    for (const o of data.related_objects || []) {
      if (o.type === 'IMAGE' && o.image_data && o.image_data.url) urlById[o.id] = o.image_data.url;
    }
    const itemKeyById = Object.fromEntries(Object.entries(ids.items).map(([k, v]) => [v, k]));
    const varKeyById = Object.fromEntries(Object.entries(ids.variations).map(([k, v]) => [v, k]));
    for (const obj of data.objects || []) {
      const itemKey = itemKeyById[obj.id];
      const itemImg = (obj.item_data.image_ids || []).map((i) => urlById[i]).find(Boolean);
      if (itemImg) images[itemKey] = itemImg;
      for (const v of obj.item_data.variations || []) {
        const vImg = (v.item_variation_data.image_ids || []).map((i) => urlById[i]).find(Boolean);
        if (vImg && varKeyById[v.id]) images[varKeyById[v.id]] = vImg;
      }
    }
  } catch (err) {
    console.warn('Could not load product photos from Square:', err.message);
  }
  imageCache = { at: Date.now(), images };
  return images;
}

async function handler(req, res) {
  const ids = loadSquareIds();
  const [images, closures] = await Promise.all([productImages(ids), getClosures({ upcomingOnly: true })]);
  // Closed days change live, so don't let browsers/CDN cache this reply.
  res.setHeader('Cache-Control', 'no-store');

  res.status(200).json({
    square: {
      applicationId: process.env.SQUARE_APPLICATION_ID || '',
      locationId: process.env.SQUARE_LOCATION_ID || '',
      environment: squareEnv(),
      catalogReady: Boolean(ids),
      plansReady: plansMatchPrices(ids)
    },
    business: BUSINESS,
    markets: MARKETS,
    shipping: SHIPPING,
    features: FEATURES,
    sizes: SIZES,
    items: ITEMS,
    tiers: CLUB_TIERS,
    frequencies: FREQUENCIES,
    launch: LAUNCH,
    membership: MEMBERSHIP,
    newsletter: { enabled: NEWSLETTER.enabled, scrollPercent: NEWSLETTER.scrollPercent, title: NEWSLETTER.title, text: NEWSLETTER.text },
    navore: NAVORE,
    closures: closures.map(({ date, market, reason }) => ({ date, market, reason })),
    images
  });
}

export default withErrors(handler);
