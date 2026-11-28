import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { MAX_SCORE, overallRank, rankBoard, sanitizeName, validateSubmission } from '../../server/rules.js';
import { MemoryStore } from '../../server/store.js';
import { createApp } from '../../server/app.js';
import { scoreLevel1 } from '../game/level1/scoring';
import { MESSAGES, QUIZ, scoreStack } from '../game/stack/model';

describe('leaderboard rules', () => {
  it('max scores match the games’ own perfect scores', () => {
    expect(MAX_SCORE[1]).toBe(scoreLevel1({ maxActive: 7, parkedCorrectly: true, scatternet: true, timeTo7S: 0 }).total);
    expect(MAX_SCORE[2]).toBe(scoreStack({ buildMistakes: 0, sortCorrect: MESSAGES.length, quizCorrect: QUIZ.length }).score);
  });

  it('cleans nicknames', () => {
    expect(sanitizeName('  Ada\u0007  Lovelace the Great  ')).toBe('Ada Lovelace the');
    expect(sanitizeName('<b>hi</b>')).toBe('bhi/b');
    expect(sanitizeName(String.fromCharCode(0x202e) + 'evil')).toBe('evil');
    expect(sanitizeName(42)).toBe('');
  });

  it('rejects bad submissions', () => {
    expect(validateSubmission({ name: '', level: 1, score: 10, stars: 1 }).ok).toBe(false);
    expect(validateSubmission({ name: 'a', level: 3, score: 10, stars: 1 }).ok).toBe(false);
    expect(validateSubmission({ name: 'a', level: 1, score: 1351, stars: 3 }).ok).toBe(false);
    expect(validateSubmission({ name: 'a', level: 2, score: 1201, stars: 3 }).ok).toBe(false);
    expect(validateSubmission({ name: 'a', level: 2, score: 10.5, stars: 3 }).ok).toBe(false);
    expect(validateSubmission({ name: 'a', level: 2, score: 100, stars: 0 }).ok).toBe(false);
    expect(validateSubmission({ name: ' Bo ', level: 2, score: 1200, stars: 3 })).toEqual({ ok: true, value: { name: 'Bo', level: 2, score: 1200, stars: 3 } });
  });

  it('ranks overall by best L1 + best L2, case-insensitive players, earlier wins ties', () => {
    const t = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
    const rows = [
      { name: 'Ada', level: 1, score: 1000, stars: 2, created_at: t(1) },
      { name: 'ada', level: 2, score: 900, stars: 3, created_at: t(2) },
      { name: 'Bo', level: 1, score: 1300, stars: 3, created_at: t(3) },
      { name: 'Cy', level: 2, score: 1300 - 100, stars: 3, created_at: t(4) },
      { name: 'Di', level: 2, score: 1200, stars: 3, created_at: t(5) },
    ];
    const b = rankBoard(rows);
    expect(b.players).toBe(4);
    expect(b.overall.map((p) => [p.rank, p.name, p.score])).toEqual([
      [1, 'ada', 1900],
      [2, 'Bo', 1300],
      [3, 'Cy', 1200],
      [4, 'Di', 1200],
    ]);
    expect(b.level1.map((p) => p.name)).toEqual(['Bo', 'ada']);
    expect(b.level2[0]!.name).toBe('Cy');
    expect(overallRank(rows, 'BO')).toBe(2);
  });
});

describe('leaderboard API (in-memory store)', () => {
  let base = '';
  let close: () => Promise<void>;

  beforeAll(async () => {
    const { server } = createApp({ store: new MemoryStore(), allowedOrigins: ['https://rarerege.github.io'], rateLimit: { max: 5, windowMs: 60_000 } });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => new Promise((r) => server.close(() => r()));
  });
  afterAll(() => close());

  const post = (body: unknown) =>
    fetch(`${base}/api/scores`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://rarerege.github.io' }, body: JSON.stringify(body) });

  it('health check and empty board', async () => {
    expect(await (await fetch(`${base}/api/health`)).json()).toEqual({ ok: true });
    const b = await (await fetch(`${base}/api/leaderboard`)).json();
    expect(b.overall).toEqual([]);
  });

  it('accepts a score, keeps only the best per level, returns the rank', async () => {
    let r = await post({ name: 'Ada', level: 1, score: 800, stars: 2 });
    expect(r.status).toBe(201);
    expect(r.headers.get('access-control-allow-origin')).toBe('https://rarerege.github.io');
    r = await post({ name: 'ada', level: 1, score: 500, stars: 1 }); // lower: ignored for ranking
    r = await post({ name: 'Bo', level: 2, score: 1200, stars: 3 });
    const body = await r.json();
    expect(body.rank).toBe(1);
    expect(body.board.overall.map((p: { name: string; score: number }) => [p.name, p.score])).toEqual([
      ['Bo', 1200],
      ['Ada', 800], // the lower "ada" score doesn't count, so the best entry's spelling stays
    ]);
  });

  it('rejects invalid scores with 400 and unknown origins get no CORS header', async () => {
    const r = await fetch(`${base}/api/scores`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify({ name: 'x', level: 1, score: 99999, stars: 3 }) });
    expect(r.status).toBe(400);
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('rate-limits a flood of submissions', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await post({ name: `p${i}`, level: 1, score: 10, stars: 1 })).status);
    expect(codes).toContain(429);
  });
});
