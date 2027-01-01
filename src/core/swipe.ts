// スワイプの大きさの決まり。人の操作（app/input.ts）とサンプル飛行の自動操縦が、同じ値を使う。
import { clamp } from './math';

/** 指がこれだけ動いたら操縦とみなす px */
export const DRAG_START = 12;
/** 操作が最大になる、開始点からの距離 px */
export const DRAG_FULL = 90;

// マウスの操縦（docs/design.md 16.1）。画面の中央からのずれで操作を決める。
/** 操作が 0 になる、中央の円の半径 px */
export const MOUSE_DEAD = 16;
/** 操作が最大になる、中央からの距離。画面の短い辺に対する割合と、その範囲 px */
export const MOUSE_FULL = { share: 0.3, min: 90, max: 200 };
/** 円の外でこれだけ動いたら、マウスを使い始めたとみなす px */
export const MOUSE_WAKE = 4;

export const mouseFull = (width: number, height: number): number =>
  clamp(MOUSE_FULL.share * Math.min(width, height), MOUSE_FULL.min, MOUSE_FULL.max);

/** 中央からのずれ（画面の座標。下が正）を、操作の量 −1〜1（右と上が正）にする。円の縁で 0 から連続して増える */
export const mouseSteer = (dx: number, dy: number, full: number): { x: number; y: number } => {
  const d = Math.hypot(dx, dy);
  if (d <= MOUSE_DEAD) return { x: 0, y: 0 };
  const gain = (d - MOUSE_DEAD) / (d * (full - MOUSE_DEAD));
  return { x: clamp(dx * gain, -1, 1) + 0, y: clamp(-dy * gain, -1, 1) + 0 };
};
