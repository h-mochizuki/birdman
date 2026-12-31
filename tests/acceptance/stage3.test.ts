// 段階 3（プロペラ機、体力、生身のみ）の受け入れテスト。
import { describe, expect, test } from 'vitest';
import { buildCraft } from '../../src/core/design/build';
import { SAMPLE_ARM, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design, LaunchMethod, PropellerPart, TransmissionPart } from '../../src/core/design/types';
import { length, sub, vec } from '../../src/core/math';
import { computeAero } from '../../src/core/physics/aero';
import { poseCraft } from '../../src/core/physics/pose';
import { type SimState, createSimulation, levelStart } from '../../src/core/physics/sim';
import { edit, flight, run, speedOf } from '../unit/helpers';

const METHODS: LaunchMethod[] = ['run', 'push', 'catapult'];
const air = (d: Design, height = 400) => createSimulation(d, 'push', { start: levelStart(8.2, height) });
const cut = (d: Design) => edit(d, (c) => { c.parts = c.parts.filter((p) => p.type !== 'wire' || p.use !== 'control'); });
/** gaps の間隔で漕ぎ、seconds 秒後の状態を返す */
const pedal = (gaps: number[], seconds: number, d = SAMPLE_PROP): SimState => {
  const sim = air(d);
  let next = 0;
  let k = 0;
  for (let i = 0; i < seconds * 120; i++) {
    let taps = 0;
    if (i / 120 >= next - 1e-9) { taps = 1; next += gaps[k++ % gaps.length]!; }
    sim.step({ pitch: 0, turn: 0, taps });
  }
  return sim.state;
};

test('AC-3-01 プロペラ機は 3 つの発進方法で飛べ、漕ぐと飛距離が伸びる', () => {
  for (const m of METHODS) {
    const still = flight(SAMPLE_PROP, m).result!.distance;
    expect(still).toBeGreaterThan(50);
    for (const hz of [1.2, 1.5, 2]) expect(flight(SAMPLE_PROP, m, { hz }).result!.distance, `${m} ${hz}`).toBeGreaterThan(still * 1.2);
  }
}, 120_000);

describe('AC-3-03 推力', () => {
  test('AC-3-03 ペダルの出力を上げると、推力が増える', () => {
    const s = [1, 1.25, 1.5, 1.75].map((hz) => pedal([1 / hz], 10));
    for (let i = 1; i < s.length; i++) {
      expect(s[i]!.legPower).toBeGreaterThan(s[i - 1]!.legPower);
      expect(s[i]!.thrust).toBeGreaterThan(s[i - 1]!.thrust);
    }
  });
  test('AC-3-03 プロペラの効率を上げると、推力が増える', () => {
    const thrust = [0.5, 0.7, 0.88, 0.92].map((efficiency) =>
      pedal([1 / 1.5], 5, edit(SAMPLE_PROP, (_, p) => { p<PropellerPart>('prop').efficiency = efficiency; })).thrust);
    for (let i = 1; i < thrust.length; i++) expect(thrust[i]!).toBeGreaterThan(thrust[i - 1]!);
  });
  test('AC-3-03 一定のリズムで漕いでいる間、推力 × 対気速度がペダルの出力を超えない', () => {
    // 体力が尽きた後は脚が止まり、漕いでいる間ではなくなる。惰性の分は次の累計で確かめる
    for (const m of METHODS) for (const hz of [1, 1.5, 2.2]) {
      const sim = createSimulation(SAMPLE_PROP, m);
      run(sim, 20, { hz, each: (s) => { if (!s.exhausted) expect(s.thrust * speedOf(s)).toBeLessThanOrEqual(s.legPower + 1e-6); } });
    }
  });
  test.each([['6 秒でやめる', 1.5, 6], ['12 秒でやめる', 1.5, 12], ['尽きるまで漕ぐ', 2.4, 1000]] as const)(
    'AC-3-03 %s: 発進からのどの時点でも、推力の仕事の累計が、脚の仕事の累計を超えない', (_, hz, stop) => {
      for (const m of METHODS) {
        const sim = createSimulation(SAMPLE_PROP, m);
        let [leg, out, next, coasting] = [0, 0, 0, 0];
        while (!sim.result) {
          const t = sim.state.time;
          const taps = t >= next && t < stop ? 1 : 0;
          if (taps) next += 1 / hz;
          sim.step({ pitch: 0, turn: 0, taps });
          const s = sim.state;
          leg += s.legPower / 120;
          out += (s.thrust * Math.hypot(s.airVelocity.x, s.airVelocity.y, s.airVelocity.z)) / 120;
          if (s.legPower === 0 && s.thrust > 0) coasting++;
          expect(out, `${m} ${t}`).toBeLessThanOrEqual(leg + 1e-6);
        }
        expect(leg).toBeGreaterThan(100);
        expect(coasting).toBeGreaterThan(0); // 惰性の推力が残る場面を含んでいる
        if (stop === 1000) expect(sim.state.exhausted).toBe(true);
      }
    });
});

test('AC-3-04 ペダルとプロペラがつながっていなければ、漕いでも回らず、推力は 0', () => {
  const broken: ((d: Design) => void)[] = [
    (d) => { (d.parts.find((p) => p.id === 'drive') as TransmissionPart).propId = null; },
    (d) => { (d.parts.find((p) => p.id === 'drive') as TransmissionPart).pedalId = null; },
    (d) => { d.parts = d.parts.filter((p) => p.id !== 'drive'); },
    (d) => { d.parts = d.parts.filter((p) => p.id !== 'pedal'); (d.parts.find((p) => p.id === 'drive') as TransmissionPart).pedalId = null; },
  ];
  for (const f of broken) {
    const sim = createSimulation(edit(SAMPLE_PROP, f), 'push');
    run(sim, 15, { hz: 1.5, each: (s) => { expect(s.thrust).toBe(0); expect(s.propRpm).toBe(0); } });
  }
});

describe('体力の減り方', () => {
  test('AC-3-05 一定のリズムで同じ時間漕ぐと、速く漕ぐほど多く減る', () => {
    const left = [0.8, 1, 1.25, 1.5, 1.75, 2, 2.5].map((hz) => pedal([1 / hz], 15).stamina);
    for (let i = 1; i < left.length; i++) expect(left[i]!).toBeLessThan(left[i - 1]!);
  });
  test('AC-3-06 平均の速さが同じでも、間隔が乱れたほうが多く減る', () => {
    for (const mean of [0.55, 0.7, 0.9]) {
      const steady = pedal([mean], 12).stamina;
      let before = steady;
      for (const swing of [0.1, 0.2, 0.35]) {
        const now = pedal([mean * (1 - swing), mean * (1 + swing)], 12).stamina;
        expect(now, `${mean} ±${swing}`).toBeLessThan(before);
        before = now;
      }
      expect(pedal([1.2, 0.7, 1.1, 0.8, 1.3, 0.9].map((x) => x * mean), 12).stamina).toBeLessThan(steady);
    }
  });
  test('AC-3-07 漕がず、操作もしない間は少し回復し、上限を超えない', () => {
    const sim = air(SAMPLE_PROP, 3000);
    const low = run(sim, 40, { hz: 1.8 }).stamina;
    expect(low).toBeLessThan(70);
    const after: number[] = [];
    run(sim, 200, { each: (s) => after.push(s.stamina) });
    expect(after.at(-1)!).toBeGreaterThan(low + 1);
    expect(after.at(-1)!).toBeLessThan(100);
    expect(after.at(-1)!).toBeCloseTo(after.at(-60 * 120)!, 6); // 頭打ちになる
    const fresh = air(SAMPLE_PROP);
    run(fresh, 20, { each: (s) => expect(s.stamina).toBeLessThanOrEqual(100) });
  });
  test('AC-3-08 舵の操作と腕の羽で減り、体重移動は舵より多く減る', () => {
    const use = (d: Design, c: { pitch?: number; turn?: number }) =>
      100 - run(createSimulation(d, 'push', { start: levelStart(8.9, 200) }), 2.5, { pilot: () => c }).stamina;
    for (const c of [{ pitch: 0.5 }, { turn: -0.5 }, { pitch: 1, turn: 1 }]) for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) {
      expect(use(d, c)).toBeGreaterThan(0);
      expect(use(cut(d), c)).toBeGreaterThan(use(d, c));
    }
    expect(use(SAMPLE_GLIDER, {})).toBe(0);
    expect(use(SAMPLE_ARM, {})).toBeGreaterThan(0.1);
  });
});

describe('AC-3-09 体力が尽きたとき', () => {
  test('AC-3-09 漕ぎ続けて体力が尽きると推力が消え、着水まで続いて距離が残る', () => {
    const sim = createSimulation(SAMPLE_PROP, 'push');
    let gone = 0;
    let late = 0;
    run(sim, 600, { hz: 1.9, each: (s) => {
      if (s.exhausted) gone ||= s.time;
      if (gone && s.time > gone + 5) late = Math.max(late, s.thrust);
    } });
    expect(gone).toBeGreaterThan(10);
    expect(late).toBeLessThan(0.2);
    expect(sim.result!.outcome).toBe('landed');
    expect(sim.result!.time).toBeGreaterThan(gone + 3);
    expect(sim.result!.distance).toBeGreaterThan(100);
  });
  test('AC-3-09 体力が尽きると腕の羽が上へ折れ、羽ばたけない', () => {
    const arm = (armSupport: number) => run(
      createSimulation(SAMPLE_ARM, 'push', { start: levelStart(15, 300), tuning: { stamina: { armSupport } } }), 3, { hz: 2 });
    expect(arm(1e5).exhausted).toBe(true);
    expect(arm(1e5).armAngle).toBeGreaterThan(60);
    expect(arm(0).armAngle).toBeLessThanOrEqual(0);
  });
});

test('AC-3-11 操縦者だけで、3 つの方法で飛び込め、距離が残る', () => {
  for (const m of METHODS) {
    const r = flight(SAMPLE_BODY, m).result!;
    expect(r.outcome).toBe('landed');
    expect(r.distance).toBeGreaterThan(3);
    expect(r.distance).toBeLessThan(40);
  }
});

test('AC-3-12 生身で腕を振ると体力が減り、飛距離の差は 1 m 以内', () => {
  for (const m of METHODS) {
    const still = flight(SAMPLE_BODY, m);
    for (const hz of [1, 1.5, 2, 3, 5, 10, 60]) {
      const flap = flight(SAMPLE_BODY, m, { hz });
      expect(flap.state.stamina, `${m} ${hz}`).toBeLessThan(still.state.stamina);
      expect(Math.abs(flap.result!.distance - still.result!.distance), `${m} ${hz}`).toBeLessThanOrEqual(1);
    }
  }
});

test('AC-3-13 推力が出ている間、後流に入る翼の区間だけ風の当たり方が変わる', () => {
  const craft = poseCraft(buildCraft(SAMPLE_PROP));
  const at = (thrust: number) => computeAero(craft, { velocity: vec(0, 0, -8), omega: vec(), thrust, propId: 'prop', wakeInterference: false }).sections;
  const [off, weak, strong] = [at(0), at(15), at(40)];
  const changed = off.map((s, i) => length(sub(strong[i]!.wind, s.wind)));
  off.forEach((s, i) => {
    const near = Math.hypot(s.pos.x, s.pos.y - 0.95) < 1.4;
    if (near) expect(changed[i]!).toBeGreaterThan(length(sub(weak[i]!.wind, s.wind)));
    else expect(changed[i]!).toBe(0);
  });
  expect(changed.some((c) => c > 0.1)).toBe(true);
});
