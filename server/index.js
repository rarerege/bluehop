/**
 * Entry point for the BlueHop leaderboard service (Render web service).
 *
 * Environment:
 *   PORT             set by Render (default 8787 locally)
 *   LEADERBOARD_DATABASE_URL  Render Postgres connection string; without it scores are kept in memory.
 *                    (Deliberately NOT the common DATABASE_URL, so a machine-wide variable from
 *                    another project can never point this server at someone else's database.)
 *   PGSSL            "true" to force SSL (switched on automatically for Render external URLs)
 *   ALLOWED_ORIGINS  comma-separated sites allowed to call the API
 */

import { createApp } from './app.js';
import { createPgStore, MemoryStore } from './store.js';

const port = Number(process.env.PORT || 8787);
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'https://rarerege.github.io,http://localhost:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const dbUrl = process.env.LEADERBOARD_DATABASE_URL;
let store;
if (dbUrl) {
  // Render's *external* URLs (host ends in .render.com) need SSL; internal ones do not.
  const needSsl = process.env.PGSSL === 'true' || /@[^/]*\.render\.com[:/]/.test(dbUrl);
  store = await createPgStore(dbUrl, needSsl ? { rejectUnauthorized: false } : undefined);
  console.log('[leaderboard] using Postgres');
} else {
  store = new MemoryStore();
  console.warn('[leaderboard] no LEADERBOARD_DATABASE_URL — using an in-memory store (scores are lost on restart)');
}

const { server } = createApp({ store, allowedOrigins });
server.listen(port, () => console.log(`[leaderboard] listening on :${port} · allowed origins: ${allowedOrigins.join(', ')}`));

const shutdown = () => server.close(() => store.close().finally(() => process.exit(0)));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
