// マウスの操縦の目印（docs/design.md 16.1）。中央の円と、カーソルの方向だけを示す。機体の状態は読まない。
import type { MouseState } from '../app/input';
import { el } from './dom';

/** 操作が最大のときの、方向の線の長さ px */
const NEEDLE = 24;

export interface MouseGuide { element: HTMLElement; update(mouse: MouseState): void }

export const mouseGuide = (): MouseGuide => {
  const needle = el('i', { class: 'mouse-needle', testid: 'mouse-needle' });
  const prompt = el('p', { class: 'mouse-prompt', testid: 'mouse-prompt' }, '円に合わせる');
  const element = el('div', { class: 'mouse-guide', testid: 'mouse-guide' }, el('i', { class: 'mouse-ring', testid: 'mouse-ring' }), needle, prompt);
  element.hidden = true;
  let shown = '';
  return {
    element,
    update: ({ phase, x, y, angle }) => {
      const length = phase === 'waiting' || phase === 'active' ? Math.round(NEEDLE * Math.min(1, Math.hypot(x, y))) : 0;
      const turn = length > 0 ? Math.round(angle) : 0;
      const next = `${phase} ${length} ${turn}`;
      if (next === shown) return;
      shown = next;
      element.hidden = phase === 'off';
      element.dataset.phase = phase;
      prompt.hidden = phase !== 'waiting';
      needle.hidden = length === 0;
      needle.style.width = `${length}px`;
      needle.style.transform = `rotate(${turn}deg)`;
    },
  };
};
