// Password check for every owner-only endpoint (Orders page).
// The browser sends the password in the "x-admin-key" header.
import { timingSafeEqual } from 'node:crypto';
import { bad } from './validate.js';

export function requireAdmin(req) {
  const want = process.env.ADMIN_PASSWORD || '';
  if (want.length < 8) {
    throw bad('Set ADMIN_PASSWORD (8+ characters) in .env / Vercel to use the Orders page.', 503);
  }
  const got = String(req.headers['x-admin-key'] || '');
  const a = Buffer.from(want);
  const b = Buffer.from(got);
  if (!(a.length === b.length && timingSafeEqual(a, b))) throw bad('Wrong password.', 401);
}
