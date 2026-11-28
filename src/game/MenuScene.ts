import { Scene } from '../app/Scene';
import { subscribeBoard, type Board, type BoardStatus } from '../app/leaderboardApi';
import { button, h, html } from '../ui/dom';
import { icons, logoSvg } from '../ui/icons';
import { boardTable, savedNickname, statusChip } from '../ui/leaderboard';

/**
 * Main menu. All controls are DOM (crisp text, accessible, touch-friendly);
 * the animated hop trail behind it is the shared Backdrop in 'full' mode.
 * A live top-5 of the shared leaderboard sits under the buttons, so the board
 * is visible to anyone the moment they open BlueHop.
 */
export class MenuScene extends Scene {
  private unsubscribe: (() => void) | null = null;

  protected enter(): void {
    const { ctx } = this;
    const go = (path: string) => () => {
      ctx.audio.click();
      ctx.navigate(path);
    };

    const play = button('Play', { icon: icons.play, className: 'btn--primary', onClick: go('/level/1') });
    play.dataset.autofocus = '';

    const buttons = [
      play,
      button('Level Select', { icon: icons.grid, onClick: go('/levels') }),
      button('Leaderboard', { icon: icons.trophy, className: 'btn--magenta', onClick: go('/board') }),
      button('Trophies', { icon: icons.trophy, onClick: go('/leaderboard') }),
      button('Settings', {
        icon: icons.gear,
        className: 'btn--ghost',
        onClick: () => {
          ctx.audio.click();
          ctx.openSettings();
        },
      }),
      button('Scan to play', {
        icon: icons.qr,
        className: 'btn--ghost',
        onClick: () => {
          ctx.audio.click();
          ctx.openQr();
        },
      }),
    ];
    for (const b of buttons) b.addEventListener('pointerenter', () => ctx.audio.hover());

    // Live top 5
    const status = h('span', {});
    const list = h('div', { class: 'menu__board-list' });
    // A div acting as a link (a <button> may not contain the ranked list).
    const mini = h(
      'div',
      { class: 'menu__board panel', role: 'link', tabindex: 0, 'aria-label': 'Open the leaderboard' },
      h('div', { class: 'menu__board-head' }, h('b', {}, 'Live leaderboard'), status),
      list,
    );
    mini.addEventListener('click', go('/board'));
    mini.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        go('/board')();
      }
    });
    let board: Board | null = null;
    let st: BoardStatus = 'connecting';
    const render = () => {
      status.replaceChildren(statusChip(st));
      list.replaceChildren(board ? boardTable(board, 'overall', savedNickname().toLowerCase(), 5) : h('p', { class: 'dim lbd-empty' }, st === 'disabled' ? 'Not connected on this build.' : 'Loading…'));
    };
    render();
    this.unsubscribe = subscribeBoard(
      (b) => {
        board = b;
        render();
      },
      (s) => {
        st = s;
        render();
      },
    );

    this.dom.classList.add('screen--blocking');
    this.dom.append(
      h(
        'main',
        { class: 'menu' },
        h(
          'header',
          { class: 'menu__title' },
          html(logoSvg),
          h('h1', { class: 'neon-title' }, 'BLUEHOP'),
          h('p', { class: 'menu__tagline' }, 'Command the Piconet'),
        ),
        h('nav', { class: 'menu__buttons panel', 'aria-label': 'Main menu' }, ...buttons),
        mini,
        h('footer', { class: 'menu__foot' }, 'IEEE 802.15.1 · Bluetooth Basic Rate · 79 ch × 1 MHz · 1600 hops/s'),
      ),
    );
  }

  override destroy(): void {
    this.unsubscribe?.();
    super.destroy();
  }
}
