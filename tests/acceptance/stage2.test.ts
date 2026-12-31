// 段階 2（右左折、発進方法、体重移動）の受け入れテスト。
import { describe, expect, test } from 'vitest';
import { buildCraft } from '../../src/core/design/build';
import { SAMPLES, SAMPLE_ARM, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { ControlPart, Design, LaunchMethod, WingPart, WirePart } from '../../src/core/design/types';
import { DEG, rotate, vec } from '../../src/core/math';
import { computeAero } from '../../src/core/physics/aero';
import { FLIGHT_POSE, poseCraft } from '../../src/core/physics/pose';
import { type SimState, createSimulation, levelStart } from '../../src/core/physics/sim';
import { edit, flight, pitchOf, rollOf, run, speedOf } from '../unit/helpers';

const METHODS: LaunchMethod[] = ['run', 'push', 'catapult'];
const cut = (d: Design) => edit(d, (c) => { c.parts = c.parts.filter((p) => p.type !== 'wire' || p.use !== 'control'); });
/** 上から見た機首の向き（度、右が正） */
const heading = (s: SimState): number => {
  const f = rotate(s.q, vec(0, 0, -1));
  return Math.atan2(f.x, -f.z) / DEG;
};
const airborne = (d: Design, seconds: number, c: { pitch?: number; turn?: number }) =>
  run(createSimulation(d, 'push', { start: levelStart(8.9, 200) }), seconds, { pilot: () => c });
const degOf = (s: SimState, id: string): number => s.controls.find((c) => c.partId === id)!.deg;

test('AC-2-01 同じ機体でも、離陸時の速度と飛距離が 3 つの方法で異なる', () => {
  for (const d of SAMPLES) {
    const [r, p, c] = METHODS.map((m) => flight(d, m).result!);
    expect(p!.takeoffSpeed - r!.takeoffSpeed).toBeGreaterThan(0.5);
    expect(c!.takeoffSpeed - p!.takeoffSpeed).toBeGreaterThan(0.5);
    const far = [r, p, c].map((x) => x!.distance).sort((a, b) => a - b);
    expect(far[1]! - far[0]!).toBeGreaterThan(1);
    expect(far[2]! - far[1]!).toBeGreaterThan(1);
  }
});

test('AC-2-02 自走の離陸速度は 10 m/s 以下で、機体が重いほど遅い', () => {
  for (const d of SAMPLES) expect(flight(d, 'run').result!.takeoffSpeed).toBeLessThanOrEqual(10);
  // 形は変えず、桁の太さで重量だけを変える
  const speeds = [0.5, 1, 2].map((spar) => {
    const d = edit(SAMPLE_GLIDER, (_, p) => { p<WingPart>('wing').spar = spar; });
    return flight(d, 'run').result!.takeoffSpeed;
  });
  expect(speeds[1]!).toBeLessThan(speeds[0]!);
  expect(speeds[2]!).toBeLessThan(speeds[1]!);
});

test.each(['prone', 'legsDown'] as const)('AC-2-03 自走の後、%s へ時間をかけて移り、その間に重心と空気抵抗が変わる', (posture) => {
  const d = edit(SAMPLE_GLIDER, (c) => { c.pilot.posture = posture; });
  const blends: number[] = [];
  const cg: { y: number; z: number }[] = [];
  const sim = flight(d, 'run', { each: (s) => { if (s.phase === 'flight') { blends.push(s.postureBlend); cg.push(s.cg); } } });
  const done = blends.findIndex((b) => b === 1) / 120;
  expect(done).toBeGreaterThan(0.5);
  expect(blends.filter((b) => b > 0.1 && b < 0.9).length).toBeGreaterThan(60);
  expect(Math.hypot(cg[0]!.y - cg.at(-1)!.y, cg[0]!.z - cg.at(-1)!.z)).toBeGreaterThan(0.02);
  expect(sim.result!.outcome).toBe('landed');
  // 移る間の抵抗。同じ流れで、姿勢だけを変える
  const model = buildCraft(d);
  const drag = [0, 0.25, 0.5, 0.75, 1].map((postureBlend) =>
    computeAero(poseCraft(model, { ...FLIGHT_POSE, postureBlend }), { velocity: vec(0, 0, -9), omega: vec() }).force.z);
  for (let i = 1; i < drag.length; i++) expect(drag[i]!).toBeLessThan(drag[i - 1]!);
});
test('AC-2-03 うつ伏せと足を下ろした姿勢では、移った先の空気抵抗が異なる', () => {
  const drag = (posture: 'prone' | 'legsDown') => computeAero(poseCraft(buildCraft(edit(SAMPLE_BODY, (c) => { c.pilot.posture = posture; }))),
    { velocity: vec(0, 0, -9), omega: vec() }).force.z;
  expect(drag('legsDown')).toBeGreaterThan(drag('prone') * 1.2);
});

test('AC-2-04 カタパルトの最大加速度は、押し出しより大きい', () => {
  for (const d of SAMPLES) {
    const max = (m: LaunchMethod) => {
      let v = 0;
      let a = 0;
      flight(d, m, { each: (s) => { if (s.phase === 'launch') { a = Math.max(a, (speedOf(s) - v) * 120); v = speedOf(s); } } });
      return a;
    };
    expect(max('catapult')).toBeGreaterThan(max('push') * 1.1);
  }
});

test('AC-2-05 右の操作で右へ、左の操作で左へ曲がる', () => {
  for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) for (const m of METHODS) for (const turn of [1, -1]) {
    const s = flight(d, m, { pilot: () => ({ turn }) }).state;
    expect(s.position.x * turn).toBeGreaterThan(5);
    const early = airborne(d, 3, { turn });
    expect(heading(early) * turn).toBeGreaterThan(3);
    expect(rollOf(early) * turn).toBeGreaterThan(1);
  }
});

describe('舵とワイヤー', () => {
  test('AC-2-06 つながっていない動翼は動かず、つなぐと動く', () => {
    const c = { pitch: 1, turn: 1 };
    for (const id of ['elevator', 'rudder']) {
      expect(Math.abs(degOf(airborne(SAMPLE_GLIDER, 1, c), id))).toBeGreaterThan(5);
      expect(degOf(airborne(cut(SAMPLE_GLIDER), 1, c), id)).toBe(0);
    }
  });
  test('AC-2-07 ラダー、エルロン、エレベーターが動き、つなぎ方を変えると、同じ操作で動く舵が変わる', () => {
    const withAileron = (turnRudder: number, turnAileron: number) => edit(SAMPLE_GLIDER, (c, p) => {
      p<WirePart>('wire-rudder').turnGain = turnRudder;
      for (const side of ['left', 'right'] as const) {
        const ail: ControlPart = {
          id: `ail-${side}`, name: 'エルロン', type: 'control', attach: { kind: 'part', partId: 'wing' }, hostId: 'wing', side,
          position: vec(), rotationDeg: vec(), from: 0.6, to: 1, chordRatio: 0.25, maxDeg: 12,
        };
        c.parts.push(ail, { ...p<WirePart>('wire-rudder'), id: `wire-${side}`, targetId: ail.id, turnGain: side === 'left' ? turnAileron : -turnAileron });
      }
    });
    const rudderOnly = airborne(withAileron(-1, 0), 1.5, { turn: 1 });
    expect(Math.abs(degOf(rudderOnly, 'rudder'))).toBeGreaterThan(5);
    expect(degOf(rudderOnly, 'ail-left')).toBeCloseTo(0, 9);
    const aileronOnly = airborne(withAileron(0, 1), 1.5, { turn: 1 });
    expect(degOf(aileronOnly, 'rudder')).toBeCloseTo(0, 9);
    expect(degOf(aileronOnly, 'ail-left')).toBeCloseTo(12, 6);
    expect(degOf(aileronOnly, 'ail-right')).toBeCloseTo(-12, 6);
    expect(rollOf(aileronOnly)).toBeGreaterThan(rollOf(rudderOnly) + 1);
    expect(Math.abs(degOf(airborne(SAMPLE_GLIDER, 1, { pitch: 1 }), 'elevator'))).toBeGreaterThan(5);
  });
  test('AC-2-08 舵を大きくする、または重心から遠ざけると、回す力が大きくなる', () => {
    const power = (id: 'rudder' | 'elevator', f: (d: Design) => void) => {
      const craft = poseCraft(buildCraft(edit(SAMPLE_GLIDER, f)));
      const m = (deg: number) => computeAero(craft, { velocity: vec(0, 0, -9), omega: vec(), controls: { [id]: deg * DEG } }).moment;
      const [a, b] = [m(5), m(0)];
      return id === 'rudder' ? Math.abs(a.y - b.y) : Math.abs(a.x - b.x);
    };
    for (const [id, host] of [['rudder', 'vtail'], ['elevator', 'htail']] as const) {
      const part = (d: Design, x: string) => d.parts.find((p) => p.id === x)!;
      const base = power(id, () => {});
      expect(power(id, (d) => { (part(d, id) as ControlPart).chordRatio += 0.2; })).toBeGreaterThan(base);
      expect(power(id, (d) => { (part(d, host) as WingPart).span *= 1.3; })).toBeGreaterThan(base);
      expect(power(id, (d) => { part(d, host).position.z += 1; })).toBeGreaterThan(base);
    }
  });
});

describe('体重移動', () => {
  const NO_RUDDER: [string, Design][] = [
    ['舵を外した滑空機', cut(SAMPLE_GLIDER)], ['舵を外したプロペラ機', cut(SAMPLE_PROP)], ['バードマン', SAMPLE_ARM], ['生身', SAMPLE_BODY],
  ];
  test.each(NO_RUDDER)('AC-2-09 %s: 体が動き、重心が後ろと右へ移り、手足の抵抗も変わる', (_, d) => {
    const none = airborne(d, 1, {});
    const s = airborne(d, 1, { pitch: 1, turn: 1 });
    expect(s.bodyShift.z).toBeGreaterThan(0.05);
    expect(s.bodyShift.x).toBeGreaterThan(0.05);
    expect(s.cg.z).toBeGreaterThan(none.cg.z + 0.02);
    expect(s.cg.x).toBeGreaterThan(none.cg.x + 0.02);
    expect(airborne(d, 1, { pitch: -1 }).cg.z).toBeLessThan(none.cg.z - 0.02);
    const model = buildCraft(d);
    const drag = (bodyShift: { x: number; z: number }) =>
      computeAero(poseCraft(model, { ...FLIGHT_POSE, bodyShift }), { velocity: vec(0, 0, -9), omega: vec() }).drags.reduce((a, x) => a + x.force.z, 0);
    expect(drag({ x: 0, z: 0.08 })).toBeGreaterThan(drag({ x: 0, z: 0 }) + 0.1);
    expect(drag({ x: 0.08, z: 0 })).toBeGreaterThan(drag({ x: 0, z: 0 }) + 0.1);
  });
  /** 発進台を離れてからの、1 刻みごとの機首の上下、方位（1 周しても 0 に戻さない）、傾き。操作は離れた時に始める */
  const attitudes = (d: Design, m: LaunchMethod, c: { pitch?: number; turn?: number }) => {
    const out: { pitch: number; heading: number; roll: number }[] = [];
    flight(d, m, { pilot: (s) => (s.phase === 'flight' ? c : {}), each: (s) => {
      if (s.phase === 'launch') return;
      const last = out.at(-1)?.heading ?? 0;
      out.push({ pitch: pitchOf(s), roll: rollOf(s), heading: last + ((((heading(s) - last + 180) % 360) + 360) % 360) - 180 });
    } });
    return out;
  };
  /** 無操作との差。操作した側を正とする */
  const versusIdle = (d: Design, m: LaunchMethod, axis: 'pitch' | 'turn', sign: 1 | -1, key: 'pitch' | 'heading' | 'roll') => {
    const [a, b] = [attitudes(d, m, { [axis]: sign }), attitudes(d, m, {})];
    return a.slice(0, Math.min(a.length, b.length)).map((x, i) => (x[key] - b[i]![key]) * sign);
  };
  /** 最後に操作した側へ変わった刻み。ここから着水までは、操作した側を向き続けている */
  const settledAt = (swing: number[]): number => swing.reduce((at, x, i) => (x <= 0 ? i + 1 : at), 0);
  /** 逆振れと期限の判定。turnedAt は、操作した側へ向いた秒 */
  const checkSwing = (swing: number[], turnedAt: number, name: string): void => {
    const reverse = Math.max(0, ...swing.slice(0, turnedAt * 120).map((x) => -x));
    expect(reverse, `${name} 逆振れ`).toBeLessThanOrEqual(1);
    expect(turnedAt, `${name} 期限（逆振れ ${reverse.toFixed(2)} 度）`).toBeLessThanOrEqual(reverse <= 0.5 ? 10 : 5);
  };
  const CASES = NO_RUDDER.flatMap(([name, d]) => METHODS.map((m) => [name, m, d] as const));
  test.each(CASES)('AC-2-09 %s、%s: 上下の操作で、期限までに機首が操作した側へ向く', (name, m, d) => {
    for (const sign of [1, -1] as const) {
      const swing = versusIdle(d, m, 'pitch', sign, 'pitch');
      const first = swing.findIndex((x) => x > 0);
      expect(first, `${name} ${sign}`).toBeGreaterThanOrEqual(0);
      checkSwing(swing, first / 120, `${name} ${sign}`);
    }
  });
  test.each(CASES)('AC-2-09 %s、%s: 左右の操作で、期限までに機首が操作した側へ向き、着水まで保つ', (name, m, d) => {
    for (const sign of [1, -1] as const) {
      const swing = versusIdle(d, m, 'turn', sign, 'heading');
      expect(swing.at(-1)!, `${name} ${sign} 着水時`).toBeGreaterThan(0);
      checkSwing(swing, settledAt(swing) / 120, `${name} ${sign}`);
    }
  });
  test.each(CASES)('AC-2-09 %s、%s: 左右の操作で、機体が操作した側へ傾く', (name, m, d) => {
    for (const sign of [1, -1] as const) {
      const roll = versusIdle(d, m, 'turn', sign, 'roll');
      const turned = settledAt(versusIdle(d, m, 'turn', sign, 'heading'));
      for (let i = 60; i <= Math.max(60, turned); i++) expect(roll[i]!, `${name} ${sign} ${(i / 120).toFixed(2)} 秒`).toBeGreaterThan(0);
    }
  });

  /** 操作で生じる重心まわりのモーメントの増分。縦は x、左右は z と y の合成 */
  const moments = (d: Design, s: Pick<SimState, 'bodyShift' | 'controls'>, axis: 'pitch' | 'turn') => {
    const model = buildCraft(d);
    const speed = 8.95;
    const at = (bodyShift: { x: number; z: number }, controls: Record<string, number>) =>
      computeAero(poseCraft(model, { ...FLIGHT_POSE, bodyShift }), { velocity: vec(0, 0, -speed), omega: vec(), controls }).moment;
    const a = at(s.bodyShift, Object.fromEntries(s.controls.map((c) => [c.partId, c.deg * DEG])));
    const b = at({ x: 0, z: 0 }, {});
    return axis === 'pitch' ? Math.abs(a.x - b.x) : Math.hypot(a.y - b.y, a.z - b.z);
  };
  /** 操作量が最大に達するまでの秒数 */
  const timeToFull = (d: Design, c: { pitch?: number; turn?: number }) => {
    const sim = createSimulation(d, 'push', { start: levelStart(8.9, 300) });
    const size = (s: SimState) => Math.abs(s.bodyShift.x) + Math.abs(s.bodyShift.z) + s.controls.reduce((n, x) => n + Math.abs(x.deg), 0);
    const all: number[] = [];
    run(sim, 3, { pilot: () => c, each: (s) => all.push(size(s)) });
    return (all.findIndex((x) => x >= all.at(-1)! - 1e-9) + 1) / 120;
  };
  test.each([['pitch', SAMPLE_GLIDER], ['turn', SAMPLE_GLIDER], ['pitch', SAMPLE_PROP], ['turn', SAMPLE_PROP]] as const)(
    'AC-2-10 体重移動は舵より、効き目の最大値が小さく、最大までの時間が長い（%s、%o）', (axis, d) => {
      const c = { [axis]: 1 };
      const rudder = moments(d, airborne(d, 3, c), axis);
      const body = moments(cut(d), airborne(cut(d), 3, c), axis);
      expect(body).toBeGreaterThan(5);
      expect(body).toBeLessThan(rudder);
      expect(timeToFull(cut(d), c)).toBeGreaterThan(timeToFull(d, c) + 0.1);
    });
  test('AC-2-10 体を動かせる幅が狭いほど、効き目が小さい', () => {
    for (const axis of ['pitch', 'turn'] as const) {
      const effect = [1, 0.6, 0.2].map((mobility) => {
        const d = edit(cut(SAMPLE_GLIDER), (c) => { c.pilot.mobility = mobility; });
        return moments(d, airborne(d, 3, { [axis]: 1 }), axis);
      });
      expect(effect[1]!).toBeLessThan(effect[0]!);
      expect(effect[2]!).toBeLessThan(effect[1]!);
    }
  });
  // 不具合 B-11
  test.each([['turn', 'rudder'], ['pitch', 'elevator']] as const)('AC-2-09 %s: 最大の角度が 0 度の舵は効く舵に数えず、体重移動で向きが変わる', (axis, id) => {
    const d = edit(SAMPLE_GLIDER, (_, p) => { p<ControlPart>(id).maxDeg = 0; });
    const s = airborne(d, 8, { [axis]: 1 });
    expect(degOf(s, id)).toBe(0);
    expect(Math.abs(axis === 'turn' ? s.bodyShift.x : s.bodyShift.z)).toBeGreaterThan(0.05);
    const idle = airborne(d, 8, {});
    if (axis === 'turn') expect(heading(s) - heading(idle)).toBeGreaterThan(1);
    // 上下は、波打つ飛行で後から戻るため、途中の最大で見る
    else expect(Math.max(...[1, 2, 3].map((t) => pitchOf(airborne(d, t, { pitch: 1 })) - pitchOf(airborne(d, t, {}))))).toBeGreaterThan(1);
    expect(airborne(SAMPLE_GLIDER, 8, { [axis]: 1 }).bodyShift).toEqual({ x: 0, z: 0 });
  });
  test('AC-2-11 体が固定され、効く舵もなければ、操作しても飛行結果が変わらない', () => {
    for (const base of [cut(SAMPLE_GLIDER), cut(SAMPLE_PROP), SAMPLE_BODY]) {
      const d = edit(base, (c) => { c.pilot.mobility = 0; });
      for (const c of [{ pitch: 1, turn: 1 }, { pitch: -1, turn: -1 }]) {
        expect(flight(d, 'push', { pilot: () => c }).result).toEqual(flight(d, 'push').result);
      }
    }
  });
});
