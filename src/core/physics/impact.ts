// 着水の衝撃と怪我（docs/design.md 11.4）。リタイアにはしない。
import { type Quat, type Vec3, addScaled, cross, dot, length, normalize, rotateInv, sub, vec } from '../math';
import { BODY_LOAD_PARTS, type BodyLoad, axialLoads, bodyLoad, jointPosition } from './loads';
import type { PosedCraft } from './pose';

export type Injury = 'none' | 'light' | 'heavy';
export interface Impact { worst: BodyLoad; injury: Injury }

export const injuryOf = (ratio: number, heavy: number): Injury => (ratio <= 1 ? 'none' : ratio <= heavy ? 'light' : 'heavy');

/** velocity は重心の速度、cgPosition は重心の位置（どちらも世界座標） */
export function waterImpact(
  craft: PosedCraft, q: Quat, cgPosition: Vec3, velocity: Vec3, postureBlend: number, shift: { x: number; z: number }, floatCushion: boolean,
): Impact {
  const { tuning: t, design } = craft.model;
  const I = t.impact;
  const height = (p: Vec3): number => cgPosition.y + dot(sub(p, craft.mass.cg), rotateInv(q, vec(0, 1, 0)));
  const v2 = velocity.y ** 2 + (I.horizontal * Math.hypot(velocity.x, velocity.z)) ** 2;
  const direction = normalize(rotateInv(q, velocity));

  const torso = craft.masses.find((m) => m.segment === 'torso' && m.partId === null)!;
  const hip = vec(shift.x, 0, shift.z);
  const along = Math.abs(dot(normalize(sub(torso.pos, hip)), direction));
  let volume = 0;
  if (floatCushion) {
    const reach = Math.min(...craft.bodyContacts.map((c) => height(c.pos))) + I.floatReach;
    for (const c of craft.contacts) {
      const p = c.partId === null ? undefined : design.parts.find((x) => x.id === c.partId);
      if (p?.type === 'float' && height(c.pos) <= reach) volume += (Math.PI * p.diameter ** 2 * p.length) / 4;
    }
  }
  const d = I.distance + I.bodyAligned * along + I.float * Math.min(1, volume / I.floatVolume);
  const f = v2 / (2 * d);
  const joint = (segment: 'armL' | 'armR' | 'legL' | 'legR'): number => {
    const pivot = jointPosition(craft, segment, postureBlend, shift);
    let m = vec();
    for (const e of craft.masses) if (e.segment === segment && e.partId !== null) m = addScaled(m, cross(sub(e.pos, pivot), direction), e.mass * f);
    return length(m);
  };
  const values = { ...axialLoads(f, t), shoulderL: joint('armL'), shoulderR: joint('armR'), hipL: joint('legL'), hipR: joint('legR') };
  const worst = BODY_LOAD_PARTS.map((p) => bodyLoad(p, values[p], t)).reduce((a, b) => (b.ratio > a.ratio ? b : a));
  return { worst, injury: injuryOf(worst.ratio, I.heavy) };
}
