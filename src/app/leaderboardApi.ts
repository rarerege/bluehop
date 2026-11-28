/**
 * Client for the shared leaderboard API (Render web service, see server/).
 *
 * Render's free tier puts the service to sleep after 15 idle minutes; the
 * first request then takes up to about a minute. Every call here therefore
 * uses a long timeout and reports a "waking" state after a few seconds so the
 * UI can explain the delay instead of looking broken.
 */

export const LEADERBOARD_URL = (import.meta.env.VITE_LEADERBOARD_URL ?? '').trim().replace(/\/+$/, '');
export const leaderboardEnabled = LEADERBOARD_URL.length > 0;

export interface OverallRow {
  rank: number;
  key: string;
  name: string;
  score: number;
  l1: number | null;
  l2: number | null;
  stars: number;
}
export interface LevelRow {
  rank: number;
  key: string;
  name: string;
  score: number;
  stars: number;
}
export interface Board {
  overall: OverallRow[];
  level1: LevelRow[];
  level2: LevelRow[];
  players: number;
  updatedAt: string;
}

export type BoardStatus = 'disabled' | 'connecting' | 'waking' | 'live' | 'offline';

const TIMEOUT_MS = 80_000;
const SLOW_MS = 3_500;

async function request<T>(path: string, init: RequestInit = {}, onSlow?: () => void): Promise<T> {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const slow = onSlow ? setTimeout(onSlow, SLOW_MS) : undefined;
  try {
    const res = await fetch(LEADERBOARD_URL + path, { ...init, signal: ctrl.signal });
    const body = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    return body;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw new Error('The leaderboard server did not answer in time.');
    throw err;
  } finally {
    clearTimeout(timeout);
    clearTimeout(slow);
  }
}

export function fetchBoard(onSlow?: () => void): Promise<Board> {
  return request<Board>('/api/leaderboard', {}, onSlow);
}

export interface Submission {
  name: string;
  level: 1 | 2;
  score: number;
  stars: number;
}

export function submitScore(s: Submission, onSlow?: () => void): Promise<{ ok: true; rank: number; board: Board }> {
  return request('/api/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) }, onSlow);
}

/** Fire-and-forget ping at startup so a sleeping free-tier server starts waking early. */
export function warmUp(): void {
  if (!leaderboardEnabled) return;
  fetch(`${LEADERBOARD_URL}/api/health`).catch(() => {});
}

/**
 * Live leaderboard: initial fetch, then a Server-Sent Events stream for
 * instant updates, plus a slow safety poll. Returns an unsubscribe function.
 */
export function subscribeBoard(onBoard: (b: Board) => void, onStatus: (s: BoardStatus) => void): () => void {
  if (!leaderboardEnabled) {
    onStatus('disabled');
    return () => {};
  }
  let closed = false;
  let es: EventSource | null = null;
  const live = (b: Board) => {
    if (closed) return;
    onBoard(b);
    onStatus('live');
  };
  const fail = () => {
    if (!closed) onStatus('offline');
  };

  onStatus('connecting');
  fetchBoard(() => !closed && onStatus('waking'))
    .then(live)
    .catch(fail);

  if (typeof EventSource !== 'undefined') {
    es = new EventSource(`${LEADERBOARD_URL}/api/stream`);
    es.addEventListener('board', (ev) => {
      try {
        live(JSON.parse((ev as MessageEvent<string>).data) as Board);
      } catch {
        /* ignore malformed event */
      }
    });
    // EventSource reconnects by itself; only report a permanent close.
    es.onerror = () => {
      if (es?.readyState === EventSource.CLOSED) fail();
    };
  }

  const poll = setInterval(() => {
    fetchBoard().then(live).catch(fail);
  }, 30_000);

  return () => {
    closed = true;
    es?.close();
    clearInterval(poll);
  };
}
