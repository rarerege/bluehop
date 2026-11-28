import { loadJSON, saveJSON } from '../app/storage';
import {
  leaderboardEnabled,
  submitScore,
  type Board,
  type BoardStatus,
  type LevelRow,
  type OverallRow,
} from '../app/leaderboardApi';
import type { Synth } from '../audio/Synth';
import { button, h } from './dom';

/** Shared-leaderboard UI pieces: nickname + submit form, tables, status line. */

const NICK_KEY = 'nickname';
export const NICK_MAX = 16;

export function savedNickname(): string {
  const n = loadJSON<unknown>(NICK_KEY, '');
  return typeof n === 'string' ? n : '';
}

function rememberNickname(n: string): void {
  saveJSON(NICK_KEY, n);
}

export function statusText(s: BoardStatus): string {
  switch (s) {
    case 'disabled':
      return 'Shared leaderboard not connected';
    case 'connecting':
      return 'Connecting…';
    case 'waking':
      return 'Waking up the leaderboard server (free hosting — up to a minute)…';
    case 'live':
      return '● Live';
    case 'offline':
      return 'Leaderboard offline — retrying';
  }
}

export function statusChip(s: BoardStatus): HTMLElement {
  return h('span', { class: `lbd-status lbd-status--${s}` }, statusText(s));
}

/** "Submit your score" box for the end cards. */
export function submitScoreForm(opts: {
  level: 1 | 2;
  score: number;
  stars: number;
  audio: Synth;
  onView: () => void;
}): HTMLElement {
  const wrap = h('section', { class: 'end__board' }, h('h3', {}, 'Shared leaderboard'));
  if (!leaderboardEnabled) {
    wrap.append(h('p', { class: 'dim' }, 'The shared leaderboard is not connected on this build.'));
    return wrap;
  }
  const input = h('input', { type: 'text', maxlength: NICK_MAX, placeholder: 'Your nickname', 'aria-label': 'Nickname', class: 'nick', autocomplete: 'nickname' });
  input.value = savedNickname();
  const submit = button(`Submit ${opts.score} pts`, { className: 'btn--small btn--primary' });
  submit.type = 'submit';
  const status = h('p', { class: 'lbd-msg dim', 'aria-live': 'polite' });
  const form = h('form', { class: 'nick-form' }, input, submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) {
      status.textContent = 'Type a nickname first.';
      input.focus();
      return;
    }
    submit.disabled = true;
    input.disabled = true;
    status.textContent = 'Sending…';
    try {
      const r = await submitScore({ name, level: opts.level, score: opts.score, stars: opts.stars }, () => {
        status.textContent = 'Waking up the leaderboard server (free hosting — up to a minute)…';
      });
      rememberNickname(name);
      opts.audio.confirm();
      form.remove();
      status.classList.remove('dim');
      status.replaceChildren(h('b', {}, `Saved! ${name} is #${r.rank} overall`), ` of ${r.board.players} player${r.board.players === 1 ? '' : 's'}.`);
      wrap.append(h('div', { class: 'sb-actions' }, button('View leaderboard', { className: 'btn--small', onClick: () => opts.onView() })));
    } catch (err) {
      submit.disabled = false;
      input.disabled = false;
      status.textContent = `Couldn't submit: ${(err as Error).message}`;
      opts.audio.back();
    }
  });
  wrap.append(h('p', { class: 'dim lbd-sub' }, 'Your best score per level counts. Everyone who opens BlueHop sees this board.'), form, status);
  return wrap;
}

type Tab = 'overall' | 'level1' | 'level2';

/** A ranked table for one tab. `me` (lower-case nickname) is highlighted. */
export function boardTable(board: Board, tab: Tab, me: string, limit = 50): HTMLElement {
  const rows = (tab === 'overall' ? board.overall : tab === 'level1' ? board.level1 : board.level2).slice(0, limit);
  if (rows.length === 0) return h('p', { class: 'dim lbd-empty' }, 'No scores yet — be the first!');
  return h(
    'ol',
    { class: 'lbd-list' },
    ...rows.map((r) => {
      const mine = r.key === me;
      const detail =
        tab === 'overall'
          ? `L1 ${(r as OverallRow).l1 ?? '—'} · L2 ${(r as OverallRow).l2 ?? '—'}`
          : `${'★'.repeat((r as LevelRow).stars)}`;
      return h(
        'li',
        { class: `${r.rank <= 3 ? `lbd-top lbd-top--${r.rank}` : ''}${mine ? ' lbd-me' : ''}` },
        h('span', { class: 'lbd-rank mono' }, `#${r.rank}`),
        h('span', { class: 'lbd-name' }, r.name),
        h('span', { class: 'lbd-detail mono dim' }, detail),
        h('span', { class: 'lbd-score mono' }, String(r.score)),
      );
    }),
  );
}
