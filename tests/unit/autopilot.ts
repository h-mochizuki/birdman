import { clamp } from '../../src/core/math';
import type { SimState } from '../../src/core/physics/sim';
import { attitudeDeg } from '../../src/core/math';

/** 折り返して戻る自動操縦（docs/design.md 19 章）。side は旋回の向き（1 が右） */
export const turnPilot = (side: 1 | -1) => (s: SimState): { pitch: number; turn: number } => {
  if (s.phase !== 'flight') return { pitch: 0, turn: 0 };
  const { roll, yaw } = attitudeDeg(s.q);
  const airspeed = Math.hypot(s.airVelocity.x, s.airVelocity.y, s.airVelocity.z);
  const goal = s.turned ? 8 : 10;
  const pitch = clamp(0.1 * (goal - s.position.y) - 0.5 * s.velocity.y, -0.4, airspeed < 7 ? 0 : 0.4);
  let bank: number;
  if (!s.turned) bank = clamp(-(0.1 * s.position.x + 1.4 * s.velocity.x), -5, 5);
  else {
    // 発進地点の方向（+Z）から、機首が右へずれている角度
    const off = ((((yaw + 180) % 360) + 540) % 360) - 180;
    bank = Math.abs(off) <= 20 ? clamp(0.3 * off, -5, 5) : 6 * side;
  }
  return { pitch, turn: clamp(0.25 * (bank - roll) + 2 * s.omega.z, -1, 1) };
};
