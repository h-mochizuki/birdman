// 段階 7（折り返し）の受け入れテスト。表示は tests/e2e/turn.spec.ts。
import { describe, expect, test } from 'vitest';
import { type CourseState, advanceCourse, courseDistance, turnGate } from '../../src/core/course';
import { SAMPLES, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import { vec } from '../../src/core/math';
import { type SimState, createSimulation, levelStart } from '../../src/core/physics/sim';
import { TUNING, makeTuning } from '../../src/core/tuning';
import { turnPilot } from '../unit/autopilot';
import { flight, run } from '../unit/helpers';

/** 点（右への横のずれ、コースの方向に進んだ距離）を順に結ぶ折れ線を、1 刻みの動きに分けて進める */
const travel = (points: [number, number][], rules = TUNING.rules): { state: CourseState; distance: number } => {
  let state: CourseState = { turned: false, lastCrossing: null };
  const at = ([x, s]: [number, number]) => vec(x, 4, -s);
  points.slice(1).forEach((to, i) => {
    const from = points[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.07));
    const point = (k: number): [number, number] => (k === n ? to : [from[0] + ((to[0] - from[0]) * k) / n, from[1] + ((to[1] - from[1]) * k) / n]);
    for (let k = 1; k <= n; k++) state = advanceCourse(state, at(point(k - 1)), at(point(k)), i, rules);
  });
  return { state, distance: courseDistance(at(points.at(-1)!), state.turned, rules) };
};

test('AC-7-01 初期値は 500 m と左右 50 m。設定値を 1 か所変えると、目印の位置、判定、距離のすべてに反映される', () => {
  expect(TUNING.rules).toMatchObject({ turnDistance: 500, turnHalfWidth: 50 });
  expect(turnGate(TUNING.rules)).toEqual({ center: vec(0, 0, -500), left: vec(-50, 0, -500), right: vec(50, 0, -500) });
  const far = makeTuning({ rules: { turnDistance: 700 } }).rules;
  expect(turnGate(far)).toEqual({ center: vec(0, 0, -700), left: vec(-50, 0, -700), right: vec(50, 0, -700) });
  expect(travel([[0, 0], [0, 650], [0, 600]], far)).toMatchObject({ state: { turned: false }, distance: 600 });
  expect(travel([[0, 0], [0, 710], [0, 600]], far)).toMatchObject({ state: { turned: true }, distance: 800 });
  const narrow = makeTuning({ rules: { turnHalfWidth: 20 } }).rules;
  expect(turnGate(narrow)).toEqual({ center: vec(0, 0, -500), left: vec(-20, 0, -500), right: vec(20, 0, -500) });
  expect(travel([[20, 0], [20, 510]], narrow).state.turned).toBe(true);
  expect(travel([[20.1, 0], [20.1, 510]], narrow).state.turned).toBe(false);
});

describe('AC-7-02 記録する距離', () => {
  test('AC-7-02 通過前は 500 m まで、通過後は戻った分を足し、横と逆へ飛んだ分は足さない', () => {
    expect(travel([[0, 0], [0, 321.5]]).distance).toBeCloseTo(321.5, 6);
    expect(travel([[0, 0], [200, 321.5]]).distance).toBeCloseTo(321.5, 6);
    expect(travel([[0, 0], [0, 300], [0, 250]]).distance).toBeCloseTo(250, 6);
    expect(travel([[0, 0], [0, -20]]).distance).toBe(0);
    expect(travel([[0, 0], [0, 505], [0, 560]]).distance).toBeCloseTo(500, 6);
    expect(travel([[0, 0], [0, 505], [0, 560], [300, 560], [300, 410]]).distance).toBeCloseTo(590, 6);
  });
  test('AC-7-02 着水した位置から求めた距離と、表示、結果が一致する（全サンプル機、曲がる操作を含む）', () => {
    for (const d of SAMPLES) for (const turn of [0, 0.4, -1]) {
      const sim = flight(d, 'push', { pilot: () => ({ turn }) });
      const { position, distance, turned } = sim.result!;
      expect(turned).toBe(false);
      expect(Math.abs(distance - Math.min(500, Math.max(0, -position.z)))).toBeLessThan(0.1);
      expect(sim.state.distance).toBe(distance);
    }
  });
  test('AC-7-02 通過した後に着水すると、片道に戻った分を足した距離になる', () => {
    // 折り返しを近くに置き、滑空機で通過して引き返す
    const tuning = { rules: { turnDistance: 45 } };
    const sim = flight(SAMPLE_GLIDER, 'catapult', { options: { tuning }, pilot: turnPilot(1) });
    const { position, distance, turned } = sim.result!;
    expect(turned).toBe(true);
    expect(Math.abs(distance - (45 + Math.min(45, Math.max(0, 45 + position.z))))).toBeLessThan(0.1);
  });
});

test.each(['run', 'push', 'catapult'] as const)('AC-7-03 サンプルのプロペラ機が、操作だけで %s から折り返しを通過し、片道より長い距離を記録する', (method) => {
  const sim = createSimulation(SAMPLE_PROP, method);
  const pilot = turnPilot(method === 'push' ? -1 : 1);
  let next = 0;
  let trace: SimState | null = null;
  while (!sim.result) {
    const taps = sim.state.time >= next ? 1 : 0;
    if (taps) next += 1 / 1.5;
    sim.step({ ...pilot(sim.state), taps });
    if (!trace && sim.state.turned) trace = sim.state;
  }
  expect(sim.result).toMatchObject({ outcome: 'landed', turned: true });
  expect(Math.abs(trace!.position.x)).toBeLessThanOrEqual(50);
  expect(-trace!.position.z).toBeCloseTo(500, 0);
  expect(sim.result.distance).toBeGreaterThan(550);
}, 60_000);

describe('AC-7-05 AC-7-06 通過の判定', () => {
  test('AC-7-05 線を越えた瞬間のずれが 50 m なら通過、50.1 m なら範囲外（左右、斜めの通過を含む）', () => {
    for (const side of [1, -1]) {
      expect(travel([[50 * side, 0], [50 * side, 510]]).state.turned).toBe(true);
      expect(travel([[50.1 * side, 0], [50.1 * side, 510]]).state.turned).toBe(false);
      // 線の手前では範囲内、越えた瞬間は範囲外
      expect(travel([[0, 400], [50.1 * side, 500], [100 * side, 600]]).state.turned).toBe(false);
      // 線の手前では範囲外、越えた瞬間は範囲内
      expect(travel([[90 * side, 400], [49.9 * side, 500], [20 * side, 560]]).state.turned).toBe(true);
    }
  });
  test('AC-7-05 目印の近くでも線を越えなければ通過にならず、通過した後はどこを飛んでも取り消されない', () => {
    expect(travel([[0, 0], [0, 499.9], [30, 499.9], [0, 0]]).state).toEqual({ turned: false, lastCrossing: null });
    const after = travel([[0, 0], [0, 510], [300, 510], [300, 480], [300, 520], [-300, 490], [-300, 600], [0, 100]]);
    expect(after.state.turned).toBe(true);
    expect(after.distance).toBeCloseTo(900, 6);
  });
  test('AC-7-06 範囲外で越えると 500 m を超えない。手前へ戻って範囲内で越え直すと通過になる。回数に制限はない', () => {
    const missed: [number, number][] = [[80, 0], [80, 520]];
    expect(travel([...missed, [80, 900]]).distance).toBe(500);
    expect(travel([...missed, [80, 200]]).distance).toBe(200);
    // 向こう側から範囲内を戻っても、通過ではない
    expect(travel([...missed, [0, 520], [0, 200]])).toMatchObject({ state: { turned: false }, distance: 200 });
    let route = missed;
    for (let i = 0; i < 7; i++) route = [...route, [80, 480], [80, 520]];
    expect(travel(route).state.turned).toBe(false);
    const again = travel([...route, [0, 480], [0, 510], [0, 350]]);
    expect(again.state).toMatchObject({ turned: true, lastCrossing: { passed: true } });
    expect(again.distance).toBeCloseTo(650, 6);
  });
  test('AC-7-06 飛行の計算でも、範囲外では超えず、越え直すと通過になる', () => {
    const tuning = { rules: { turnDistance: 60, turnHalfWidth: 5 } };
    const start = { ...levelStart(9, 40), position: vec(12, 40, 0) };
    const straight = createSimulation(SAMPLE_GLIDER, 'push', { start, tuning });
    run(straight, 1000);
    expect(straight.result).toMatchObject({ turned: false, distance: 60 });
    expect(straight.state.lastCrossing).toMatchObject({ passed: false });
    expect(straight.state.lastCrossing!.x).toBeCloseTo(12, 0);
  });
});
