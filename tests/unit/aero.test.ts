import { describe, expect, test } from 'vitest';
import { buildCraft, designSummary } from '../../src/core/design/build';
import { SAMPLES, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import { DEG, add, length, sub, vec } from '../../src/core/math';
import { type Flow, airfoilCoefficients, computeAero, groundEffectFactor } from '../../src/core/physics/aero';
import { massProperties } from '../../src/core/physics/mass';
import { poseCraft } from '../../src/core/physics/pose';
import type { AirfoilId, Design, Part, Vec3 } from '../../src/core/design/types';
import { designOf, edit, mainWing } from './helpers';

const posed = (d: Design) => poseCraft(buildCraft(d));
/** 前へ速さ v で、流れに対する迎角 alpha（度）で進む */
const flow = (v: number, alpha = 0, extra: Partial<Flow> = {}): Flow =>
  ({ velocity: vec(0, -v * Math.sin(alpha * DEG), -v * Math.cos(alpha * DEG)), omega: vec(), ...extra });

describe('係数', () => {
  test.each(['symmetric', 'cambered', 'highLift', 'reflex', 'flat'] as AirfoilId[])('%s は全迎角で有限で、抗力が正', (foil) => {
    for (let a = -180; a <= 180; a++) {
      const c = airfoilCoefficients(foil, a * DEG, 0, 15);
      expect(Number.isFinite(c.cl) && Number.isFinite(c.cm)).toBe(true);
      expect(c.cd).toBeGreaterThan(0);
    }
    expect(airfoilCoefficients(foil, 90 * DEG).cd).toBeGreaterThan(airfoilCoefficients(foil, 0).cd);
  });
  test('揚力は迎角とともに増え、失速すると減る', () => {
    const cl = (a: number) => airfoilCoefficients('cambered', a * DEG, 0, 15).cl;
    expect(cl(10)).toBeGreaterThan(cl(0));
    expect(cl(19)).toBeLessThan(cl(12));
  });
  test('対称な断面は、正負の迎角で揚力が反転し、抗力が等しい', () => {
    for (const foil of ['symmetric', 'flat'] as const) for (const a of [2, 5, 10, 14, 30, 90]) {
      const p = airfoilCoefficients(foil, a * DEG);
      const m = airfoilCoefficients(foil, -a * DEG);
      expect(m.cl).toBeCloseTo(-p.cl, 12);
      expect(m.cd).toBeCloseTo(p.cd, 12);
    }
  });
  test('舵の後縁を下げると揚力が増える', () => {
    expect(airfoilCoefficients('symmetric', 0, 0.1, 5, 1, 0.4).cl).toBeGreaterThan(0);
  });
  test('地面効果の倍率は設計の値と一致する', () => {
    expect(groundEffectFactor(1, 10)).toBeCloseTo(0.72, 2);
    expect(groundEffectFactor(20, 10)).toBeCloseTo(0.999, 3);
  });
});

describe('空気力', () => {
  test('区間の揚力と抗力の合計が、翼の空気力と一致する', () => {
    for (const d of SAMPLES) {
      const r = computeAero(posed(d), { ...flow(9, 3), omega: vec(0.1, 0.2, 0.3) });
      const sum = r.sections.reduce((s, x) => add(s, add(x.lift, x.drag)), vec());
      expect(length(sub(sum, r.wingForce))).toBeLessThanOrEqual(1e-9 * (1 + length(r.wingForce)));
    }
  });
  test('左右に回ると、下がる側の迎角が大きく、回転を弱める', () => {
    // Z まわりに正は、右翼が上がり左翼が下がる
    const r = computeAero(posed(SAMPLE_GLIDER), { ...flow(9), omega: vec(0, 0, 0.3) });
    const tip = (unit: string) => r.sections.filter((s) => s.partId === 'wing' && s.unit === unit).at(-1)!;
    expect(tip('left').alpha).toBeGreaterThan(tip('right').alpha);
    expect(r.moment.z).toBeLessThan(0);
  });
  test('水面に近いほど抗力が小さい', () => {
    const drag = (h: number) => computeAero(posed(SAMPLE_GLIDER), { ...flow(9, 3), cgHeight: h }).force.z;
    const far = drag(1000);
    expect(drag(1.8)).toBeLessThan(drag(36));
    expect(far - drag(1.8)).toBeGreaterThan(far - drag(5));
    expect(far - drag(5)).toBeGreaterThan(far - drag(36));
  });
  test('向かい風では揚力が増える', () => {
    const c = posed(SAMPLE_GLIDER);
    expect(computeAero(c, { ...flow(9), wind: vec(0, 0, 2) }).force.y).toBeGreaterThan(computeAero(c, flow(9)).force.y);
  });
  test('後流に入る区間だけ、風の当たり方が変わる', () => {
    const c = posed(SAMPLE_PROP);
    const off = computeAero(c, { ...flow(8), thrust: 40, propId: 'prop', propWash: false });
    const on = computeAero(c, { ...flow(8), thrust: 40, propId: 'prop' });
    const speed = (r: typeof on, i: number) => length(r.sections[i]!.wind);
    const wing = c.sections.map((s, i) => [s, i] as const).filter(([s]) => s.partId === 'wing' && s.unit === 'right');
    expect(speed(on, wing[0]![1])).toBeGreaterThan(speed(off, wing[0]![1]) + 0.1);
    expect(speed(on, wing.at(-1)![1])).toBeCloseTo(speed(off, wing.at(-1)![1]), 9);
  });
  test('前の翼の後ろでは、吹き下ろしで迎角が減る', () => {
    const c = posed(SAMPLE_GLIDER);
    const tail = (wakeInterference: boolean) =>
      computeAero(c, { ...flow(9), wakeInterference }).sections.find((s) => s.partId === 'htail')!.alpha / DEG;
    expect(tail(false) - tail(true)).toBeGreaterThan(1);
  });
});

test('舵を大きくする、または重心から遠ざけると、機体を回す力が大きくなる', () => {
  const turning = (f: (d: Design) => void): number => {
    const craft = posed(edit(SAMPLE_GLIDER, f));
    const m = (rudder: number) => computeAero(craft, { ...flow(9), controls: { rudder } }).moment.y;
    return Math.abs(m(-0.2) - m(0));
  };
  const base = turning(() => {});
  const find = (d: Design, id: string) => d.parts.find((p) => p.id === id)!;
  expect(turning((d) => { Object.assign(find(d, 'rudder'), { chordRatio: 0.7 }); })).toBeGreaterThan(base * 1.05);
  expect(turning((d) => { find(d, 'vtail').position.z += 1; })).toBeGreaterThan(base * 1.1);
});

describe('パーツの空気抵抗は、設計 7.5 と 12 章の手計算と一致する', () => {
  const V = 10;
  const at = { attach: { kind: 'harness' as const }, position: vec(0.3, 0.2, 0.1), rotationDeg: vec() };
  /** 前へ 10 m/s で動くときに、パーツだけが受ける後ろ向きの力 */
  const dragOf = (p: Part): number => {
    const craft = poseCraft(buildCraft(designOf([p])));
    const r = computeAero(craft, { velocity: vec(0, 0, -V), omega: vec() });
    return r.drags.reduce((sum, d) => sum + (craft.drags[d.index]!.partId === p.id ? d.force.z : 0), 0);
  };
  const q = 0.5 * 1.2 * V * V;
  test('車輪', () => {
    for (const radius of [0.1, 0.3]) expect(dragOf({ ...at, id: 'x', name: '車輪', type: 'wheel', radius })).toBeCloseTo(q * 0.4 * radius * 0.05, 6);
  });
  test('ワイヤーは、流れに直角なら長さと太さに比例し、流れに沿うとほとんど受けない', () => {
    const wire = (end: Vec3): Part => ({ ...at, id: 'x', name: '線', type: 'wire', end, diameter: 0.002, targetId: '', use: 'sight', pitchGain: 0, turnGain: 0 });
    expect(dragOf(wire(vec(0.3, 2.2, 0.1)))).toBeCloseTo(q * 1.1 * 2 * 0.002, 6);
    expect(dragOf(wire(vec(3.3, 0.2, 0.1)))).toBeCloseTo(q * 1.1 * 3 * 0.002, 6);
    expect(dragOf(wire(vec(0.3, 0.2, 2.1)))).toBeCloseTo((q * 0.2 * Math.PI * 0.002 ** 2) / 4, 9);
  });
  test('フロートとフレーム', () => {
    expect(dragOf({ ...at, id: 'x', name: 'フロート', type: 'float', length: 1.5, diameter: 0.3 })).toBeCloseTo((q * 0.2 * Math.PI * 0.3 ** 2) / 4, 6);
    expect(dragOf({ ...at, id: 'x', name: '棒', type: 'frame', end: vec(0.3, 2.2, 0.1), diameter: 0.08, material: 'carbon' })).toBeCloseTo(q * 0.6 * 2 * 0.08, 6);
  });
});

describe('重量と慣性', () => {
  test('質点の重心と慣性が手計算と一致する', () => {
    const e = (mass: number, x: number, z: number) =>
      ({ partId: null, unit: 'whole' as const, segment: null, mass, pos: vec(x, 0, z), inertia: null });
    const m = massProperties([e(1, 0, 0), e(3, 0, 4)]);
    expect(m.cg.z).toBeCloseTo(3, 12);
    expect(m.inertia[0]).toBeCloseTo(12, 9);
    expect(m.inertia[8]).toBeCloseTo(0, 9);
  });
  test('翼の慣性は板の式と一致する', () => {
    const craft = buildCraft(designOf([mainWing()]));
    const m = massProperties(craft.masses);
    expect(m.mass).toBeCloseTo(7, 9);
    expect(m.cg.z).toBeCloseTo(0.15, 9);
    expect(m.inertia[8]).toBeCloseTo((7 * 100) / 12, 6);
    expect(m.inertia[0]).toBeCloseTo(7 / 12, 6);
  });
  test('サンプル機の重量と重心が、設計の手計算と合う', () => {
    const g = designSummary(SAMPLE_GLIDER);
    expect(g.mass).toBeCloseTo(79.5, 0);
    expect(g.cg.y).toBeCloseTo(0.2, 1);
    expect(g.cg.z).toBeCloseTo(0.19, 1);
    expect(g.wingArea).toBeCloseTo(19.8, 9);
    const p = designSummary(SAMPLE_PROP);
    expect(p.mass).toBeCloseTo(87.8, 0); // 計器 0.3 kg は段階 4 で加える。前フレームを細くした分、設計の手計算より軽い
    expect(p.wingArea).toBeCloseTo(24, 9);
  });
  test('パーツを後ろへ動かすと、重心も後ろへ動く', () => {
    const back = edit(SAMPLE_GLIDER, (_, p) => { p('wing').position.z += 0.2; });
    expect(designSummary(back).cg.z).toBeGreaterThan(designSummary(SAMPLE_GLIDER).cg.z);
  });
});
