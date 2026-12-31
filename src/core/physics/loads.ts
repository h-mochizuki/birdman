// 人体の負荷（docs/design.md 11.1）。1 回目の実装では、体力の計算に使う肩の負荷だけを求める。
import { type Vec3, add, addScaled, cross, length, lerpVec, smoothstep, sub, vec } from '../math';
import type { AeroResult } from './aero';
import type { PosedCraft } from './pose';
import { shoulderPosition } from './pilot';

/** 腕に付いたパーツが、左右の肩にかけるモーメント N·m。felt は重力を除いた加速度（機体座標） */
export function shoulderLoads(craft: PosedCraft, aero: AeroResult, felt: Vec3, postureBlend: number): { left: number; right: number } {
  const one = (left: boolean): number => {
    const segment = left ? 'armL' : 'armR';
    const pivot = lerpVec(shoulderPosition('run', left), shoulderPosition(craft.model.posture, left), smoothstep(postureBlend));
    let m = vec();
    craft.sections.forEach((s, i) => {
      if (s.segment !== segment) return;
      const f = aero.sections[i]!;
      m = add(m, add(cross(sub(s.pos, pivot), f.force), f.moment));
    });
    craft.drags.forEach((d, i) => {
      if (d.segment === segment && d.partId !== null) m = add(m, cross(sub(d.pos, pivot), aero.drags[i]!.force));
    });
    for (const e of craft.masses) {
      if (e.segment === segment && e.partId !== null) m = addScaled(m, cross(sub(e.pos, pivot), felt), -e.mass);
    }
    return length(m);
  };
  return { left: one(true), right: one(false) };
}
