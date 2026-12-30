// POST /api/newsletter — join the newsletter (scroll prompt, checkout box, thank-you page).
import { withErrors } from '../lib/http.js';
import { bad } from '../lib/validate.js';
import { NEWSLETTER } from '../config/business.js';
import { addSubscriber } from '../lib/newsletter.js';

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!NEWSLETTER.enabled) throw bad('The newsletter is not open right now.', 403);
  const body = req.body || {};
  // Hidden "company" field: people never fill it in, spam bots usually do.
  if (body.company) return res.status(200).json({ ok: true });
  await addSubscriber({ email: body.email, name: body.name, source: body.source });
  res.status(200).json({ ok: true });
}

export default withErrors(handler);
