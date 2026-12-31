// 段階 6（リプレイ）の受け入れテスト。画面での再生は tests/e2e/replay.spec.ts。
import { afterEach, describe, expect, test, vi } from 'vitest';
import { FlightInput } from '../../src/app/input';
import { FlightSession } from '../../src/app/session';
import { SAMPLES, SAMPLE_ARM, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design, LaunchMethod, WingPart, WirePart } from '../../src/core/design/types';
import { DEG, type Quat, length, sub, vec } from '../../src/core/math';
import type { SimOptions, SimState } from '../../src/core/physics/sim';
import { ReplayPlayer, parseReplay } from '../../src/core/replay';
import { edit } from '../unit/helpers';

const info = { id: 'r', date: '2027-01-01T00:00:00.000Z' };
const angle = (a: Quat, b: Quat): number => (2 * Math.acos(Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w)))) / DEG;

/** 画面と同じ経路（60 fps の描画とキー入力）で飛ばし、描画ごとの状態と記録を返す */
const fly = (d: Design, method: LaunchMethod, options: SimOptions = {}) => {
  const input = new FlightInput();
  const s = new FlightSession(d, method, options, input);
  const states: SimState[] = [s.state];
  const keys = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];
  for (let i = 1; !s.sim.result; i++) {
    const wall = (i * 1000) / 60;
    if (i % 45 === 0) input.key(keys[Math.floor(i / 45) % 4]!, true, false, wall - 5);
    if (i % 45 === 30) input.key(keys[Math.floor(i / 45) % 4]!, false, false, wall - 5);
    if (i % 41 === 0) { input.key(' ', true, false, wall - 3); input.key(' ', false, false, wall - 1); }
    s.advanceReal(1 / 60, wall, 1);
    states.push(s.state);
  }
  // 保存と読み込みを通した記録で比べる
  return { states, result: s.sim.result, replay: parseReplay(structuredClone(s.replay(info)))! };
};
const weakWing = edit(SAMPLE_GLIDER, (c, p) => { p<WingPart>('wing').material = 'foam'; c.parts = c.parts.filter((x) => x.id !== 'brace-left'); });
const weakWires = edit(SAMPLE_GLIDER, (_, p) => { for (const id of ['wire-elevator', 'wire-rudder', 'brace-left', 'brace-right']) p<WirePart>(id).diameter = 0.0003; });
const bigArms = edit(SAMPLE_ARM, (_, p) => { for (const s of ['left', 'right']) Object.assign(p(`feather-${s}`), { span: 4, chord: 1, material: 'carbon' }); });

const CASES: [string, Design, LaunchMethod, SimOptions, 'landed' | 'retired', boolean][] = [
  ...SAMPLES.map((d, i): [string, Design, LaunchMethod, SimOptions, 'landed', boolean] =>
    [d.name, d, (['run', 'catapult', 'push', 'run'] as const)[i]!, { wind: vec(1.2, 0, 1) }, 'landed', false]),
  ['翼が折れる機体', weakWing, 'catapult', {}, 'landed', true],
  ['ワイヤーが切れる機体', weakWires, 'push', {}, 'landed', true],
  ['リタイアする機体', bigArms, 'catapult', {}, 'retired', false],
];
test.each(CASES)('AC-6-03 %s: どの時刻でも、位置 0.1 m、角度 1 度以内で一致し、損傷が同じ時刻に現れる', (_, d, method, options, outcome, breaks) => {
  const { states, result, replay } = fly(d, method, options);
  expect(result.outcome).toBe(outcome);
  expect(result.broken.length > 0).toBe(breaks);
  const player = new ReplayPlayer(replay);
  let [gap, turn] = [0, 0];
  for (const s of states) {
    const f = player.at(s.time);
    gap = Math.max(gap, length(sub(f.position, s.position)));
    turn = Math.max(turn, angle(f.q, s.q));
    expect(f.broken).toEqual(s.broken);
  }
  expect(gap).toBeLessThan(0.1);
  expect(turn).toBeLessThan(1);
  expect(player.endTime).toBe(result.time);
  expect(replay.result).toEqual(JSON.parse(JSON.stringify(result)));
});

describe('AC-6-04 係数の変更', () => {
  afterEach(() => { vi.doUnmock('../../src/core/tuning'); vi.resetModules(); });
  test('AC-6-04 係数を変えたプログラムで読んでも、保存済みのリプレイの再生結果は変わらない', async () => {
    for (const [d, method] of [[weakWing, 'catapult'], [SAMPLE_PROP, 'push']] as const) {
      const { replay, result } = fly(d, method);
      const times = Array.from({ length: 200 }, (_, i) => (replay.endTime * i) / 199);
      const old = new ReplayPlayer(replay);
      const before = times.map((t) => old.at(t));
      // 既定の係数そのものを変えた状態で、読み込みから再生までやり直す
      vi.resetModules();
      vi.doMock('../../src/core/tuning', async (original) => {
        const m = await original<typeof import('../../src/core/tuning')>();
        const TUNING = m.makeTuning({
          env: { g: 5, rho: 2 }, aero: { liftSlope: 3 }, launch: { height: 30 }, rules: { turnDistance: 100, turnHalfWidth: 5 },
          limits: { neck: 1, spine: 1 }, damage: { wireStress: 1 },
        });
        return { ...m, TUNING, makeTuning: (p?: object) => (p ? m.makeTuning(p) : TUNING) };
      });
      const changed = await import('../../src/core/replay');
      const { createSimulation } = await import('../../src/core/physics/sim');
      const sim = createSimulation(d, method);
      while (!sim.result) sim.step({ pitch: 0, turn: 0, taps: 0 });
      expect(sim.result.time).not.toBeCloseTo(result.time, 1); // 係数の変更が効いている
      const again = new changed.ReplayPlayer(changed.parseReplay(structuredClone(replay))!);
      expect(times.map((t) => again.at(t))).toEqual(before);
      vi.doUnmock('../../src/core/tuning');
    }
  });
});
