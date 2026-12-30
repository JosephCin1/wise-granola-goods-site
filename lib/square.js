// =====================================================================
// square.js — the ONLY file that talks to Square.
// Uses Square's REST API directly (no SDK package to install or upgrade).
// To move to production later: change SQUARE_ENVIRONMENT=production in .env
// and use your production token/IDs. Nothing else changes.
// =====================================================================

import { readFileSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { CLUB_TIERS } from '../config/products.js';
import { SHIPPING, FEATURES } from '../config/business.js';
import { shippingFee } from '../public/js/shipping.js';

export const SQUARE_VERSION = '2026-09-16'; // checked against Square's API reference

export function squareEnv() {
  return (process.env.SQUARE_ENVIRONMENT || 'sandbox').toLowerCase();
}

export function squareBaseUrl() {
  if (process.env.SQUARE_API_BASE) return process.env.SQUARE_API_BASE; // testing only
  return squareEnv() === 'production'
    ? 'https://connect.squareup.com'
    : 'https://connect.squareupsandbox.com';
}

export function newKey() {
  return randomUUID();
}

export class SquareError extends Error {
  constructor(status, errors) {
    const first = (errors && errors[0]) || {};
    super(first.detail || `Square request failed (${status})`);
    this.status = status;
    this.code = first.code;
    this.errors = errors;
  }
}

export async function squareFetch(method, path, body) {
  const token = process.env.SQUARE_ACCESS_TOKEN;
  if (!token) throw new Error('SQUARE_ACCESS_TOKEN is missing. Add it to your .env file.');

  const res = await fetch(squareBaseUrl() + path, {
    method,
    headers: {
      'Square-Version': SQUARE_VERSION,
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new SquareError(res.status, data.errors);
  return data;
}

// Upload a product photo (multipart form) and attach it to a catalog object.
export async function uploadCatalogImage(objectId, fileBuffer, fileName, caption) {
  const form = new FormData();
  form.append('request', JSON.stringify({
    idempotency_key: newKey(),
    object_id: objectId,
    is_primary: true,
    image: { type: 'IMAGE', id: '#image', image_data: { caption } }
  }));
  const type = fileName.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
  form.append('image_file', new Blob([fileBuffer], { type }), fileName);

  const res = await fetch(squareBaseUrl() + '/v2/catalog/images', {
    method: 'POST',
    headers: {
      'Square-Version': SQUARE_VERSION,
      'Authorization': `Bearer ${process.env.SQUARE_ACCESS_TOKEN}`
    },
    body: form
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new SquareError(res.status, data.errors);
  return data;
}

// ---- IDs created by `npm run seed` (catalog items + subscription plans) ----

const IDS_FILE = new URL('../config/square-ids.json', import.meta.url);

// Member plans created when prices are changed from the Orders page are saved in
// storage (this file can't be written on Vercel). lib/prices.js puts them here
// and they're merged on top of the file, as long as the file hasn't been re-seeded since.
let planOverride = null;
export function setPlanOverride(o) { planOverride = o || null; }

export function loadSquareIds() {
  if (!existsSync(IDS_FILE)) return null;
  try {
    const ids = JSON.parse(readFileSync(IDS_FILE, 'utf8'));
    if (ids.environment !== squareEnv()) return null;
    if (planOverride && planOverride.baseCreatedAt === ids.createdAt) {
      return {
        ...ids,
        planVariations: { ...ids.planVariations, ...planOverride.planVariations },
        planPrices: { ...ids.planPrices, ...planOverride.planPrices },
        // Older plan versions, so Wise Members still on them are recognized.
        retiredPlans: { ...(planOverride.retiredPlans || {}) },
        retiredPrices: { ...(planOverride.retiredPrices || {}) }
      };
    }
    return ids;
  } catch {
    return null;
  }
}

// Wise Member box delivery types. Each has its own Square plan, because a plan bills one fixed price.
export const CLUB_DELIVERY = FEATURES.shipping ? ['pickup', 'ship'] : ['pickup'];

// What Square bills per box: the Member price, plus shipping for shipped boxes.
export function clubPlanPrice(tier, type) {
  return tier.price + (type === 'ship' ? shippingFee(tier.price, SHIPPING) : 0);
}

// planVariations / planPrices keys: "duo:biweekly" + "duo:biweekly:ship", "duo" + "duo:ship".
export const clubPlanKey = (tierId, type) => (type === 'ship' ? `${tierId}:ship` : tierId);

// Member plans in Square bill a fixed price, so they only count as ready when
// they were created at today's box prices (seed-catalog.js saves planPrices).
export function plansMatchPrices(ids) {
  return Boolean(ids && ids.planVariations && ids.planPrices &&
    CLUB_TIERS.every((t) => CLUB_DELIVERY.every((type) => ids.planPrices[clubPlanKey(t.id, type)] === clubPlanPrice(t, type))));
}

export const IDS_FILE_URL = IDS_FILE;

// ---- customers ----

// Square limits customer notes to 500 characters.
export const NOTE_MAX = 500;

// Finds a customer by email (or by phone if there's no email), otherwise creates one.
// Email is optional so the owner can add phone / walk-up orders from the Orders page.
// { line1, line2, city, state, zip } -> Square Address
export function squareAddress(a) {
  return {
    address_line_1: a.line1,
    address_line_2: a.line2 || undefined,
    locality: a.city,
    administrative_district_level_1: a.state,
    postal_code: a.zip,
    country: 'US'
  };
}

export async function findOrCreateCustomer({ name, email, phone, note }) {
  const filter = email
    ? { email_address: { exact: email } }
    : phone ? { phone_number: { exact: phone } } : null;
  if (filter) {
    const search = await squareFetch('POST', '/v2/customers/search', { query: { filter } });
    const existing = search.customers && search.customers[0];
    if (existing) return existing;
  }

  const [given, ...rest] = String(name || '').trim().split(/\s+/);
  const created = await squareFetch('POST', '/v2/customers', {
    idempotency_key: newKey(),
    given_name: given || undefined,
    family_name: rest.join(' ') || undefined,
    email_address: email || undefined,
    phone_number: phone || undefined,
    note: note ? note.slice(0, NOTE_MAX) : undefined
  });
  return created.customer;
}
