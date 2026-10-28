// =====================================================================
// closures.js — closed days (holidays).
// Two sources, merged:
//   - CLOSED_DATES in config/business.js  (permanent, edit the file)
//   - days added live on the Orders page  (saved by lib/store.js)
// =====================================================================

import { CLOSED_DATES, MARKETS, SHIPPING, FEATURES } from '../config/business.js';
import { getJson, setJson } from './store.js';
import { todayInLA, addDays, weekdayOf } from '../public/js/schedule.js';

const KEY = 'closures';
const idOf = (c) => `${c.date}|${c.market}`;

function clean(list, source) {
  return (Array.isArray(list) ? list : [])
    .filter((c) => c && /^\d{4}-\d{2}-\d{2}$/.test(c.date))
    .map((c) => ({
      id: idOf({ date: c.date, market: c.market || 'all' }),
      date: c.date,
      market: c.market || 'all',
      reason: String(c.reason || 'Closed').slice(0, 60),
      source
    }));
}

// All closures, config first; a live entry for the same day+market is ignored.
export async function getClosures({ upcomingOnly = false } = {}) {
  const fromConfig = clean(CLOSED_DATES, 'config');
  const seen = new Set(fromConfig.map((c) => c.id));
  const live = clean(await getJson(KEY, []), 'live').filter((c) => !seen.has(c.id));
  let all = [...fromConfig, ...live].sort((a, b) => a.date.localeCompare(b.date));
  if (upcomingOnly) {
    const today = todayInLA();
    all = all.filter((c) => c.date >= today);
  }
  return all;
}

const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

// Weekdays something happens for a closure's market ('all' = every market + shipping).
function weekdaysFor(market) {
  if (market === 'all') return [...MARKETS.map((m) => m.weekday), ...(FEATURES.shipping ? [SHIPPING.weekday] : [])];
  if (market === 'shipping') return [SHIPPING.weekday];
  return [MARKETS.find((m) => m.id === market).weekday];
}

// One day ({ date }) or a range ({ date, to }) — a range closes every market
// (or ship) day in it, e.g. a whole week or a vacation.
export async function addClosure({ date, to, market = 'all', reason = '' }) {
  if (!isDate(date)) throw fail('Pick a date.');
  if (date < todayInLA()) throw fail('That date is in the past.');
  if (market !== 'all' && market !== 'shipping' && !MARKETS.some((m) => m.id === market)) throw fail('Unknown market.');
  let dates = [date];
  if (to && to !== date) {
    if (!isDate(to) || to < date) throw fail('The "to" date must be after the "from" date.');
    if (to > addDays(date, 7 * 26)) throw fail('Close up to 26 weeks at a time.');
    const days = new Set(weekdaysFor(market));
    dates = [];
    for (let d = date; d <= to; d = addDays(d, 1)) if (days.has(weekdayOf(d))) dates.push(d);
    if (!dates.length) throw fail('No market or ship days fall in those dates.');
  }
  const why = String(reason || 'Closed').trim().slice(0, 60) || 'Closed';
  const entries = dates.map((d) => ({ date: d, market, reason: why }));
  const ids = new Set(entries.map(idOf));
  const live = clean(await getJson(KEY, []), 'live');
  const others = live.filter((c) => !ids.has(c.id)).map(({ date: d, market: m, reason: r }) => ({ date: d, market: m, reason: r }));
  // Drop past days while we're here, so the list stays small.
  const today = todayInLA();
  await setJson(KEY, [...others, ...entries].filter((c) => c.date >= today));
  return getClosures({ upcomingOnly: true });
}

// Reopen several days at once (e.g. a whole vacation).
export async function removeClosures(idList) {
  const ids = new Set(idList.map(String));
  const all = await getClosures();
  if (all.some((c) => ids.has(c.id) && c.source === 'config')) {
    throw fail('Some of those days are in config/business.js (CLOSED_DATES). Delete those lines in the file to reopen them.');
  }
  const live = clean(await getJson(KEY, []), 'live').filter((c) => !ids.has(c.id));
  await setJson(KEY, live.map(({ date, market, reason }) => ({ date, market, reason })));
  return getClosures({ upcomingOnly: true });
}

export async function removeClosure(id) {
  const all = await getClosures();
  const hit = all.find((c) => c.id === id);
  if (!hit) throw fail('That closed day was not found.', 404);
  if (hit.source === 'config') {
    throw fail('This day is in config/business.js (CLOSED_DATES). Delete that line in the file to reopen it.');
  }
  const live = clean(await getJson(KEY, []), 'live').filter((c) => c.id !== id);
  await setJson(KEY, live.map(({ date, market, reason }) => ({ date, market, reason })));
  return getClosures({ upcomingOnly: true });
}

function fail(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  return e;
}
