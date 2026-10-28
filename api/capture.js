// GET /api/capture — charges held card payments once their Monday 6 AM deadline passes.
// Vercel runs it every Monday (see "crons" in vercel.json) and sends CRON_SECRET.
// The Orders page also runs the same check each time it loads, as a backup.
// Square cancels a hold it isn't charged within 7 days, so this must keep running.
import { timingSafeEqual } from 'node:crypto';
import { withErrors } from '../lib/http.js';
import { bad } from '../lib/validate.js';
import { requireAdmin } from '../lib/admin-auth.js';
import { chargeDueHolds } from '../lib/orders.js';

function isCron(req) {
  const secret = process.env.CRON_SECRET || '';
  if (secret.length < 16) return false;
  const a = Buffer.from(`Bearer ${secret}`);
  const b = Buffer.from(String(req.headers.authorization || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handler(req, res) {
  if (!isCron(req)) requireAdmin(req);
  if (!process.env.SQUARE_LOCATION_ID) throw bad('SQUARE_LOCATION_ID is missing.', 503);
  const result = await chargeDueHolds();
  if (result.failed.length) console.error('[capture] could not charge:', result.failed.join('; '));
  res.status(200).json({ ok: true, ...result });
}

export default withErrors(handler, { owner: true });
