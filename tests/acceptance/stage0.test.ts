// 段階 0（物理計算）の受け入れテスト。期待値は docs/acceptance.md から決める。
import { describe, expect, test } from 'vitest';
import { AIRFOILS } from '../../src/core/design/catalog';
import { buildCraft } from '../../src/core/design/build';
import { SAMPLES, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { AirfoilId, Design, PropellerPart, WingPart } from '../../src/core/design/types';
import { DEG, type Vec3, add, length, quatFromAxisAngle, sub, vec } from '../../src/core/math';
import { type Flow, airfoilCoefficients, computeAero } from '../../src/core/physics/aero';
import { massProperties } from '../../src/core/physics/mass';
import { poseCraft } from '../../src/core/physics/pose';
import { createSimulation, levelStart } from '../../src/core/physics/sim';
import { TUNING } from '../../src/core/tuning';
import { randomWind } from '../../src/ui/context';
import { designOf, edit, flight, mainWing, run, speedOf } from '../unit/helpers';

const FOILS = Object.keys(AIRFOILS) as AirfoilId[];
const posed = (d: Design) => poseCraft(buildCraft(d));
const flow = (v: number, alphaDeg: number, extra: Partial<Flow> = {}): Flow =>
  ({ velocity: vec(0, -v * Math.sin(alphaDeg * DEG), -v * Math.cos(alphaDeg * DEG)), omega: vec(), ...extra });
const air = (d: Design, speed: number, height: number) => createSimulation(d, 'push', { start: levelStart(speed, height) });
const relative = (a: Vec3, b: Vec3) => length(sub(a, b)) / length(b);

describe('AC-0-01 区間の合計と翼の空気力', () => {
  test('AC-0-01 区間の揚力と抗力の合計が、全体から翼以外の抵抗を除いた力と一致する', () => {
    for (const d of SAMPLES.slice(0, 3)) for (const alpha of [-20, 0, 3, 12, 40, 90, 180]) {
      const r = computeAero(posed(d), { ...flow(9, alpha), omega: vec(0.2, -0.1, 0.3) });
      expect(r.sections.length).toBeGreaterThan(2);
      const sum = r.sections.reduce((s, x) => add(s, add(x.lift, x.drag)), vec());
      const others = r.drags.reduce((s, x) => add(s, x.force), vec());
      expect(relative(sum, sub(r.force, others))).toBeLessThan(1e-6);
      expect(relative(sum, r.wingForce)).toBeLessThan(1e-6);
    }
  });
  test('AC-0-01 矩形翼では、動圧 × 面積 × 係数の手計算と一致する', () => {
    const r = computeAero(posed(designOf([mainWing()])), flow(10, 5));
    const c = airfoilCoefficients('symmetric', 5 * DEG, 0, 10);
    const q = 0.5 * 1.2 * 100 * 10;
    expect(relative(r.wingForce, vec(0, q * (c.cl * Math.cos(5 * DEG) + c.cd * Math.sin(5 * DEG)),
      q * (c.cd * Math.cos(5 * DEG) - c.cl * Math.sin(5 * DEG))))).toBeLessThan(1e-6);
  });
});

test('AC-0-02 水平、背面、真上、真下、横倒しから 10 秒間、有限の値を保つ', () => {
  const poses = [
    quatFromAxisAngle(vec(1, 0, 0), 0), quatFromAxisAngle(vec(0, 0, 1), Math.PI), quatFromAxisAngle(vec(1, 0, 0), Math.PI / 2),
    quatFromAxisAngle(vec(1, 0, 0), -Math.PI / 2), quatFromAxisAngle(vec(0, 0, 1), Math.PI / 2), quatFromAxisAngle(vec(0, 0, 1), -Math.PI / 2),
  ];
  for (const d of SAMPLES) for (const q of poses) for (const v of [0, 9, 25]) {
    // 段階 0 は物理の計算だけを見る。高い所から落とすため、段階 5 の破損とリタイアは止める
    const sim = createSimulation(d, 'push', { start: { ...levelStart(v, 900), q }, effects: { damage: false } });
    run(sim, 10, { each: (s) => {
      const n = [s.position, s.velocity, s.omega].flatMap((p) => [p.x, p.y, p.z]).concat(s.q.x, s.q.y, s.q.z, s.q.w);
      if (!n.every(Number.isFinite)) throw new Error('有限でない値');
    } });
    expect(sim.state.time).toBeCloseTo(10, 6);
  }
});

test.each(FOILS)('AC-0-03 %s は −180〜180 度で有限、抗力は正、90 度の抗力が 0 度より大きい', (foil) => {
  for (let a = -180; a <= 180; a++) {
    const c = airfoilCoefficients(foil, a * DEG);
    expect(Number.isFinite(c.cl) && Number.isFinite(c.cd)).toBe(true);
    expect(c.cd).toBeGreaterThan(0);
  }
  expect(airfoilCoefficients(foil, 90 * DEG).cd).toBeGreaterThan(airfoilCoefficients(foil, 0).cd);
});

test.each(FOILS)('AC-0-04 %s は迎角 0 度から揚力が増え、ある角度を過ぎると減る', (foil) => {
  const cl = Array.from({ length: 31 }, (_, a) => airfoilCoefficients(foil, a * DEG).cl);
  // 失速の角度は、最初に揚力が減り始める所とする（板は 45 度付近でもう一度増える）
  const peak = cl.findIndex((c, a) => a > 0 && a < 30 && cl[a + 1]! < c);
  expect(peak).toBeGreaterThan(3);
  expect(peak).toBeLessThan(25);
  for (let a = 1; a <= peak; a++) expect(cl[a]!).toBeGreaterThan(cl[a - 1]!);
  expect(cl[Math.min(30, peak + 5)]!).toBeLessThan(cl[peak]! * 0.95);
});

describe('AC-0-05 重心と慣性', () => {
  const props = (d: Design) => posed(d).mass;
  test('AC-0-05 操縦者だけの重心が、部位の重量と位置（設計 9.1）の手計算と一致する', () => {
    // 頭 4.8、胴 30、腕 3 × 2、脚 9.6 × 2
    const m = props(designOf([]));
    expect(m.mass).toBeCloseTo(60, 6);
    expect(m.cg.x).toBeCloseTo(0, 9);
    expect(m.cg.y).toBeCloseTo((4.8 * 0.05 + 6 * -0.05) / 60, 6);
    expect(m.cg.z).toBeCloseTo((4.8 * -0.72 + 30 * -0.3 + 6 * -0.35 + 19.2 * 0.45) / 60, 6);
  });
  test('AC-0-05 質点のパーツを足したときの重心と慣性が、平行軸の定理の手計算と一致する', () => {
    const prop = (pos: Vec3): PropellerPart => ({
      id: 'p', name: 'p', type: 'propeller', attach: { kind: 'harness' }, position: pos, rotationDeg: vec(), diameter: 4, powerCoef: 0.1, efficiency: 0.8,
    });
    const base = props(designOf([mainWing()]));
    const at = vec(1, 2, 3);
    const got = props(designOf([mainWing(), prop(at)]));
    const mp = 0.18 * 16;
    const M = base.mass + mp;
    const d = sub(at, base.cg);
    const mu = (base.mass * mp) / M;
    expect(got.mass / M).toBeCloseTo(1, 9);
    for (const k of ['x', 'y', 'z'] as const) expect(got.cg[k]).toBeCloseTo((base.mass * base.cg[k] + mp * at[k]) / M, 9);
    const want = [d.y ** 2 + d.z ** 2, d.x ** 2 + d.z ** 2, d.x ** 2 + d.y ** 2].map((r2, i) => base.inertia[i * 4]! + mu * r2);
    want.forEach((w, i) => expect(Math.abs(got.inertia[i * 4]! / w - 1)).toBeLessThan(1e-3));
  });
  test('AC-0-05 矩形翼の慣性が、一様な板の式と一致する', () => {
    const m = massProperties(buildCraft(designOf([mainWing()])).masses);
    expect(m.inertia[8] / ((m.mass * 10 ** 2) / 12)).toBeCloseTo(1, 3);
    expect(m.inertia[4] / ((m.mass * (10 ** 2 + 1)) / 12)).toBeCloseTo(1, 3);
  });
  test('AC-0-05 パーツを後ろへ動かすと重心も後ろへ動く', () => {
    for (const id of ['wing', 'htail', 'vtail']) {
      const back = edit(SAMPLE_GLIDER, (_, p) => { p(id).position.z += 0.5; });
      expect(props(back).cg.z).toBeGreaterThan(props(SAMPLE_GLIDER).cg.z);
    }
  });
});

test.each([0.3, -0.3])('AC-0-06 左右の回転 %d rad/s で、下がる側の迎角が大きく、回転を弱める力が生じる', (w) => {
  for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) {
    const r = computeAero(posed(d), { ...flow(9, 0), omega: vec(0, 0, w) });
    const tip = (unit: string) => r.sections.filter((s) => s.partId === 'wing' && s.unit === unit).at(-1)!.alpha;
    const [down, up] = w > 0 ? ['left', 'right'] : ['right', 'left'];
    expect(tip(down!)).toBeGreaterThan(tip(up!));
    expect(r.moment.z * w).toBeLessThan(0);
  }
});

test('AC-0-07 重心を後ろへ移すと最大迎角が増え、基準の機体では起きない失速が起きる', () => {
  const stall = AIRFOILS.cambered.stallMaxDeg;
  const maxAlpha = (dz: number) => flight(edit(SAMPLE_GLIDER, (_, p) => { p('wing').position.z -= dz; }), 'push').state.maxAlphaDeg;
  const base = maxAlpha(0);
  expect(base).toBeLessThan(stall);
  expect(maxAlpha(0.1)).toBeGreaterThan(base);
  expect(maxAlpha(0.2)).toBeGreaterThan(stall);
});

test('AC-0-08 つり合う速度より速く送り出すと、高度の山が 2 回以上現れる', () => {
  for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) {
    const heights: number[] = [];
    run(air(d, 12, 150), 40, { each: (s) => heights.push(s.position.y) });
    const peaks = heights.filter((h, i) => i > 0 && i < heights.length - 1 && h > heights[i - 1]! && h > heights[i + 1]!);
    expect(peaks.length).toBeGreaterThanOrEqual(2);
  }
});

describe('AC-0-09 左右の対称', () => {
  test('AC-0-09 左右対称の機体は、無操作で横ずれが 0.1 m 以内', () => {
    for (const d of SAMPLES) for (const m of ['run', 'push', 'catapult'] as const) {
      let max = 0;
      flight(d, m, { each: (s) => { max = Math.max(max, Math.abs(s.position.x)); } });
      expect(max, `${d.name} ${m}`).toBeLessThan(0.1);
    }
  });
  test('AC-0-09 小さい翼の側へ曲がり、左右を入れ替えると軌跡が反転する', () => {
    const path = (small: 'left' | 'right') => {
      const d = edit(SAMPLE_GLIDER, (c, p) => {
        const w = p<WingPart>('wing');
        c.parts = c.parts.filter((x) => x.id !== 'wing' && !x.id.startsWith('brace'));
        for (const side of ['left', 'right'] as const) c.parts.push({ ...w, id: side, side, span: side === small ? 8.6 : 9 });
      });
      const out: number[] = [];
      run(air(d, 9, 100), 6, { each: (s) => out.push(s.position.x) });
      return out;
    };
    const left = path('left');
    const right = path('right');
    expect(left.at(-1)!).toBeLessThan(-0.5);
    left.forEach((x, i) => expect(x).toBeCloseTo(-right[i]!, 6));
  });
});

describe('AC-0-10 宙返りと背面', () => {
  const craft = (wingZ: number) => edit(SAMPLE_GLIDER, (c, p) => {
    c.parts = c.parts.filter((x) => x.type !== 'wire' && x.type !== 'control');
    Object.assign(p('wing'), { span: 8, chord: 1.2, position: vec(0, 0.3, wingZ) });
    Object.assign(p('boom'), { end: vec(0, 0.45, 2.5) });
    Object.assign(p('htail'), { position: vec(0, 0.45, 2.5), span: 1.8, chord: 0.4, rotationDeg: vec(-6, 0, 0) });
    Object.assign(p('vtail'), { position: vec(0, 0.45, 2.5), span: 0.8, chord: 0.5 });
  });
  const turned = (wingZ: number, speed: number): number => {
    let sum = 0;
    let max = 0;
    run(air(craft(wingZ), speed, 200), 10, { each: (s) => { sum += s.omega.x / DEG / 120; max = Math.max(max, sum); } });
    return max;
  };
  test('AC-0-10 重心と初速の条件によって、無操作で縦に 360 度回る', () => {
    expect(turned(-0.1, 30)).toBeGreaterThan(360);
    expect(turned(-0.1, 12)).toBeLessThan(360);
  });
  test('AC-0-10 背面から始めても着水まで計算が続く', () => {
    for (const d of SAMPLES) {
      const sim = createSimulation(d, 'push', { start: { ...levelStart(10, 60), q: quatFromAxisAngle(vec(0, 0, 1), Math.PI) }, effects: { damage: false } });
      run(sim, 300);
      expect(sim.result?.outcome).toBe('landed');
      expect(Number.isFinite(sim.result!.distance)).toBe(true);
    }
  });
});

test.each([0.1, -0.1])('AC-0-11 失速中は左右の回転 %d rad/s が強まり、失速前は弱まる', (w) => {
  const after = (pitch: number): number => {
    const sim = createSimulation(SAMPLE_GLIDER, 'push', { start: { ...levelStart(8.9, 300, pitch), omega: vec(0, 0, w) } });
    return run(sim, 0.3).omega.z / w;
  };
  expect(after(-2)).toBeLessThan(1);
  expect(after(12)).toBeGreaterThan(1);
});

test('AC-0-12 水面に近いほど抗力が小さく、高いほど差は小さくなる', () => {
  for (const [d, span] of [[SAMPLE_GLIDER, 18], [SAMPLE_PROP, 24]] as const) {
    const craft = posed(d);
    // 高さは主翼の位置で合わせる
    const wingAboveCg = (d.parts.find((p) => p.id === 'wing')!.position.y) - craft.mass.cg.y;
    const drag = (h: number) => computeAero(craft, { ...flow(9, 3), cgHeight: h * span - wingAboveCg }).force.z;
    const free = computeAero(craft, { ...flow(9, 3), groundEffect: false }).force.z;
    const gaps = [0.1, 0.25, 0.5, 1, 2].map((h) => free - drag(h));
    expect(drag(0.1)).toBeLessThan(drag(2) * 0.95);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]!).toBeLessThan(gaps[i - 1]!);
  }
});

describe('AC-0-13 風', () => {
  test('AC-0-13 強さは 3 m/s 以下で、フライト中に渡した値を書き換えても変わらない', () => {
    for (let i = 0; i < 2000; i++) expect(length(randomWind(true))).toBeLessThanOrEqual(3);
    expect(randomWind(false)).toEqual(vec());
    const end = (wind: Vec3, change = false) => {
      const sim = createSimulation(SAMPLE_GLIDER, 'push', { wind });
      run(sim, 5);
      if (change) Object.assign(wind, vec(9, 9, 9));
      run(sim, 100);
      return sim.result!.distance;
    };
    expect(end(vec(0, 0, 2), true)).toBe(end(vec(0, 0, 2)));
    expect(end(vec(0, 0, 50))).toBeCloseTo(end(vec(0, 0, TUNING.env.maxWind)), 6);
    expect(TUNING.env.maxWind).toBeLessThanOrEqual(3);
  });
  test('AC-0-13 同じ対地速度で、向かい風の揚力が無風より大きい', () => {
    for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) for (const w of [0.5, 1, 3]) {
      const c = posed(d);
      expect(computeAero(c, { ...flow(9, 0), wind: vec(0, 0, w) }).wingForce.y).toBeGreaterThan(computeAero(c, flow(9, 0)).wingForce.y);
    }
  });
});

test('範囲外の確認: 乱暴な操作を続けても、サンプル機の計算は壊れない', () => {
  for (const d of SAMPLES) for (const m of ['run', 'push', 'catapult'] as const) {
    const sim = createSimulation(d, m, { wind: vec(1.4, 0, -1.4) });
    let vmax = 0;
    for (let i = 0; i < 300 * 120 && !sim.result; i++) {
      sim.step({ pitch: i % 50 < 25 ? 9 : -9, turn: i % 70 < 35 ? 9 : -9, taps: i % 3 === 0 ? 2 : 0 });
      vmax = Math.max(vmax, speedOf(sim.state));
    }
    expect(sim.result, `${d.name} ${m}`).not.toBeNull();
    expect(vmax).toBeLessThan(40);
  }
});
