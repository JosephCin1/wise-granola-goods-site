// GET /api/admin-history?from=YYYY-MM-DD&to=YYYY-MM-DD — every website/owner
// order PLACED between two dates (California time), for the Costs page's
// "From live orders" playground. Canceled orders are left out (no money kept).
// Protected by ADMIN_PASSWORD, like the Orders page.
import { withErrors } from '../lib/http.js';
import { bad } from '../lib/validate.js';
import { requireAdmin } from '../lib/admin-auth.js';
import { squareFetch, loadSquareIds } from '../lib/square.js';
import { zonedTimeToDate, addDays } from '../public/js/schedule.js';
import { describeOrder } from '../lib/orders.js';

const MAX_ORDERS = 1000; // plenty for a granola business; keeps one request quick
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

async function handler(req, res) {
  requireAdmin(req);
  const locationId = process.env.SQUARE_LOCATION_ID;
  if (!locationId) throw bad('SQUARE_LOCATION_ID is missing.', 503);
  const { from, to } = req.query || {};
  if (!isDate(from) || !isDate(to) || from > to) throw bad('Pick a start and end date (start before end).');

  const ids = loadSquareIds() || { variations: {} };
  const query = {
    filter: {
      fulfillment_filter: { fulfillment_types: ['PICKUP', 'SHIPMENT'] },
      state_filter: { states: ['OPEN', 'COMPLETED'] },
      date_time_filter: {
        created_at: {
          start_at: zonedTimeToDate(from, 0).toISOString(),
          end_at: zonedTimeToDate(addDays(to, 1), 0).toISOString() // through the end of the "to" day
        }
      }
    },
    sort: { sort_field: 'CREATED_AT', sort_order: 'DESC' }
  };

  const orders = [];
  let cursor;
  do {
    const page = await squareFetch('POST', '/v2/orders/search', { location_ids: [locationId], limit: 500, query, cursor });
    orders.push(...(page.orders || []));
    cursor = page.cursor;
  } while (cursor && orders.length < MAX_ORDERS);

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    from,
    to,
    truncated: Boolean(cursor),
    orders: orders.slice(0, MAX_ORDERS).map((o) => {
      const v = describeOrder(o, ids);
      return { ...v, customer: v.customer.name };
    })
  });
}

export default withErrors(handler, { owner: true });
