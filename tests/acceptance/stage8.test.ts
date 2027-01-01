// 段階 8（遊んだ後の改善）の受け入れテスト。画面の分は tests/e2e/improve.spec.ts。
import { describe, expect, test } from 'vitest';
import before from '../unit/fixtures/before-improve.json';
import { DraftStore } from '../../src/app/drafts';
import { FlightInput } from '../../src/app/input';
import { FlightSession } from '../../src/app/session';
import { AppStorage } from '../../src/app/storage';
import { type CourseRules, type CourseState, TURN_DISTANCES, type TurnDistance, advanceCourse, courseDistance, courseSettings, turnGate } from '../../src/core/course';
import { SAMPLES, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design, LaunchMethod } from '../../src/core/design/types';
import { vec } from '../../src/core/math';
import { type OperationAt, OperationLog, operationView } from '../../src/core/operation';
import { type Input, createSimulation, levelStart } from '../../src/core/physics/sim';
import { type Replay, parseReplay } from '../../src/core/replay';
import { createSamplePilot } from '../../src/core/samplePilot';
import { makeTuning } from '../../src/core/tuning';

const STEP = 1 / 120;
const info = { id: 'r', date: '2027-01-01T00:00:00.000Z' };
const each = SAMPLES.map((d) => [d.name, d] as const);
const rulesOf = (d: TurnDistance): CourseRules => makeTuning({ rules: courseSettings(d) }).rules;
const memory = (init: Record<string, string> = {}) => {
  const data = new Map(Object.entries(init));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
};

/** 点（右への横のずれ、コースの方向に進んだ距離）を順に結ぶ折れ線を、1 m ずつ進める */
const travel = (rules: CourseRules, points: [number, number][]) => {
  let state: CourseState = { turned: false, lastCrossing: null };
  const at = ([x, s]: [number, number]) => vec(x, 4, -s);
  points.slice(1).forEach((to, i) => {
    const from = points[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1])));
    const point = (k: number): [number, number] => (k === n ? to : [from[0] + ((to[0] - from[0]) * k) / n, from[1] + ((to[1] - from[1]) * k) / n]);
    for (let k = 1; k <= n; k++) state = advanceCourse(state, at(point(k - 1)), at(point(k)), i, rules);
  });
  return { turned: state.turned, distance: courseDistance(at(points.at(-1)!), state.turned, rules) };
};

describe('AC-7-01 AC-8-02 折り返しの距離の 3 種類', () => {
  test('AC-8-01 選べるのは 500 m、1 km、5 km で、初期値は 500 m', () => {
    expect(TURN_DISTANCES).toEqual([500, 1000, 5000]);
    expect(new AppStorage(memory()).loadSettings().turnDistance).toBe(500);
  });
  test.each(TURN_DISTANCES)('AC-7-01 AC-7-02 AC-7-05 AC-7-06 %i m: 目印、通過の範囲、距離、通り直し', (D) => {
    const rules = rulesOf(D);
    expect(turnGate(rules)).toEqual({ center: vec(0, 0, -D), left: vec(-50, 0, -D), right: vec(50, 0, -D) });
    const go = (...points: [number, number][]) => travel(rules, points);
    // AC-7-02 通過前、逆向き、横、通過した後
    expect(go([0, 0], [200, D - 30])).toEqual({ turned: false, distance: D - 30 });
    expect(go([0, 0], [0, -20]).distance).toBe(0);
    expect(go([0, 0], [0, D + 5], [300, D + 60], [300, D - 90])).toEqual({ turned: true, distance: D + 90 });
    expect(go([0, 0], [0, D + 5], [0, -40])).toEqual({ turned: true, distance: 2 * D });
    for (const side of [1, -1]) {
      // AC-7-05 ちょうど 50 m と 50.1 m、線の直前まで
      expect(go([50 * side, 0], [50 * side, D + 10]).turned).toBe(true);
      expect(go([50.1 * side, 0], [50.1 * side, D + 10])).toEqual({ turned: false, distance: D });
      expect(go([0, 0], [0, D - 0.1], [300 * side, D - 0.1], [300 * side, D - 100])).toEqual({ turned: false, distance: D - 100 });
      // AC-7-06 範囲外で越えて先へ、範囲内を逆に戻る、何度も越え直す
      const missed: [number, number][] = [[80 * side, 0], [80 * side, D + 20]];
      expect(go(...missed, [80 * side, D + 400]).distance).toBe(D);
      expect(go(...missed, [0, D + 20], [0, D - 200])).toEqual({ turned: false, distance: D - 200 });
      const again = Array.from({ length: 6 }, (): [number, number][] => [[80 * side, D - 20], [80 * side, D + 20]]).flat();
      expect(go(...missed, ...again).turned).toBe(false);
      expect(go(...missed, ...again, [0, D - 20], [0, D + 10], [0, D - 150])).toEqual({ turned: true, distance: D + 150 });
    }
  });
  test.each([1000, 5000] as const)('AC-8-02 %i m を選ぶと、飛行の計算でも 500 m では折り返しにも頭打ちにもならない', (D) => {
    const start = { ...levelStart(12, 60), position: vec(0, 60, -400) };
    const sim = createSimulation(SAMPLE_GLIDER, 'push', { start, tuning: { rules: courseSettings(D) } });
    while (!sim.result && -sim.state.position.z < 600) sim.step({ pitch: 0, turn: 0, taps: 0 });
    expect(sim.state).toMatchObject({ turned: false, lastCrossing: null });
    expect(sim.state.distance).toBeGreaterThanOrEqual(600);
  });
});

describe('AC-8-03 AC-8-04 自己記録と、改善前のデータ', () => {
  const best = (distance: number) => ({ distance, designName: '機体', method: 'push' as const, date: '' });
  test('AC-8-03 どの距離で更新しても、ほかの 2 つは変わらず、開き直しても残る', () => {
    const m = memory();
    for (const d of TURN_DISTANCES) new AppStorage(m).saveBest(best(d / 10), d);
    for (const d of TURN_DISTANCES) {
      const was = new AppStorage(m).loadBests();
      new AppStorage(m).saveBest(best(d / 10 + 7), d);
      expect(new AppStorage(m).loadBests()).toEqual({ ...was, [d]: best(d / 10 + 7) });
    }
  });
  test('AC-8-04 改善前のデータがある端末で、設定の距離を変えて記録を更新しても、500 m の記録、機体、下書き、反転の設定が残る', () => {
    const m = memory(before.storage);
    const old = new AppStorage(m);
    const names = old.loadDesigns().map((d) => d.name);
    const record = old.loadBest(500)!;
    expect(record.distance).toBe((JSON.parse(before.storage['birdman.records']) as { best: { distance: number } }).best.distance);
    expect([old.loadBest(1000), old.loadBest(5000)]).toEqual([null, null]);
    old.changeSettings({ turnDistance: 1000 });
    old.saveBest(best(999), 1000);
    const again = new AppStorage(m);
    // 前の版にない項目（段階 10 の音量）は初期値になり、古い項目はすべてそのまま残る
    expect(again.loadSettings()).toEqual({ ...JSON.parse(before.storage['birdman.settings']) as object, turnDistance: 1000, bgm: 'small', sfx: 'medium', assist: false });
    expect(again.loadBests()).toEqual({ 500: record, 1000: best(999), 5000: null });
    expect(again.loadDesigns().map((d) => d.name)).toEqual(names);
    expect(new DraftStore(m).list()).toHaveLength(1);
    expect(again.notices).toEqual([]);
  });
});

/** 60 fps の画面と同じ経路で、操作を時刻（ミリ秒）の順に与えて着水まで飛ばす */
type Act = [number, (i: FlightInput) => void];
const play = (d: Design, acts: Act[], o: { countdown?: number; invert?: boolean } = {}) => {
  const input = new FlightInput();
  input.invertPitch = o.invert === true;
  const s = new FlightSession(d, 'push', {}, input, { countdown: o.countdown ?? 0 });
  const queue = [...acts].sort((a, b) => a[0] - b[0]);
  for (let i = 1; !s.sim.result; i++) {
    const wall = (i * 1000) / 60;
    while (queue.length > 0 && queue[0]![0] <= wall) queue.shift()![1](input);
    s.advanceReal(1 / 60, wall, 1);
  }
  const replay = parseReplay(structuredClone(s.replay(info)))!;
  return { s, replay, log: OperationLog.unpack(replay.operation!.data, replay.operation!.count)! };
};
const key = (name: string, from: number, to: number): Act[] => [[from, (i) => i.key(name, true, false, from)], [to, (i) => i.key(name, false, false, to)]];
/** 指 1 本のタップ。置いてから hold ミリ秒で離す */
const tap = (t: number, hold = 80, id = 7): Act[] => [[t, (i) => i.down(id, 300, 500, t)], [t + hold, (i) => i.up(id, t + hold)]];
const swipe = (from: number, to: number, dx: number, dy: number): Act[] =>
  [[from, (i) => i.down(1, 100, 300, from)], [from + 5, (i) => i.move(1, 100 + dx, 300 + dy, from + 5)], [to, (i) => i.up(1, to)]];

describe('AC-8-06 カウント', () => {
  test.each(each)('%s: カウント中にスペースキー、タップ、押しっぱなしを混ぜても、発進後の結果は何もしない場合と同じ', (_, d) => {
    const plain = play(d, [], { countdown: 3 });
    const noisy: Act[] = [];
    for (let t = 20; t < 2990; t += 110) noisy.push(...key(' ', t, t + 40), ...tap(t + 55, 50));
    noisy.push(...key(' ', 2990, 3400), ...tap(2980, 200, 8)); // 始まる直前に触れて、始まった後に離す
    for (let t = 3000; t < 3400; t += 33) noisy.push([t, (i) => i.key(' ', true, true, t)]);
    noisy.push(...key('ArrowUp', 300, 900), ...swipe(1000, 1500, 90, 90));
    const busy = play(d, noisy, { countdown: 3 });
    expect(busy.s.sim.result).toEqual(plain.s.sim.result);
    expect(busy.s.state).toEqual(plain.s.state);
    expect(busy.log.at(1e6).tapCount).toBe(0);
    // 記録とリプレイに、カウントの 3 秒は入らない
    expect(busy.replay.endTime).toBe(play(d, []).replay.endTime);
  });
});

describe('サンプル飛行', () => {
  const fly = (d: Design) => {
    const s = new FlightSession(d, 'push', {}, new FlightInput(), { countdown: 3, sample: true });
    s.advanceBy(1000);
    const sim = createSimulation(d, 'push');
    const pilot = createSamplePilot(d);
    const inputs: Input[] = [];
    while (!sim.result) { const i = pilot(sim.state); inputs.push(i); sim.step(i); }
    return { s, inputs, result: s.sim.result!, alone: sim.result };
  };
  const all = new Map(SAMPLES.map((d) => [d.id, fly(d)]));
  const idle = (d: Design) => play(d, []).s.sim.result!;

  test.each(each)('AC-8-09 AC-8-10 %s: 操作なしで着水まで飛び、リタイアせず、リプレイの記録を作らない', (_, d) => {
    const { s, result } = all.get(d.id)!;
    expect(result.outcome).toBe('landed');
    expect(s.replay(info)).toBeNull();
  });
  test.each(each)('AC-8-11 %s: 入力の列を人の操作（指のスワイプと、別の指のタップ）で与えると、同じ結果になる', (_, d) => {
    const { inputs, result, alone } = all.get(d.id)!;
    expect(alone).toEqual(result);
    const acts: Act[] = [];
    const at = (k: number) => (k * 1000) / 120;
    let down = false;
    let shown = { pitch: 0, turn: 0 };
    inputs.forEach((i, k) => {
      const t = at(k);
      const on = i.pitch !== 0 || i.turn !== 0;
      if (on && !down) acts.push([t - 1, (f) => f.down(1, 200, 300, t - 1)]);
      if (on && (i.pitch !== shown.pitch || i.turn !== shown.turn || !down)) {
        acts.push([t, (f) => f.move(1, 200 + Math.round(i.turn * 90), 300 - Math.round(i.pitch * 90), t)]);
      }
      if (!on && down) acts.push([t, (f) => f.up(1, t)]);
      shown = i;
      down = on;
      if (i.taps > 0) acts.push([t, (f) => f.key(' ', true, false, t)]);
    });
    const input = new FlightInput();
    const sim = createSimulation(d, 'push');
    for (let k = 0; !sim.result; k++) {
      while (acts.length > 0 && acts[0]![0] <= at(k)) acts.shift()![1](input);
      sim.step(input.sample(at(k), STEP));
    }
    expect(sim.result).toEqual(result);
  });
  test.each(each)('AC-8-11 %s: どの 1 秒間にも、向きの逆転は上下と左右それぞれ 1 回まで、タップは 3 回まで。間隔は平均から 20%% 以内', (_, d) => {
    const { inputs } = all.get(d.id)!;
    const most = (steps: number[]): number => Math.max(0, ...steps.map((k, n) => steps.slice(n).filter((x) => x - k < 120).length));
    for (const axis of ['pitch', 'turn'] as const) {
      // 指の動く向きの逆転と、操作の向き（機首上げと下げ、左と右）の逆転の両方を数える
      for (const signal of [inputs.map((i, k) => Math.sign(i[axis] - (inputs[k - 1]?.[axis] ?? 0))), inputs.map((i) => Math.sign(i[axis]))]) {
        const flips: number[] = [];
        let way = 0;
        signal.forEach((v, k) => { if (v !== 0) { if (way !== 0 && v !== way) flips.push(k); way = v; } });
        expect(most(flips), axis).toBeLessThanOrEqual(1);
      }
    }
    const taps = inputs.flatMap((i, k) => Array.from({ length: i.taps }, () => k));
    expect(most(taps)).toBeLessThanOrEqual(3);
    const gaps = taps.slice(1).map((k, n) => k - taps[n]!);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    for (const g of gaps) expect(Math.abs(g / mean - 1)).toBeLessThanOrEqual(0.2);
    expect(taps.length > 1).toBe(d.id !== SAMPLE_GLIDER.id);
  });
  test('AC-8-12 プロペラ機は、同じ発進で無操作のまま飛んだ場合より長い', () => {
    expect(all.get(SAMPLE_PROP.id)!.result.distance).toBeGreaterThan(idle(SAMPLE_PROP).distance);
  });
});

describe('操縦の記録', () => {
  /** リプレイで、タップの回数が増えた時刻（ミリ秒） */
  const tapTimes = (log: OperationLog, end: number): number[] => {
    const out: number[] = [];
    for (let k = 0, n = 0; k <= end * 120; k++) {
      const { tapCount } = log.at(k * STEP);
      for (; n < tapCount; n++) out.push((k * 1000) / 120);
    }
    return out;
  };
  const compare = (acts: Act[], pressed: number[]) => {
    const { log, replay } = play(SAMPLE_PROP, acts);
    const shown = tapTimes(log, replay.endTime);
    expect(shown).toHaveLength(pressed.length);
    return Math.max(...shown.map((t, i) => Math.abs(t - pressed[i]!)));
  };
  const beats = Array.from({ length: 25 }, (_, n) => 1000 + n * 667 + ((n * 37) % 50));

  test('AC-8-14 スペースキーの回数と時刻が、0.1 秒以内で一致する', () => {
    expect(compare(beats.flatMap((t) => key(' ', t, t + 80)), beats)).toBeLessThanOrEqual(100);
  });
  test.each([['指 1 本', false], ['スワイプ中の別の指', true]] as const)('AC-8-14 %sのタップの回数と時刻が、指で触れた時から 0.1 秒以内で一致する', (_, second) => {
    const acts = beats.flatMap((t) => tap(t));
    if (second) acts.push(...swipe(500, 60_000, 30, 0));
    expect(compare(acts, beats)).toBeLessThanOrEqual(100);
  });
  test('AC-8-14 触れ続ける長さが 20〜290 ms でばらつき、スワイプの向きを変えながらでも、タップとスワイプの時刻が合う', () => {
    const acts = beats.flatMap((t, n) => tap(t, 20 + ((n * 97) % 271)));
    expect(compare(acts, beats)).toBeLessThanOrEqual(100);
    // 触れてから数えるまでの 0.15 秒の間に、スワイプの向きが変わる
    const turns = beats.map((t) => t + 60);
    const steer: Act[] = [[500, (i) => i.down(1, 200, 300, 500)], ...turns.map((t, n): Act => [t, (i) => i.move(1, n % 2 === 0 ? 290 : 110, 300, t)])];
    const both = [...beats.flatMap((t) => tap(t)), ...steer].sort((a, b) => a[0] - b[0]);
    expect(compare(both, beats)).toBeLessThanOrEqual(100);
    const { log } = play(SAMPLE_PROP, both);
    turns.forEach((t, n) => {
      expect(log.at((t + 100) / 1000).turn).toBe(n % 2 === 0 ? 1 : -1);
      if (n > 0) expect(log.at((t - 100) / 1000).turn).toBe(n % 2 === 0 ? -1 : 1);
    });
    // 行き来しても、数と直前のタップからの時間が変わらない
    for (const n of [20, 3, 11, 0, 24]) {
      const op = log.at((beats[n]! + 100) / 1000);
      expect(op.tapCount).toBe(n + 1);
      expect(Math.abs(op.tapAges[0]! - 0.1)).toBeLessThanOrEqual(0.1);
    }
  });
  test.each([
    [90, 1, ['右へ']], [-90, 8, ['左へ']], [90, -9, ['機首上げ', '右へ']], [8, 90, ['機首下げ']], [-9, -90, ['機首上げ', '左へ']],
    [5, 3, ['右へ']], [3, -5, ['機首上げ']], [4, 4, ['機首下げ']], [8, -8, ['機首上げ']],
  ] as const)('AC-8-13 横 %i px、縦 %i px のスワイプの言葉は、10%% 未満のずれを含まない', (dx, dy, words) => {
    const acts: Act[] = [
      [2000, (i) => i.down(1, 200, 300, 2000)], [2010, (i) => i.move(1, 260, 300, 2010)], [2020, (i) => i.move(1, 200 + dx, 300 + dy, 2020)],
    ];
    const { log } = play(SAMPLE_GLIDER, acts);
    const shown = operationView(log.at(3), false, 'pedal');
    expect(shown.words).toEqual(words);
    expect([Math.round(shown.finger!.x * 90), Math.round(shown.finger!.y * 90)]).toEqual([dx, -dy]);
  });
  test('AC-8-14 スワイプの始まり、向き、終わりが 0.1 秒以内で一致し、再生位置を行き来しても同じになる', () => {
    const acts = [...swipe(2000, 3000, 45, -90), ...swipe(4000, 5500, -90, 30)];
    const { log } = play(SAMPLE_GLIDER, acts);
    const at = (ms: number) => { const { pitch, turn } = log.at(ms / 1000); return [pitch, turn]; };
    const check = () => {
      for (const [ms, want] of [[1900, [0, 0]], [2100, [1, 0.5]], [2900, [1, 0.5]], [3100, [0, 0]], [3900, [0, 0]], [4100, [-1 / 3, -1]], [5400, [-1 / 3, -1]], [5600, [0, 0]]] as const) {
        at(ms).forEach((v, i) => expect(v, `${ms} ms`).toBeCloseTo(want[i]!, 2));
      }
    };
    check();
    at(20_000);
    check();
  });

  const view = (r: { log: OperationLog; replay: Replay }, t: number) => {
    const op: OperationAt = r.log.at(t);
    return operationView(op, r.replay.operation!.invertPitch, 'pedal');
  };
  test('AC-8-15 キーボードと、同じ動きのスワイプとタップで、同じ表示になる。反転では指の動きだけが逆になる', () => {
    for (const invert of [false, true]) {
      for (const [name, dx, dy, words] of [['ArrowUp', 0, -90, '機首上げ'], ['ArrowDown', 0, 90, '機首下げ'], ['ArrowLeft', -90, 0, '左へ'], ['ArrowRight', 90, 0, '右へ']] as const) {
        const tapping = key(' ', 3000, 3050);
        const keys = play(SAMPLE_PROP, [...key(name, 2000, 5000), ...tapping], { invert });
        const finger = play(SAMPLE_PROP, [...swipe(2000, 5000, dx, invert ? -dy : dy), ...tapping], { invert });
        const shown = view(keys, 3.3);
        expect(shown).toEqual(view(finger, 3.3));
        expect(shown.words).toEqual([words, '漕ぐ']);
        expect(shown.finger).toEqual({ x: Math.sign(dx), y: dy === 0 ? 0 : -Math.sign(dy) * (invert ? -1 : 1) });
        expect(view(keys, 1.9)).toMatchObject({ finger: null, words: [] });
      }
    }
  });
});

// 改善前のコード（f04bf0c）を動かして得た値: 距離、時間、着水の横の位置、残りの体力
const OLD: [string, LaunchMethod, number, number, number, number][] = [
  ['sample-glider', 'run', 185.08110654189497, 26.524999999999135, 7.644208509274601, 99.74062500000024],
  ['sample-glider', 'push', 216.45047124468744, 30.59166666666557, 25.744130130275842, 99.92604166666673],
  ['sample-glider', 'catapult', 272.1280175532929, 36.24166666666525, -9.748706791437174, 99.84479166666681],
  ['sample-prop', 'run', 500, 225.04166666662633, 1029.1545984557315, 0],
  ['sample-prop', 'push', 500, 228.2333333332901, 1117.3853087820125, 0],
  ['sample-prop', 'catapult', 500, 234.4166666666178, 1015.7029092660189, 0],
  ['sample-arm', 'run', 11.015735500687892, 3.7333333333333227, -0.047205462640377525, 97.15250757634782],
  ['sample-arm', 'push', 15.034505953972605, 3.4249999999999905, 0.03746172069981925, 96.72677616054507],
  ['sample-arm', 'catapult', 18.591540576273147, 2.949999999999992, -0.13953882590457603, 95.46925672322084],
  ['sample-body', 'run', 10.317602235877175, 3.6416666666666564, -0.04555014518058088, 98.24600000000036],
  ['sample-body', 'push', 13.506740240169522, 3.2833333333333243, -0.057825266777125815, 98.41533333333342],
  ['sample-body', 'catapult', 16.45227213999605, 2.7999999999999927, -0.10841937101700708, 98.41333333333333],
];
test.each(OLD)('AC-8-18 %s %s: 同じ風と操作で、飛行の結果が改善前と一致する', (id, method, distance, time, x, stamina) => {
  const sim = createSimulation(SAMPLES.find((d) => d.id === id)!, method, { wind: vec(-0.7, 0, 1.1) });
  for (let i = 0; !sim.result; i++) {
    sim.step({
      pitch: i % 360 < 90 ? 0.3 : i % 360 < 180 ? -0.2 : 0, turn: i % 600 < 100 ? 0.5 : i % 600 < 200 ? -0.5 : 0, taps: i % 84 === 0 ? 1 : 0,
    });
  }
  expect([sim.result.distance, sim.result.time, sim.result.position.x, sim.state.stamina]).toEqual([distance, time, x, stamina]);
});

test('着水の衝撃が限界を超える「なにも付けない」も、けがの程度だけを示し、リタイアにしない（要件 6）', () => {
  const s = new FlightSession(SAMPLE_BODY, 'push', {}, new FlightInput(), { sample: true });
  s.advanceBy(100);
  expect(s.sim.result).toMatchObject({ outcome: 'landed', impact: { injury: 'light' } });
  expect(s.sim.result!.impact!.worst.ratio).toBeGreaterThan(1);
});
