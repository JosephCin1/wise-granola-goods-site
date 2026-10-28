// /api/closures — closed days (holidays). Owner only.
//   GET                       -> list (upcoming) + where they're saved
//   POST { date, to?, market, reason } -> close a day, or every market day from date to "to"
//   POST { remove: id }                -> reopen a day added from the Orders page
//   POST { removeMany: [ids] }         -> reopen several days (a whole week / vacation)
import { withErrors } from '../lib/http.js';
import { requireAdmin } from '../lib/admin-auth.js';
import { getClosures, addClosure, removeClosure, removeClosures } from '../lib/closures.js';
import { storeKind } from '../lib/store.js';

async function handler(req, res) {
  requireAdmin(req);
  const body = req.body || {};
  let closures;
  if (req.method === 'GET') closures = await getClosures({ upcomingOnly: true });
  else if (req.method === 'POST' && body.remove) closures = await removeClosure(String(body.remove));
  else if (req.method === 'POST' && Array.isArray(body.removeMany)) closures = await removeClosures(body.removeMany);
  else if (req.method === 'POST') closures = await addClosure(body);
  else return res.status(405).json({ error: 'Use GET or POST' });
  res.status(200).json({ closures, storage: storeKind() });
}

export default withErrors(handler, { owner: true });
