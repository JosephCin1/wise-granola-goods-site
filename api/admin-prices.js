// /api/admin-prices — change prices from the Orders page. Owner only.
//   GET                          -> current prices, the config-file defaults,
//                                   storage kind and Wise Members per box
//   POST { sizes, items, percents, shipping, moveMembers }
//                                -> updates Square, then the website (lib/prices.js)
import { withErrors } from '../lib/http.js';
import { requireAdmin } from '../lib/admin-auth.js';
import { priceSettings, savePrices } from '../lib/prices.js';

async function handler(req, res) {
  requireAdmin(req);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') return res.status(200).json(await priceSettings());
  if (req.method === 'POST') {
    const result = await savePrices(req.body || {});
    return res.status(200).json({ ...result, ...(await priceSettings()) });
  }
  return res.status(405).json({ error: 'Use GET or POST' });
}

export default withErrors(handler, { owner: true });
