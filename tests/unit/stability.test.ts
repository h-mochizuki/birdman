// 極端な寸法の機体でも、エネルギーが増えず、発散しないこと（docs/test-report.md の B-1、AC-4-22）
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/core/design/catalog';
import { SAMPLES, SAMPLE_ARM, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design, LaunchMethod, WingPart } from '../../src/core/design/types';
import { validateDesign } from '../../src/core/design/validate';
import { type Vec3, add, cross, dot, isFiniteVec, sub, vec } from '../../src/core/math';
import { buildCraft } from '../../src/core/design/build';
import { computeAero } from '../../src/core/physics/aero';
import { poseCraft } from '../../src/core/physics/pose';
import { createSimulation } from '../../src/core/physics/sim';
import { designOf, edit, mainWing, speedOf } from './helpers';
import { randomDesign, rangeOf } from './randomDesigns';

const METHODS: LaunchMethod[] = ['run', 'push', 'catapult'];
/** 着水か limit 秒まで飛ばし、最大の速さを返す。有限でない値は例外になる */
const fly = (d: Design, method: LaunchMethod, active: boolean, limit = 900): number => {
  const sim = createSimulation(d, method, { tuning: { rules: { maxFlightTime: limit } } });
  let v = 0;
  for (let k = 0; k < 901 * 120 && !sim.result; k++) {
    sim.step(active
      ? { pitch: k % 500 < 250 ? 1 : -1, turn: k % 700 < 350 ? 1 : -1, taps: k % 70 === 0 ? 1 : 0 } : { pitch: 0, turn: 0, taps: 0 });
    if (k % 4 === 0) v = Math.max(v, speedOf(sim.state));
  }
  const r = sim.result!;
  expect(isFiniteVec(r.position)).toBe(true);
  // 発進台の上でリタイアしたら 0 m。飛んだ後は、コースの方向に進んだ分
  const s = -r.position.z;
  const flown = r.turned ? 500 + Math.min(500, Math.max(0, 500 - s)) : Math.min(500, Math.max(0, s));
  expect(r.distance).toBeCloseTo(sim.state.externalForce === 0 && r.takeoffSpeed > 0 ? flown : 0, 6);
  return Math.max(v, speedOf(sim.state));
};

test('静かな空気の中では、どの向きと回転でも、翼の空気力が機体に仕事をしない', () => {
  const spin = [vec(), vec(8, 0, 0), vec(-8, 0, 0), vec(3, -2, 5), vec(-20, 1, -4)];
  for (const airfoil of ['symmetric', 'cambered', 'highLift', 'reflex', 'flat'] as const) for (const chord of [0.5, 4]) {
    const craft = poseCraft(buildCraft(designOf([mainWing({ airfoil, chord, position: vec(0, 0.5, 0.2) }), {
      id: 'c', name: '舵', type: 'control', attach: { kind: 'part', partId: 'wing' }, hostId: 'wing', position: vec(), rotationDeg: vec(),
      side: 'both', from: 0, to: 1, chordRatio: 0.1, maxDeg: 45,
    }])));
    for (let a = -180; a < 180; a += 7) for (const omega of spin) for (const c of [0, 0.7, -0.7]) {
      const rad = (a * Math.PI) / 180;
      const velocity = vec(0.5, -9 * Math.sin(rad), -9 * Math.cos(rad));
      const r = computeAero(craft, { velocity, omega, controls: { c } });
      const power = r.sections.reduce((sum, s) => {
        const at: Vec3 = add(velocity, cross(omega, sub(s.pos, craft.mass.cg)));
        return sum + dot(s.force, at) + dot(s.moment, omega);
      }, 0);
      expect(power, `${airfoil} ${chord} ${a}`).toBeLessThanOrEqual(1e-6);
    }
  }
});

test('縦に回る翼には、回転を弱めるモーメントが働く', () => {
  const craft = poseCraft(buildCraft(designOf([mainWing({ chord: 2 })])));
  const m = (q: number) => computeAero(craft, { velocity: vec(0, 0, -10), omega: vec(q, 0, 0) }).sections[0]!.moment.x;
  // 薄翼理論: −(π/8)·½ρV·c³·dy·q
  expect(m(0.01) - m(0)).toBeCloseTo(-(Math.PI / 8) * 0.5 * 1.2 * 10 * 8 * (5 / 8) * 0.01, 3);
});

test('大きな翼を付けた腕は、出せる力を超える速さでは動かない', () => {
  const wide = edit(SAMPLE_ARM, (_, p) => { for (const s of ['left', 'right']) p<WingPart>(`feather-${s}`).span = 12; });
  const lowest = (d: Design) => {
    const sim = createSimulation(d, 'catapult', { tuning: { stamina: { armSupport: 0 } } });
    let low = 0;
    for (let k = 0; k < 300 && !sim.result; k++) { sim.step({ pitch: 0, turn: 0, taps: 1 }); low = Math.min(low, sim.state.armAngle); }
    return low;
  };
  expect(lowest(SAMPLE_ARM)).toBeLessThan(-40);
  expect(lowest(wide)).toBeGreaterThan(-10);
});

describe('極端な機体', () => {
  test('報告された機体が、着水まで現実的な速さで飛ぶ', () => {
    const of = (d: Design, over: Partial<WingPart>) => edit(d, (_, p) => { Object.assign(p('wing'), over); });
    for (const d of [of(SAMPLE_PROP, { chord: 3.5 }), of(SAMPLE_PROP, { chord: 4 }), of(SAMPLE_GLIDER, { chord: 4, material: 'foam' })]) {
      for (const m of METHODS) for (const active of [false, true]) expect(fly(d, m, active)).toBeLessThan(30);
    }
  });
  const extremes = SAMPLES.flatMap((d) => d.parts.flatMap((part) => Object.keys(part).flatMap((key) =>
    (rangeOf(part, key) ?? []).map((value) => ({
      name: `${d.name} ${part.id}.${key} = ${value}`, design: edit(d, (_, p) => { Object.assign(p(part.id), { [key]: value }); }),
    })))));
  test('サンプル機の寸法を 1 つずつ最小と最大にしても、発散しない', () => {
    expect(extremes.length).toBeGreaterThan(100);
    // テストの時間を抑えるため、発進方法と操作の有無は機体ごとに順に変え、60 秒で打ち切る
    extremes.forEach(({ name, design }, i) => {
      expect(validateDesign(design).ok, name).toBe(true);
      expect(fly(design, METHODS[i % 3]!, i % 2 === 1, 60), name).toBeLessThan(30);
    });
  }, 300_000);
  test('乱数で決めた 600 機以上が、発散せずに着水する', () => {
    let count = 0;
    for (let seed = 0; count < 600; seed++) {
      const d = randomDesign(seed);
      if (!validateDesign(d).ok) continue;
      expect(fly(d, METHODS[count % 3]!, count % 6 >= 3), `種 ${seed}`).toBeLessThan(30);
      count++;
    }
  }, 300_000);
});

test('乱数の機体は、検証の上限の寸法を含み、同じ種で同じになる', () => {
  const chords = Array.from({ length: 200 }, (_, i) => randomDesign(i)).flatMap((d) => d.parts.flatMap((p) => ('chord' in p ? [p.chord] : [])));
  expect(Math.max(...chords)).toBeGreaterThan(LIMITS.chord[1] * 0.95);
  expect(randomDesign(7)).toEqual(randomDesign(7));
});
