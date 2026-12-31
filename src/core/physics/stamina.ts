// 体力（docs/design.md 10.3）
import { clamp } from '../math';
import type { Tuning } from '../tuning';

export interface StaminaState { value: number; lowest: number; exhausted: boolean }
export interface StaminaInput {
  legPower: number;
  irregularity: number;
  /** 舵で実現している意図の大きさ、体重移動で実現している意図の大きさ 0〜1 */
  controlEffort: number;
  shiftEffort: number;
  /** 何かを操作しているか（回復しない条件） */
  steering: boolean;
  /** 肩の負荷 / 限界（左右の大きい方） */
  armLoad: number;
  /** この刻みで始めた羽ばたきの回数 */
  flaps: number;
  sinceTap: number;
}
export const initialStamina = (): StaminaState => ({ value: 100, lowest: 100, exhausted: false });

export function stepStamina(s: StaminaState, i: StaminaInput, tuning: Tuning, dt: number): StaminaState {
  const c = tuning.stamina;
  const use =
    c.pedal * (i.legPower / c.pedalRefPower) ** c.pedalExponent * (1 + c.rhythm * i.irregularity)
    + c.control * i.controlEffort + c.shift * i.shiftEffort + c.armSupport * i.armLoad;
  let value = s.value - use * dt - c.flap * i.flaps;
  const resting = i.sinceTap > c.recoverDelay && !i.steering && i.armLoad < 0.01 && i.flaps === 0;
  if (resting && !s.exhausted) value = Math.max(value, Math.min(value + c.recover * dt, 100, s.lowest + c.recoverMax));
  value = clamp(value, 0, 100);
  return { value, lowest: Math.min(s.lowest, value), exhausted: s.exhausted || value <= 0 };
}
