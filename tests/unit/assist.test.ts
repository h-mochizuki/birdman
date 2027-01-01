// 段階 11: 操縦の補助。式、飛行、効く向きの判定、操縦の記録、保存。
import { describe, expect, test } from 'vitest';
import { FlightInput } from '../../src/app/input';
import { summaryOf } from '../../src/app/replayStore';
import { FlightSession } from '../../src/app/session';
import { AppStorage, DEFAULT_SETTINGS } from '../../src/app/storage';
import { assistScope, createAssist } from '../../src/core/assist';
import { TURN_DISTANCES } from '../../src/core/course';
import { SAMPLES, SAMPLE_ARM, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { ControlPart, Design, WingPart, WirePart } from '../../src/core/design/types';
import { DEG, attitudeDeg, quatFromAxisAngle, vec } from '../../src/core/math';
import { OperationLog } from '../../src/core/operation';
import { type Input, type SimState, type StartState, createSimulation, levelStart } from '../../src/core/physics/sim';
import { ReplayPlayer, parseReplay } from '../../src/core/replay';
import { ASSIST } from '../../src/core/tuning';
import { edit } from './helpers';

const info = { id: 'r', date: '2027-01-01T00:00:00.000Z' };
const TWO = [SAMPLE_GLIDER, SAMPLE_PROP];
const SIDES = [1, -1] as const;
type Plan = (t: number) => Partial<Input>;
const none: Plan = () => ({});
const turnFrom = (turn: number, end = Infinity): Plan => (t) => ({ turn: t >= 3 - 1e-6 && t < end - 1e-6 ? turn : 0 });
const pullFrom3: Plan = (t) => ({ pitch: t >= 3 - 1e-6 ? 1 : 0 });

interface Row { t: number; roll: number; nose: number; alpha: number; height: number; heading: number; input: Input }
/** 無風、押し出し。プロペラ機は 0.67 秒ごとに漕ぐ。heading は回った角度の合計で、右が正 */
const fly = (d: Design, assist: boolean, plan: Plan, seconds = 60, start?: StartState) => {
  const sim = createSimulation(d, 'push', start ? { start } : {});
  const correct = assist ? createAssist(d) : null;
  const prop = d.parts.some((p) => p.type === 'pedal');
  const rows: Row[] = [];
  let heading = 0;
  let yaw = 0;
  for (let k = 0; k < seconds * 120 && !sim.result; k++) {
    const raw = { pitch: 0, turn: 0, ...plan(sim.state.time), taps: prop && k % 80 === 0 ? 1 : 0 };
    const input = correct ? correct(sim.state, raw) : raw;
    sim.step(input);
    const s = sim.state;
    const a = attitudeDeg(s.q);
    heading += ((((yaw - a.yaw + 180) % 360) + 360) % 360) - 180;
    yaw = a.yaw;
    rows.push({ t: s.time, roll: a.roll, nose: a.pitch, alpha: Math.atan2(-s.airVelocity.y, -s.airVelocity.z) / DEG, height: s.position.y, heading, input });
  }
  return { rows, sim, time: sim.state.time, at: (t: number): Row => rows.find((r) => r.t >= t - 1e-6) ?? rows.at(-1)! };
};
const maxRoll = (rows: readonly Row[]): number => Math.max(...rows.map((r) => Math.abs(r.roll)));
const reversed = (d: Design, id: 'rudder' | 'elevator'): Design => edit(d, (_, p) => {
  const w = p<WirePart>(`wire-${id}`);
  w.pitchGain *= -1;
  w.turnGain *= -1;
});
const unwired = edit(SAMPLE_GLIDER, (d) => { d.parts = d.parts.filter((p) => p.id !== 'wire-rudder' && p.id !== 'wire-elevator'); });
const movedForward = (m: number): Design => edit(SAMPLE_GLIDER, (_, p) => { p('wing').position.z -= m; });
const spanned = (span: number): Design => edit(SAMPLE_GLIDER, (_, p) => { p<WingPart>('wing').span = span; });
/** 壊れないように補強した、大きな翼の滑空機 */
const strong = (span: number): Design => edit(spanned(span), (_, p) => {
  p<WingPart>('wing').spar = 3;
  p<WirePart>('brace-right').diameter = 0.005;
  p<WirePart>('brace-left').diameter = 0.005;
});

describe('左右', () => {
  for (const d of TWO) for (const side of SIDES) {
    test(`AC-11-02 ${d.name}（${side}）: いっぱいを続けても傾きが増え続けず、向きが変わる`, () => {
      const r = fly(d, true, turnFrom(side));
      expect(maxRoll(r.rows)).toBeLessThanOrEqual(15);
      if (d === SAMPLE_PROP) {
        expect(r.sim.result).toBeNull();
        expect(r.at(26).height).toBeGreaterThanOrEqual(8);
        expect(r.at(26).heading * side).toBeGreaterThanOrEqual(90);
      } else expect(r.time).toBeGreaterThanOrEqual(1.3 * fly(d, false, turnFrom(side)).time);
    });
    test(`AC-11-03 ${d.name}（${side}）: 離すと水平に戻る`, () => {
      const r = fly(d, true, turnFrom(side, 5), 21);
      expect(r.time).toBeGreaterThan(11);
      expect(maxRoll(r.rows.filter((x) => x.t >= 11))).toBeLessThanOrEqual(2);
    });
  }
  test.each(TWO)('AC-11-04 $name: 操作の量の順に傾く', (d) => {
    for (const side of SIDES) {
      const roll = [0.25, 0.5, 1].map((v) => side * fly(d, true, turnFrom(side * v), 10).rows.at(-1)!.roll);
      expect(roll[0]).toBeGreaterThan(0);
      expect(roll[1]).toBeGreaterThan(roll[0]!);
      expect(roll[2]).toBeGreaterThan(roll[1]!);
    }
  });
  test.each([['1.5 倍', spanned(27)], ['上限', spanned(40)], ['補強した 1.5 倍', strong(27)], ['補強した上限', strong(40)]] as const)(
    'AC-11-12 翼幅が%sの滑空機で、離した後の揺れの山が大きくならない', (_, d) => {
      const roll = fly(d, true, turnFrom(1, 5)).rows.filter((x) => x.t >= 5).map((x) => Math.abs(x.roll));
      const peaks = roll.filter((v, i) => i > 0 && i < roll.length - 1 && v >= 1 && v > roll[i - 1]! && v >= roll[i + 1]!);
      for (let i = 1; i < peaks.length; i++) expect(peaks[i]!).toBeLessThanOrEqual(peaks[i - 1]!);
    });
  test.each([
    ['プロペラ機の 2.4 倍', SAMPLE_PROP, 2.4, 1], ['プロペラ機の 2.5 倍', SAMPLE_PROP, 2.5, 1], ['プロペラ機の 2.6 倍', SAMPLE_PROP, 2.6, 1],
    ['滑空機の 3 倍', SAMPLE_GLIDER, 3, 0.5],
  ] as const)('B-21 垂直尾翼が%sでも、離した後に逆へ切りすぎて失速しない', (_, sample, scale, amount) => {
    const d = edit(sample, (_, p) => { p<WingPart>('vtail').span *= scale; });
    const { turn, stallDeg } = assistScope(d);
    expect(turn).toBe(true);
    for (const side of SIDES) {
      const plan = turnFrom(side * amount, 5);
      const r = fly(d, true, plan);
      const after = r.rows.filter((x) => x.t >= 5);
      expect(r.time).toBeGreaterThan(fly(d, false, plan).time);
      expect(Math.min(...after.map((x) => side * x.roll))).toBeGreaterThan(-2);
      expect(Math.max(...after.map((x) => x.alpha))).toBeLessThan(stallDeg);
    }
  });
});

describe('上下', () => {
  /** 揚力が最大になる迎角を超えている時間（秒） */
  const stalled = (d: Design, r: ReturnType<typeof fly>): number => r.rows.filter((x) => x.alpha > assistScope(d).stallDeg).length / 120;
  test.each([...TWO, { ...movedForward(0.15), name: '重心を後ろへ移した滑空機' }])('AC-11-06 $name: 機首上げいっぱいでも失速が減り、機首は上がる', (d) => {
    const [off, on] = [fly(d, false, pullFrom3), fly(d, true, pullFrom3)];
    expect(stalled(d, off)).toBeGreaterThan(1);
    expect(stalled(d, on)).toBeLessThanOrEqual(stalled(d, off) / 2);
    expect(on.at(4).nose).toBeGreaterThan(fly(d, true, none, 4.1).at(4).nose);
  });
});

describe('式', () => {
  const flying = (over: Partial<SimState> = {}): SimState => ({ ...createSimulation(SAMPLE_GLIDER, 'push', { start: levelStart(9, 50) }).state, ...over });
  const rolled = (deg: number) => quatFromAxisAngle(vec(0, 0, 1), -deg * DEG);
  const wind = (alpha: number) => vec(0, -9 * Math.sin(alpha * DEG), -9 * Math.cos(alpha * DEG));
  const correct = createAssist(SAMPLE_GLIDER);
  const input = (pitch: number, turn: number): Input => ({ pitch, turn, taps: 1 });

  test('AC-11-07 機首上げは 0 以上で人の操作以下。機首下げと操作なしは変えない', () => {
    for (let alpha = -20; alpha <= 40; alpha += 2) for (const rate of [-2, 0, 2]) {
      const s = flying({ airVelocity: wind(alpha), omega: vec(rate, 0, rate) });
      for (const p of [0.01, 0.4, 1]) {
        const v = correct(s, input(p, 0.3)).pitch;
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(p);
      }
      for (const p of [0, -0.3, -1]) expect(correct(s, input(p, 0.3)).pitch).toBe(p);
    }
    expect(correct(flying({ airVelocity: wind(0) }), input(1, 0)).pitch).toBe(1);
    expect(correct(flying({ airVelocity: wind(10) }), input(1, 0)).pitch).toBe(0);
  });
  test('左右は ±1 の範囲で目標の傾きへ向け、タップは変えない', () => {
    for (let roll = -90; roll <= 90; roll += 10) for (const turn of [-1, -0.2, 0, 0.7, 1]) {
      const v = correct(flying({ q: rolled(roll), omega: vec(0, 0, 3) }), input(0, turn));
      expect(Math.abs(v.turn)).toBeLessThanOrEqual(1);
      expect(v.taps).toBe(1);
    }
    expect(correct(flying(), input(0, 1)).turn).toBe(1);
    expect(correct(flying({ q: rolled(ASSIST.maxBank + 2) }), input(0, 1)).turn).toBeLessThan(0);
    expect(correct(flying({ q: rolled(10) }), input(0, 0)).turn).toBe(-1);
    expect(correct(flying({ q: rolled(0.1) }), input(0, 0)).turn).toBe(0);
  });
  test('失速した機体と大きく傾いた機体では、人の操作へ滑らかに戻す', () => {
    const q = rolled(20);
    expect(correct(flying({ q, airVelocity: wind(13) }), input(0, 0.5)).turn).toBeCloseTo(0.5, 9);
    expect(correct(flying({ q: rolled(60) }), input(0, 0.5)).turn).toBeCloseTo(0.5, 9);
    let last = correct(flying({ q, airVelocity: wind(6) }), input(0, 0.5)).turn;
    for (let a = 6; a <= 15; a += 0.1) {
      const v = correct(flying({ q, airVelocity: wind(a) }), input(0, 0.5)).turn;
      expect(Math.abs(v - last)).toBeLessThan(0.05);
      last = v;
    }
  });
  test('発進台の上と、伝達部のほかが壊れた機体では、人の操作をそのまま渡す', () => {
    const q = rolled(20);
    const raw = input(1, 0.5);
    const on = (partId: string, d = SAMPLE_GLIDER): Input => createAssist(d)(flying({ q, broken: [{ time: 1, partId, unit: 'whole' }] }), raw);
    expect(correct(flying({ q, phase: 'launch' }), raw)).toBe(raw);
    expect(on('brace-left')).toBe(raw);
    expect(on('drive', SAMPLE_PROP).turn).toBe(-1);
  });
});

describe('効く向き', () => {
  const scope = (d: Design) => { const { pitch, turn } = assistScope(d); return { pitch, turn }; };
  const aileron = (gain: number): Design => edit(SAMPLE_GLIDER, (d) => {
    d.parts = d.parts.filter((p) => p.id !== 'wire-rudder');
    for (const side of ['left', 'right'] as const) {
      const control: ControlPart = {
        id: `ail-${side}`, name: 'エルロン', type: 'control', attach: { kind: 'part', partId: 'wing' }, hostId: 'wing', side,
        position: vec(), rotationDeg: vec(), from: 0.6, to: 1, chordRatio: 0.25, maxDeg: 15,
      };
      d.parts.push(control, {
        id: `w-${side}`, name: 'ワイヤー', type: 'wire', attach: { kind: 'harness' }, position: vec(), end: vec(0, 1, 0),
        rotationDeg: vec(), diameter: 0.001, targetId: control.id, use: 'control', pitchGain: 0, turnGain: side === 'right' ? -gain : gain,
      });
    }
  });
  test.each([
    ['滑空機', SAMPLE_GLIDER, true, true], ['プロペラ機', SAMPLE_PROP, true, true], ['バードマン', SAMPLE_ARM, false, false], ['生身', SAMPLE_BODY, false, false],
    ['左右が逆の滑空機', reversed(SAMPLE_GLIDER, 'rudder'), true, false], ['左右が逆のプロペラ機', reversed(SAMPLE_PROP, 'rudder'), true, false],
    ['上下が逆の滑空機', reversed(SAMPLE_GLIDER, 'elevator'), false, true], ['舵の接続を外した滑空機', unwired, false, false],
    ['エルロンの滑空機', aileron(1), true, true], ['エルロンが逆の滑空機', aileron(-1), true, false],
    ['つり合わない滑空機', movedForward(1), false, false],
  ] as const)('%s', (_, d, pitch, turn) => { expect(scope(d)).toEqual({ pitch, turn }); });

  test('AC-11-11 左右が逆の機体で、補助のために傾きが増えない', () => {
    for (const sample of TWO) {
      const d = reversed(sample, 'rudder');
      const start: StartState = { ...levelStart(9, 10), q: quatFromAxisAngle(vec(0, 0, 1), -5 * DEG) };
      expect(maxRoll(fly(d, true, turnFrom(1)).rows)).toBeLessThanOrEqual(maxRoll(fly(d, false, turnFrom(1)).rows) + 2);
      expect(maxRoll(fly(d, true, none, 60, start).rows)).toBeLessThanOrEqual(maxRoll(fly(d, false, none, 60, start).rows) + 2);
    }
  });
});

describe('物理との関係', () => {
  const wave: Plan = (t) => ({ pitch: Math.sin(t * 1.3), turn: Math.sin(t * 0.7) });
  test.each([
    ['滑空機', SAMPLE_GLIDER, undefined], ['プロペラ機', SAMPLE_PROP, undefined], ['舵の接続を外した滑空機', unwired, undefined],
    ['失速した滑空機', SAMPLE_GLIDER, levelStart(5, 40, 25)],
  ] as const)('AC-11-08 %s: 補助後の量を人の操作として与えると、飛行が一致する', (_, d, start) => {
    const on = fly(d, true, wave, 1000, start);
    for (const { input } of on.rows) expect(Math.max(Math.abs(input.pitch), Math.abs(input.turn))).toBeLessThanOrEqual(1);
    const again = createSimulation(d, 'push', start ? { start } : {});
    for (const { input } of on.rows) again.step(input);
    expect(again.state).toEqual(on.sim.state);
    expect(again.result).toEqual(on.sim.result);
    expect(again.result).not.toBeNull();
  });
  test.each(SAMPLES)('AC-11-09 $name: 無操作の距離が変わらない', (d) => {
    const [off, on] = [false, true].map((a) => fly(d, a, none, 1000).sim.result!.distance);
    expect(Math.abs(on! - off!)).toBeLessThanOrEqual(0.01 * off!);
  });
  /** 3 秒後から 2 秒だけ右上へ操作し、着水まで飛ぶ */
  const session = (d: Design, extra: { assist?: boolean; sample?: boolean }, act: (i: FlightInput, on: boolean) => void): FlightSession => {
    const input = new FlightInput();
    const s = new FlightSession(d, 'push', {}, input, extra);
    s.advanceBy(3);
    act(input, true);
    s.advanceBy(2);
    act(input, false);
    s.advanceBy(1000);
    return s;
  };
  const keys = (i: FlightInput, on: boolean): void => { i.key('ArrowRight', on, false, 0); };
  const swipe = (i: FlightInput, on: boolean): void => { if (on) { i.down(1, 0, 0, 0); i.move(1, 90, 0, 0); } else i.up(1, 0); };

  const mouse = (i: FlightInput, on: boolean): void => {
    i.setView(1000, 600, 0);
    i.mouseMove(500, 300, 0);
    if (on) i.mouseMove(900, 300, 0);
  };

  test('AC-11-10 補助なしの飛行は、物理だけの飛行と一致する', () => {
    const plain = fly(SAMPLE_GLIDER, false, turnFrom(1, 5), 1000).sim.result;
    expect(session(SAMPLE_GLIDER, {}, swipe).sim.result).toEqual(plain);
    expect(session(SAMPLE_GLIDER, { assist: true }, swipe).sim.result).not.toEqual(plain);
  });
  test('AC-11-05 補助は操作の量だけで決まり、指、マウス、キーのどれでも効く', () => {
    const plain = fly(SAMPLE_GLIDER, true, turnFrom(1, 5), 1000).sim.result;
    expect(session(SAMPLE_GLIDER, { assist: true }, swipe).sim.result).toEqual(plain);
    expect(session(SAMPLE_GLIDER, { assist: true }, mouse).sim.result).toEqual(plain);
    // キーは操作の量がなだらかに変わる。同じ量を直接与えた飛行と比べる
    const input = new FlightInput();
    let k = 0;
    const same = fly(SAMPLE_GLIDER, true, () => {
      if (k === 360) keys(input, true);
      if (k === 600) keys(input, false);
      k++;
      const { pitch, turn } = input.sample(Infinity, 1 / 120);
      return { pitch, turn };
    }, 1000);
    expect(session(SAMPLE_GLIDER, { assist: true }, keys).sim.result).toEqual(same.sim.result);
  });
  test('AC-11-15 操縦の記録は人の操作を示し、離した後は操作なしになる', () => {
    const s = session(SAMPLE_GLIDER, { assist: true }, swipe);
    const r = parseReplay(structuredClone(s.replay(info)!))!;
    const log = OperationLog.unpack(r.operation!.data, r.operation!.count)!;
    for (const [t, turn] of [[2.9, 0], [3.1, 1], [4.9, 1], [5.1, 0], [6, 0], [12, 0]] as const) expect(log.at(t)).toMatchObject({ pitch: 0, turn });
    expect(r.assist).toBe(true);
    expect(summaryOf(r).assist).toBe(true);
    expect(new ReplayPlayer(r).at(r.endTime).distance).toBeCloseTo(s.sim.result!.distance, 3);
  });
  test('補助なしのリプレイには項目を付けず、不正な値はその項目だけを除く', () => {
    const r = session(SAMPLE_ARM, {}, keys).replay(info)!;
    expect('assist' in r).toBe(false);
    expect(summaryOf(r).assist).toBe(false);
    for (const assist of [false, 1, 'yes', null]) {
      const parsed = parseReplay({ ...structuredClone(r), assist })!;
      expect('assist' in parsed).toBe(false);
      expect(parsed.result).toEqual(r.result);
    }
  });
  test('AC-11-16 サンプル飛行では補助を使わない', () => {
    const fly = (assist: boolean): FlightSession => {
      const s = new FlightSession(SAMPLE_GLIDER, 'push', {}, new FlightInput(), { sample: true, assist });
      s.advanceBy(1000);
      return s;
    };
    expect(fly(true).assist).toBe(false);
    expect(fly(true).sim.result).toEqual(fly(false).sim.result);
  });
});

describe('保存', () => {
  const memory = (init: Record<string, string> = {}) => {
    const data = new Map(Object.entries(init));
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  };
  test('AC-11-01 初期値は「なし」で、選ぶと残る', () => {
    const m = memory();
    expect(new AppStorage(m).loadSettings().assist).toBe(false);
    new AppStorage(m).changeSettings({ assist: true });
    expect(new AppStorage(m).loadSettings()).toEqual({ ...DEFAULT_SETTINGS, assist: true });
  });
  test.each([undefined, 1, 'true', null])('AC-11-01 設定の補助が %j なら「なし」とし、ほかの設定は残す', (assist) => {
    const s = new AppStorage(memory({ 'birdman.settings': JSON.stringify({ ...DEFAULT_SETTINGS, invertPitch: true, bgm: 'large', assist }) }));
    expect(s.loadSettings()).toEqual({ ...DEFAULT_SETTINGS, invertPitch: true, bgm: 'large', assist: false });
    expect(s.notices).toEqual([]);
  });
  test('AC-11-13 自己記録は 6 つの組に分かれ、これまでの記録は補助なしとして残る', () => {
    const best = (distance: number) => ({ distance, designName: '機体', method: 'push' as const, date: '' });
    const m = memory(Object.fromEntries(TURN_DISTANCES.map((d) => [d === 500 ? 'birdman.records' : `birdman.records.${d}`, JSON.stringify({ schema: 1, best: best(d / 10) })])));
    const old = { 500: best(50), 1000: best(100), 5000: best(500) };
    const all = () => { const s = new AppStorage(m); return { plain: s.loadBests(), assist: s.loadBests(true) }; };
    const want = { plain: { ...old }, assist: { 500: null, 1000: null, 5000: null } as Record<500 | 1000 | 5000, ReturnType<typeof best> | null> };
    expect(all()).toEqual(want);
    let n = 1000;
    for (const assist of [true, false]) for (const d of TURN_DISTANCES) {
      want[assist ? 'assist' : 'plain'][d] = best(++n);
      new AppStorage(m).saveBest(best(n), d, assist);
      expect(all()).toEqual(want);
    }
  });
});
