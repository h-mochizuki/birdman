// 総重量、重心、慣性、付加質量（docs/design.md 6.1）
import { type Mat3, type Vec3, add, addScaled, cross, mat3Zero, scale, sub, vec } from '../math';
import type { Segment } from '../design/types';

export interface MassElement {
  partId: string | null;
  unit: 'whole' | 'left' | 'right' | 'front' | 'rear';
  segment: Segment | null;
  /** 翼の要素の、翼幅の位置 0〜1 */
  eta?: number;
  mass: number;
  pos: Vec3;
  /** 要素自身の重心まわりの慣性。null は質点 */
  inertia: Mat3 | null;
}
export interface MassProperties { mass: number; cg: Vec3; inertia: Mat3 }

export function massProperties(elements: readonly MassElement[]): MassProperties {
  let mass = 0;
  let sum = vec();
  for (const e of elements) {
    mass += e.mass;
    sum = addScaled(sum, e.pos, e.mass);
  }
  const cg = scale(sum, 1 / mass);
  const I = mat3Zero();
  for (const e of elements) {
    const r = sub(e.pos, cg);
    const m = e.mass;
    const xy = -m * r.x * r.y;
    const xz = -m * r.x * r.z;
    const yz = -m * r.y * r.z;
    I[0] += m * (r.y * r.y + r.z * r.z);
    I[4] += m * (r.x * r.x + r.z * r.z);
    I[8] += m * (r.x * r.x + r.y * r.y);
    I[1] += xy; I[3] += xy;
    I[2] += xz; I[6] += xz;
    I[5] += yz; I[7] += yz;
    if (e.inertia) for (let i = 0; i < 9; i++) I[i]! += e.inertia[i]!;
  }
  return { mass, cg, inertia: I };
}

/** 翼が動かす空気の分の、見かけの質量と慣性（対角成分） */
export function addedMass(
  sections: readonly { pos: Vec3; n: Vec3; chord: number; area: number }[], cg: Vec3, rho: number,
): { linear: Vec3; angular: Vec3 } {
  let linear = vec();
  let angular = vec();
  for (const s of sections) {
    const ms = rho * (Math.PI / 4) * s.chord * s.area;
    const m = cross(sub(s.pos, cg), s.n);
    linear = add(linear, vec(ms * s.n.x * s.n.x, ms * s.n.y * s.n.y, ms * s.n.z * s.n.z));
    angular = add(angular, vec(ms * m.x * m.x, ms * m.y * m.y, ms * m.z * m.z));
  }
  return { linear, angular };
}
