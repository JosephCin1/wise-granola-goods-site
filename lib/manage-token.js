// =====================================================================
// manage-token.js — signed, expiring links for "Manage my membership".
// No database needed: the link carries the Square customer ID, an expiry
// time and a signature only this server can make.
//
// Secret: MANAGE_LINK_SECRET in .env / Vercel (any long random text).
// If it's missing, one is derived from your Square token and admin password,
// so links still work — but set your own so changing those doesn't
// invalidate links already emailed.
// =====================================================================

import { createHmac, timingSafeEqual } from 'node:crypto';

const TTL_MS = 60 * 60 * 1000; // links work for 1 hour

function secret() {
  const own = process.env.MANAGE_LINK_SECRET || '';
  if (own.length >= 16) return own;
  const fallback = `${process.env.SQUARE_ACCESS_TOKEN || ''}|${process.env.ADMIN_PASSWORD || ''}`;
  if (fallback.length < 10) throw Object.assign(new Error('Set MANAGE_LINK_SECRET to enable membership links.'), { status: 503, expose: true });
  return createHmac('sha256', 'wgg-manage-link').update(fallback).digest('hex');
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64url');
const unb64 = (s) => Buffer.from(s, 'base64url').toString('utf8');
const sign = (payload) => createHmac('sha256', secret()).update(payload).digest('base64url');

export function makeManageToken(customerId, now = Date.now()) {
  const payload = b64(JSON.stringify({ c: customerId, e: now + TTL_MS }));
  return `${payload}.${sign(payload)}`;
}

// Returns the customer ID, or null if the link is wrong or expired.
export function readManageToken(token, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 600 || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const want = Buffer.from(sign(payload));
  const got = Buffer.from(sig || '');
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const { c, e } = JSON.parse(unb64(payload));
    if (typeof c !== 'string' || typeof e !== 'number' || e < now) return null;
    return c;
  } catch {
    return null;
  }
}
