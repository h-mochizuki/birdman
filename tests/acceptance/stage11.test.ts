// 段階 11（操縦の補助）の受け入れテスト。期待値は docs/acceptance.md 13 章から決める。
// 画面の表示と実際の入力は tests/e2e/assist.spec.ts で確かめる。
import { describe, expect, test } from 'vitest';
import before from '../unit/fixtures/before-improve.json';
import { FlightInput } from '../../src/app/input';
import { FlightSession, type SessionExtra } from '../../src/app/session';
import { AppStorage } from '../../src/app/storage';
import { createAssist } from '../../src/core/assist';
import { AIRFOILS, LIMITS } from '../../src/core/design/catalog';
import { SAMPLES, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design, LaunchMethod, WingPart, WirePart } from '../../src/core/design/types';
import type { Quat } from '../../src/core/math';
import { OperationLog } from '../../src/core/operation';
import { type Input, type SimOptions, type SimState, type StartState, createSimulation, levelStart } from '../../src/core/physics/sim';
import { ReplayPlayer, parseReplay } from '../../src/core/replay';
import { edit } from '../unit/helpers';

const METHODS: LaunchMethod[] = ['run', 'push', 'catapult'];
const TWO = [SAMPLE_GLIDER, SAMPLE_PROP];
const SIDES = [1, -1] as const;
const info = { id: 'r', date: '2027-01-01T00:00:00.000Z' };
const R = 180 / Math.PI;
// 角度は、製品の関数を使わずに姿勢から求める。右への傾き、機首上げ、右への向きが正
const rollOf = ({ x, y, z, w }: Quat): number => Math.atan2(-2 * (x * y + w * z), 1 - 2 * (x * x + z * z)) * R;
const noseOf = ({ x, y, z, w }: Quat): number => Math.asin(Math.max(-1, Math.min(1, 2 * (w * x - y * z)))) * R;
const headOf = ({ x, y, z, w }: Quat): number => Math.atan2(-2 * (x * z + w * y), 1 - 2 * (x * x + y * y)) * R;

type Plan = (t: number) => Partial<Input>;
interface Row { t: number; roll: number; nose: number; alpha: number; height: number; heading: number; raw: Input; done: Input }
/** 基本の条件（無風、押し出し、プロペラ機は 0.67 秒ごとに漕ぐ）で飛ばす。heading は回った角度の合計 */
const fly = (d: Design, assist: boolean, plan: Plan, seconds = 1000, options: SimOptions = {}) => {
  const sim = createSimulation(d, 'push', options);
  const correct = assist ? createAssist(d) : null;
  const prop = d.parts.some((p) => p.type === 'pedal');
  const rows: Row[] = [];
  let [next, heading, last] = [0, 0, headOf(sim.state.q)];
  for (let k = 0; k < seconds * 120 && !sim.result; k++) {
    const taps = prop && k / 120 >= next ? 1 : 0;
    if (taps) next += 0.67;
    const raw = { pitch: 0, turn: 0, ...plan(k / 120), taps };
    const done = correct ? correct(sim.state, raw) : raw;
    sim.step(done);
    const s = sim.state;
    const now = headOf(s.q);
    heading += ((now - last + 540) % 360) - 180;
    last = now;
    rows.push({ t: s.time, roll: rollOf(s.q), nose: noseOf(s.q), alpha: Math.atan2(-s.airVelocity.y, -s.airVelocity.z) * R, height: s.position.y, heading, raw, done });
  }
  return { sim, rows, time: sim.state.time, at: (t: number): Row => rows.find((r) => r.t >= t - 1e-6)! };
};
/** 発進の 3 秒後から end 秒まで、左右を操作する */
const turn = (amount: number, end = Infinity): Plan => (t) => ({ turn: t >= 3 && t < end ? amount : 0 });
const pull: Plan = (t) => ({ pitch: t >= 3 ? 1 : 0 });
const none: Plan = () => ({});
const maxRoll = (rows: readonly Row[]): number => Math.max(...rows.map((r) => Math.abs(r.roll)));
const random = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
/** 0.4 秒ごとに変わる、乱数の操作 */
const wild = (seed: number): Plan => {
  const r = random(seed);
  const list = Array.from({ length: 50 }, () => ({ pitch: Math.max(-1, Math.min(1, 3 * r() - 1.5)), turn: Math.max(-1, Math.min(1, 3 * r() - 1.5)) }));
  return (t) => list[Math.floor(t / 0.4) % list.length]!;
};
const memory = (init: Record<string, string> = {}) => {
  const data = new Map(Object.entries(init));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
};

describe('左右の補助', () => {
  test.each(TWO.flatMap((d) => SIDES.map((side) => [d.name, side, d] as const)))('AC-11-02 %s（%i）: いっぱいを続けても傾きが 15 度を超えず、長く飛んで向きが変わる', (_, side, d) => {
    const on = fly(d, true, turn(side), 60);
    expect(maxRoll(on.rows)).toBeLessThanOrEqual(15);
    if (d === SAMPLE_PROP) {
      expect(on.sim.result).toBeNull();
      expect(on.at(26).height).toBeGreaterThanOrEqual(8);
      expect(side * on.at(26).heading).toBeGreaterThanOrEqual(90);
    } else {
      expect(on.time).toBeGreaterThanOrEqual(1.3 * fly(d, false, turn(side), 60).time);
      expect(side * on.rows.at(-1)!.heading).toBeGreaterThan(0);
    }
  });
  test.each(TWO.flatMap((d) => SIDES.map((side) => [d.name, side, d] as const)))('AC-11-03 %s（%i）: 2 秒続けて離すと、6 秒後から 10 秒間は 2 度以内', (_, side, d) => {
    const on = fly(d, true, turn(side, 5), 21);
    expect(side * on.at(5).roll).toBeGreaterThan(2);
    const late = on.rows.filter((r) => r.t >= 11);
    expect(late.length).toBeGreaterThan(120);
    expect(maxRoll(late)).toBeLessThanOrEqual(2);
  });
  test.each(TWO)('AC-11-04 $name: 25%、50%、100% の順に、操作した側へ大きく傾く', (d) => {
    for (const side of SIDES) {
      const [a, b, c] = [0.25, 0.5, 1].map((v) => side * fly(d, true, turn(side * v), 10).rows.at(-1)!.roll) as [number, number, number];
      expect(a).toBeGreaterThan(0);
      expect(b).toBeGreaterThan(a);
      expect(c).toBeGreaterThan(b);
    }
  });
  const reversed = (d: Design): Design => edit(d, (_, p) => { p<WirePart>('wire-rudder').turnGain *= -1; });
  /** 右へ 5 度傾けて、水平に飛んでいる所から始める */
  const tilted = (): StartState => {
    const s = levelStart(8, 30);
    const [z, w] = [-Math.sin(2.5 / R), Math.cos(2.5 / R)];
    return { ...s, q: { x: w * s.q.x - z * s.q.y, y: w * s.q.y + z * s.q.x, z: w * s.q.z + z * s.q.w, w: w * s.q.w - z * s.q.z } };
  };
  test.each(TWO)('AC-11-11 $name: つなぎ方が逆でも、補助のために傾きが増えない', (d) => {
    const r = reversed(d);
    for (const [plan, options] of [[turn(1), {}], [none, { start: tilted() }]] as const) {
      const [off, on] = [fly(r, false, plan, 60, options), fly(r, true, plan, 60, options)];
      if ('start' in options) expect(off.rows[0]!.roll).toBeCloseTo(5, 0);
      expect(maxRoll(on.rows)).toBeLessThanOrEqual(maxRoll(off.rows) + 2);
    }
  });
  test.each([['1.5 倍', 1.5 * SAMPLE_GLIDER.parts.filter((p): p is WingPart => p.type === 'wing')[0]!.span], ['上限', LIMITS.span[1]]])('AC-11-12 翼幅 %s: 離した後の揺れの山が、前の山より大きくならない', (_, span) => {
    const wide = edit(SAMPLE_GLIDER, (_d, p) => { p<WingPart>('wing').span = span; });
    // 翼幅だけを上限にすると、補強が切れて補助が止まる。補助が働いたままになる、補強した機体も見る
    const strong = edit(wide, (_d, p) => { p<WingPart>('wing').spar = 3; for (const side of ['left', 'right']) p<WirePart>(`brace-${side}`).diameter = 0.005; });
    expect(fly(strong, true, turn(1, 5)).sim.state.broken).toEqual([]);
    for (const d of [wide, strong]) {
      const roll = fly(d, true, turn(1, 5)).rows.filter((r) => r.t >= 5).map((r) => Math.abs(r.roll));
      const peaks = roll.filter((v, i) => i > 0 && i < roll.length - 1 && v >= 1 && v > roll[i - 1]! && v >= roll[i + 1]!);
      for (let i = 1; i < peaks.length; i++) expect(peaks[i]).toBeLessThanOrEqual(peaks[i - 1]!);
    }
  });
});

describe('機首上げの補助', () => {
  test.each(TWO)('AC-11-06 $name: 機首上げいっぱいでも、失速の時間が半分以下になり、機首は上がる', (d) => {
    const wing = d.parts.find((p): p is WingPart => p.id === 'wing')!;
    // 主翼の翼型が失速する迎角。取り付けの角度の分だけ、機体の迎角は小さい
    const stall = AIRFOILS[wing.airfoil].stallMaxDeg - wing.rotationDeg.x;
    const [off, on] = [fly(d, false, pull), fly(d, true, pull)];
    const stalled = (rows: readonly Row[]): number => rows.filter((r) => r.alpha > stall).length / 120;
    expect(stalled(off.rows)).toBeGreaterThan(1);
    expect(stalled(on.rows)).toBeLessThanOrEqual(stalled(off.rows) / 2);
    expect(on.at(4).nose).toBeGreaterThan(fly(d, false, none, 5).at(4).nose);
  });
  test.each(TWO)('AC-11-07 $name: 機首上げは 0 以上で人の操作以下、機首下げと操作なしはそのまま', (d) => {
    let weakened = 0;
    // 失速した所から始めると、抑える量が最も大きくなる
    const stalled = { start: levelStart(5, 40, 25) };
    const flights = [...[pull, none, wild(3), wild(4)].map((p) => fly(d, true, p, 60)), fly(d, true, () => ({ pitch: 0.7 }), 5, stalled), fly(d, true, wild(5), 5, stalled)];
    for (const { raw, done } of flights.flatMap((f) => f.rows)) {
      if (raw.pitch > 0) {
        expect(done.pitch).toBeGreaterThanOrEqual(0);
        expect(done.pitch).toBeLessThanOrEqual(raw.pitch);
        if (done.pitch < raw.pitch) weakened++;
      } else expect(done.pitch).toBe(raw.pitch);
    }
    expect(weakened).toBeGreaterThan(0);
  });
});

const unwired = edit(SAMPLE_GLIDER, (d) => { d.parts = d.parts.filter((p) => p.id !== 'wire-rudder' && p.id !== 'wire-elevator'); });
test.each([['滑空機', SAMPLE_GLIDER, {}], ['プロペラ機', SAMPLE_PROP, {}], ['舵の接続を外した滑空機', unwired, {}], ['失速した滑空機', SAMPLE_GLIDER, { start: levelStart(5, 40, 25) }]] as const)(
  'AC-11-08 %s: 補助後の量だけを、補助なしの操作として与えると、飛行が一致する', (_, d, options) => {
    const on = fly(d, true, wild(7), 1000, options);
    const again = createSimulation(d, 'push', options);
    for (const { done } of on.rows) {
      expect(Math.max(Math.abs(done.pitch), Math.abs(done.turn))).toBeLessThanOrEqual(1);
      again.step(done);
    }
    expect(on.sim.result).not.toBeNull();
    expect(again.result).toEqual(on.sim.result);
    expect(again.state).toEqual(on.sim.state);
  });

test.each(SAMPLES)('AC-11-09 $name: 無操作の距離の差が 1%% 以内', (d) => {
  for (const wind of [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }]) {
    const [off, on] = [false, true].map((a) => fly(d, a, none, 1000, { wind }).sim.result!.distance) as [number, number];
    expect(Math.abs(on - off)).toBeLessThanOrEqual(0.01 * off);
  }
});

// 補助を加える前の版（コミット 00a0e7d）に、下の操作と風を与えた結果。距離、時間、着水した位置の x と z
const BEFORE: [string, LaunchMethod, number, number, number, number][] = [
  ['sample-glider', 'run', 208.70982234041742, 24.633333333332576, 30.12497731582556, -208.70982234041742],
  ['sample-glider', 'push', 249.42688785507738, 28.674999999999013, 11.476725204557152, -249.42688785507738],
  ['sample-glider', 'catapult', 298.79812157007325, 33.54166666666541, -7.374027524595506, -298.79812157007325],
  ['sample-prop', 'run', 500, 190.29166666665793, 1098.9052078705724, -1238.1104840249411],
  ['sample-prop', 'push', 500, 194.5499999999874, 862.6461726151789, -1452.9243450415936],
  ['sample-prop', 'catapult', 500, 201.26666666664795, 825.3285180718165, -1542.467179048073],
  ['sample-arm', 'run', 11.402238925581234, 3.708333333333323, 0.06154702661561356, -11.402238925581234],
  ['sample-arm', 'push', 14.32509739975985, 3.3666666666666574, -0.05334615033999186, -14.32509739975985],
  ['sample-arm', 'catapult', 17.394714486536664, 2.858333333333326, -0.09994984417952518, -17.394714486536664],
  ['sample-body', 'run', 10.705193424974773, 3.62499999999999, 0.035556479714191874, -10.705193424974773],
  ['sample-body', 'push', 13.428463710181111, 3.2666666666666577, 0.04010768719660439, -13.428463710181111],
  ['sample-body', 'catapult', 16.413766644807342, 2.7916666666666594, 0.1072277107953232, -16.413766644807342],
];
/** 決めた操作の列を、画面と同じ経路で与える */
class Scripted extends FlightInput {
  private k = 0;
  constructor(private readonly script: (k: number) => Input) { super(); }
  override sample(): Input { return this.script(this.k++); }
}
const run = (d: Design, method: LaunchMethod, input: FlightInput, extra: SessionExtra = {}, options: SimOptions = {}): FlightSession => {
  const s = new FlightSession(d, method, options, input, extra);
  s.advanceBy(1000);
  return s;
};
test.each(BEFORE)('AC-11-10 %s %s: 補助なしの結果が、補助を加える前の版と同じ', (name, method, distance, time, x, z) => {
  const script = (k: number): Input => {
    const i = Math.floor(k / 90);
    return { pitch: [0, 0.3, 0, -0.2, 0.5][i % 5]!, turn: [0, 0.5, -0.5, 0, 0.3, -0.4, 0][i % 7]!, taps: k % 80 === 0 ? 1 : 0 };
  };
  const r = run(SAMPLES.find((d) => d.id === name)!, method, new Scripted(script), {}, { wind: { x: 1.2, y: 0, z: -0.8 } }).sim.result!;
  for (const [now, was] of [[r.distance, distance], [r.time, time], [r.position.x, x], [r.position.z, z]] as const) expect(now).toBeCloseTo(was, 6);
});

describe('AC-11-05 AC-11-15 指、マウス、キー', () => {
  interface Step { at: number; act: (i: FlightInput, wall: number) => void }
  /** 毎秒 60 回の描画で、実時間の順に操作を届けて飛ばす。raw は刻みごとの人の操作 */
  const play = (d: Design, steps: readonly Step[], assist = true, seconds = 900) => {
    const input = new FlightInput();
    input.setView(1280, 720, 0);
    const raw: Input[] = [];
    const sample = input.sample.bind(input);
    input.sample = (wall, dt) => { const c = sample(wall, dt); raw.push(c); return c; };
    const s = new FlightSession(d, 'push', {}, input, { assist });
    const queue = [...steps].sort((a, b) => a.at - b.at);
    const states: SimState[] = [];
    for (let n = 1; !s.sim.result && n / 60 <= seconds; n++) {
      while (queue[0] && queue[0].at * 1000 <= n / 0.06) { const { at, act } = queue.shift()!; act(input, at * 1000); }
      s.advanceReal(1 / 60, n / 0.06, 1);
      states.push(s.sim.state);
    }
    return { s, raw, states };
  };
  const finger = (on: number, off: number, dx: number): Step[] => [
    { at: on, act: (i, w) => { i.down(1, 200, 200, w); i.move(1, 200 + dx, 200, w); } }, { at: off, act: (i, w) => i.up(1, w) },
  ];
  const mouse = (on: number, off: number, dx: number): Step[] => [
    { at: on - 0.1, act: (i, w) => i.mouseMove(640, 360, w) }, { at: on, act: (i, w) => i.mouseMove(640 + dx, 360, w) }, { at: off, act: (i, w) => i.mouseMove(645, 365, w) },
  ];
  const key = (on: number, off: number, name: string): Step[] => [
    { at: on, act: (i, w) => i.key(name, true, false, w) }, { at: off, act: (i, w) => i.key(name, false, false, w) },
  ];
  const sameAsScript = (d: Design, { s, raw }: ReturnType<typeof play>): void => {
    const again = run(d, 'push', new Scripted((k) => raw[k]!), { assist: true });
    expect(again.sim.result).toEqual(s.sim.result);
    expect(again.sim.state).toEqual(s.sim.state);
  };
  test('どの道具でも、離すと操作なしになって水平に戻る。操作の量と時刻が同じなら、飛行が一致する', () => {
    const flights = [finger(3, 5, 300), mouse(3, 5, 300), key(3, 5, 'ArrowRight')].map((steps) => play(SAMPLE_GLIDER, steps));
    for (const f of flights) {
      expect(f.raw[Math.round(4 * 120)]!.turn).toBe(1);
      expect(f.raw.slice(Math.round(5.2 * 120)).every((c) => c.turn === 0 && c.pitch === 0)).toBe(true);
      const late = f.states.filter((x) => x.time >= 11 && x.time <= 21);
      expect(late.length).toBeGreaterThan(60);
      expect(Math.max(...late.map((x) => Math.abs(rollOf(x.q))))).toBeLessThanOrEqual(2);
      sameAsScript(SAMPLE_GLIDER, f);
    }
    // 指とマウスのいっぱいは、量も時刻も同じになる
    expect(flights[0]!.raw).toEqual(flights[1]!.raw);
    expect(flights[0]!.s.sim.result).toEqual(flights[1]!.s.sim.result);
  });
  test('飛行中に道具を切り替えても、最後に使った道具の量に従い、傾きが増え続けず、すべて離すと水平に戻る', () => {
    const steps = [
      ...key(3, 7, 'ArrowRight'), ...finger(5, 9, -300), ...mouse(10, 13, 300),
      ...key(12, 15, 'ArrowLeft'), ...finger(14, 16, 300), ...mouse(17, 19, -300),
    ];
    const f = play(SAMPLE_PROP, steps, true, 30);
    const at = (t: number): number => f.raw[Math.round(t * 120)]!.turn;
    expect([4, 6, 8, 9.5, 11, 12.5, 14.5, 16.5, 18, 20].map(at)).toEqual([1, -1, -1, 0, 1, -1, 1, 0, -1, 0]);
    expect(Math.max(...f.states.map((x) => Math.abs(rollOf(x.q))))).toBeLessThanOrEqual(15);
    expect(Math.max(...f.states.filter((x) => x.time >= 25).map((x) => Math.abs(rollOf(x.q))))).toBeLessThanOrEqual(2);
  });
  test('AC-11-15 リプレイの操縦は、補助後の量ではなく人の操作で、時刻とタップの回数も合う。再生は飛行と一致する', () => {
    const taps = Array.from({ length: 12 }, (_, n): Step => ({ at: 1 + n * 0.7, act: (i, w) => i.key(' ', true, false, w) }));
    for (const d of TWO) {
      const f = play(d, [...finger(3, 5, 60), ...mouse(6, 7, -120), ...key(8, 10, 'ArrowUp'), ...key(8, 10, 'ArrowRight'), ...taps]);
      const replay = parseReplay(structuredClone(f.s.replay(info)!))!;
      expect(replay.assist).toBe(true);
      const log = OperationLog.unpack(replay.operation!.data, replay.operation!.count)!;
      f.raw.forEach((c, k) => {
        const shown = log.at(k / 120);
        expect(Math.abs(shown.pitch - c.pitch)).toBeLessThanOrEqual(0.5 / 90 + 1e-9);
        expect(Math.abs(shown.turn - c.turn)).toBeLessThanOrEqual(0.5 / 90 + 1e-9);
      });
      expect(log.at(replay.endTime).tapCount).toBe(f.raw.reduce((n, c) => n + c.taps, 0));
      // 離している間は、補助が舵を動かしていても「操作なし」
      const rudder = (t: number): number => f.states.find((x) => x.time >= t - 1e-6)!.controls.find((c) => c.partId === 'rudder')!.deg;
      expect(log.at(5.5)).toMatchObject({ pitch: 0, turn: 0 });
      expect(Math.abs(rudder(5.5))).toBeGreaterThan(1);
      const player = new ReplayPlayer(replay);
      for (const s of f.states.filter((_, n) => n % 30 === 0)) {
        const p = player.at(s.time);
        expect(Math.hypot(p.position.x - s.position.x, p.position.y - s.position.y, p.position.z - s.position.z)).toBeLessThan(0.1);
        expect(Math.abs(rollOf(p.q) - rollOf(s.q))).toBeLessThan(1);
      }
    }
  });
});

test('AC-11-15 段階 10 までのリプレイは、補助なしとして再生できる', () => {
  const frames = Uint8Array.from(Buffer.from(before.replay.frames, 'base64')).buffer;
  const old = parseReplay({ ...structuredClone(before.replay), frames })!;
  expect(old.assist).toBeUndefined();
  expect(new ReplayPlayer(old).at(old.endTime).distance).toBeCloseTo(before.replay.result.distance, 2);
});

test.each(SAMPLES)('AC-11-16 $name: サンプル飛行は、補助ありの設定でも補助なしと一致する', (d) => {
  const [off, on] = [false, true].map((assist) => run(d, 'push', new FlightInput(), { sample: true, assist }));
  expect(on!.assist).toBe(false);
  expect(on!.sim.state).toEqual(off!.sim.state);
  expect(on!.sim.result).toEqual(off!.sim.result);
});

describe('保存', () => {
  test('AC-11-01 AC-11-13 前の版のデータは、補助なしとしてそのまま残る。補助を選んでも、ほかは 1 文字も変わらない', () => {
    const km = { schema: 1, best: { distance: 812.5, designName: '前の記録', method: 'run', date: '2026-12-31T00:00:00.000Z' } };
    const m = memory({ ...before.storage, 'birdman.records.1000': JSON.stringify(km) });
    const was = new Map(m.data);
    const s = new AppStorage(m);
    expect(s.loadSettings()).toMatchObject({ ...JSON.parse(before.storage['birdman.settings']) as object, assist: false });
    const record = (JSON.parse(before.storage['birdman.records']) as { best: object }).best;
    expect(s.loadBests()).toEqual({ 500: record, 1000: km.best, 5000: null });
    expect(s.loadBests(true)).toEqual({ 500: null, 1000: null, 5000: null });
    expect(new Map(m.data)).toEqual(was);
    s.changeSettings({ assist: true });
    const best = { distance: 12, designName: '新', method: 'push' as const, date: '' };
    s.saveBest(best, 500, true);
    const again = new AppStorage(m);
    expect(again.loadSettings()).toMatchObject({ ...JSON.parse(before.storage['birdman.settings']) as object, assist: true });
    expect(again.loadBests()).toEqual({ 500: record, 1000: km.best, 5000: null });
    expect(again.loadBests(true)).toEqual({ 500: best, 1000: null, 5000: null });
    for (const [k, v] of was) if (k !== 'birdman.settings') expect(m.data.get(k)).toBe(v);
    expect([...s.notices, ...again.notices]).toEqual([]);
  });
  test('AC-11-13 補助ありの記録だけが壊れていても、補助なしの記録は残る', () => {
    const s = new AppStorage(memory({ ...before.storage, 'birdman.records.assist': '{broken' }));
    expect(s.loadBest(500, true)).toBeNull();
    expect(s.loadBest(500)).toEqual((JSON.parse(before.storage['birdman.records']) as { best: object }).best);
  });
  test.each(METHODS)('AC-11-01 %s: 補助の指定がなければ、補助なしで飛ぶ', (method) => {
    expect(run(SAMPLE_GLIDER, method, new FlightInput()).assist).toBe(false);
  });
});
