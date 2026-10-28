// =====================================================================
// server.js — runs the whole site on your computer: http://localhost:3000
// Start it with:  npm start
// (On Vercel this file isn't used; Vercel serves /public and /api itself.)
// =====================================================================

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;

// Any file in /api becomes a route, just like on Vercel:
//   api/order.js -> /api/order
const API_DIR = join(ROOT, 'api');
async function apiRoute(pathname) {
  const name = pathname.slice('/api/'.length);
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  const file = join(API_DIR, `${name}.js`);
  return (await stat(file).catch(() => null)) ? file : null;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function addHelpers(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 100_000) throw new Error('Request too large');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return {}; }
}

const server = createServer(async (req, res) => {
  addHelpers(res);
  const url = new URL(req.url, `http://${req.headers.host}`);

  try {
    // --- API ---
    if (url.pathname.startsWith('/api/')) {
      const route = await apiRoute(url.pathname);
      if (!route) return res.status(404).json({ error: 'Not found' });
      req.body = req.method === 'POST' ? await readJsonBody(req) : {};
      req.query = Object.fromEntries(url.searchParams);
      const mod = await import(pathToFileURL(route).href);
      return await mod.default(req, res);
    }

    // --- Static files from /public ---
    let filePath = normalize(join(PUBLIC_DIR, decodeURIComponent(url.pathname)));
    if (!filePath.startsWith(PUBLIC_DIR)) return res.status(403).end('Forbidden');
    let info = await stat(filePath).catch(() => null);
    if (info && info.isDirectory()) {
      filePath = join(filePath, 'index.html');
      info = await stat(filePath).catch(() => null);
    }
    if (!info && !extname(filePath)) {
      // "Clean URLs" like Vercel: /admin -> admin.html
      filePath += '.html';
      info = await stat(filePath).catch(() => null);
    }
    if (!info) return res.status(404).end('Not found');

    res.setHeader('Content-Type', TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store'); // always fresh while developing
    res.end(await readFile(filePath));
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'Server error' });
  }
});

server.listen(PORT, () => {
  const env = process.env.SQUARE_ENVIRONMENT || 'sandbox';
  console.log(`\n  Wise Granola Goods is running:  http://localhost:${PORT}`);
  console.log(`  Square environment: ${env}`);
  if (!process.env.SQUARE_ACCESS_TOKEN) console.log('  ! SQUARE_ACCESS_TOKEN is not set — payments are off.');
  if (!process.env.SQUARE_LOCATION_ID) console.log('  ! SQUARE_LOCATION_ID is not set — run: npm run locations');
  console.log('  Press Ctrl+C to stop.\n');
});
