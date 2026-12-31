// 検証を通る範囲で、寸法、位置、材質を乱数で決めた機体。種が同じなら、同じ機体になる。
import { AIRFOILS, LIMITS, MATERIALS } from '../../src/core/design/catalog';
import { SAMPLES } from '../../src/core/design/samples';
import type { AirfoilId, Design, MaterialId, Part, Vec3 } from '../../src/core/design/types';

/** 0 以上 1 未満の乱数（mulberry32） */
const generator = (seed: number) => {
  let a = seed >>> 0;
  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
type Range = readonly [number, number];
/** 数値の項目と、検証の範囲。種類ごとに、実際にある項目だけを使う */
const FIELDS: Record<string, Range> = {
  span: LIMITS.span, chord: LIMITS.chord, taper: LIMITS.taper, dihedralDeg: LIMITS.dihedralDeg, spar: LIMITS.spar,
  chordRatio: LIMITS.chordRatio, maxDeg: LIMITS.maxDeg, gearRatio: LIMITS.gearRatio, powerCoef: LIMITS.powerCoef,
  efficiency: LIMITS.efficiency,
};
export const rangeOf = (p: Part, key: string): Range | undefined => {
  if (key === 'diameter') {
    return p.type === 'frame' ? LIMITS.frameDiameter : p.type === 'wire' ? LIMITS.wireDiameter
      : p.type === 'propeller' ? LIMITS.propDiameter : LIMITS.floatDiameter;
  }
  return Object.hasOwn(FIELDS, key) ? FIELDS[key] : undefined;
};
const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;

/** 偶数番はサンプル機を大きく変えたもの、奇数番は翼の数と置き場所から決めたもの */
export function randomDesign(seed: number): Design {
  const r = generator(seed * 7919 + 1);
  const between = ([lo, hi]: Range): number => lo + (hi - lo) * r();
  const offset = (size: number): Vec3 => ({ x: between([-size, size]) * 0.2, y: between([-size, size]) * 0.5, z: between([-size, size]) });
  const base = structuredClone(seed % 2 === 0 ? pick(r, SAMPLES.slice(0, 3)) : pick(r, SAMPLES)) as Design;
  base.id = `random-${seed}`;
  base.pilot = { posture: pick(r, ['prone', 'sit', 'legsDown'] as const), mobility: r() };
  base.launchPitchDeg = between(LIMITS.launchPitchDeg) * r();
  if (seed % 2 === 1) {
    const count = 1 + Math.floor(r() * 3);
    for (let i = 0; i < count; i++) {
      base.parts.push({
        id: `extra-${i}`, name: '追加の翼', type: pick(r, ['wing', 'hTail', 'vTail'] as const), attach: { kind: 'harness' },
        position: offset(4), rotationDeg: { x: between([-10, 10]), y: 0, z: 0 }, side: pick(r, ['both', 'both', 'left', 'right'] as const),
        span: between(LIMITS.span) * r(), chord: between(LIMITS.chord), taper: 1, airfoil: 'flat', dihedralDeg: 0, material: 'foam', spar: 1,
      });
    }
  }
  for (const p of base.parts) {
    const o = p as unknown as Record<string, unknown>;
    for (const key of Object.keys(o)) {
      const range = rangeOf(p, key);
      if (range && r() < 0.5) o[key] = between(range);
    }
    if ('airfoil' in p && r() < 0.5) p.airfoil = pick(r, Object.keys(AIRFOILS) as AirfoilId[]);
    if ('material' in p && r() < 0.7) p.material = pick(r, Object.keys(MATERIALS) as MaterialId[]);
    if (r() < 0.3) {
      const d = offset(r() < 0.1 ? 10 : 1.5);
      p.position = { x: p.position.x + d.x, y: p.position.y + d.y, z: p.position.z + d.z };
    }
  }
  return base;
}
