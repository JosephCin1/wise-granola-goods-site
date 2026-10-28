// =====================================================================
// clubboxes.js — what's inside each Wise Member's box (flavors), and the
// bake status of each week's box. Square subscriptions only know the box
// size and price, so the flavors are saved here at sign-up (lib/store.js:
// a file on your computer, Upstash Redis on Vercel).
//
// Members who joined before this was added: the flavors are read from the
// note on their Square customer profile instead.
// =====================================================================

import { getJson, setJson } from './store.js';
import { ITEMS, SIZES } from '../config/products.js';
import { MARKETS, SHIPPING } from '../config/business.js';
import { addDays, weekdayOf, parseYmd, ymd, todayInLA } from '../public/js/schedule.js';

const BOXES = 'clubBoxes';   // { subscriptionId: { tierId, frequency, delivery, marketId, box: [{ itemId, sizeId, qty }] } }
const STAGES = 'clubStages'; // { "subscriptionId|YYYY-MM-DD": 'new' | 'baking' | 'baked' | 'done' }
export const BOX_STAGES = ['new', 'baking', 'baked', 'done'];

export async function getClubBoxes() { return getJson(BOXES, {}); }
export async function getClubStages() { return getJson(STAGES, {}); }

// Saved at sign-up. Never fails the sign-up: storage problems are only logged.
export async function saveClubBox(subscriptionId, record) {
  try {
    const all = await getJson(BOXES, {});
    all[subscriptionId] = { ...record, savedAt: new Date().toISOString() };
    await setJson(BOXES, all);
  } catch (err) {
    console.warn('[clubboxes] could not save box contents:', err.message);
  }
}

// A member moved to a new subscription (price change): keep their flavors.
export async function copyClubBox(fromId, toId) {
  try {
    const all = await getJson(BOXES, {});
    if (!all[fromId]) return;
    all[toId] = { ...all[fromId] };
    await setJson(BOXES, all);
  } catch (err) {
    console.warn('[clubboxes] could not copy box contents:', err.message);
  }
}

export async function setClubStage(subscriptionId, date, stage) {
  if (!BOX_STAGES.includes(stage)) {
    const e = new Error('Unknown status.');
    e.status = 400; e.expose = true;
    throw e;
  }
  const all = await getJson(STAGES, {});
  all[`${subscriptionId}|${date}`] = stage;
  // Keep the list small: drop statuses older than 8 weeks.
  const cutoff = addDays(todayInLA(), -56);
  for (const k of Object.keys(all)) if (k.split('|')[1] < cutoff) delete all[k];
  await setJson(STAGES, all);
}

// "CLUB: Duo, Every 2 weeks. ... Box: 1× 12 oz bag Acai, 1× 12 oz bag Original Honey"
export function boxFromNote(note) {
  const part = String(note || '').split('Box:')[1];
  if (!part) return [];
  return part.split(',').map((s) => {
    const m = /(\d+)\s*×\s*(.+?\bbag)\s+(.+)/.exec(s.trim());
    if (!m) return null;
    const sizeId = Object.keys(SIZES).find((k) => SIZES[k].label === m[2].trim());
    const item = ITEMS.find((i) => i.short === m[3].trim());
    return sizeId && item ? { itemId: item.id, sizeId, qty: Number(m[1]) } : null;
  }).filter(Boolean);
}

function addMonths(date, k) {
  const { y, m, d } = parseYmd(date);
  const last = new Date(Date.UTC(y, m - 1 + k + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m - 1 + k, Math.min(d, last)));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

// Billing days (Mondays) for a member between two dates.
export function billingDays(mem, from, to) {
  const out = [];
  if (!mem.startDate) return out;
  const monthly = /month/i.test(mem.frequency || '');
  for (let k = 0; k < 400; k++) {
    const d = monthly ? addMonths(mem.startDate, k) : addDays(mem.startDate, 14 * k);
    if (d > to || (mem.canceledDate && d >= mem.canceledDate)) break;
    if (d >= from) out.push(d);
  }
  return out;
}

// The pickup / ship day in the week of a billing day.
export function boxDay(billingDay, delivery, marketId) {
  const place = delivery === 'ship' ? SHIPPING : (MARKETS.find((m) => m.id === marketId) || MARKETS[0]);
  const monday = addDays(billingDay, -((weekdayOf(billingDay) + 6) % 7));
  return addDays(monday, (place.weekday + 6) % 7);
}
