// 段階 5: 機体の破損、リタイア、着水の衝撃（docs/design.md 11 章）
import { describe, expect, test } from 'vitest';
import { buildCraft } from '../../src/core/design/build';
import { SAMPLES, SAMPLE_ARM, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design, FloatPart, FramePart, LaunchMethod, Part, TransmissionPart, WingPart, WirePart } from '../../src/core/design/types';
import { IDENTITY, quatFromAxisAngle, vec } from '../../src/core/math';
import { injuryOf } from '../../src/core/physics/impact';
import { applyDamage } from '../../src/core/physics/loads';
import { type SimOptions, createSimulation, levelStart } from '../../src/core/physics/sim';
import { updateBest } from '../../src/core/records';
import { TUNING, makeTuning } from '../../src/core/tuning';
import { edit, flight, idle, run } from './helpers';

const METHODS: LaunchMethod[] = ['run', 'push', 'catapult'];
const at = (time: number, partId: string, unit: 'whole' | 'left' | 'right' | 'front' | 'rear' = 'whole') => ({ time, partId, unit });
const drop = (d: Design, down: number, forward = 8, options: SimOptions = {}) => {
  const sim = createSimulation(d, 'push', { ...options, start: { position: vec(0, 1.5, 0), velocity: vec(0, -down, -forward), q: IDENTITY, omega: vec() } });
  run(sim, 20);
  return sim.result!;
};
const noBrace = (d: Design) => edit(d, (c) => { c.parts = c.parts.filter((p) => p.type !== 'wire' || p.use !== 'brace'); });
const wingWith = (over: Partial<WingPart>) => edit(noBrace(SAMPLE_GLIDER), (_, p) => { Object.assign(p('wing'), over); });

describe('人体の損傷とリタイア', () => {
  test('サンプル機は、どの発進方法でも壊れず、リタイアもしない', () => {
    for (const d of SAMPLES) for (const m of METHODS) {
      // プロペラ機は、負荷が最大になる発進と加速の後まで漕いでから、惰性で着水させる
      const sim = createSimulation(d, m);
      if (d === SAMPLE_PROP) run(sim, 20, { hz: 1.5 });
      run(sim, 1000);
      expect(sim.result!.outcome, `${d.name} ${m}`).toBe('landed');
      expect(sim.result!.broken, `${d.name} ${m}`).toEqual([]);
    }
  });
  test('限界を超えた部位が原因になり、限界以下なら続く', () => {
    const limits = (spine: number): SimOptions => ({ tuning: { limits: { spine } } });
    const peak = (() => {
      let v = 0;
      flight(SAMPLE_GLIDER, 'catapult', { each: (s) => { v = Math.max(v, s.loads.find((l) => l.part === 'spine')!.value); } });
      return v;
    })();
    const over = flight(SAMPLE_GLIDER, 'catapult', { options: limits(peak * 0.95) }).result!;
    expect(over.outcome).toBe('retired');
    expect(over.cause!.part).toBe('spine');
    expect(over.cause!.value).toBeGreaterThan(over.cause!.limit);
    expect(flight(SAMPLE_GLIDER, 'catapult', { options: limits(peak * 1.05) }).result!.outcome).toBe('landed');
  });
  test('腕の羽を大きくすると肩の負荷が増え、肩が原因でリタイアする', () => {
    const arm = (span: number) => {
      const d = edit(SAMPLE_ARM, (_, p) => { for (const s of ['left', 'right']) Object.assign(p<WingPart>(`feather-${s}`), { span, material: 'carbon' }); });
      let peak = 0;
      const sim = createSimulation(d, 'push', { start: levelStart(12, 30) });
      run(sim, 0.5, { each: (s) => { peak = Math.max(peak, ...s.loads.filter((l) => l.part.startsWith('shoulder')).map((l) => l.ratio)); } });
      return { peak, sim };
    };
    const small = arm(1);
    const large = arm(4);
    expect(large.peak).toBeGreaterThan(small.peak);
    expect(small.sim.result).toBeNull();
    expect(large.sim.result!.outcome).toBe('retired');
    expect(large.sim.result!.cause!.part).toMatch(/^shoulder/);
  });
  test('リタイアの記録は、設定値 1 つで対象にできる', () => {
    const r = { ...flight(SAMPLE_BODY, 'push').result!, outcome: 'retired' as const, distance: 99 };
    const best = { distance: 10, designName: '', method: 'push' as const, date: '' };
    expect(TUNING.rules.recordRetired).toBe(false);
    expect(updateBest(best, r)).toBe(best);
    expect(updateBest(best, r, makeTuning({ rules: { recordRetired: true } }).rules)!.distance).toBe(99);
  });
  test('生身も同じ扱いになる', () => {
    const r = flight(SAMPLE_BODY, 'push', { options: { tuning: { limits: { neck: 1 } } } }).result!;
    expect(r).toMatchObject({ outcome: 'retired', cause: { part: 'neck' } });
    expect(flight(SAMPLE_BODY, 'push').result!.impact!.worst.value).toBeGreaterThan(0);
  });
});

describe('機体の破損', () => {
  const pull = (d: Design, speed = 16, options: SimOptions = {}) => {
    const sim = createSimulation(d, 'push', { ...options, start: levelStart(speed, 60) });
    run(sim, 300);
    return sim;
  };
  test('弱い翼は折れるが、飛行は着水まで続く。丈夫な材質や太い桁なら折れない', () => {
    const weak = pull(wingWith({ material: 'foam' })).result!;
    expect(weak.broken.some((b) => b.partId === 'wing')).toBe(true);
    expect(weak.outcome).toBe('landed');
    expect(weak.distance).toBeGreaterThan(0);
    expect(pull(wingWith({ material: 'aluminum' })).result!.broken).toEqual([]);
    expect(pull(wingWith({ material: 'foam', spar: 3 })).result!.broken.filter((b) => b.time < 1).length)
      .toBeLessThan(weak.broken.filter((b) => b.time < 1).length);
  });
  test('補強ワイヤーを付けると、翼が耐える負荷が増え、しなりが減る', () => {
    const limit = (d: Design) => createSimulation(d, 'push', { start: levelStart(9, 50) });
    const read = (d: Design) => {
      const sim = limit(d);
      run(sim, 1);
      return { limit: sim.state.partLoads.find((l) => l.partId === 'wing')!.limit, tip: sim.state.wingFlex.find((f) => f.partId === 'wing')!.tip };
    };
    const [braced, bare] = [read(SAMPLE_GLIDER), read(noBrace(SAMPLE_GLIDER))];
    expect(braced.limit).toBeGreaterThan(bare.limit * 1.2);
    expect(braced.tip).toBeLessThan(bare.tip);
  });
  test('負荷が大きいほど、材質が弱いほど、大きくしなる', () => {
    const tip = (d: Design, speed: number) => { const s = createSimulation(d, 'push', { start: levelStart(speed, 50), effects: { damage: false } }); run(s, 0.5); return s.state.wingFlex[0]!.tip; };
    expect(tip(wingWith({}), 11)).toBeGreaterThan(tip(wingWith({}), 8));
    expect(tip(wingWith({ material: 'balsa' }), 8)).toBeGreaterThan(tip(wingWith({}), 8));
  });
  test('押し出しでは壊れず、カタパルトでは発進中に壊れる機体がある', () => {
    const thin = (diameter: number) => edit(SAMPLE_GLIDER, (_, p) => { p<FramePart>('boom').diameter = diameter; });
    const found = [0.05, 0.045, 0.04, 0.035, 0.03, 0.025, 0.02].filter((v) =>
      flight(thin(v), 'push').result!.broken.length === 0 && flight(thin(v), 'catapult').result!.broken.length > 0);
    expect(found.length).toBeGreaterThan(0);
  });
  test('片側の翼が折れると、その分の重量と空気力が減り、重心がずれ、傾く', () => {
    const base = buildCraft(SAMPLE_GLIDER);
    const cut = applyDamage(base, [at(0, 'wing', 'right')]);
    const area = (m: typeof base, sign: number) => m.sections.filter((s) => s.partId === 'wing' && Math.sign(s.pos.x) === sign).length;
    expect(cut.partsMass).toBeLessThan(base.partsMass);
    expect(area(cut, 1)).toBeLessThan(area(base, 1));
    expect(area(cut, -1)).toBe(area(base, -1));
    const x = (m: typeof base) => m.masses.reduce((s, e) => s + e.mass * e.pos.x, 0);
    expect(Math.abs(x(base))).toBeLessThan(1e-9);
    expect(x(cut)).toBeLessThan(0);
    // たわみは番号で参照するため、並びと数が変わらない
    expect(cut.flexes.map((f) => `${f.partId}/${f.side}`)).toEqual(base.flexes.map((f) => `${f.partId}/${f.side}`));
    expect(cut.wings.map((w) => w.partId)).toEqual(base.wings.map((w) => w.partId));
  });
  test('折れたフレームの先に付いた尾翼と舵は、一緒に失う', () => {
    const cut = applyDamage(buildCraft(SAMPLE_GLIDER), [at(0, 'boom', 'rear')]);
    for (const id of ['htail', 'vtail', 'elevator', 'rudder']) expect(cut.gone.has(id), id).toBe(true);
    expect(cut.gone.has('wing')).toBe(false);
    expect(cut.lost.has('wire-elevator')).toBe(true);
  });
  test('ワイヤーが切れると、その舵だけが効かなくなり、体重移動に切り替わる', () => {
    // ワイヤーをごく弱くして、最初の操作で切る
    const d = edit(SAMPLE_GLIDER, (_, p) => { p<WirePart>('wire-elevator').diameter = 0.0005; });
    const sim = createSimulation(d, 'push', { start: levelStart(9, 80), tuning: { damage: { wireStress: 5e7 } } });
    // 弱い設定では補強ワイヤーも切れるため、操縦のワイヤーだけを見る
    run(sim, 3, { pilot: () => ({ pitch: 1, turn: 0 }) });
    const cut = sim.state.broken.map((b) => b.partId);
    expect(cut).toContain('wire-elevator');
    expect(cut).not.toContain('wire-rudder');
    expect(sim.result).toBeNull();
    expect(sim.state.bodyShift.z).not.toBe(0);
    expect(sim.state.controls.find((c) => c.partId === 'elevator')?.deg ?? 0).toBeCloseTo(0, 1);
    expect(sim.state.bodyShift.x).toBe(0);
    run(sim, 1, { pilot: () => ({ pitch: 0, turn: 1 }) });
    expect(Math.abs(sim.state.controls.find((c) => c.partId === 'rudder')!.deg)).toBeGreaterThan(1);
  });
  test('伝達部が壊れると推力が 0 になり、漕いでも戻らず、着水まで続く', () => {
    const d = edit(SAMPLE_PROP, (_, p) => { p<TransmissionPart>('drive').method = 'belt'; });
    const tuning = { transmission: { belt: { limit: 25 } } } as SimOptions['tuning'];
    const sim = createSimulation(d, 'push', { tuning });
    let brokenAt = -1;
    let after = 0;
    run(sim, 400, { hz: 1.5, each: (s) => {
      if (brokenAt < 0 && s.broken.some((b) => b.partId === 'drive')) brokenAt = s.time;
      else if (brokenAt >= 0) after = Math.max(after, Math.abs(s.thrust));
    } });
    expect(brokenAt).toBeGreaterThan(0);
    expect(after).toBe(0);
    expect(sim.result!.outcome).toBe('landed');
  });
  test('伝達方式ごとに、壊れやすくなる条件が違う', () => {
    const peak = (method: TransmissionPart['method'], jitter: number) => {
      const d = edit(SAMPLE_PROP, (_, p) => { p<TransmissionPart>('drive').method = method; });
      const sim = createSimulation(d, 'push', { start: levelStart(8, 60), effects: { damage: false } });
      let next = 0;
      let k = 0;
      let max = 0;
      for (let i = 0; i < 15 * 120; i++) {
        const tap = i / 120 >= next;
        if (tap) { next += 0.67 * (1 + (k++ % 2 ? jitter : -jitter)); }
        sim.step({ ...idle, taps: tap ? 1 : 0 });
        max = Math.max(max, sim.state.partLoads.find((l) => l.partId === 'drive')?.ratio ?? 0);
      }
      return max;
    };
    expect(peak('chain', 0.5) / peak('chain', 0)).toBeGreaterThan(1.2);
    expect(peak('shaft', 0.5) / peak('shaft', 0)).toBeLessThan(peak('chain', 0.5) / peak('chain', 0));
  });
  test('効果を無効にすると、破損もリタイアも起きない', () => {
    const sim = pull(wingWith({ material: 'foam' }), 16, { effects: { damage: false } });
    expect(sim.result!).toMatchObject({ outcome: 'landed', broken: [] });
  });
});

describe('着水の衝撃', () => {
  test('限界を超えてもリタイアにならず、速いほど衝撃が大きく、怪我の程度は下がらない', () => {
    const order = { none: 0, light: 1, heavy: 2 };
    let [value, level] = [0, 0];
    const seen = new Set<string>();
    for (const down of [2, 5, 8, 12, 16, 20]) {
      const r = drop(SAMPLE_BODY, down);
      expect(r.outcome).toBe('landed');
      expect(r.distance).toBeGreaterThan(0);
      expect(r.impact!.worst.value).toBeGreaterThan(value);
      expect(order[r.impact!.injury]).toBeGreaterThanOrEqual(level);
      expect(r.impact!.injury === 'none').toBe(r.impact!.worst.ratio <= 1);
      value = r.impact!.worst.value;
      level = order[r.impact!.injury];
      seen.add(r.impact!.injury);
    }
    expect([...seen]).toEqual(['none', 'light', 'heavy']);
    expect([injuryOf(1, 2), injuryOf(1.01, 2), injuryOf(2, 2), injuryOf(2.01, 2)]).toEqual(['none', 'light', 'light', 'heavy']);
  });
  test('水に触れるフロートは衝撃を減らし、触れない位置のフロートでは変わらない', () => {
    const float = (y: number): Part => ({
      id: 'float', name: 'フロート', type: 'float', attach: { kind: 'harness' }, position: vec(0, y, 0), rotationDeg: vec(), length: 1.5, diameter: 0.3,
    } satisfies FloatPart);
    const both = (y: number, down: number) => {
      const d = { ...SAMPLE_BODY, parts: [float(y)] };
      return [drop(d, down), drop(d, down, 8, { effects: { floatCushion: false } })] as const;
    };
    const [soft, hard] = both(-0.3, 8);
    expect(soft.impact!.worst.value).toBeLessThan(hard.impact!.worst.value * 0.9);
    const order = { none: 0, light: 1, heavy: 2 };
    let better = 0;
    for (let down = 4; down <= 20; down += 0.5) {
      const [a, b] = both(-0.3, down);
      expect(order[a.impact!.injury]).toBeLessThanOrEqual(order[b.impact!.injury]);
      if (a.impact!.injury !== b.impact!.injury) better++;
    }
    expect(better).toBeGreaterThan(0);
    const [high, off] = both(1, 8);
    expect(high.impact).toEqual(off.impact);
  });
  test('背中から落ちても計算できる', () => {
    const sim = createSimulation(SAMPLE_GLIDER, 'push', { start: { position: vec(0, 5, 0), velocity: vec(0, 0, -9), q: quatFromAxisAngle(vec(0, 0, 1), Math.PI), omega: vec() } });
    run(sim, 30);
    expect(Number.isFinite(sim.result!.impact!.worst.ratio)).toBe(true);
  });
});
