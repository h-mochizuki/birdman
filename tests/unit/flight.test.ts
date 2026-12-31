import { describe, expect, test } from 'vitest';
import { SAMPLES, SAMPLE_ARM, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { ControlPart, Design, TransmissionPart, WingPart, WirePart } from '../../src/core/design/types';
import { type Vec3, quatFromAxisAngle, rotate, vec } from '../../src/core/math';
import { type SimState, createSimulation, levelStart } from '../../src/core/physics/sim';
import { TUNING, makeTuning } from '../../src/core/tuning';
import { edit, flight, idle, pitchOf, rollOf, run, speedOf } from './helpers';

const air = (d: Design, speed: number, height = 100) => createSimulation(d, 'push', { start: levelStart(speed, height) });
const noControls = (d: Design) => edit(d, (c) => { c.parts = c.parts.filter((p) => p.type !== 'wire' || p.use !== 'control'); });

describe('つり合いと安定', () => {
  test.each([[SAMPLE_GLIDER, 8.5], [SAMPLE_PROP, 7.8]])('$name は手計算の速度の 10% 以内で飛ぶ', (d, v) => {
    let sum = 0;
    let n = 0;
    run(air(d, v, 200), 30, { each: (s) => { sum += speedOf(s); n++; } });
    expect(Math.abs(sum / n / v - 1)).toBeLessThan(0.1);
  });
  test('左右対称の機体は横にずれない', () => {
    for (const d of SAMPLES.slice(0, 2)) expect(Math.abs(flight(d, 'push').result!.position.x)).toBeLessThan(0.1);
  });
  test('小さい翼の側へ曲がり、左右を入れ替えると軌跡も反転する', () => {
    const uneven = (small: 'left' | 'right') => edit(SAMPLE_GLIDER, (c, p) => {
      const w = p<WingPart>('wing');
      c.parts = c.parts.filter((x) => x.id !== 'wing' && x.type !== 'wire');
      c.parts.push({ ...w, id: 'l', side: 'left', span: small === 'left' ? 8.5 : 9 }, { ...w, id: 'r', side: 'right', span: small === 'right' ? 8.5 : 9 });
    });
    const r = run(air(uneven('right'), 9), 6);
    const l = run(air(uneven('left'), 9), 6);
    expect(r.position.x).toBeGreaterThan(0.5);
    expect(l.position.x).toBeCloseTo(-r.position.x, 6);
  });
  test('重心を後ろへ移すと、基準の機体では起きない失速が起きる', () => {
    // 翼を前へ動かすと、重心は翼に対して後ろになる
    const rear = edit(SAMPLE_GLIDER, (_, p) => { p('wing').position.z -= 0.2; });
    expect(flight(SAMPLE_GLIDER, 'push').state.maxAlphaDeg).toBeLessThan(10);
    expect(flight(rear, 'push').state.maxAlphaDeg).toBeGreaterThan(19);
  });
  test('速く送り出すと、高度の山が 2 回以上現れる', () => {
    let peaks = 0;
    let a = 0;
    let b = 0;
    run(air(SAMPLE_GLIDER, 12), 40, { each: (s) => { if (b > a && b > s.position.y) peaks++; a = b; b = s.position.y; } });
    expect(peaks).toBeGreaterThanOrEqual(2);
  });
  test('重心と初速の条件によって、無操作で宙返りする', () => {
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
      run(air(craft(wingZ), speed, 150), 10, { each: (s) => { sum += (s.omega.x / 120) * (180 / Math.PI); max = Math.max(max, sum); } });
      return max;
    };
    expect(turned(-0.1, 30)).toBeGreaterThan(360);
    expect(turned(0, 15)).toBeLessThan(45);
  });
  test('失速中は小さな回転が強まり、失速前は弱まる', () => {
    const rollRate = (alpha: number): number => {
      const sim = createSimulation(SAMPLE_GLIDER, 'push', { start: { ...levelStart(8.9, 300, alpha - 5), omega: vec(0, 0, -0.1) } });
      return Math.abs(run(sim, 0.3).omega.z);
    };
    expect(rollRate(3)).toBeLessThan(0.05);
    expect(rollRate(17)).toBeGreaterThan(0.2);
  });
  test('どの姿勢から始めても、有限の値のまま進む', () => {
    const poses = [
      quatFromAxisAngle(vec(0, 0, 1), Math.PI), quatFromAxisAngle(vec(1, 0, 0), Math.PI / 2),
      quatFromAxisAngle(vec(1, 0, 0), -Math.PI / 2), quatFromAxisAngle(vec(0, 0, 1), Math.PI / 2),
    ];
    for (const d of SAMPLES) for (const q of poses) for (const v of [0, 10]) {
      const s = run(createSimulation(d, 'push', { start: { ...levelStart(v, 700), q } }), 10);
      for (const x of [s.position.x, s.position.y, s.position.z, s.q.w, speedOf(s)]) expect(Number.isFinite(x)).toBe(true);
      expect(speedOf(s)).toBeLessThan(80);
    }
  });
  test('無重力で空気もなければ、エネルギーが保たれる', () => {
    const sim = createSimulation(SAMPLE_GLIDER, 'push', {
      start: { ...levelStart(10, 100), omega: vec(0.5, 0.3, 0.2) }, tuning: { env: { rho: 1e-9, g: 0 } },
    });
    const before = sim.state;
    const s = run(sim, 5);
    expect(speedOf(s)).toBeCloseTo(speedOf(before), 3);
    const w0 = Math.hypot(before.omega.x, before.omega.y, before.omega.z);
    expect(Math.hypot(s.omega.x, s.omega.y, s.omega.z)).toBeGreaterThan(w0 * 0.3);
  });
});

describe('発進', () => {
  const launch = (d: Design, m: 'run' | 'push' | 'catapult', each?: (s: SimState) => void) => flight(d, m, { each });
  test('台は高さ 10 m、助走 10 m', () => {
    expect([TUNING.launch.height, TUNING.launch.runway]).toEqual([10, 10]);
    expect(createSimulation(SAMPLE_GLIDER, 'push').state.position.z).toBeCloseTo(10, 9);
  });
  test('押す力は台を離れると 0 になる', () => {
    let onDeck = 0;
    launch(SAMPLE_GLIDER, 'push', (s) => {
      if (s.phase === 'launch') onDeck = Math.max(onDeck, s.externalForce);
      else expect(s.externalForce).toBe(0);
    });
    expect(onDeck).toBeGreaterThan(300);
  });
  test('方法ごとに離陸速度と飛距離が異なる', () => {
    const [r, p, c] = (['run', 'push', 'catapult'] as const).map((m) => flight(SAMPLE_GLIDER, m).result!);
    expect(r!.takeoffSpeed).toBeLessThan(p!.takeoffSpeed);
    expect(p!.takeoffSpeed).toBeLessThan(c!.takeoffSpeed);
    expect(new Set([r, p, c].map((x) => Math.round(x!.distance))).size).toBe(3);
  });
  test('自走の離陸速度は 10 m/s 以下で、重いほど遅い', () => {
    const v = (d: Design) => flight(d, 'run').result!.takeoffSpeed;
    const heavy = edit(SAMPLE_GLIDER, (_, p) => { p<WingPart>('wing').material = 'aluminum'; });
    expect(v(SAMPLE_BODY)).toBeLessThanOrEqual(10);
    expect(v(heavy)).toBeLessThan(v(SAMPLE_GLIDER));
  });
  test('カタパルトの最大加速度は、押し出しより大きい', () => {
    const max = (m: 'push' | 'catapult') => {
      let a = 0;
      let before = 0;
      launch(SAMPLE_BODY, m, (s) => { if (s.phase === 'launch') { a = Math.max(a, (speedOf(s) - before) * 120); before = speedOf(s); } });
      return a;
    };
    expect(max('catapult')).toBeGreaterThan(max('push'));
  });
  test('自走の後、時間をかけて飛行姿勢へ移り、重心が変わる', () => {
    for (const posture of ['prone', 'legsDown'] as const) {
      const d = edit(SAMPLE_GLIDER, (c) => { c.pilot.posture = posture; });
      const cgs: Vec3[] = [];
      let first = 0;
      let done = 0;
      launch(d, 'run', (s) => {
        if (s.phase !== 'flight') return;
        cgs.push(s.cg);
        first ||= s.time;
        if (!done && s.postureBlend === 1) done = s.time;
      });
      expect(done - first).toBeCloseTo(1.5, 1);
      expect(Math.hypot(cgs[0]!.y - cgs[200]!.y, cgs[0]!.z - cgs[200]!.z)).toBeGreaterThan(0.02);
    }
  });
  test('折り返す前の距離は、コースの方向に進んだ分だけで、横へ飛んだ分を含まない', () => {
    const r = flight(SAMPLE_GLIDER, 'push', { pilot: () => ({ turn: 0.5 }) }).result!;
    expect(Math.abs(r.position.x)).toBeGreaterThan(1);
    expect(r.distance).toBeCloseTo(-r.position.z, 9);
  });
  test('風の強さは 3 m/s に制限される', () => {
    const d = (z: number) => flight(SAMPLE_BODY, 'push', { options: { wind: vec(0, 0, z) } }).result!.distance;
    expect(d(30)).toBeCloseTo(d(3), 9);
    expect(d(3)).toBeLessThan(d(0));
  });
});

describe('舵と体重移動', () => {
  const after = (d: Design, c: { pitch?: number; turn?: number }, t = 2) => run(air(d, 8.9), t, { pilot: () => c });
  test('上下と左右の操作が、その向きに効く', () => {
    for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) {
      const none = pitchOf(after(d, {}));
      expect(pitchOf(after(d, { pitch: 1 }))).toBeGreaterThan(none + 3);
      expect(pitchOf(after(d, { pitch: -1 }))).toBeLessThan(none - 3);
      const right = after(d, { turn: 1 }, 6);
      const left = after(d, { turn: -1 }, 6);
      expect(right.position.x).toBeGreaterThan(2);
      expect(rollOf(right)).toBeGreaterThan(3);
      expect(left.position.x).toBeCloseTo(-right.position.x, 6);
    }
  });
  test('短く曲がって手を離すと、傾きは増え続けず、逆の操作で戻せる', () => {
    for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) {
      const sim = air(d, 8.9, 300);
      const top = Math.abs(rollOf(run(sim, 2, { pilot: () => ({ turn: 1 }), hz: 1.5 })));
      let max = 0;
      run(sim, 20, { hz: 1.5, each: (s) => { max = Math.max(max, Math.abs(rollOf(s))); } });
      expect(max).toBeLessThan(top + 3);
      expect(Math.abs(rollOf(sim.state))).toBeLessThan(max);
      expect(rollOf(run(sim, 3, { pilot: () => ({ turn: -1 }), hz: 1.5 }))).toBeLessThan(0);
    }
  });
  test('翼は揚力でしなり、効果を切るとしならない', () => {
    const tips = (wingFlex: boolean) => run(createSimulation(SAMPLE_PROP, 'push', { start: levelStart(8, 100), effects: { wingFlex } }), 5)
      .wingFlex.filter((f) => f.partId === 'wing').map((f) => f.tip);
    const [left, right] = tips(true);
    expect(left).toBeGreaterThan(0.5);
    expect(left).toBeLessThan(2);
    expect(right).toBeCloseTo(left!, 9);
    expect(tips(false)).toEqual([0, 0]);
  });
  test('腕に羽を付けた機体は、体重移動で、操作した側へ機首が向く', () => {
    for (const m of ['run', 'push', 'catapult'] as const) {
      const heading = (turn: number) => {
        const f = rotate(flight(SAMPLE_ARM, m, { pilot: (s) => ({ turn: s.phase === 'flight' ? turn : 0 }) }).state.q, vec(0, 0, -1));
        return Math.atan2(f.x, -f.z);
      };
      expect(heading(1)).toBeGreaterThan(0.02);
      expect(heading(-1)).toBeCloseTo(-heading(1), 6);
    }
  });
  test('つながっていない舵は動かず、つなぎ方を変えると動く舵が変わる', () => {
    const deg = (d: Design, id: string, c: { pitch?: number; turn?: number }) => after(d, c, 1).controls.find((x) => x.partId === id)!.deg;
    expect(deg(SAMPLE_GLIDER, 'elevator', { pitch: 1 })).toBeCloseTo(-10, 9);
    expect(deg(noControls(SAMPLE_GLIDER), 'elevator', { pitch: 1 })).toBe(0);
    const swapped = edit(SAMPLE_GLIDER, (_, p) => { Object.assign(p<WirePart>('wire-rudder'), { pitchGain: 1, turnGain: 0 }); });
    expect(deg(swapped, 'rudder', { pitch: 1 })).toBeCloseTo(15, 9);
    expect(deg(swapped, 'rudder', { turn: 1 })).toBe(0);
  });
  test('エルロンで右へ傾く', () => {
    const d = edit(SAMPLE_GLIDER, (c) => {
      const aileron = (side: 'left' | 'right'): ControlPart => ({
        id: `ail-${side}`, name: 'エルロン', type: 'control', attach: { kind: 'part', partId: 'wing' }, hostId: 'wing', side,
        position: vec(), rotationDeg: vec(), from: 0.6, to: 1, chordRatio: 0.25, maxDeg: 15,
      });
      c.parts = c.parts.filter((p) => p.id !== 'wire-rudder');
      for (const side of ['left', 'right'] as const) {
        c.parts.push(aileron(side), {
          id: `w-${side}`, name: 'ワイヤー', type: 'wire', attach: { kind: 'harness' }, position: vec(), end: vec(0, 1, 0),
          rotationDeg: vec(), diameter: 0.001, targetId: `ail-${side}`, use: 'control', pitchGain: 0, turnGain: side === 'right' ? -1 : 1,
        });
      }
    });
    expect(rollOf(after(d, { turn: 1 }))).toBeGreaterThan(5);
  });
  test('効く舵がなければ体が動き、操作した側へ向く。舵より弱く、遅い', () => {
    const d = noControls(SAMPLE_GLIDER);
    const none = after(d, {});
    const up = after(d, { pitch: 1 });
    const right = after(d, { turn: 1 }, 10);
    expect(up.bodyShift.z).toBeCloseTo(0.15, 9);
    expect(up.cg.z).toBeGreaterThan(none.cg.z);
    expect(up.struggling).toBe(true);
    expect(right.cg.x).toBeGreaterThan(0.02);
    expect(rollOf(right)).toBeGreaterThan(0.5);
    expect(right.position.x).toBeGreaterThan(0.5);
    const gain = pitchOf(up) - pitchOf(none);
    expect(gain).toBeGreaterThan(1);
    expect(gain).toBeLessThan(pitchOf(after(SAMPLE_GLIDER, { pitch: 1 })) - pitchOf(after(SAMPLE_GLIDER, {})));
    const narrow = after(edit(d, (c) => { c.pilot.mobility = 0.4; }), { pitch: 1 });
    expect(pitchOf(narrow)).toBeLessThan(pitchOf(up));
  });
  test('生身は、どの発進方法でも、離れてすぐに操作した側へ傾き、逆へ変わらない', () => {
    for (const m of ['run', 'push', 'catapult'] as const) for (const sign of [1, -1]) {
      const rolls: number[] = [];
      flight(SAMPLE_BODY, m, { pilot: (s) => ({ turn: s.phase === 'flight' ? sign : 0 }), each: (s) => { if (s.phase !== 'launch') rolls.push(rollOf(s) * sign); } });
      expect(Math.min(...rolls), `${m} ${sign}`).toBeGreaterThan(-0.001);
      expect(rolls[60]!, `${m} ${sign}`).toBeGreaterThan(0.03);
      expect(Math.max(...rolls), `${m} ${sign}`).toBeLessThan(60);
    }
  });
  test('動く角度が 0 度の舵と、翼のない側の舵は効く舵に数えず、体重移動が働く', () => {
    const still = edit(SAMPLE_GLIDER, (_, p) => { p<ControlPart>('rudder').maxDeg = 0; });
    const missing = edit(SAMPLE_GLIDER, (_, p) => { p<WingPart>('htail').side = 'left'; p<ControlPart>('elevator').side = 'right'; });
    const turned = run(air(still, 9), 2, { pilot: () => ({ pitch: 1, turn: 1 }) });
    expect(turned.bodyShift.x).toBeGreaterThan(0.1);
    expect(turned.bodyShift.z).toBe(0); // エレベーターは効く
    expect(run(air(missing, 9), 1, { pilot: () => ({ pitch: 1 }) }).bodyShift.z).toBeGreaterThan(0.1);
    expect(run(air(SAMPLE_GLIDER, 9), 1, { pilot: () => ({ pitch: 1, turn: 1 }) }).bodyShift).toEqual({ x: 0, z: 0 });
  });
  test('体が固定され、効く舵もなければ、操作は飛行を変えない', () => {
    const d = edit(noControls(SAMPLE_GLIDER), (c) => { c.pilot.mobility = 0; });
    const a = flight(d, 'push', { pilot: () => ({ pitch: 1, turn: 1 }) }).result!;
    expect(a).toEqual(flight(d, 'push').result!);
  });
});

describe('漕ぎと体力', () => {
  test('滑空機はタップしても推力が 0', () => {
    run(createSimulation(SAMPLE_GLIDER, 'push'), 10, { hz: 2, each: (s) => expect(s.thrust).toBe(0) });
  });
  test('漕ぐと飛距離が伸び、推力と速度の積は脚の出力を超えない', () => {
    for (const m of ['run', 'push', 'catapult'] as const) {
      const limited = { tuning: { rules: { maxFlightTime: 60 } } };
      const pedal = flight(SAMPLE_PROP, m, {
        hz: 1.5, options: limited, each: (s) => { if (s.phase === 'flight') expect(s.thrust * speedOf(s)).toBeLessThanOrEqual(s.legPower + 1e-6); },
      });
      expect(pedal.result!.distance).toBeGreaterThan(flight(SAMPLE_PROP, m).result!.distance + 50);
    }
  });
  test('毎分 90 回転で、設計の出力とトルクに合い、高度を保てる', () => {
    const s = run(air(SAMPLE_PROP, 8.2), 30, { hz: 1.5 });
    expect(s.legPower).toBeGreaterThan(345);
    expect(s.legPower).toBeLessThan(385);
    expect(s.legTorque).toBeCloseTo(40, -1);
    expect(s.position.y).toBeGreaterThan(99);
  });
  test('伝達の効率に比例して、一定のリズムでの推力が変わる', () => {
    // 回転数を固定する代わりに、同じ速さで漕ぎ続けた後の、脚の仕事と推力の仕事の比で比べる
    const ratio = (efficiency: number) => {
      let [legs, pull] = [0, 0];
      const sim = createSimulation(SAMPLE_PROP, 'push', { start: levelStart(8, 200), tuning: { transmission: { chain: { efficiency } } } });
      run(sim, 20, { hz: 1.5, each: (s) => { if (s.time > 8) { legs += s.legPower; pull += s.thrust * -s.airVelocity.z; } } });
      return pull / legs;
    };
    const [high, low] = [ratio(0.95), ratio(0.7)];
    expect(high).toBeLessThan(0.95);
    expect(low / high).toBeCloseTo(0.7 / 0.95, 1);
    expect(low).toBeLessThan(high * 0.85);
  });
  test('伝達がつながっていなければ、プロペラは回らない', () => {
    const d = edit(SAMPLE_PROP, (_, p) => { p<TransmissionPart>('drive').propId = null; });
    run(air(d, 8), 5, { hz: 1.5, each: (s) => { expect(s.thrust).toBe(0); expect(s.propRpm).toBe(0); } });
  });
  test('速い漕ぎと乱れた漕ぎは、体力を多く使う', () => {
    const left = (gaps: number[]) => {
      const sim = air(SAMPLE_PROP, 8.2, 300);
      let next = 0;
      let k = 0;
      for (let i = 0; i < 20 * 120; i++) {
        const taps = i / 120 >= next ? 1 : 0;
        if (taps) next += gaps[k++ % gaps.length]!;
        sim.step({ ...idle, taps });
      }
      return sim.state.stamina;
    };
    const steady = left([0.7]);
    expect(left([0.5])).toBeLessThan(steady);
    expect(left([0.6, 0.8])).toBeLessThan(steady);
  });
  test('休むと少し回復し、上限を超えない', () => {
    const sim = air(SAMPLE_PROP, 8.2, 1000);
    const low = run(sim, 40, { hz: 1.8 }).stamina;
    const rested = run(sim, 60).stamina;
    expect(rested).toBeGreaterThan(low + 5);
    expect(rested).toBeLessThanOrEqual(low + 15.5);
  });
  test('体重移動は舵より多く体力を使い、腕の羽は支えるだけで減る', () => {
    const use = (d: Design, pitch: number) => 100 - run(air(d, 8.9), 3, { pilot: () => ({ pitch }) }).stamina;
    expect(use(SAMPLE_GLIDER, 0)).toBe(0);
    expect(use(SAMPLE_GLIDER, 0.5)).toBeGreaterThan(0);
    expect(use(noControls(SAMPLE_GLIDER), 0.5)).toBeGreaterThan(use(SAMPLE_GLIDER, 0.5));
    expect(use(SAMPLE_ARM, 0)).toBeGreaterThan(0);
  });
  test('体力が尽きると推力が消え、着水まで続く', () => {
    const tired = { tuning: { stamina: { pedal: 30 } } };
    const sim = flight(SAMPLE_PROP, 'push', { hz: 1.5, options: tired });
    expect(sim.state.exhausted).toBe(true);
    expect(sim.state.thrust).toBeLessThan(1);
    expect(sim.result!.outcome).toBe('landed');
    expect(sim.result!.distance).toBeGreaterThan(100);
  });
  test('体力が尽きると、腕の羽が上へ折れ、揚力が減る', () => {
    const lift = (armSupport: number) => run(
      createSimulation(SAMPLE_ARM, 'push', { start: levelStart(20, 200), tuning: { stamina: { armSupport } }, effects: { damage: false } }), 2);
    const tired = lift(1e5);
    expect(tired.armAngle).toBeGreaterThan(70);
    expect(rotate(tired.q, tired.velocity)).toBeDefined();
    expect(tired.position.y).toBeLessThan(lift(0).position.y);
  });
  test('生身は腕を振れるが、飛距離はほとんど変わらない', () => {
    for (const m of ['run', 'push', 'catapult'] as const) {
      const still = flight(SAMPLE_BODY, m);
      const flap = flight(SAMPLE_BODY, m, { hz: 3 });
      expect(flap.state.stamina).toBeLessThan(still.state.stamina);
      expect(Math.abs(flap.result!.distance - still.result!.distance)).toBeLessThan(1);
      expect(still.result!.distance).toBeGreaterThan(5);
    }
  });
});

test('調整値は変更できず、一部だけ差し替えた写しを作れる', () => {
  expect(() => { (TUNING.env as { g: number }).g = 1; }).toThrow();
  const t = makeTuning({ launch: { mu: 0.5 } });
  expect(t.launch.mu).toBe(0.5);
  expect(t.launch.height).toBe(10);
  expect(TUNING.launch.mu).toBe(0.1);
});
