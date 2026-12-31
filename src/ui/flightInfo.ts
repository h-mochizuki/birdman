// 飛行中とリプレイで共通の、距離、体力、知らせの表示。
import { type TurnCrossing, crossingText } from '../core/course';
import type { BreakEvent } from '../core/design/build';
import { breakName } from '../core/design/names';
import type { Design } from '../core/design/types';
import { el, meters } from './dom';

/** 壊れたことと、折り返しの線を越えたことを知らせる時間（秒） */
const BREAK_NOTE = 3;
const TURN_NOTE = 4;

export interface FlightInfoValues {
  time: number; distance: number; stamina: number; exhausted: boolean; struggling: boolean; broken: readonly BreakEvent[];
  lastCrossing: TurnCrossing | null;
}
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
  const note = el('p', { class: 'note', role: 'status' });
  const setText = (node: HTMLElement, text: string): void => { if (node.textContent !== text) node.textContent = text; };
  return {
    elements: [
      el('div', { class: 'hud left' }, el('span', {}, '距離'), distance),
      el('div', { class: 'hud right' }, el('span', {}, '体力'), stamina, barBox),
      el('div', { class: 'notes' }, turn, note),
    ],
    update: (s) => {
      setText(distance, meters(s.distance));
      setText(stamina, `${Math.ceil(s.stamina)}`);
      bar.style.width = `${s.stamina}%`;
      barBox.classList.toggle('low', s.stamina < 25);
      const c = s.lastCrossing;
      setText(turn, c && s.time - c.time < TURN_NOTE ? crossingText(c) : '');
      turn.classList.toggle('good', c?.passed === true);
      setText(note, statusText(design, s));
    },
  };
};
