// 記録する距離と折り返し（docs/design.md 14 章）。発進地点は、発進台の先端の真下の水面（原点）で、コースの前方は −Z。
import { DEG, type Quat, type Vec3, clamp, rotate, vec } from './math';
import { TUNING } from './tuning';

/** 折り返しの線を、発進地点の側から越えた記録。x は目印からの横のずれ（右が正） */
export interface TurnCrossing { time: number; x: number; passed: boolean }
export interface CourseState { turned: boolean; lastCrossing: TurnCrossing | null }
/** 折り返しまでの距離と、通過とみなす左右の範囲 m */
export interface CourseRules { turnDistance: number; turnHalfWidth: number }

/** 設定画面で選べる、折り返しの距離 m */
export type TurnDistance = 500 | 1000 | 5000;
export const TURN_DISTANCES: readonly TurnDistance[] = [500, 1000, 5000];
export const isTurnDistance = (v: unknown): v is TurnDistance => (TURN_DISTANCES as readonly unknown[]).includes(v);
export const turnDistanceText = (d: number): string => (d >= 1000 ? `${d / 1000} km` : `${d} m`);
/** 選んだ距離で飛ぶときの rules の値。遠いときは、往復できるように飛行時間の上限を延ばす */
export const courseSettings = (d: TurnDistance): { turnDistance: number; maxFlightTime: number } =>
  ({ turnDistance: d, maxFlightTime: Math.max(TUNING.rules.maxFlightTime, 0.4 * d) });

/** 範囲の端ちょうどを、計算の丸めで外にしないための値 */
const EDGE = 1e-6;

/** 1 刻みの動き from → to で、折り返しの線を越えたかを調べる。通過した後は変わらない */
export function advanceCourse(state: CourseState, from: Vec3, to: Vec3, time: number, rules: CourseRules): CourseState {
  const [s0, s1] = [-from.z, -to.z];
  const D = rules.turnDistance;
  if (state.turned || !(s0 < D && s1 >= D)) return state;
  const x = from.x + ((to.x - from.x) * (D - s0)) / (s1 - s0);
  const passed = Math.abs(x) <= rules.turnHalfWidth + EDGE;
  return { turned: passed, lastCrossing: { time, x, passed } };
}
/** 通過前はコースに沿って進んだ距離（折り返しまで）、通過後は、片道に発進地点の方へ戻った分を足した距離 */
export const courseDistance = (position: Vec3, turned: boolean, rules: CourseRules): number => {
  const D = rules.turnDistance;
  const s = -position.z;
  return turned ? D + clamp(D - s, 0, D) : clamp(s, 0, D) + 0; // −0 を 0 にそろえる
};
/** 目印と、範囲の両端の位置（水面） */
export const turnGate = (rules: CourseRules): { center: Vec3; left: Vec3; right: Vec3 } => ({
  center: vec(0, 0, -rules.turnDistance),
  left: vec(-rules.turnHalfWidth, 0, -rules.turnDistance), right: vec(rules.turnHalfWidth, 0, -rules.turnDistance),
});
/** 線を越えたときの知らせ */
export const crossingText = (c: TurnCrossing): string => (c.passed ? '折り返し通過'
  : `範囲外（${c.x > 0 ? '右' : '左'}に ${Math.abs(c.x).toFixed(0)} m）線の手前へ戻って越え直す`);
/** 機首から見た発進地点の向きを、8 方向に丸めた角度（度）。0 が前、90 が右、180 が後ろ、−90 が左 */
export const homeDirection = (position: Vec3, q: Quat): number => {
  const nose = rotate(q, vec(0, 0, -1));
  const angle = Math.atan2(-position.x, position.z) - Math.atan2(nose.x, -nose.z);
  const step = Math.round(angle / DEG / 45) * 45;
  return ((((step + 135) % 360) + 360) % 360) - 135;
};
