import { describe, expect, test } from 'vitest';
import { type CourseState, advanceCourse, courseDistance, crossingText, homeDirection, turnGate } from '../../src/core/course';
import { SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import { DEG, attitudeDeg, quatFromAxisAngle, vec } from '../../src/core/math';
import { createSimulation, levelStart } from '../../src/core/physics/sim';
import { TUNING, makeTuning } from '../../src/core/tuning';
import { turnPilot } from './autopilot';
import { run } from './helpers';

const { rules } = TUNING;
const fresh: CourseState = { turned: false, lastCrossing: null };
/** 点を順に通ったときの状態。点は (横, 進んだ距離) */
const path = (points: [number, number][], r = rules) => points.slice(1).reduce((s, [x, d], i) =>
  advanceCourse(s, vec(points[i]![0], 5, -points[i]![1]), vec(x, 5, -d), i, r), fresh);
const dist = (points: [number, number][], r = rules) => courseDistance(vec(points.at(-1)![0], 0, -points.at(-1)![1]), path(points, r).turned, r);

describe('折り返しの判定と距離', () => {
  test('初期値は 500 m と左右 50 m', () => {
    expect(rules).toMatchObject({ turnDistance: 500, turnHalfWidth: 50 });
    expect(turnGate(rules)).toEqual({ center: vec(0, 0, -500), left: vec(-50, 0, -500), right: vec(50, 0, -500) });
  });
  test('線を越えた瞬間の横のずれで決まる。50 m は通過、50.1 m は範囲外', () => {
    for (const side of [1, -1]) {
      expect(path([[50 * side, 499], [50 * side, 501]]).turned).toBe(true);
      expect(path([[50.1 * side, 499], [50.1 * side, 501]])).toMatchObject({ turned: false, lastCrossing: { passed: false } });
      // 途中で範囲へ出入りしても、線の上の位置だけで決まる
      expect(path([[49 * side, 499], [53 * side, 503]]).lastCrossing!.x).toBeCloseTo(50 * side, 9);
      expect(path([[49 * side, 499], [53 * side, 503]]).turned).toBe(true);
    }
  });
  test('線を越えなければ通過にならず、通過した後は取り消されない', () => {
    expect(path([[0, 0], [0, 499.99], [0, 300]])).toEqual(fresh);
    expect(path([[0, 499], [0, 501], [90, 499], [90, 501]])).toMatchObject({ turned: true, lastCrossing: { time: 0 } });
  });
  test('向こう側から範囲内を戻っても通過にならず、手前から越え直すと通過になる', () => {
    const missed: [number, number][] = [[60, 499], [60, 520], [0, 520], [0, 480]];
    expect(path(missed).turned).toBe(false);
    expect(dist(missed)).toBe(480);
    const again: [number, number][] = [...missed, [70, 480], [70, 510], [0, 490], [0, 510], [0, 200]];
    expect(path(again).turned).toBe(true);
    expect(dist(again)).toBe(800);
  });
  test('距離は、通過前は 500 m まで、通過後は戻った分を足して 1000 m まで', () => {
    expect(dist([[0, 0], [300, 120]])).toBe(120);
    expect(dist([[0, 0], [0, -30]])).toBe(0);
    expect(dist([[80, 499], [80, 900]])).toBe(500);
    expect(dist([[0, 499], [0, 700]])).toBe(500);
    expect(dist([[0, 499], [0, 510], [400, 300]])).toBe(700);
    expect(dist([[0, 499], [0, 510], [0, -200]])).toBe(1000);
  });
  test('発進地点の向きを、機首から見た 8 方向で返す。傾きと機首の上下には左右されない', () => {
    const facing = (rightDeg: number) => quatFromAxisAngle(vec(0, 1, 0), -rightDeg * DEG);
    expect(homeDirection(vec(0, 10, -500), facing(0))).toBe(180);
    expect(homeDirection(vec(0, 10, -500), facing(180))).toBe(0);
    expect(homeDirection(vec(0, 10, -500), facing(90))).toBe(90); // 右へ 90 度曲がると、発進地点は右
    expect(homeDirection(vec(0, 10, -500), facing(-90))).toBe(-90);
    expect(homeDirection(vec(300, 10, -300), facing(0))).toBe(-135); // 右へ流されていれば、左後ろ
    expect(homeDirection(vec(0, 10, -500), facing(135))).toBe(45);
    expect(homeDirection(vec(0, 10, -500), quatFromAxisAngle(vec(1, 0, 0), 30 * DEG))).toBe(180);
    expect(homeDirection(vec(0, 10, -500), quatFromAxisAngle(vec(0, 0, 1), 40 * DEG))).toBe(180);
  });
  test('設定値を変えると、判定、距離、目印の位置のすべてが変わる', () => {
    const near = makeTuning({ rules: { turnDistance: 100, turnHalfWidth: 5 } }).rules;
    expect(path([[6, 99], [6, 101]], near).turned).toBe(false);
    expect(dist([[4, 99], [4, 101], [4, 40]], near)).toBe(160);
    expect(turnGate(near).right).toEqual(vec(5, 0, -100));
    const sim = createSimulation(SAMPLE_GLIDER, 'push', { tuning: { rules: { turnDistance: 100 } } });
    run(sim, 300);
    expect(sim.result).toMatchObject({ turned: true, distance: 100 });
    expect(sim.state.lastCrossing!.passed).toBe(true);
  });
  test('知らせの文に、左右とずれを出す', () => {
    expect(crossingText({ time: 0, x: 62.3, passed: false })).toBe('範囲外（右に 62 m）線の手前へ戻って越え直す');
    expect(crossingText({ time: 0, x: -62.3, passed: false })).toContain('左に 62 m');
    expect(crossingText({ time: 0, x: 3, passed: true })).toBe('折り返し通過');
  });
});

describe('プロペラ機での折り返し', () => {
  /** 旋回中は少し速く漕ぐ */
  const fly = (x: number, side: 1 | -1) => {
    const sim = createSimulation(SAMPLE_PROP, 'push', { wind: vec(x, 0, 0) });
    const pilot = turnPilot(side);
    let next = 0;
    let lowest = Infinity;
    while (!sim.result) {
      const s = sim.state;
      const turning = s.turned && s.velocity.z < 7;
      if (turning) lowest = Math.min(lowest, s.position.y);
      const taps = s.time >= next ? 1 : 0;
      if (taps) next += 60 / (turning ? 96 : 90);
      sim.step({ ...pilot(s), taps });
    }
    return { result: sim.result, crossing: sim.state.lastCrossing!, lowest };
  };
  test.each([[0, 1], [0, -1], [2, 1], [2, -1], [-2, 1], [-2, -1]] as const)('横風 %d m/s、旋回の向き %d で、通過して 550 m を超える', (x, side) => {
    const { result, crossing, lowest } = fly(x, side);
    expect(result).toMatchObject({ outcome: 'landed', turned: true, broken: [] });
    expect(Math.abs(crossing.x)).toBeLessThan(50);
    expect(result.distance).toBeGreaterThan(550);
    expect(lowest).toBeGreaterThan(3);
  });
  test('高い所での 180 度の旋回は、傾きが落ち着き、左右で同じになる', () => {
    const turn = (side: 1 | -1) => {
      const sim = createSimulation(SAMPLE_PROP, 'push', { start: levelStart(8, 100) });
      const pilot = turnPilot(side);
      let [bank, effort, n, taps] = [0, 0, 0, 0];
      while (Math.abs(attitudeDeg(sim.state.q).yaw) < 175 && n < 60 * 120) {
        // 折り返した後の操縦だけを、高度の目標を 100 m にして使う
        const s = sim.state;
        const c = pilot({ ...s, turned: true, position: { ...s.position, y: s.position.y - 92 } });
        effort += Math.abs(c.turn);
        bank = Math.max(bank, attitudeDeg(s.q).roll * side);
        sim.step({ ...c, taps: n / 120 >= taps / 1.5 ? 1 : 0 });
        if (n / 120 >= taps / 1.5) taps++;
        n++;
      }
      return { bank, effort: effort / n, time: n / 120, height: sim.state.position.y };
    };
    const [r, l] = [turn(1), turn(-1)];
    expect(r.bank).toBeGreaterThan(4);
    expect(r.bank).toBeLessThan(10);
    expect(r.effort).toBeLessThan(0.6);
    expect(r.height).toBeGreaterThan(97);
    expect(l.time).toBeCloseTo(r.time, 6);
    expect(l.height).toBeCloseTo(r.height, 6);
  });
});
