// =====================================================================
// store.js — tiny key/value storage for settings you change live
// (right now: closed days added from the Orders page).
//
// Picks a backend automatically:
//   1. Upstash Redis   — if its env vars are set (Vercel → Storage → Upstash for Redis)
//   2. Local JSON file — data/store.json, when running on your computer
//   3. Read-only       — on Vercel without Upstash (config files still work)
//
// To swap storage later (Supabase, etc.), only this file changes.
// No npm packages: Upstash is called through its REST API with fetch.
// =====================================================================

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { squareEnv } from './square.js';

const REDIS_URL = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const REDIS_TOKEN = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const DATA_DIR = new URL('../data/', import.meta.url);
const DATA_FILE = new URL('store.json', DATA_DIR);

// Sandbox and production keep separate settings.
const fullKey = (key) => `wgg:${squareEnv()}:${key}`;

export function storeKind() {
  if (REDIS_URL() && REDIS_TOKEN()) return 'redis';
  if (!process.env.VERCEL) return 'file';
  return 'none';
}

async function redis(command) {
  const res = await fetch(REDIS_URL(), {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`Storage error: ${data.error || res.status}`);
  return data.result;
}

function readFileStore() {
  if (!existsSync(DATA_FILE)) return {};
  try { return JSON.parse(readFileSync(DATA_FILE, 'utf8')); } catch { return {}; }
}

export async function getJson(key, fallback) {
  const kind = storeKind();
  try {
    if (kind === 'redis') {
      const raw = await redis(['GET', fullKey(key)]);
      return raw ? JSON.parse(raw) : fallback;
    }
    if (kind === 'file') {
      const all = readFileStore();
      return fullKey(key) in all ? all[fullKey(key)] : fallback;
    }
  } catch (err) {
    console.warn('[store] read failed:', err.message);
  }
  return fallback;
}

export async function setJson(key, value) {
  const kind = storeKind();
  if (kind === 'redis') {
    await redis(['SET', fullKey(key), JSON.stringify(value)]);
    return;
  }
  if (kind === 'file') {
    mkdirSync(DATA_DIR, { recursive: true });
    const all = readFileStore();
    all[fullKey(key)] = value;
    writeFileSync(DATA_FILE, JSON.stringify(all, null, 2));
    return;
  }
  const e = new Error('Live editing needs storage on Vercel. Add Upstash for Redis (README, "C. Turn on live closed days"), or add the day to CLOSED_DATES in config/business.js.');
  e.status = 503;
  e.expose = true;
  throw e;
}
