// =====================================================================
// consent.js — proof that a member agreed to the auto-renewal terms.
//
// California asks businesses to keep this for at least 3 years (or 1 year
// after the membership ends, if longer). Two copies are kept:
//   - Square: the prepay order's metadata (terms version, fingerprint, time, IP)
//     — always, see lib/membership.js
//   - Site storage (Upstash / data/store.json): the full record including the
//     exact wording, under "consent:<subscription id>" — when storage is on
// =====================================================================
import { getJson, setJson, storeKind } from './store.js';

export async function saveConsentRecord(record) {
  if (storeKind() === 'none') {
    console.warn('[consent] site storage is off — only the Square copy was kept for', record.subscriptionId);
    return false;
  }
  await setJson(`consent:${record.subscriptionId}`, record);
  const index = await getJson('consent:index', []);
  if (!index.includes(record.subscriptionId)) {
    index.push(record.subscriptionId);
    await setJson('consent:index', index);
  }
  return true;
}

export async function getConsentRecord(subscriptionId) {
  return getJson(`consent:${subscriptionId}`, null);
}
