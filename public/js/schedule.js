// =====================================================================
// schedule.js — ONE place for all "when" rules.
// Used by the browser (calendar) AND the server (re-checks every order),
// so the two can never disagree.
//
// Rule: orders placed before Monday 6:00 AM California time are baked
// that week (buy ingredients Monday, bake Wednesday), shipped Thursday
// morning, and picked up Thursday or Friday of that same week.
// =====================================================================

export const TIMEZONE = 'America/Los_Angeles';
export const CUTOFF = { weekday: 1, hour: 6, minute: 0 }; // Monday 6:00 AM

const DAY_MS = 24 * 60 * 60 * 1000;

// --- small date helpers (calendar dates are handled as "YYYY-MM-DD" strings) ---

function pad(n) { return String(n).padStart(2, '0'); }

export function ymd(y, m, d) { return `${y}-${pad(m)}-${pad(d)}`; }

export function parseYmd(str) {
  const [y, m, d] = str.split('-').map(Number);
  return { y, m, d };
}

export function addDays(str, days) {
  const { y, m, d } = parseYmd(str);
  const t = new Date(Date.UTC(y, m - 1, d) + days * DAY_MS);
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function weekdayOf(str) {
  const { y, m, d } = parseYmd(str);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
}

// What date/time is it right now in California?
export function zonedParts(date, tz = TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { y: get('year'), m: get('month'), d: get('day'), hh: get('hour'), mm: get('minute'), ss: get('second') };
}

// Convert "this calendar date at this clock time in California" to a real instant.
// Handles daylight saving time automatically.
export function zonedTimeToDate(dateStr, hour, minute = 0, tz = TIMEZONE) {
  const { y, m, d } = parseYmd(dateStr);
  const wanted = Date.UTC(y, m - 1, d, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), tz);
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm);
    guess += wanted - shown;
  }
  return new Date(guess);
}

export function todayInLA(now = new Date()) {
  const p = zonedParts(now);
  return ymd(p.y, p.m, p.d);
}

// First batch: no orders for weeks before this Monday (LAUNCH in config/business.js).
// The server sets it in lib/validate.js; the browser sets it from /api/config.
let FIRST_BATCH_MONDAY = '';
export function setFirstBatchMonday(dateStr) {
  FIRST_BATCH_MONDAY = typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) && weekdayOf(dateStr) === CUTOFF.weekday ? dateStr : '';
}
export function beforeFirstBatch(now = new Date()) {
  return Boolean(FIRST_BATCH_MONDAY) && todayInLA(now) < FIRST_BATCH_MONDAY;
}

// The next Monday 6:00 AM (California) that is still in the future —
// never earlier than the first batch's Monday.
export function nextCutoff(now = new Date()) {
  const today = todayInLA(now);
  const daysToMonday = (CUTOFF.weekday - weekdayOf(today) + 7) % 7;
  let monday = addDays(today, daysToMonday);
  let at = zonedTimeToDate(monday, CUTOFF.hour, CUTOFF.minute);
  if (at <= now) {
    monday = addDays(monday, 7);
    at = zonedTimeToDate(monday, CUTOFF.hour, CUTOFF.minute);
  }
  if (FIRST_BATCH_MONDAY && monday < FIRST_BATCH_MONDAY) {
    monday = FIRST_BATCH_MONDAY;
    at = zonedTimeToDate(monday, CUTOFF.hour, CUTOFF.minute);
  }
  return { monday, at };
}

// The Monday (baking week start) for any pickup date.
export function bakeMondayFor(pickupDate) {
  const back = (weekdayOf(pickupDate) - CUTOFF.weekday + 7) % 7;
  return addDays(pickupDate, -back);
}

// --- closed days (holidays) ---
// closures: [{ date: 'YYYY-MM-DD', market: 'all' | marketId, reason }]
// Returns the closure that applies to this market on this date, or null.
export function closureFor(market, date, closures = []) {
  return closures.find((c) => c.date === date && (c.market === 'all' || c.market === market.id)) || null;
}

// Every market day in the order window, including closed ones (marked with `closed`).
// market.weekday: 3 = Wednesday, 4 = Thursday, 5 = Friday
export function pickupSlots(market, now = new Date(), weeksAhead = 4, closures = []) {
  const { monday } = nextCutoff(now);
  const out = [];
  for (let w = 0; w < weeksAhead; w++) {
    const weekMonday = addDays(monday, 7 * w);
    const date = addDays(weekMonday, (market.weekday - CUTOFF.weekday + 7) % 7);
    const c = closureFor(market, date, closures);
    out.push({
      date,
      orderBy: zonedTimeToDate(weekMonday, CUTOFF.hour, CUTOFF.minute).toISOString(),
      closed: c ? (c.reason || 'Closed') : null
    });
  }
  return out;
}

// Pickup dates a customer may choose for one market (closed days removed).
export function pickupDates(market, now = new Date(), weeksAhead = 4, closures = []) {
  return pickupSlots(market, now, weeksAhead, closures).filter((s) => !s.closed);
}

export function isPickupDateAllowed(market, date, now = new Date(), weeksAhead = 4, closures = []) {
  return pickupDates(market, now, weeksAhead, closures).some((p) => p.date === date);
}

// The order deadline (Monday 6 AM before it) for a pickup or ship date.
export function deadlineFor(date) {
  return zonedTimeToDate(bakeMondayFor(date), CUTOFF.hour, CUTOFF.minute);
}

// Has this date's order deadline already passed?
export function isPastCutoff(date, now = new Date()) {
  return deadlineFor(date) <= now;
}

// "2026-10-28" at 3:00 PM California -> ISO string for Square
export function pickupStartISO(date, market) {
  return zonedTimeToDate(date, market.startHour, 0).toISOString();
}

// --- friendly text ---

export function formatDate(dateStr, opts = { weekday: 'long', month: 'short', day: 'numeric' }) {
  const { y, m, d } = parseYmd(dateStr);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
}

export function formatHour(h) {
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr} ${suffix}`;
}

export function formatCutoff(iso) {
  return new Date(iso).toLocaleString('en-US', {
    timeZone: TIMEZONE, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  }) + ' PT';
}
