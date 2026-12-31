// 段階 4（機体エディタ）の受け入れテスト。画面で確かめる分は tests/e2e/editor.spec.ts。
import * as THREE from 'three';
import { describe, expect, test, vi } from 'vitest';
import { buildCraft, designSummary } from '../../src/core/design/build';
import { MATERIALS } from '../../src/core/design/catalog';
import { addPart, disconnectControl, partOf, removePart, suggestGains, updatePart, wiresTo } from '../../src/core/design/edit';
import { SAMPLES, SAMPLE_ARM, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type {
  AirfoilId, Attach, ControlPart, Design, FloatPart, FramePart, InstrumentKind, InstrumentPart, LaunchMethod, MaterialId, Part, Posture, Segment, TransmissionPart, WheelPart,
  WingPart, WirePart,
} from '../../src/core/design/types';
import { validateDesign } from '../../src/core/design/validate';
import { instrumentLegibility, instrumentValues, readableInstruments, yawStringDirection } from '../../src/core/instruments';
import { DEG, IDENTITY, type Vec3, add, attitudeDeg, dot, length, lerpVec, rotate, rotateInv, sub, vec } from '../../src/core/math';
import { type Flow, computeAero } from '../../src/core/physics/aero';
import { FLIGHT_POSE, type PoseState, poseCraft } from '../../src/core/physics/pose';
import { type SimOptions, createSimulation, levelStart } from '../../src/core/physics/sim';
import { TUNING } from '../../src/core/tuning';
import { pilotCamera, projectPoint } from '../../src/core/view';
import { CraftMesh } from '../../src/render/craftMesh';
import { gainText } from '../../src/ui/editor/tabs';
import { edit, flight, run, speedOf } from '../unit/helpers';
import { randomDesign } from '../unit/randomDesigns';

const METHODS: LaunchMethod[] = ['run', 'push', 'catapult'];
const LEVEL: Flow = { velocity: vec(0, 0, -9), omega: vec() };
const aero = (d: Design, flow: Partial<Flow> = {}) => computeAero(poseCraft(buildCraft(d)), { ...LEVEL, ...flow });
const drag = (d: Design): number => aero(d).force.z;
const massOf = (d: Design): number => designSummary(d).mass;
const withParts = (d: Design, ...parts: Part[]): Design => ({ ...d, parts: [...d.parts, ...parts] });
const HARNESS: Attach = { kind: 'harness' };
const wheel = (id: string, position: Vec3, attach: Attach = HARNESS): WheelPart =>
  ({ id, name: id, type: 'wheel', attach, position, rotationDeg: vec(), radius: 0.1 });
const dial = (kind: InstrumentKind, position: Vec3, rotationDeg = vec()): InstrumentPart =>
  ({ id: kind, name: kind, type: 'instrument', attach: HARNESS, position, rotationDeg, kind });
const drive = (over: Partial<TransmissionPart>, d = SAMPLE_PROP): Design => edit(d, (_, p) => { Object.assign(p('drive'), over); });

describe('AC-4-05 操縦者と、人体への取り付け', () => {
  test('AC-4-05 パーツがなくても、操縦者 1 人分の重量がある', () => {
    expect(massOf(SAMPLE_BODY)).toBeCloseTo(60, 6);
    for (const d of SAMPLES) expect(buildCraft(d).body.map((b) => b.segment).sort()).toEqual(['armL', 'armR', 'head', 'legL', 'legR', 'torso']);
  });
  /** 姿勢を変えたときの、パーツと、体の部位の動き */
  const moved = (segment: Segment | null, pose: Partial<PoseState>): { part: number; body: number } => {
    const attach: Attach = segment ? { kind: 'segment', segment } : HARNESS;
    const model = buildCraft(withParts(SAMPLE_BODY, wheel('w', vec(0.4, 0.1, 0.2), attach)));
    const [a, b] = [poseCraft(model, FLIGHT_POSE), poseCraft(model, { ...FLIGHT_POSE, ...pose })];
    const gap = (find: (m: (typeof a.masses)[number]) => boolean) => length(sub(a.masses.find(find)!.pos, b.masses.find(find)!.pos));
    return { part: gap((m) => m.partId === 'w'), body: segment ? gap((m) => m.partId === null && m.segment === segment) : 0 };
  };
  test('AC-4-05 胴、腕、脚に付けたパーツは、その部位が動くときに動き、機体に付けたパーツは動かない', () => {
    for (const s of ['torso', 'armL', 'armR', 'legL', 'legR'] as const) {
      expect(validateDesign(withParts(SAMPLE_BODY, wheel('w', vec(), { kind: 'segment', segment: s }))).ok).toBe(true);
      const poses: Partial<PoseState>[] = [{ bodyShift: { x: 0.1, z: 0 } }, { bodyShift: { x: 0, z: 0.1 } }, { postureBlend: 0 }, { postureBlend: 0.5 }, { armAngle: -30 }];
      let count = 0;
      for (const pose of poses) {
        const { part, body } = moved(s, pose);
        if (body > 0.01) count++;
        expect(part > 0.01, `${s} ${JSON.stringify(pose)}`).toBe(body > 0.01);
      }
      expect(count, s).toBeGreaterThanOrEqual(2);
    }
    expect(moved(null, { bodyShift: { x: 0.1, z: 0.1 }, postureBlend: 0, armAngle: -30 }).part).toBe(0);
  });
  test('AC-4-05 体に付けたパーツにさらに付けたパーツも、体と一緒に動く', () => {
    const frame: FramePart = { id: 'f', name: 'f', type: 'frame', attach: { kind: 'segment', segment: 'legR' }, position: vec(0, 0, 1), end: vec(0, 0, 2), rotationDeg: vec(), diameter: 0.05, material: 'carbon' };
    const model = buildCraft(withParts(SAMPLE_BODY, frame, wheel('w', vec(0, 0, 2), { kind: 'part', partId: 'f' })));
    const pos = (x: number) => poseCraft(model, { ...FLIGHT_POSE, bodyShift: { x, z: 0 } }).masses.find((m) => m.partId === 'w')!.pos;
    expect(pos(0.1).x - pos(0).x).toBeCloseTo(0.1, 6);
  });
});

test('AC-4-06 姿勢によって、重心、空気抵抗、視点が互いに変わる', () => {
  for (const base of [SAMPLE_BODY, SAMPLE_GLIDER]) {
    const of = (posture: Posture) => {
      const d = edit(base, (c) => { c.pilot.posture = posture; });
      const c = pilotCamera({ position: vec(), q: IDENTITY, postureBlend: 1, bodyShift: { x: 0, z: 0 } }, posture, 1);
      return { cg: designSummary(d).cg, drag: drag(d), eye: c.position };
    };
    const all = (['prone', 'sit', 'legsDown'] as const).map(of);
    for (const [a, b] of [[0, 1], [0, 2], [1, 2]] as const) {
      expect(length(sub(all[a]!.cg, all[b]!.cg))).toBeGreaterThan(0.02);
      expect(length(sub(all[a]!.eye, all[b]!.eye))).toBeGreaterThan(0.05);
      expect(Math.abs(all[a]!.drag / all[b]!.drag - 1)).toBeGreaterThan(0.01);
    }
  }
});

describe('AC-4-07 初期パーツ', () => {
  test('AC-4-07 すべての種類を付けられ、飛行の計算の重量が増え、飛べる', () => {
    for (const type of ['wing', 'hTail', 'vTail', 'control', 'frame', 'pedal', 'transmission', 'propeller', 'wheel', 'float', 'wire', 'instrument'] as const) {
      const r = addPart(SAMPLE_GLIDER, type)!;
      expect(validateDesign(r.design).ok, type).toBe(true);
      const mass = (d: Design) => createSimulation(d, 'push').state.mass;
      expect(mass(r.design), type).toBeGreaterThan(mass(SAMPLE_GLIDER));
      expect(flight(r.design, 'push').result!.distance, type).toBeGreaterThan(20);
    }
  });
  test('AC-4-07 車輪とフロートは、大きいほど重量と空気抵抗が増える', () => {
    const float = (diameter: number): FloatPart => ({ id: 'f', name: 'f', type: 'float', attach: HARNESS, position: vec(0, -0.4, 0), rotationDeg: vec(), length: 1.5, diameter });
    const cases: [Part, Part][] = [[wheel('w', vec(0, -0.5, 0)), { ...wheel('w', vec(0, -0.5, 0)), radius: 0.3 }], [float(0.2), float(0.5)]];
    for (const d of [SAMPLE_GLIDER, SAMPLE_PROP, SAMPLE_BODY]) for (const [small, large] of cases) {
      const [a, b] = [withParts(d, small), withParts(d, large)];
      expect(massOf(a)).toBeGreaterThan(massOf(d));
      expect(massOf(b)).toBeGreaterThan(massOf(a));
      expect(drag(a)).toBeGreaterThan(drag(d));
      expect(drag(b)).toBeGreaterThan(drag(a));
    }
  });
});

describe('AC-4-08 翼の設定', () => {
  const wing = (over: Partial<WingPart>) => edit(SAMPLE_GLIDER, (_, p) => { Object.assign(p('wing'), over); });
  const lift = (over: Partial<WingPart>, flow: Partial<Flow> = {}) => aero(wing(over), flow).wingForce.y;
  test('AC-4-08 幅、翼弦、翼型を変えると、揚力がその向きに変わる', () => {
    expect(lift({ span: 22 })).toBeGreaterThan(lift({}) * 1.1);
    expect(lift({ chord: 1.4 })).toBeGreaterThan(lift({}) * 1.1);
    const foil = (airfoil: AirfoilId) => lift({ airfoil });
    expect(foil('highLift')).toBeGreaterThan(foil('cambered'));
    expect(foil('cambered')).toBeGreaterThan(foil('reflex'));
    expect(foil('reflex')).toBeGreaterThan(foil('symmetric'));
  });
  test('AC-4-08 上反角が大きいほど、横滑りしたときに滑った側の翼が持ち上がる', () => {
    // 右へ滑る。右の翼が上がる向きは +Z まわり
    const roll = (dihedralDeg: number) => aero(wing({ dihedralDeg }), { velocity: vec(1.5, 0, -9) }).moment.z;
    expect(roll(5)).toBeGreaterThan(roll(0));
    expect(roll(10)).toBeGreaterThan(roll(5));
    expect(roll(-5)).toBeLessThan(roll(0));
  });
  test('AC-4-08 どの項目を変えても、同じ条件の飛行の結果が変わる', () => {
    const base = flight(SAMPLE_GLIDER, 'push').result!.distance;
    const changes: Partial<WingPart>[] = [{ span: 16 }, { chord: 1 }, { airfoil: 'highLift' }, { dihedralDeg: 0 }, { material: 'aluminum' }, { taper: 0.6 }, { spar: 1.5 }];
    for (const over of changes) expect(Math.abs(flight(wing(over), 'push').result!.distance - base), JSON.stringify(over)).toBeGreaterThan(0.1);
  });
});

test('AC-4-09 寸法が大きいと重い。軽い材質ほど軽く、耐えられる負荷が小さい', () => {
  const order = (Object.keys(MATERIALS) as MaterialId[]).sort((a, b) => MATERIALS[a].wingDensity - MATERIALS[b].wingDensity);
  expect(order).toHaveLength(5);
  for (const id of ['wing', 'boom']) {
    const of = (over: Partial<WingPart> | Partial<FramePart>) => {
      const d = edit(SAMPLE_GLIDER, (_, p) => { Object.assign(p(id), over); });
      const sim = createSimulation(d, 'push', { start: levelStart(9, 50) });
      run(sim, 0.05);
      return { mass: massOf(d), limit: Math.max(...sim.state.partLoads.filter((l) => l.partId === id).map((l) => l.limit)) };
    };
    const all = order.map((material) => of({ material }));
    for (let i = 1; i < all.length; i++) {
      expect(all[i]!.mass, `${id} ${order[i]}`).toBeGreaterThan(all[i - 1]!.mass);
      expect(all[i]!.limit, `${id} ${order[i]}`).toBeGreaterThan(all[i - 1]!.limit);
    }
    const bigger: (Partial<WingPart> | Partial<FramePart>)[] = id === 'wing' ? [{ span: 20 }, { chord: 1.2 }, { spar: 1.2 }] : [{ diameter: 0.12 }, { end: vec(0, 0.45, 5.5) }];
    for (const over of bigger) expect(of(over).mass, JSON.stringify(over)).toBeGreaterThan(of({}).mass);
  }
});

test('AC-4-10 総重量、重心、翼面積の表示が、飛行の計算で使う値と一致する', () => {
  let count = 0;
  const random = Array.from({ length: 60 }, (_, i) => randomDesign(9000 + i)).filter((d) => validateDesign(d).ok);
  for (const d of [...SAMPLES, ...random]) {
    const s = createSimulation(d, 'push').state;
    const shown = designSummary(d);
    expect(shown.mass).toBeCloseTo(s.mass, 9);
    expect(length(sub(shown.cg, s.cg)), d.id).toBeLessThan(1e-9);
    // 主翼の面積。台形の手計算と、空気力の区間の合計
    const wings = d.parts.filter((p): p is WingPart => p.type === 'wing');
    expect(shown.wingArea).toBeCloseTo(wings.reduce((a, w) => a + (w.span * w.chord * (1 + w.taper)) / 2, 0), 6);
    const ids = new Set(wings.map((w) => w.id));
    expect(shown.wingArea).toBeCloseTo(buildCraft(d).sections.filter((x) => ids.has(x.partId)).reduce((a, x) => a + x.area, 0), 6);
    count++;
  }
  expect(count).toBeGreaterThan(50);
});

test('AC-4-11 ワイヤーを加えると、重量と空気抵抗が増える。太いほど増える', () => {
  const wire = (use: WirePart['use'], targetId: string, diameter: number): WirePart => ({
    id: 'new', name: 'new', type: 'wire', attach: HARNESS, position: vec(0, 0, -0.3), end: vec(2, 0.6, 0), rotationDeg: vec(), diameter, targetId, use,
    pitchGain: 0, turnGain: use === 'control' ? -1 : 0,
  });
  for (const [use, target] of [['control', 'rudder'], ['brace', 'wing'], ['sight', '']] as const) {
    const [thin, thick] = [withParts(SAMPLE_GLIDER, wire(use, target, 0.001)), withParts(SAMPLE_GLIDER, wire(use, target, 0.003))];
    expect(validateDesign(thin).ok, use).toBe(true);
    expect(massOf(thin)).toBeGreaterThan(massOf(SAMPLE_GLIDER));
    expect(massOf(thick)).toBeGreaterThan(massOf(thin));
    // 風に直角な細い棒の抗力係数は 1 前後。少なくともその半分は増える
    const least = (diameter: number) => 0.5 * 0.5 * 1.2 * 9 ** 2 * Math.hypot(2, 0.6) * diameter;
    expect(drag(thin) - drag(SAMPLE_GLIDER)).toBeGreaterThan(least(0.001));
    expect(drag(thick) - drag(thin)).toBeGreaterThan(least(0.002));
  }
});

test('AC-4-11 逆さの尾翼と、主翼の全幅の舵でも、つなぎ方の言葉が、発進して操作した結果と合う（B-14）', () => {
  const upsideDown = (id: string) => edit(SAMPLE_GLIDER, (_, p) => { p<WingPart>(id).rotationDeg.z = 180; });
  // 主翼に舵を加え、右の 1 枚だけを残して、両側の全幅に広げる。エレベーターは動かさない
  const added = disconnectControl(addPart(SAMPLE_GLIDER, 'control', 'wing')!.design, 'elevator');
  const [flap, other] = added.parts.filter((p) => p.type === 'control' && p.hostId === 'wing');
  const fullSpan = updatePart(removePart(added, other!.id), flap!.id, { side: 'both', from: 0, to: 1 } as Partial<ControlPart>);
  // 期待する後ろの縁の向きは、機首を上げる、または右へ曲げるのに要る空気力の向きから決めた
  for (const [name, base, id, key, words] of [
    ['逆さの水平尾翼', upsideDown('htail'), 'elevator', 'pitch', ['上へ', '機首が上がる', '機首が下がる']],
    ['下向きの垂直尾翼', upsideDown('vtail'), 'rudder', 'turn', ['右へ', '右へ曲がる', '左へ曲がる']],
    ['主翼の全幅の舵', fullSpan, flap!.id, 'pitch', ['下へ', '機首が上がる', '機首が下がる']],
  ] as const) {
    expect(validateDesign(base).ok, name).toBe(true);
    const gainKey = key === 'pitch' ? 'pitchGain' : 'turnGain';
    const best = suggestGains(base, partOf(base, id) as ControlPart);
    for (const sign of [1, -1] as const) {
      const gain = best[gainKey] * sign;
      const d = updatePart(base, wiresTo(base, id)[0]!.id, { pitchGain: 0, turnGain: 0, [gainKey]: gain } as Partial<WirePart>);
      const text = gainText(d, id, gainKey, gain);
      expect(text, name).toContain(sign > 0 ? words[1] : words[2]);
      expect(text.includes('操作と逆'), name).toBe(sign < 0);
      if (sign > 0) expect(text, name).toContain(`後ろの縁が${words[0]}`);
      for (const method of METHODS) {
        // 離れて 1 秒後から 1 秒間操作し、無操作と比べる
        const after = (v: number) => {
          const sim = createSimulation(d, method, { wind: vec() });
          let flown = 0;
          while (!sim.result && flown < 240) {
            const flying = sim.state.phase === 'flight';
            const on = flying && flown >= 120 ? v : 0;
            sim.step({ pitch: 0, turn: 0, [key]: on, taps: 0 });
            if (flying) flown++;
          }
          expect(sim.result, `${name} ${method}`).toBeNull();
          return attitudeDeg(sim.state.q);
        };
        const [on, off] = [after(1), after(0)];
        const change = key === 'pitch' ? on.pitch - off.pitch : off.yaw - on.yaw;
        expect(change * sign, `${name} ${method}`).toBeGreaterThan(1);
      }
    }
  }
});

describe('AC-4-12 伝達方式', () => {
  const KINDS = ['chain', 'belt', 'shaft'] as const;
  /** gaps の間隔で seconds 秒漕ぎ、推力の平均、壊れたか、負荷の最大を返す */
  const pedal = (d: Design, gaps: number[], seconds: number) => {
    const sim = createSimulation(d, 'push', { start: levelStart(8, 150) });
    let [next, k, thrust, load] = [0, 0, 0, 0];
    for (let i = 0; i < seconds * 120 && !sim.result; i++) {
      let taps = 0;
      if (i / 120 >= next - 1e-9) { taps = 1; next += gaps[k++ % gaps.length]!; }
      sim.step({ pitch: 0, turn: 0, taps });
      thrust += sim.state.thrust / (seconds * 120);
      load = Math.max(load, sim.state.partLoads.find((l) => l.partId === 'drive')?.ratio ?? 0);
    }
    return { thrust, load, broken: sim.state.broken.some((b) => b.partId === 'drive') };
  };
  test('AC-4-12 重量と伝達効率が互いに異なる', () => {
    const all = KINDS.map((method) => ({ mass: massOf(drive({ method })), efficiency: buildCraft(drive({ method })).drive!.efficiency }));
    for (const key of ['mass', 'efficiency'] as const) expect(new Set(all.map((x) => x[key].toFixed(4))).size).toBe(3);
  });
  test('AC-4-12 重量が同じで伝達効率だけが高いと、同じ漕ぎ方での推力が大きく、体力の減りは少ない', () => {
    // 方式を替えると重量も変わり、飛ぶ速さと推力に影響するため、効率だけを変えて比べる
    for (const hz of [1, 1.4, 1.8]) {
      const all = KINDS.map((m) => TUNING.transmission[m].efficiency).sort().map((efficiency) => {
        const sim = createSimulation(SAMPLE_PROP, 'push', { start: levelStart(8, 150), tuning: { transmission: { chain: { efficiency } } } });
        let thrust = 0;
        run(sim, 15, { hz, each: (s) => { thrust += s.thrust; } });
        return { thrust, stamina: sim.state.stamina };
      });
      for (let i = 1; i < 3; i++) {
        expect(all[i]!.thrust).toBeGreaterThan(all[i - 1]!.thrust);
        expect(all[i]!.stamina).toBeGreaterThan(all[i - 1]!.stamina);
      }
    }
  });
  test('AC-4-12 壊れ方が互いに異なる。チェーンは乱れたリズム、ベルトは重いペダル、シャフトは長さに弱い', () => {
    const even = [1 / 1.5];
    const uneven = [0.25, 1.1];
    const far = (method: TransmissionPart['method']) => edit(drive({ method }), (_, p) => { p('pedal').position = vec(0, -0.05, 3); p('drive').position = vec(0, 0.45, 8); });
    const broken = (f: (m: TransmissionPart['method']) => boolean) => KINDS.filter(f);
    // 一定のリズムの標準の機体では、どれも壊れない
    expect(broken((method) => pedal(drive({ method }), even, 12).broken)).toEqual([]);
    const growth = (f: (m: TransmissionPart['method']) => number) => KINDS.map((m) => f(m) / pedal(drive({ method: m }), even, 12).load);
    const [chainU, beltU, shaftU] = growth((method) => pedal(drive({ method }), uneven, 12).load);
    expect(chainU!).toBeGreaterThan(beltU! * 1.1);
    expect(chainU!).toBeGreaterThan(shaftU! * 1.1);
    const [chainL, beltL, shaftL] = growth((method) => pedal(far(method), even, 12).load);
    expect(shaftL!).toBeGreaterThan(chainL! * 1.1);
    expect(shaftL!).toBeGreaterThan(beltL! * 1.1);
    // 速く漕いで強く踏むと、ベルトだけが切れる。さらに重いギアでは、シャフトも壊れる
    expect(broken((method) => pedal(drive({ method }), [1 / 2], 12).broken)).toEqual(['belt']);
    expect(broken((method) => pedal(drive({ method, gearRatio: 2 }), [1 / 1.8], 12).broken)).toEqual(['belt', 'shaft']);
    // 大きく乱れたリズムでは、チェーンも外れる
    expect(pedal(drive({ gearRatio: 2 }), [0.2, 1.1], 12).broken).toBe(true);
    expect(pedal(drive({ gearRatio: 2 }), [0.65], 12).broken).toBe(false);
  });
});

test('AC-4-13 ギア比を上げると、プロペラの回転数が上がり、ペダルが重くなり、体力が速く減る', () => {
  const of = (gearRatio: number) => {
    const sim = createSimulation(drive({ gearRatio }), 'push', { start: levelStart(8, 150) });
    let torque = 0;
    run(sim, 15, { hz: 1.3, each: (s) => { torque += s.legTorque / 1800; } });
    return { prop: sim.state.propRpm, torque, stamina: sim.state.stamina };
  };
  const all = [1.2, 1.5, 1.8, 2.1].map(of);
  for (let i = 1; i < all.length; i++) {
    expect(all[i]!.prop).toBeGreaterThan(all[i - 1]!.prop);
    expect(all[i]!.torque).toBeGreaterThan(all[i - 1]!.torque);
    expect(all[i]!.stamina).toBeLessThan(all[i - 1]!.stamina);
  }
});

describe('AC-4-14 AC-4-16 計器', () => {
  test('AC-4-14 飛行中のどの時点でも、高度、姿勢、横滑り、対気速度が、計算上の値と一致する', () => {
    const wind = vec(1.5, 0, -1);
    const sim = createSimulation(SAMPLE_GLIDER, 'push', { wind, start: levelStart(9, 60) });
    run(sim, 12, { pilot: (s) => ({ pitch: Math.sin(s.time), turn: s.time > 3 ? 1 : 0 }), each: (s) => {
      const v = instrumentValues(s);
      // 表示とは別に、位置、姿勢、速度と風から求め直す
      const air = rotateInv(s.q, sub(s.velocity, wind));
      const [nose, right, up] = [rotate(s.q, vec(0, 0, -1)), rotate(s.q, vec(1, 0, 0)), rotate(s.q, vec(0, 1, 0))];
      expect(v.altitude).toBeCloseTo(s.position.y, 9);
      expect(v.airspeed).toBeCloseTo(length(air), 6);
      expect(v.pitch).toBeCloseTo(Math.asin(nose.y) / DEG, 6);
      expect(v.roll).toBeCloseTo(Math.atan2(-right.y, up.y) / DEG, 6);
      // 右へ滑ると風は右から当たり、糸は左へ流れる
      expect(Math.sign(v.slip)).toBe(Math.sign(air.x));
      expect(Math.sign(yawStringDirection(s.airVelocity).x)).toBe(-Math.sign(air.x));
    } });
    expect(sim.state.time).toBeCloseTo(12, 6);
  });
  test('AC-4-16 計器は重量を増やし、機体の外に出るものは空気抵抗も増やす。ヨーストリングの分は 0.1% 以下', () => {
    for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) for (const kind of ['altimeter', 'attitude', 'yawString', 'airspeed'] as const) {
      const added = withParts(d, { ...dial(kind, vec(0, 0.2, -1.5)), id: 'new' });
      expect(massOf(added), kind).toBeGreaterThan(massOf(d));
      expect(drag(added), kind).toBeGreaterThan(drag(d));
      if (kind !== 'yawString') continue;
      expect(massOf(added) / massOf(d) - 1).toBeLessThanOrEqual(0.001);
      // 速さと迎角を変えても、抗力の増加は 0.1% 以下
      for (const [v, a] of [[7, 3], [9, 0], [12, -2]] as const) {
        const velocity = vec(0, -v * Math.sin(a * DEG), -v * Math.cos(a * DEG));
        const along = (x: Design) => -(aero(x, { velocity }).force.y * velocity.y + aero(x, { velocity }).force.z * velocity.z) / v;
        expect(along(added) / along(d) - 1).toBeLessThanOrEqual(0.001);
      }
    }
  });
  test('AC-4-18 読める計器は、視界の内側にあるものに限られる', () => {
    let [seen, hidden] = [0, 0];
    for (const posture of ['prone', 'sit', 'legsDown'] as const) for (const aspect of [375 / 667, 667 / 375]) {
      const camera = pilotCamera({ position: vec(), q: IDENTITY, postureBlend: 1, bodyShift: { x: 0, z: 0 } }, posture, aspect);
      for (let x = -1; x <= 1; x += 0.25) for (let y = -1; y <= 1.5; y += 0.25) for (const z of [-2, -1.5, 1]) {
        const d = edit(withParts(SAMPLE_BODY, dial('yawString', vec(x, y, z))), (c) => { c.pilot.posture = posture; });
        const visible = projectPoint(vec(x, y, z), camera).visible;
        const readable = readableInstruments(d, aspect).length === 1;
        if (readable) expect(visible).toBe(true);
        if (visible && length(sub(vec(x, y, z), camera.position)) < 2.4 && length(sub(vec(x, y, z), camera.position)) > 0.3) expect(readable).toBe(true);
        if (readable) seen++; else hidden++;
      }
    }
    expect(Math.min(seen, hidden)).toBeGreaterThan(50);
  });
});

test('AC-4-18 標準の位置に加えた計器のうち、フレームの陰になって見えないものを、読めると表示しない', () => {
  for (const base of [SAMPLE_GLIDER, SAMPLE_PROP]) {
    let d = base;
    for (let i = base.parts.filter((p) => p.type === 'instrument').length; i < 4; i++) d = addPart(d, 'instrument')!.design;
    const eye = pilotCamera({ position: vec(), q: IDENTITY, postureBlend: 1, bodyShift: { x: 0, z: 0 } }, d.pilot.posture, 375 / 667).position;
    const frames = d.parts.filter((p): p is FramePart => p.type === 'frame');
    /** 目から p までの間で、フレームの内側を通るか */
    const hidden = (p: Vec3): boolean => frames.some((f) => {
      for (let i = 0; i < 400; i++) {
        const at = lerpVec(eye, p, i / 400);
        const axis = sub(f.end, f.position);
        const t = Math.min(1, Math.max(0, dot(sub(at, f.position), axis) / dot(axis, axis)));
        if (length(sub(at, lerpVec(f.position, f.end, t))) < f.diameter / 2) return true;
      }
      return false;
    });
    // ヨーストリングは、付け根から 0.2 m 後ろまで伸びる。その全体が隠れるかを見る
    for (const p of readableInstruments(d, 375 / 667)) {
      const points = [0, 0.05, 0.1, 0.15, 0.2].map((z) => vec(p.position.x, p.position.y, p.position.z + (p.kind === 'yawString' ? z : 0)));
      if (p.kind === 'yawString') expect(points.every(hidden), `${base.name} の${p.name}`).toBe(false);
    }
  }
});

test('AC-4-18 パーツの陰の判定が、画面に描く形へ目から線を引いた結果と合う（3 つの姿勢、いろいろな位置）', () => {
  // 盤の文字は調べないため、描く先は空にする
  const context = new Proxy({}, { get: () => () => ({}), set: () => true });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  let seed = 1;
  const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const count = { hidden: 0, seen: 0 };
  try {
    for (let i = 0; i < 160; i++) {
      const bare = edit(i % 2 === 0 ? SAMPLE_GLIDER : SAMPLE_PROP, (c) => {
        c.pilot.posture = (['prone', 'sit', 'legsDown'] as const)[i % 3]!;
        c.parts = c.parts.filter((p) => p.type !== 'instrument');
        // 視線を横切る棒を足し、隠れる場合を増やす
        c.parts.push({ id: 'post', name: '棒', type: 'frame', attach: HARNESS, position: vec(-0.6 + 1.2 * random(), -1, -1.5), end: vec(-0.6 + 1.2 * random(), 2, -1.5), rotationDeg: vec(), diameter: 0.05 + 0.1 * random(), material: 'carbon' });
      });
      const eye = pilotCamera({ position: vec(), q: IDENTITY, postureBlend: 1, bodyShift: { x: 0, z: 0 } }, bare.pilot.posture, 667 / 375).position;
      const d = withParts(bare, ...(['altimeter', 'airspeed', 'attitude', 'yawString'] as const).map((kind) =>
        dial(kind, add(eye, vec((random() - 0.5) * 1.2, random() - 0.6, -0.5 - random() * 1.5)))));
      const mesh = new CraftMesh(d);
      mesh.group.updateMatrixWorld(true);
      const from = new THREE.Vector3(eye.x, eye.y, eye.z);
      for (const { part, state } of instrumentLegibility(d, 667 / 375)) {
        if (state === 'outOfView') continue;
        const points = Array.from({ length: 40 }, (_, k) => {
          if (part.kind === 'yawString') return add(part.position, vec(0, 0, (0.2 * k) / 39));
          const [r, a] = [0.07 * Math.sqrt((k + 0.5) / 40), k * 2.4];
          return add(part.position, vec(r * Math.cos(a), r * Math.sin(a), 0.0205));
        });
        const share = points.filter((p) => {
          const to = new THREE.Vector3(p.x, p.y, p.z).sub(from);
          return new THREE.Raycaster(from, to.clone().normalize(), 0, to.length() - 0.012).intersectObject(mesh.group, true).some((h) => {
            const owner = h.object.userData.tag?.partId as string | undefined; // 操縦者の体には付かない
            // 回る羽根は透けるため、プロペラは数えない
            return owner !== undefined && owner !== part.id && owner !== 'prop';
          });
        }).length / points.length;
        const at = `${i} ${d.name} ${d.pilot.posture} ${part.kind} 隠れる割合 ${share}`;
        // 半分の前後 1 割は、点の選び方の差とみなす
        if (share > 0.6) { count.hidden++; expect(state, at).toBe('hidden'); }
        if (share < 0.4) { count.seen++; expect(state, at).not.toBe('hidden'); }
      }
    }
  } finally { vi.unstubAllGlobals(); }
  expect(count.hidden).toBeGreaterThan(20);
  expect(count.seen).toBeGreaterThan(200);
});

describe('AC-4-19 翼同士の影響', () => {
  test('AC-4-19 前の翼の後ろの水平尾翼は、単独の場合より下向きの流れを受け、迎角が小さい。前の翼と、範囲の外の翼は変わらない', () => {
    for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) {
      const alone = edit(d, (c) => { c.parts = c.parts.filter((p) => p.id !== 'wing' && !(p.type === 'wire' && p.use === 'brace')); });
      // 重心が変わっても流れが変わらないよう、回転なしで比べる
      const tail = (x: Design) => aero(x).sections.filter((s) => s.partId === 'htail');
      tail(d).forEach((s, i) => {
        expect(s.alpha).toBeLessThan(tail(alone)[i]!.alpha - 0.3 * DEG);
        expect(length(sub(s.wind, tail(alone)[i]!.wind))).toBeGreaterThan(0.05);
      });
      const front = (x: Design) => aero(x).sections.filter((s) => s.partId === 'wing').map((s) => s.alpha);
      const noTail = edit(d, (c) => { c.parts = c.parts.filter((p) => !['htail', 'vtail', 'elevator', 'rudder', 'wire-elevator', 'wire-rudder'].includes(p.id)); });
      front(d).forEach((a, i) => expect(a).toBeCloseTo(front(noTail)[i]!, 12));
    }
  });
  test('AC-4-19 前の翼から上下に離れるほど、影響が小さい', () => {
    const effect = (y: number) => {
      const d = edit(SAMPLE_GLIDER, (_, p) => { p('htail').position.y = y; });
      const pick = (wakeInterference: boolean) => aero(d, { wakeInterference }).sections.find((s) => s.partId === 'htail')!.alpha;
      return pick(false) - pick(true);
    };
    expect(effect(0.5)).toBeGreaterThan(effect(4));
    expect(effect(4)).toBeGreaterThan(effect(10));
    expect(effect(10)).toBeGreaterThan(0);
  });
});

describe('AC-4-20 AC-4-21 車輪', () => {
  const OFF: SimOptions = { effects: { wheelRolling: false } };
  /** 助走中の走行抵抗の合計と、離陸速度 */
  const launch = (d: Design, m: LaunchMethod, options: SimOptions = {}) => {
    const sim = createSimulation(d, m, options);
    const rolling: number[] = [];
    while (sim.state.phase === 'launch') { sim.step({ pitch: 0, turn: 0, taps: 0 }); if (sim.state.phase === 'launch') rolling.push(sim.state.rollingResistance); }
    return { rolling, takeoff: speedOf(sim.state) };
  };
  const wheels = (d: Design, y: number) => withParts(d, wheel('w1', vec(-0.3, y, 0)), wheel('w2', vec(0.3, y, 0)));
  test.each([['滑空機', SAMPLE_GLIDER], ['プロペラ機', SAMPLE_PROP]] as const)('AC-4-20 AC-4-21 %s: 台に接する車輪は押し出しと自走で効き、カタパルトでは変わらない', (_, d) => {
    const low = wheels(d, buildCraft(d).deckY + 0.1);
    for (const m of ['push', 'run'] as const) {
      const [on, off] = [launch(low, m), launch(low, m, OFF)];
      // 重量と空気抵抗は同じで、効果だけが違う
      on.rolling.slice(0, 60).forEach((r, i) => expect(r, m).toBeLessThan(off.rolling[i]!));
      expect(on.takeoff, m).toBeGreaterThan(off.takeoff);
      // 台に接しない車輪では変わらない
      const high = wheels(d, 1.5);
      expect(launch(high, m), m).toEqual(launch(high, m, OFF));
    }
    expect(launch(low, 'catapult')).toEqual(launch(low, 'catapult', OFF));
  });
});

describe('AC-4-22 極端な機体', () => {
  // 着水までの経路から、AC-7-02 の式で距離を求め直して比べる
  const fly = (d: Design, m: LaunchMethod, active: boolean, name: string): void => {
    const sim = createSimulation(d, m);
    let [vmax, turned, x0, s0] = [0, false, 0, -10];
    for (let k = 0; !sim.result; k++) {
      sim.step(active ? { pitch: k % 500 < 250 ? 1 : -1, turn: k % 700 < 350 ? 1 : -1, taps: k % 80 === 0 ? 1 : 0 } : { pitch: 0, turn: 0, taps: 0 });
      const s = sim.state;
      const n = [s.position, s.velocity, s.omega].flatMap((p) => [p.x, p.y, p.z]).concat(s.q.x, s.q.y, s.q.z, s.q.w);
      if (!n.every(Number.isFinite)) throw new Error(`${name}: 有限でない値`);
      vmax = Math.max(vmax, speedOf(s));
      const s1 = -s.position.z;
      if (s0 < 500 && s1 >= 500 && Math.abs(x0 + ((s.position.x - x0) * (500 - s0)) / (s1 - s0)) <= 50) turned = true;
      [x0, s0] = [s.position.x, s1];
    }
    const flown = turned ? 500 + Math.min(500, Math.max(0, 500 - s0)) : Math.min(500, Math.max(0, s0));
    expect(Math.abs(sim.result!.distance - flown), name).toBeLessThan(0.1);
    expect(vmax, name).toBeLessThanOrEqual(30);
  };
  test('AC-4-22 翼弦を大きくした機体が、3 つの発進方法、操作の有無のすべてで、発散せずに終わる', () => {
    const big = (d: Design, over: Partial<WingPart>) => edit(d, (_, p) => { Object.assign(p('wing'), over); });
    for (const d of [big(SAMPLE_PROP, { chord: 3.5 }), big(SAMPLE_PROP, { chord: 4 }), big(SAMPLE_GLIDER, { chord: 4, material: 'foam' })]) {
      for (const m of METHODS) for (const active of [false, true]) fly(d, m, active, `${d.name} ${m} ${active}`);
    }
  });
  // 単体テスト（stability.test.ts）の 600 機とは別の種を使う。全 600 機以上 × 6 通りの結果は docs/test-report.md
  test('AC-4-22 単体テストとは別の乱数の機体が、発散せずに終わる', () => {
    let count = 0;
    for (let seed = 5000; count < 120; seed++) {
      const d = randomDesign(seed);
      if (!validateDesign(d).ok) continue;
      fly(d, METHODS[count % 3]!, count % 6 >= 3, `種 ${seed}`);
      count++;
    }
  }, 120_000);
});

test('AC-4-05 AC-4-06 腕の羽を付けたパーツの追加と姿勢の変更の後も、検証を通る', () => {
  for (const posture of ['prone', 'sit', 'legsDown'] as const) {
    const d = edit(SAMPLE_ARM, (c) => { c.pilot.posture = posture; });
    const { design, id } = addPart(d, 'instrument')!;
    expect(validateDesign(design).ok).toBe(true);
    expect(partOf(design, id)).toBeDefined();
  }
});
