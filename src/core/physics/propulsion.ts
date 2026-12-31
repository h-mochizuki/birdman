// 漕ぎ、伝達、プロペラ（docs/design.md 10.1、10.2）
import { clamp } from '../math';
import type { CraftModel, DriveInfo } from '../design/build';
import type { Tuning } from '../tuning';

export interface PedalState {
  /** 最後のタップからの時間。まだ漕いでいなければ Infinity */
  sinceTap: number;
  /** 最後のタップの間隔 */
  interval: number;
  /** リズムの乱れ 0〜1 */
  irregularity: number;
  /** 脚の目標の回転の速さ、ペダルとプロペラの回転の速さ rad/s */
  target: number;
  pedal: number;
  prop: number;
  /** 脚のトルク N·m、脚の出力 W、推力 N */
  legTorque: number;
  legPower: number;
  thrust: number;
}
export const initialPedal = (): PedalState => ({
  sinceTap: Infinity, interval: 0, irregularity: 0, target: 0, pedal: 0, prop: 0, legTorque: 0, legPower: 0, thrust: 0,
});

const onTap = (s: PedalState, t: Tuning): PedalState => {
  if (s.sinceTap > t.pedal.restartAfter) return { ...s, sinceTap: 0, interval: 0 };
  const now = s.sinceTap;
  if (s.interval === 0) return { ...s, sinceTap: 0, interval: now };
  const change = Math.min(1, Math.abs(now - s.interval) / Math.max(1e-6, (now + s.interval) / 2));
  return {
    ...s, sinceTap: 0, interval: now,
    irregularity: clamp(s.irregularity + t.pedal.rhythmGain * (change - s.irregularity), 0, 1),
  };
};

/** 軸の出力の一部 power = ηp·Ps から、推力を求める。V は軸方向の対気速度 */
export function propThrust(power: number, V: number, diameter: number, rho: number): number {
  if (power <= 0) return 0;
  const v = Math.max(0, V);
  const k = 2 * rho * (Math.PI / 4) * diameter * diameter;
  let lo = 0;
  let hi = Math.cbrt(power / k);
  for (let i = 0; i < 20; i++) {
    const vi = (lo + hi) / 2;
    if (k * vi * (v + vi) ** 2 > power) hi = vi; else lo = vi;
  }
  // 推力と速度の積が出力を超えない側に丸める
  return k * lo * (v + lo);
}

export function stepPedal(
  model: CraftModel, drive: DriveInfo | null, prev: PedalState, taps: number, canPush: boolean, airspeed: number, dt: number,
): PedalState {
  const t = model.tuning;
  let s: PedalState = { ...prev, sinceTap: prev.sinceTap + dt };
  if (model.hasPedal && canPush) for (let i = 0; i < taps; i++) s = onTap(s, t);

  let goal = 0;
  if (model.hasPedal && canPush && s.sinceTap < t.pedal.stopAfter) {
    const interval = Math.max(s.interval || t.pedal.firstInterval, s.sinceTap);
    goal = 2 * Math.PI * Math.min(t.pedal.maxHz, 1 / interval);
  }
  s.target += (goal - s.target) * (1 - Math.exp(-dt / t.pedal.lag));

  if (!drive) {
    // つながっていないので、脚は空回りし、プロペラは回らない
    return { ...s, pedal: s.target, prop: 0, legTorque: 0, legPower: 0, thrust: 0 };
  }
  const gear = drive.transmission.gearRatio;
  const { diameter: D, powerCoef, efficiency } = drive.prop;
  const J = t.prop.inertia;
  const kq = (powerCoef * t.env.rho * D ** 5) / (2 * Math.PI) ** 3; // Q = kq ω²
  const damp = J + dt * kq * s.prop;
  const G = t.pedal.torqueGain;
  const torque = canPush ? clamp(G * (s.target - s.prop / gear), 0, t.pedal.maxTorque) : 0;
  let prop: number;
  if (torque <= 0) prop = (J * s.prop) / damp;
  else if (torque >= t.pedal.maxTorque) prop = (J * s.prop + (dt * drive.efficiency * torque) / gear) / damp;
  else prop = (J * s.prop + (dt * drive.efficiency * G * s.target) / gear) / (damp + (dt * drive.efficiency * G) / (gear * gear));
  const pedal = prop / gear;
  const legTorque = canPush ? clamp(G * (s.target - pedal), 0, t.pedal.maxTorque) : 0;
  const shaft = kq * prop ** 3;
  return {
    ...s, prop, pedal, legTorque, legPower: legTorque * pedal,
    thrust: propThrust(efficiency * shaft, airspeed, D, t.env.rho),
  };
}
