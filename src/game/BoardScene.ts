import { Scene } from '../app/Scene';
import type { BackdropMode } from './Backdrop';
import { subscribeBoard, type Board, type BoardStatus } from '../app/leaderboardApi';
import { button, h } from '../ui/dom';
import { icons } from '../ui/icons';
import { boardTable, savedNickname, statusChip } from '../ui/leaderboard';

type Tab = 'overall' | 'level1' | 'level2';
const TABS: [Tab, string][] = [
  ['overall', 'Overall'],
  ['level1', 'Assemble the Piconet'],
  ['level2', 'Stack Builder'],
];

/** Shared, live leaderboard for everyone who opens BlueHop. */
export class BoardScene extends Scene {
  override readonly backdrop: BackdropMode = 'dim';

  private board: Board | null = null;
  private status: BoardStatus = 'connecting';
  private tab: Tab = 'overall';
  private unsubscribe: (() => void) | null = null;
  private body!: HTMLElement;
  private statusEl!: HTMLElement;
  private tabsEl!: HTMLElement;

  protected enter(): void {
    this.dom.classList.add('screen--blocking');
    const back = button('Back', { icon: icons.back, className: 'btn--ghost btn--small', onClick: () => this.ctx.back() });
    back.dataset.autofocus = '';
    this.statusEl = h('div', { class: 'lbd-statusbar', 'aria-live': 'polite' });
    this.tabsEl = h('div', { class: 'lbd-tabs', role: 'tablist' });
    this.body = h('div', { class: 'lbd-body' });
    this.dom.append(
      h(
        'div',
        { class: 'wrap' },
        h('div', { class: 'screen-head' }, back, h('h2', {}, 'Leaderboard')),
        h(
          'section',
          { class: 'panel lbd-card' },
          this.statusEl,
          this.tabsEl,
          this.body,
          h('p', { class: 'dim lbd-sub' }, 'Best score per level counts · Overall = best Level 1 + best Level 2 · finish a level to submit your score.'),
        ),
      ),
    );
    this.renderTabs();
    this.render();
    this.unsubscribe = subscribeBoard(
      (b) => {
        this.board = b;
        this.render();
      },
      (s) => {
        this.status = s;
        this.render();
      },
    );
  }

  override destroy(): void {
    this.unsubscribe?.();
    super.destroy();
  }

  private renderTabs(): void {
    this.tabsEl.replaceChildren(
      ...TABS.map(([id, label]) => {
        const b = h('button', { type: 'button', role: 'tab', class: `lbd-tab${id === this.tab ? ' lbd-tab--on' : ''}`, 'aria-selected': String(id === this.tab) }, label);
        b.addEventListener('click', () => {
          this.tab = id;
          this.ctx.audio.click();
          this.renderTabs();
          this.render();
        });
        return b;
      }),
    );
  }

  private render(): void {
    const players = this.board ? ` · ${this.board.players} player${this.board.players === 1 ? '' : 's'}` : '';
    this.statusEl.replaceChildren(statusChip(this.status), h('span', { class: 'dim' }, players));
    if (!this.board) {
      this.body.replaceChildren(
        h('p', { class: 'dim lbd-empty' }, this.status === 'disabled' ? 'This build has no leaderboard server configured.' : 'Loading scores…'),
      );
      return;
    }
    this.body.replaceChildren(boardTable(this.board, this.tab, savedNickname().toLowerCase()));
  }
}
