// 飛行中とリプレイで共通の、距離、体力、知らせの表示。
import { type TurnCrossing, crossingText, homeDirection } from '../core/course';
import type { BreakEvent } from '../core/design/build';
import { breakName } from '../core/design/names';
import type { Design } from '../core/design/types';
import type { Quat, Vec3 } from '../core/math';
import { el, meters } from './dom';

/** 壊れたことと、折り返しの線を越えたことを知らせる時間（秒） */
const BREAK_NOTE = 3;
const TURN_NOTE = 4;

export interface FlightInfoValues {
  position: Vec3; q: Quat;
  time: number; distance: number; stamina: number; exhausted: boolean; struggling: boolean; broken: readonly BreakEvent[];
  lastCrossing: TurnCrossing | null;
}
const DIRECTIONS: Record<number, string> = { 0: '前', 45: '右前', 90: '右', 135: '右後ろ', 180: '後ろ', [-135]: '左後ろ', [-90]: '左', [-45]: '左前' };
const statusText = (design: Design, s: FlightInfoValues): string => {
  const last = s.broken.at(-1);
  const fresh = last && s.time - last.time < BREAK_NOTE ? s.broken.filter((b) => b.time === last.time) : [];
  if (fresh.length > 0) return `${fresh.slice(0, 2).map((b) => breakName(design, b)).join('、')}${fresh.length > 2 ? 'など' : ''}が壊れた！`;
  return s.exhausted ? '体力が尽きた！' : s.struggling ? '体重移動で立て直し中' : '';
};

export const flightInfo = (design: Design): { elements: HTMLElement[]; update(s: FlightInfoValues): void } => {
  const distance = el('b', { testid: 'hud-distance' });
  const stamina = el('b', { testid: 'hud-stamina' });
  const bar = el('i', {});
  const barBox = el('div', { class: 'bar' }, bar);
  const turn = el('p', { class: 'note', role: 'status', testid: 'hud-turn' });
  // 計器の代わりにならないよう、向きは 8 方向だけで示す
  const arrow = el('i', { 'aria-hidden': 'true' }, '↑');
  const where = el('span', {});
  const home = el('p', { class: 'note home', testid: 'hud-home' }, arrow, where);
  home.hidden = true;
  const note = el('p', { class: 'note', role: 'status' });
  const setText = (node: HTMLElement, text: string): void => { if (node.textContent !== text) node.textContent = text; };
  return {
    elements: [
      el('div', { class: 'hud left' }, el('span', {}, '距離'), distance),
      el('div', { class: 'hud right' }, el('span', {}, '体力'), stamina, barBox),
      el('div', { class: 'notes' }, turn, home, note),
    ],
    update: (s) => {
      setText(distance, meters(s.distance));
      setText(stamina, `${Math.ceil(s.stamina)}`);
      bar.style.width = `${s.stamina}%`;
      barBox.classList.toggle('low', s.stamina < 25);
      const c = s.lastCrossing;
      setText(turn, c && s.time - c.time < TURN_NOTE ? crossingText(c) : '');
      turn.classList.toggle('good', c?.passed === true);
      home.hidden = c?.passed !== true;
      if (c?.passed) {
        const d = homeDirection(s.position, s.q);
        arrow.style.transform = `rotate(${d}deg)`;
        setText(where, `戻るほど伸びる。発進地点は${DIRECTIONS[d]!}`);
      }
      setText(note, statusText(design, s));
    },
  };
};
