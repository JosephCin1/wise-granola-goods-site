// =====================================================================
// newsletter.js — saves newsletter signups.
//
// Each signup is saved in up to two places (NEWSLETTER in config/business.js):
//   1. The site's storage (Upstash on Vercel, data/store.json locally) — the
//      list behind the "Download newsletter list" button on the Orders page.
//   2. Square: the person becomes a customer in a "Newsletter" customer group,
//      so the list also lives in your Square Dashboard (Customers → Groups).
// Square doesn't let websites mark someone as subscribed to Square Marketing
// emails, so use the downloaded list (or the group) with your email tool.
// To send signups somewhere else (Mailchimp, etc.), only this file changes.
// =====================================================================

import { NEWSLETTER } from '../config/business.js';
import { getJson, setJson, storeKind } from './store.js';
import { squareFetch, newKey, findOrCreateCustomer } from './square.js';

const KEY = 'newsletter';
const SOURCES = new Set(['scroll', 'checkout', 'thank-you', 'manual']);
let groupIdCache = null;

export function cleanEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 200 ? e : '';
}

async function newsletterGroupId() {
  if (groupIdCache) return groupIdCache;
  const name = NEWSLETTER.squareGroupName || 'Newsletter';
  let cursor;
  do {
    const page = await squareFetch('GET', `/v2/customers/groups${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
    const hit = (page.groups || []).find((g) => g.name === name);
    if (hit) return (groupIdCache = hit.id);
    cursor = page.cursor;
  } while (cursor);
  const created = await squareFetch('POST', '/v2/customers/groups', { idempotency_key: newKey(), group: { name } });
  return (groupIdCache = created.group.id);
}

async function saveToSquare(email, name) {
  const customer = await findOrCreateCustomer({ name: name || email.split('@')[0], email });
  const groupId = await newsletterGroupId();
  if (!(customer.group_ids || []).includes(groupId)) {
    await squareFetch('PUT', `/v2/customers/${customer.id}/groups/${groupId}`);
  }
}

async function saveToStore(email, source) {
  const list = await getJson(KEY, []);
  if (list.some((s) => s.email === email)) return;
  list.push({ email, source, at: new Date().toISOString() });
  await setJson(KEY, list);
}

// Never throws for a customer: a signup that couldn't be saved is logged.
// Returns where it was saved, e.g. ['store', 'square'].
export async function addSubscriber({ email, name = '', source = 'scroll' }) {
  const clean = cleanEmail(email);
  if (!clean) throw Object.assign(new Error('Please enter a valid email address.'), { status: 400, expose: true });
  const src = SOURCES.has(source) ? source : 'scroll';
  const saved = [];
  if (storeKind() !== 'none') {
    try { await saveToStore(clean, src); saved.push('store'); } catch (err) { console.warn('[newsletter] storage:', err.message); }
  }
  if (NEWSLETTER.saveToSquare && process.env.SQUARE_ACCESS_TOKEN) {
    try { await saveToSquare(clean, name); saved.push('square'); } catch (err) { console.warn('[newsletter] square:', err.message); }
  }
  if (!saved.length) console.warn(`[newsletter] signup NOT saved anywhere: ${clean} (${src})`);
  return saved;
}

// For the Orders page download: storage list plus anyone in the Square group.
export async function listSubscribers() {
  const byEmail = new Map((await getJson(KEY, [])).map((s) => [s.email, s]));
  if (NEWSLETTER.saveToSquare && process.env.SQUARE_ACCESS_TOKEN) {
    try {
      const groupId = await newsletterGroupId();
      let cursor;
      do {
        const page = await squareFetch('POST', '/v2/customers/search', {
          limit: 100,
          cursor,
          query: { filter: { group_ids: { all: [groupId] } } }
        });
        for (const c of page.customers || []) {
          const e = cleanEmail(c.email_address);
          if (e && !byEmail.has(e)) byEmail.set(e, { email: e, source: 'square-group', at: c.created_at });
        }
        cursor = page.cursor;
      } while (cursor);
    } catch (err) {
      console.warn('[newsletter] square list:', err.message);
    }
  }
  return [...byEmail.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)));
}
