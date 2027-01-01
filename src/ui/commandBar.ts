// 画面の下端の帯（docs/design.md 16.3）。飛行中を除く全画面で、画面全体に対するボタンを、同じ場所と並びに置く。
import { button, el } from './dom';

type Item = HTMLElement | null | false;
interface Commands {
  /** 省くと、その場所を空けておく */
  home?: () => void;
  back?: { testid: string; run: () => void };
  center?: Item[];
  /** 主な操作。右端に色を付けて置く */
  primary?: HTMLButtonElement;
  /** 幅が足りない画面で、帯のすぐ上の段に置くもの。広い画面では帯に入る */
  sub?: Item[];
}
export const commandBar = ({ home, back, center = [], primary, sub }: Commands): HTMLElement =>
  el('nav', { class: 'command-bar', testid: 'command-bar', 'aria-label': '画面の操作' },
    home ? button('ホーム', 'to-home', home, 'home') : el('span', { class: 'home-space' }),
    back && button('戻る', back.testid, back.run, 'back'),
    ...center,
    sub ? el('div', { class: 'command-sub', testid: 'command-sub' }, ...sub) : null,
    primary ?? null);
