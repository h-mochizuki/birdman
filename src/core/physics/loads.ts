// 人体の負荷と、翼のしなり（docs/design.md 11.1、11.3）。いまは、体力の計算に使う肩の負荷だけを求める。
import { type Vec3, add, addScaled, clamp, cross, dot, length, lerpVec, smoothstep, sub, vec } from '../math';
import type { AeroResult } from './aero';
import type { PosedCraft } from './pose';
import { shoulderPosition } from './pilot';

/** 両腕の平均。up は腕を上へ押すモーメント N·m、damping は腕を 1 rad/s で動かしたときに増える抵抗 N·m·s */
export interface ArmLoads { up: number; damping: number }
export const NO_ARM_LOADS: ArmLoads = { up: 0, damping: 0 };

/** 腕に付いたパーツが、左右の肩にかけるモーメント N·m。felt は重力を除いた加速度（機体座標） */
export function shoulderLoads(craft: PosedCraft, aero: AeroResult, felt: Vec3, postureBlend: number): { left: number; right: number; arms: ArmLoads } {
  const t = craft.model.tuning;
  const arms = { up: 0, damping: 0 };
  if (!craft.model.body.some((b) => b.armOut)) return { left: 0, right: 0, arms };
  const one = (left: boolean): number => {
    const segment = left ? 'armL' : 'armR';
    const pivot = lerpVec(shoulderPosition('run', left), shoulderPosition(craft.model.posture, left), smoothstep(postureBlend));
    let m = vec();
    craft.sections.forEach((s, i) => {
      if (s.segment !== segment) return;
      const f = aero.sections[i]!;
      const lever = sub(s.pos, pivot);
      m = add(m, add(cross(lever, f.force), f.moment));
      arms.damping += 0.25 * t.env.rho * length(f.wind) * t.aero.liftSlope * s.area * cross(lever, s.n).z ** 2;
    });
    craft.drags.forEach((d, i) => {
      if (d.segment === segment && d.partId !== null) m = add(m, cross(sub(d.pos, pivot), aero.drags[i]!.force));
    });
    for (const e of craft.masses) {
      if (e.segment === segment && e.partId !== null) m = addScaled(m, cross(sub(e.pos, pivot), felt), -e.mass);
    }
    arms.up += (left ? -0.5 : 0.5) * m.z;
    return length(m);
  };
  return { left: one(true), right: one(false), arms };
}

/** 翼端のたわみ m を dt 進める。空気力から翼の重さの分を引いた曲げモーメントで決まる */
export function stepFlex(craft: PosedCraft, aero: AeroResult, felt: Vec3, tips: readonly number[], dt: number): number[] {
  const { flexes, tuning } = craft.model;
  const moments = flexes.map(() => 0);
  craft.sections.forEach((s, i) => {
    if (s.flex < 0) return;
    const h = flexes[s.flex]!;
    moments[s.flex]! += (dot(aero.sections[i]!.force, s.n) - s.area * h.kgm2 * dot(felt, s.n)) * s.eta * h.length;
  });
  const k = 1 - Math.exp(-dt / tuning.flex.lag);
  return flexes.map((h, i) => {
    const goal = h.length * clamp(moments[i]! / h.stiffness, -tuning.flex.maxRatio, tuning.flex.maxRatio);
    const now = tips[i] ?? 0;
    return now + (goal - now) * k;
  });
}
