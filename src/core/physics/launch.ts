// 発進台での前後の動き（docs/design.md 8 章）
import type { LaunchMethod } from '../design/types';
import type { Tuning } from '../tuning';

export interface LaunchForces { external: number; rolling: number; accel: number }

/**
 * speed は前向きの速さ、aeroForward は空気力と推力の前向き成分、lift は上向き成分。
 * カタパルトは加速度を直接決め、必要な力を external に返す。
 */
export function launchForces(
  method: LaunchMethod, speed: number, mass: number, partsMass: number,
  aeroForward: number, lift: number, rollingFactor: number, tuning: Tuning,
): LaunchForces {
  const L = tuning.launch;
  if (method === 'catapult') {
    const accel = speed < L.catapult.maxSpeed ? L.catapult.accel : 0;
    return { external: mass * accel - aeroForward, rolling: 0, accel };
  }
  const p = method === 'run' ? L.run : L.push;
  const external = p.force * Math.max(0, 1 - speed / p.maxSpeed);
  const carried = (method === 'run' ? partsMass : mass) * tuning.env.g - lift;
  const rolling = rollingFactor * Math.max(0, carried);
  return { external, rolling, accel: (external + aeroForward - rolling) / mass };
}
