// 段階 5（損傷とリタイア）の受け入れテスト。画面の表示は tests/e2e/damage.spec.ts。
import { describe, expect, test } from 'vitest';
import { buildCraft } from '../../src/core/design/build';
import { SAMPLES, SAMPLE_ARM, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design, FloatPart, LaunchMethod, MaterialId, TransmissionPart, WingPart, WirePart } from '../../src/core/design/types';
import { DEG, type Quat, quatFromAxisAngle, vec } from '../../src/core/math';
import { computeAero } from '../../src/core/physics/aero';
import { FLIGHT_POSE, poseCraft } from '../../src/core/physics/pose';
import { type BodyLoadPart, type FlightResult, type SimOptions, type SimState, createSimulation, levelStart } from '../../src/core/physics/sim';
import { updateBest } from '../../src/core/records';
import { TUNING, makeTuning } from '../../src/core/tuning';
import { edit, flight, rollOf, run } from '../unit/helpers';

const METHODS: LaunchMethod[] = ['run', 'push', 'catapult'];
const ORDER = { none: 0, light: 1, heavy: 2 } as const;
const loadOf = (s: SimState, part: BodyLoadPart) => s.loads.find((l) => l.part === part)!;
const partLoad = (s: SimState, id: string) => s.partLoads.find((l) => l.partId === id);
const wingWith = (over: Partial<WingPart>, brace = false): Design => edit(SAMPLE_GLIDER, (c, p) => {
  Object.assign(p('wing'), over);
  if (!brace) c.parts = c.parts.filter((x) => !x.id.startsWith('brace'));
});
/** 大きな羽を付けた腕。設計画面で作れる寸法で、既定の限界のままリタイアする */
const bigArms = edit(SAMPLE_ARM, (_, p) => { for (const s of ['left', 'right']) Object.assign(p(`feather-${s}`), { span: 4, chord: 1, material: 'carbon' }); });

describe('人体の損傷', () => {
  test('AC-5-01 限界を超えた時にリタイアで終わり、限界以下なら着水まで続く（発進時と飛行中）', () => {
    // 発進時は背骨、飛行中は首。限界を、実際にかかった最大の負荷の前後に置く
    const cases: [BodyLoadPart, 'spine' | 'neck', LaunchMethod, SimState['phase']][] = [['spine', 'spine', 'catapult', 'launch'], ['neck', 'neck', 'push', 'flight']];
    for (const [part, key, method, phase] of cases) {
      const pilot = (s: SimState) => ({ pitch: s.phase === 'flight' ? Math.sin(s.time * 2) : 0 });
      let [peak, at] = [0, 0];
      flight(SAMPLE_GLIDER, method, { pilot, each: (s) => { if (s.phase === phase && loadOf(s, part).value > peak) { peak = loadOf(s, part).value; at = s.time; } } });
      const before: number[] = [];
      const limited = (limit: number) => flight(SAMPLE_GLIDER, method, { pilot, options: { tuning: { limits: { [key]: limit } } }, each: (s) => before.push(loadOf(s, part).ratio) });
      const over = limited(peak * 0.98);
      expect(over.result!.outcome, part).toBe('retired');
      expect(over.result!.cause).toMatchObject({ part, limit: peak * 0.98 });
      expect(over.result!.time).toBeLessThanOrEqual(at + 1e-6);
      expect(over.state.phase).toBe('ended');
      // 終わる直前まで、どの時点でも限界以下
      expect(Math.max(...before.slice(0, -1))).toBeLessThanOrEqual(1);
      over.step({ pitch: 0, turn: 0, taps: 0 });
      expect(over.state.time).toBe(over.result!.time);
      expect(limited(Math.max(peak * 1.02, phase === 'launch' ? TUNING.limits.spine : 0)).result!.outcome, part).toBe('landed');
    }
  });
  test('AC-5-02 部位ごとに限界があり、羽の揚力が大きいほど肩の負荷が増え、既定の限界で肩が原因のリタイアになる', () => {
    const s = createSimulation(SAMPLE_BODY, 'push').state;
    expect(s.loads.map((l) => l.part).sort()).toEqual(['hipL', 'hipR', 'neck', 'shoulderL', 'shoulderR', 'spine']);
    for (const l of s.loads) expect(l.limit).toBeGreaterThan(0);
    const shoulder = (span: number) => {
      const d = edit(SAMPLE_ARM, (_, p) => { for (const side of ['left', 'right']) Object.assign(p(`feather-${side}`), { span }); });
      return loadOf(run(createSimulation(d, 'push', { start: levelStart(9, 30), effects: { damage: false } }), 0.4), 'shoulderR').value;
    };
    expect(shoulder(1.4)).toBeGreaterThan(shoulder(1));
    expect(shoulder(1.8)).toBeGreaterThan(shoulder(1.4));
    expect(shoulder(2.4)).toBeGreaterThan(shoulder(1.8));
    const r = flight(bigArms, 'catapult').result!;
    expect(r.outcome).toBe('retired');
    expect(r.cause!.part).toMatch(/^shoulder/);
    expect(r.cause!.value).toBeGreaterThan(r.cause!.limit);
  });
  test('AC-5-03 AC-5-15 リタイアは記録より遠くても自己記録を更新しない。設定値 1 つで対象にできる', () => {
    const retired = { ...flight(bigArms, 'catapult').result!, distance: 400 };
    const best = { distance: 10, designName: 'x', method: 'push' as const, date: '' };
    expect(TUNING.rules.recordRetired).toBe(false);
    expect(updateBest(best, retired)).toEqual(best);
    expect(updateBest(null, retired)).toBeNull();
    const { rules } = makeTuning({ rules: { recordRetired: true } });
    expect(updateBest(best, retired, rules)!.distance).toBe(400);
    expect(updateBest({ ...best, distance: 500 }, retired, rules)!.distance).toBe(500);
  });
  test('AC-5-07 AC-5-12 着水の衝撃が限界を超えてもリタイアにならず、距離が残る（全サンプル機、生身も同じ扱い）', () => {
    for (const d of SAMPLES) for (const m of METHODS) {
      const normal = flight(d, m).result!;
      // 着水の負荷だけが超えるように、衝撃を受け止める距離を短くする
      const hard = flight(d, m, { options: { tuning: { impact: { distance: 0.01, bodyAligned: 0 } } } }).result!;
      expect(hard.outcome).toBe('landed');
      expect(hard.impact!.worst.ratio, `${d.name} ${m}`).toBeGreaterThan(normal.impact!.worst.ratio);
      expect(hard.distance).toBe(normal.distance);
    }
    const body = flight(SAMPLE_BODY, 'push', { options: { tuning: { limits: { neck: 5 } } } }).result!;
    expect(body).toMatchObject({ outcome: 'retired', cause: { part: 'neck', limit: 5 } });
    expect(flight(SAMPLE_BODY, 'push').result!.impact!.injury).not.toBe('none');
  });
});

describe('機体の破損', () => {
  test('AC-5-04 弱い翼は壊れても飛行が続き、着水時の距離が残る。丈夫な材質か寸法なら壊れない', () => {
    // 発進から着水まで、同じ操作で比べる
    const fly = (over: Partial<WingPart>) => {
      let after = 0;
      const sim = flight(wingWith(over), 'catapult', { pilot: (s) => ({ pitch: s.phase === 'flight' && s.time < 4 ? 1 : 0 }), each: (s) => { if (s.broken.length > 0) after++; } });
      return { r: sim.result!, after };
    };
    const weak = fly({ material: 'foam', spar: 0.5 });
    expect(weak.r.broken.some((b) => b.partId === 'wing')).toBe(true);
    expect(weak.after).toBeGreaterThan(12);
    expect(weak.r.outcome).toBe('landed');
    expect(weak.r.distance).toBeCloseTo(-weak.r.position.z, 6);
    expect(fly({ material: 'carbon', spar: 0.5 }).r.broken).toEqual([]);
    expect(fly({ material: 'foam', spar: 2, chord: 1.6 }).r.broken).toEqual([]);
  });
  test('AC-5-05 片方の翼だけが壊れると、重量と揚力が減り、重心が残った側へ動き、壊れた側へ傾く', () => {
    const d = edit(wingWith({ material: 'foam' }, true), (c) => { c.parts = c.parts.filter((x) => x.id !== 'brace-left'); });
    const sim = createSimulation(d, 'catapult');
    const states: SimState[] = [];
    run(sim, 1000, { each: (s) => states.push(s) });
    const i = states.findIndex((s) => s.broken.length > 0);
    const [a, b] = [states[i - 1]!, states[i]!];
    expect(b.broken.filter((x) => x.partId === 'wing').map((x) => x.unit)).toEqual(['left']);
    expect(b.mass).toBeLessThan(a.mass - 0.5);
    expect(b.cg.x).toBeGreaterThan(a.cg.x + 0.005);
    expect(b.position).toMatchObject({ x: expect.closeTo(a.position.x, 0), y: expect.closeTo(a.position.y, 0) });
    const roll = states.slice(i, i + 120).map(rollOf);
    expect(Math.min(...roll)).toBeLessThan(-5);
  });
  test('AC-5-06 発進の加速は機体と操縦者の両方の負荷になり、押し出しでは壊れずカタパルトでは壊れる機体がある', () => {
    const peak = (d: Design, m: LaunchMethod) => {
      let [spine, brace] = [0, 0];
      const sim = flight(d, m, { each: (s) => {
        if (s.phase !== 'launch') return;
        spine = Math.max(spine, loadOf(s, 'spine').value);
        brace = Math.max(brace, partLoad(s, 'brace-right')?.value ?? 0);
      } });
      return { spine, brace, broken: sim.result!.broken };
    };
    const [push, cat] = [peak(SAMPLE_GLIDER, 'push'), peak(SAMPLE_GLIDER, 'catapult')];
    expect(cat.spine).toBeGreaterThan(push.spine);
    expect(cat.brace).toBeGreaterThan(push.brace);
    const thin = edit(SAMPLE_PROP, (_, p) => { for (const s of ['left', 'right']) p<WirePart>(`brace-${s}`).diameter = 0.001; });
    expect(peak(thin, 'push').broken).toEqual([]);
    expect(peak(thin, 'catapult').broken.length).toBeGreaterThan(0);
  });

  /** 3 秒の時点で、指定したパーツの負荷だけが限界を超えるようにする */
  const steerAfter = (sim: ReturnType<typeof createSimulation>, c: { pitch?: number; turn?: number }) => run(sim, 0.8, { pilot: () => c });
  test('AC-5-08 切れたワイヤーの舵だけが効かなくなり、以後はその向きだけ体重移動が働き、着水まで続く', () => {
    // 操縦のワイヤー 1 本だけを、設計で許される最も細い径にし、速く飛んで大きく切る
    for (const [id, axis, other, body] of [['elevator', 'pitch', 'rudder', 'z'], ['rudder', 'turn', 'elevator', 'x']] as const) {
      const d = edit(SAMPLE_GLIDER, (_, p) => { p<WirePart>(`wire-${id}`).diameter = 0.0003; Object.assign(p(id), { chordRatio: 1, maxDeg: 45 }); });
      const sim = createSimulation(d, 'push', { start: levelStart(12, 150) });
      steerAfter(sim, { [axis]: 0.8 });
      expect(sim.state.broken.map((b) => b.partId), id).toEqual([`wire-${id}`]);
      expect(sim.result).toBeNull();
      const s = steerAfter(sim, { pitch: 1, turn: 1 });
      expect(s.controls.find((c) => c.partId === id)!.deg).toBeCloseTo(0, 9);
      expect(Math.abs(s.controls.find((c) => c.partId === other)!.deg)).toBeGreaterThan(3);
      expect(s.struggling).toBe(true);
      expect(s.bodyShift[body]).toBeGreaterThan(0.03);
      expect(s.bodyShift[body === 'x' ? 'z' : 'x']).toBe(0);
      run(sim, 1000);
      expect(sim.result!.outcome).toBe('landed');
    }
  });
  test('AC-5-08 尾翼ごと舵を失った場合も、体重移動が働き、着水まで続く', () => {
    const d = edit(SAMPLE_GLIDER, (_, p) => { p<WingPart>('vtail').material = 'foam'; Object.assign(p('vtail'), { spar: 0.5, chord: 0.4, span: 5 }); });
    const sim = createSimulation(d, 'push', { start: levelStart(13, 150) });
    run(sim, 3, { pilot: () => ({ turn: 1 }) });
    expect(sim.state.broken.map((b) => b.partId)).toContain('vtail');
    expect(sim.state.controls.find((c) => c.partId === 'rudder')?.deg ?? 0).toBeCloseTo(0, 6);
    expect(sim.state.bodyShift.x).toBeGreaterThan(0.05);
    run(sim, 1000);
    expect(sim.result!.outcome).toBe('landed');
  });
  test('AC-5-09 伝達部が壊れると推力が 0 になり、漕いでも戻らず、着水まで続く（既定の限界のベルト）', () => {
    const d = edit(SAMPLE_PROP, (_, p) => { Object.assign(p<TransmissionPart>('drive'), { method: 'belt' }); });
    const sim = createSimulation(d, 'push');
    let [at, thrust] = [0, 0];
    run(sim, 1000, { hz: 2.2, each: (s) => {
      if (at > 0 && s.time > at) thrust = Math.max(thrust, s.thrust);
      if (at === 0 && s.broken.some((b) => b.partId === 'drive')) at = s.time;
    } });
    expect(at).toBeGreaterThan(0);
    expect(thrust).toBe(0);
    expect(sim.result!.outcome).toBe('landed');
    expect(sim.result!.time).toBeGreaterThan(at + 3);
    expect(sim.result!.distance).toBeGreaterThan(50);
  });
  test('AC-5-10 補強ワイヤーを付けると、同じ翼が耐えられる速さが上がる', () => {
    /** 引き起こしで翼が折れない、最も速い速さ */
    const strength = (d: Design): number => {
      for (let v = 9; v < 30; v += 0.5) {
        const sim = createSimulation(d, 'push', { start: levelStart(v, 200) });
        run(sim, 1.5, { pilot: () => ({ pitch: 1 }) });
        if (sim.state.broken.some((b) => b.partId === 'wing')) return v;
      }
      return 30;
    };
    const thick = (brace: boolean) => edit(wingWith({ material: 'balsa' }, brace), (c) => { for (const p of c.parts) if (p.id.startsWith('brace')) (p as WirePart).diameter = 0.003; });
    expect(strength(thick(true))).toBeGreaterThan(strength(thick(false)) + 1);
  });
  test('AC-5-11 負荷が大きいほど、材質や桁が弱いほど大きくしなり、しなりが空気力を変える', () => {
    const tip = (over: Partial<WingPart>, speed: number) =>
      run(createSimulation(wingWith(over), 'push', { start: levelStart(speed, 50), effects: { damage: false } }), 0.4).wingFlex.find((f) => f.partId === 'wing')!.tip;
    for (const [a, b] of [[7, 9], [9, 11]] as const) expect(tip({}, b)).toBeGreaterThan(tip({}, a));
    const soft = (['aluminum', 'wood', 'carbon', 'balsa', 'foam'] as MaterialId[]).map((material) => tip({ material }, 8));
    for (let i = 1; i < soft.length; i++) expect(soft[i]!).toBeGreaterThan(soft[i - 1]!);
    expect(tip({ spar: 0.6 }, 8)).toBeGreaterThan(tip({}, 8));
    // 同じ流れで、しなりの有無だけを変える。横滑りで傾きを戻す力が増える
    const model = buildCraft(SAMPLE_GLIDER);
    const flowed = (flex: number[]) => computeAero(poseCraft(model, { ...FLIGHT_POSE, flex }), { velocity: vec(1.5, 0, -9), omega: vec() });
    const bent = model.flexes.map((f) => (f.partId === 'wing' ? 0.8 : 0));
    expect(flowed(bent).moment.z).toBeGreaterThan(flowed(bent.map(() => 0)).moment.z + 10);
  });
});

describe('着水の衝撃', () => {
  const drop = (d: Design, down: number, options: SimOptions = {}, q: Quat = quatFromAxisAngle(vec(1, 0, 0), 0)): FlightResult => {
    const sim = createSimulation(d, 'push', { ...options, start: { position: vec(0, 1.2, 0), velocity: vec(0, -down, -8), q, omega: vec() } });
    run(sim, 20);
    return sim.result!;
  };
  test('AC-5-13 限界に対する割合が最も大きい部位が示され、程度は負荷とともに上がり、距離は変わらない', () => {
    for (const d of [SAMPLE_BODY, SAMPLE_ARM, SAMPLE_GLIDER]) {
      let level = 0;
      for (let down = 1; down <= 25; down += 0.5) {
        const { impact, outcome } = drop(d, down, { effects: { damage: false } });
        expect(outcome).toBe('landed');
        expect(impact!.worst.ratio).toBeCloseTo(impact!.worst.value / impact!.worst.limit, 9);
        expect(impact!.injury === 'none').toBe(impact!.worst.ratio <= 1);
        expect(ORDER[impact!.injury]).toBeGreaterThanOrEqual(level);
        level = ORDER[impact!.injury];
      }
      expect(level, d.name).toBe(2);
    }
    // 限界だけを変えて程度を変えても、記録する距離は同じ
    const by = (spine: number) => flight(SAMPLE_BODY, 'push', { options: { tuning: { limits: { spine, neck: spine / 10 } }, effects: { damage: false } } }).result!;
    const all = [by(1e6), by(5000), by(1000)];
    expect(all.map((r) => r.impact!.injury)).toEqual(['none', 'light', 'heavy']);
    expect(new Set(all.map((r) => r.distance)).size).toBe(1);
  });
  test('AC-5-14 水に触れるフロートは衝撃を減らし、程度は重くならず、軽くなる条件がある。触れない位置では変わらない', () => {
    const float = (y: number): FloatPart => ({ id: 'float', name: 'float', type: 'float', attach: { kind: 'harness' }, position: vec(0, y, 0), rotationDeg: vec(), length: 1.5, diameter: 0.3 });
    const off: SimOptions = { effects: { floatCushion: false, damage: false } };
    for (const base of [SAMPLE_BODY, SAMPLE_GLIDER]) {
      const d = (y: number): Design => ({ ...base, parts: [...base.parts, float(y)] });
      let lighter = 0;
      for (const pitch of [-20, 0, 10]) for (let down = 1; down <= 20; down += 0.5) {
        const q = quatFromAxisAngle(vec(1, 0, 0), pitch * DEG);
        const [on, none] = [drop(d(-0.4), down, { effects: { damage: false } }, q), drop(d(-0.4), down, off, q)];
        expect(on.position).toEqual(none.position); // 着水までは同じ
        expect(on.impact!.worst.value, `${base.name} ${pitch} ${down}`).toBeLessThan(none.impact!.worst.value);
        expect(ORDER[on.impact!.injury]).toBeLessThanOrEqual(ORDER[none.impact!.injury]);
        if (on.impact!.injury !== none.impact!.injury) lighter++;
        const high = [drop(d(1.5), down, { effects: { damage: false } }, q), drop(d(1.5), down, off, q)];
        expect(high[0]).toEqual(high[1]);
      }
      expect(lighter, base.name).toBeGreaterThan(0);
    }
  });
});
