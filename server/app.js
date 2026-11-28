/**
 * BlueHop leaderboard API (no framework, Node's built-in http).
 *
 *   GET  /api/health       → { ok: true }            (Render health check / wake-up)
 *   GET  /api/leaderboard  → board JSON
 *   GET  /api/stream       → Server-Sent Events; an event "board" on every change
 *   POST /api/scores       → { name, level, score, stars } → { ok, rank, board }
 *
 * Players can only ADD scores; nothing can be edited or deleted through the API.
 */

import http from 'node:http';
import { overallRank, rankBoard, validateSubmission } from './rules.js';

const BODY_LIMIT = 2048;

/**
 * @param {{
 *   store: { insert(v: { name: string, level: number, score: number, stars: number }): Promise<void>, best(): Promise<import('./rules.js').ScoreRow[]> },
 *   allowedOrigins?: string[],
 *   rateLimit?: { max: number, windowMs: number },
 * }} options
 */
export function createApp({ store, allowedOrigins = [], rateLimit = { max: 20, windowMs: 10 * 60 * 1000 } }) {
  const streams = new Set();
  const hits = new Map();
  let cache = null;

  async function getRows() {
    return store.best();
  }
  async function board() {
    if (!cache) cache = rankBoard(await getRows());
    return cache;
  }

  function cors(req, res) {
    const origin = req.headers.origin;
    if (origin && (allowedOrigins.includes('*') || allowedOrigins.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  function send(res, status, obj) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }

  function clientIp(req) {
    const xf = req.headers['x-forwarded-for'];
    return (typeof xf === 'string' && xf.split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';
  }

  function rateLimited(ip) {
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((t) => now - t < rateLimit.windowMs);
    const blocked = recent.length >= rateLimit.max;
    if (!blocked) recent.push(now);
    hits.set(ip, recent);
    return blocked;
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > BODY_LIMIT) {
          reject(new Error('too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'));
        } catch {
          resolve(null);
        }
      });
      req.on('error', reject);
    });
  }

  function broadcast(b) {
    const msg = `event: board\ndata: ${JSON.stringify(b)}\n\n`;
    for (const res of streams) res.write(msg);
  }

  // Keep SSE connections alive through proxies.
  const heartbeat = setInterval(() => {
    for (const res of streams) res.write(': ping\n\n');
  }, 25_000);
  heartbeat.unref?.();

  const server = http.createServer(async (req, res) => {
    try {
      cors(req, res);
      const url = new URL(req.url || '/', 'http://localhost');
      const path = url.pathname.replace(/\/+$/, '') || '/';

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }
      if (req.method === 'GET' && path === '/') return send(res, 200, { service: 'bluehop-leaderboard', ok: true });
      if (req.method === 'GET' && path === '/api/health') return send(res, 200, { ok: true });
      if (req.method === 'GET' && path === '/api/leaderboard') return send(res, 200, await board());

      if (req.method === 'GET' && path === '/api/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.write('retry: 5000\n\n');
        res.write(`event: board\ndata: ${JSON.stringify(await board())}\n\n`);
        streams.add(res);
        req.on('close', () => streams.delete(res));
        return;
      }

      if (req.method === 'POST' && path === '/api/scores') {
        if (rateLimited(clientIp(req))) return send(res, 429, { error: 'Too many submissions — try again in a few minutes.' });
        let body;
        try {
          body = await readJson(req);
        } catch {
          return send(res, 413, { error: 'Request too large.' });
        }
        const v = validateSubmission(body);
        if (!v.ok) return send(res, 400, { error: v.error });
        await store.insert(v.value);
        cache = null;
        const rows = await getRows();
        cache = rankBoard(rows);
        broadcast(cache);
        return send(res, 201, { ok: true, rank: overallRank(rows, v.value.name), board: cache });
      }

      send(res, 404, { error: 'Not found.' });
    } catch (err) {
      console.error('[leaderboard]', err);
      if (!res.headersSent) send(res, 500, { error: 'Server error.' });
      else res.end();
    }
  });

  server.on('close', () => {
    clearInterval(heartbeat);
    for (const res of streams) res.end();
    streams.clear();
  });

  return { server };
}
