/**
 * Score storage.
 *  - PgStore: Render Postgres (used when LEADERBOARD_DATABASE_URL is set).
 *  - MemoryStore: in-process fallback for local development and tests.
 * Both expose insert(score) and best() → each player's best row per level.
 */

import { playerKey } from './rules.js';

export class MemoryStore {
  constructor() {
    this.rows = [];
  }

  async insert({ name, level, score, stars }) {
    this.rows.push({ name, level, score, stars, created_at: new Date() });
  }

  async best() {
    const best = new Map();
    for (const r of this.rows) {
      const k = `${playerKey(r.name)}|${r.level}`;
      const cur = best.get(k);
      if (!cur || r.score > cur.score || (r.score === cur.score && r.created_at < cur.created_at)) best.set(k, r);
    }
    return [...best.values()];
  }

  async close() {}
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS bluehop_scores (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 16),
  level       SMALLINT    NOT NULL CHECK (level IN (1, 2)),
  score       INTEGER     NOT NULL CHECK (score BETWEEN 0 AND 100000),
  stars       SMALLINT    NOT NULL CHECK (stars BETWEEN 1 AND 3),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bluehop_scores_player_level ON bluehop_scores (lower(name), level, score DESC, created_at);
`;

export async function createPgStore(connectionString, ssl) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString, ssl, max: 5 });
  await pool.query(SCHEMA);
  return {
    async insert({ name, level, score, stars }) {
      await pool.query('INSERT INTO bluehop_scores (name, level, score, stars) VALUES ($1, $2, $3, $4)', [name, level, score, stars]);
    },
    async best() {
      const { rows } = await pool.query(
        `SELECT DISTINCT ON (lower(name), level) name, level, score, stars, created_at
           FROM bluehop_scores
          ORDER BY lower(name), level, score DESC, created_at ASC`,
      );
      return rows;
    },
    async close() {
      await pool.end();
    },
  };
}
