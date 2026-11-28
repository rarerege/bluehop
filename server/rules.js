/**
 * Leaderboard rules shared by the API and its tests (plain JS, no deps).
 *
 * MAX_SCORE must equal the best possible score of each level in the game:
 *   Level 1 (src/game/level1/scoring.ts): 7×100 + 150 + 200 + 300 = 1350
 *   Level 2 (src/game/stack/model.ts):    6×100 + 6×50 + 3×100     = 1200
 * A test checks these against the game's own scoring functions.
 */

export const MAX_SCORE = Object.freeze({ 1: 1350, 2: 1200 });
export const NAME_MAX = 16;

/** Control, zero-width and bidi-override characters that must never appear in a nickname. */
const INVISIBLE_RANGES = [
  [0x00, 0x1f], // C0 control characters
  [0x7f, 0x9f], // DEL + C1 controls
  [0x200b, 0x200f], // zero-width spaces/joiners, LRM/RLM
  [0x2028, 0x202e], // line/paragraph separators, bidi embeddings/overrides
  [0x2066, 0x2069], // bidi isolates
  [0xfeff, 0xfeff], // byte-order mark
];
// Built from char codes so the source file itself contains no invisible characters.
const INVISIBLE = new RegExp(
  `[${INVISIBLE_RANGES.map(([a, b]) => `${String.fromCharCode(a)}-${String.fromCharCode(b)}`).join('')}]`,
  'g',
);

/**
 * @typedef {{ name: string, level: number, score: number, stars: number, created_at: Date | string }} ScoreRow
 * @typedef {{ rank: number, key: string, name: string, score: number, l1: number | null, l2: number | null, stars: number }} OverallRow
 * @typedef {{ rank: number, key: string, name: string, score: number, stars: number }} LevelRow
 * @typedef {{ overall: OverallRow[], level1: LevelRow[], level2: LevelRow[], players: number, updatedAt: string }} Board
 */

/**
 * Clean a nickname: no control / bidi / zero-width characters, no < >, single spaces, ≤ 16 chars.
 * @param {unknown} raw
 * @returns {string}
 */
export function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX)
    .trim();
}

/**
 * Validate a POST /api/scores body.
 * @param {any} body
 * @returns {{ ok: true, value: { name: string, level: 1 | 2, score: number, stars: number } } | { ok: false, error: string }}
 */
export function validateSubmission(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid request.' };
  const name = sanitizeName(body.name);
  if (!name) return { ok: false, error: 'Please enter a nickname.' };
  const level = body.level;
  if (level !== 1 && level !== 2) return { ok: false, error: 'Level must be 1 or 2.' };
  const score = body.score;
  if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE[level]) {
    return { ok: false, error: `Score must be between 0 and ${MAX_SCORE[level]}.` };
  }
  const stars = body.stars;
  if (!Number.isInteger(stars) || stars < 1 || stars > 3) return { ok: false, error: 'Stars must be 1 to 3.' };
  return { ok: true, value: { name, level, score, stars } };
}

/**
 * Case-insensitive player key: "Ada" and "ada" are the same player.
 * @param {string} name
 */
export function playerKey(name) {
  return name.toLowerCase();
}

/**
 * Build the leaderboard from each player's best row per level.
 * rows: [{ name, level, score, stars, created_at }] — at most one per (player, level).
 * Ties are broken by who got there first.
 * @param {ScoreRow[]} rows
 * @param {number} [limit]
 * @returns {Board}
 */
export function rankBoard(rows, limit = 50) {
  const players = new Map();
  for (const r of rows) {
    const key = playerKey(r.name);
    const at = new Date(r.created_at).getTime();
    let p = players.get(key);
    if (!p) {
      p = { key, name: r.name, nameAt: at, l1: null, l2: null };
      players.set(key, p);
    }
    if (at >= p.nameAt) {
      p.name = r.name; // show the most recent spelling
      p.nameAt = at;
    }
    const entry = { score: r.score, stars: r.stars, at };
    if (r.level === 1) p.l1 = entry;
    else if (r.level === 2) p.l2 = entry;
  }

  const all = [...players.values()];
  const byScore = (a, b) => b.score - a.score || a.at - b.at || a.name.localeCompare(b.name);

  const overall = all
    .map((p) => ({
      key: p.key,
      name: p.name,
      l1: p.l1 ? p.l1.score : null,
      l2: p.l2 ? p.l2.score : null,
      score: (p.l1 ? p.l1.score : 0) + (p.l2 ? p.l2.score : 0),
      stars: (p.l1 ? p.l1.stars : 0) + (p.l2 ? p.l2.stars : 0),
      at: Math.max(p.l1 ? p.l1.at : 0, p.l2 ? p.l2.at : 0),
    }))
    .sort(byScore);

  const level = (n) =>
    all
      .filter((p) => (n === 1 ? p.l1 : p.l2))
      .map((p) => {
        const e = n === 1 ? p.l1 : p.l2;
        return { key: p.key, name: p.name, score: e.score, stars: e.stars, at: e.at };
      })
      .sort(byScore);

  const ranked = (list) => list.slice(0, limit).map(({ at: _at, ...row }, i) => ({ rank: i + 1, ...row }));
  return {
    overall: ranked(overall),
    level1: ranked(level(1)),
    level2: ranked(level(2)),
    players: all.length,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Overall rank (1-based) of a player in a full, unlimited ranking; 0 if absent.
 * @param {ScoreRow[]} rows
 * @param {string} name
 * @returns {number}
 */
export function overallRank(rows, name) {
  const board = rankBoard(rows, Number.MAX_SAFE_INTEGER);
  return board.overall.findIndex((p) => p.key === playerKey(name)) + 1;
}
