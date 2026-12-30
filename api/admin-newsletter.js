// GET /api/admin-newsletter — the newsletter list as a CSV file (Orders page button).
import { withErrors } from '../lib/http.js';
import { requireAdmin } from '../lib/admin-auth.js';
import { listSubscribers } from '../lib/newsletter.js';

const cell = (v) => {
  const s = String(v ?? '');
  // Quote every cell; also stop spreadsheet apps from running a cell as a formula.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

async function handler(req, res) {
  requireAdmin(req);
  const list = await listSubscribers();
  const csv = ['email,source,signed_up', ...list.map((s) => [s.email, s.source, s.at].map(cell).join(','))].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="wise-granola-newsletter.csv"');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).end(csv);
}

export default withErrors(handler, { owner: true });
