// 操縦の内容の表示（docs/design.md 18.1）。サンプル飛行とリプレイで使う。
import { buildCraft } from '../core/design/build';
import type { Design } from '../core/design/types';
import { type OperationAt, TAP_HISTORY, type TapKind, operationView } from '../core/operation';
import { el } from './dom';

/** 円の中心から、操作が最大のときの丸までの距離 px */
const REACH = 21;
const MARKS = 12;
export interface OperationShown { finger: { x: number; y: number } | null; text: string; tapCount: number; tapAges: number[] }
export interface OperationPanel {
  element: HTMLElement;
  /** null は、操縦の記録がないこと */
  update(op: OperationAt | null): void;
  shown(): OperationShown | null;
}

export const operationPanel = (design: Design, invertPitch: boolean): OperationPanel => {
  const model = buildCraft(design);
  const kind: TapKind = model.hasPedal ? 'pedal' : model.canFlap ? 'flap' : 'none';
  const line = el('i', { class: 'swipe-line' });
  const dot = el('i', { class: 'swipe-finger', testid: 'operation-finger' });
  const pad = el('div', { class: 'swipe-pad', 'aria-hidden': 'true' }, el('i', { class: 'swipe-origin' }), line, dot);
  const text = el('p', { testid: 'operation-text' });
  const light = el('i', { class: 'tap-light' });
  const marks = Array.from({ length: MARKS }, () => el('i', { class: 'tap-mark' }));
  const taps = el('div', { class: 'taps', testid: 'operation-taps', 'aria-hidden': 'true' }, el('div', { class: 'tap-track' }, ...marks), light);
  const element = el('div', { class: 'operation', testid: 'operation' }, pad, el('div', { class: 'operation-side' }, text, taps));

  /** 値が変わったときだけ書き換える */
  const style = (node: HTMLElement, key: 'transform' | 'width' | 'left', value: string): void => { if (node.style[key] !== value) node.style[key] = value; };
  const hide = (node: HTMLElement, on: boolean): void => { if (node.hidden !== on) node.hidden = on; };
  let words = '';
  let now: OperationShown | null = null;
  return {
    element,
    shown: () => now,
    update: (op) => {
      hide(pad, op === null);
      hide(taps, op === null);
      const v = op && operationView(op, invertPitch, kind);
      const parts = v ? (v.words.length > 0 ? v.words : ['操作なし']) : ['操縦の記録なし'];
      const joined = parts.join('・');
      if (joined !== words) {
        words = joined;
        // 言葉の途中では折り返さない
        text.replaceChildren(...parts.map((w, i) => el('span', {}, i < parts.length - 1 ? `${w}・` : w)));
      }
      now = v && op ? { finger: v.finger, text: joined, tapCount: op.tapCount, tapAges: v.tapAges } : null;
      if (!v) return;
      hide(line, !v.finger);
      hide(dot, !v.finger);
      if (v.finger) {
        // 斜めにいっぱいまで動かしたときは、円の縁で止める
        const size = Math.hypot(v.finger.x, v.finger.y);
        const k = REACH / Math.max(1, size);
        const [x, y] = [v.finger.x * k, -v.finger.y * k];
        style(dot, 'transform', `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`);
        style(line, 'width', `${Math.hypot(x, y).toFixed(1)}px`);
        style(line, 'transform', `rotate(${Math.atan2(y, x).toFixed(3)}rad)`);
      }
      light.classList.toggle('on', v.tapping);
      marks.forEach((m, i) => {
        const age = v.tapAges[i];
        hide(m, age === undefined);
        if (age !== undefined) style(m, 'left', `${(100 * (1 - age / TAP_HISTORY)).toFixed(1)}%`);
      });
    },
  };
};
