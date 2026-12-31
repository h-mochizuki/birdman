import { describe, expect, test } from 'vitest';
import { FlightInput } from '../../src/app/input';
import { FlightSession } from '../../src/app/session';
import { SAMPLES, SAMPLE_ARM, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design, WingPart } from '../../src/core/design/types';
import { type Quat, DEG } from '../../src/core/math';
import { type SimOptions, type SimState, createSimulation } from '../../src/core/physics/sim';
import {
  MAX_REPLAYS, MAX_REPLAY_BYTES, type Replay, ReplayPlayer, ReplayRecorder, frameBytes, overflow, parseReplay, replayBytes,
} from '../../src/core/replay';
import { makeTuning } from '../../src/core/tuning';
import { edit } from './helpers';

const info = { id: 'r', date: '2027-01-01T00:00:00.000Z' };
/** 激しく操作しながら飛び、すべての刻みの状態と記録を返す */
const record = (d: Design, method: 'run' | 'push' | 'catapult' = 'push', options: SimOptions = {}) => {
  const sim = createSimulation(d, method, options);
  const states: SimState[] = [sim.state];
  const rec = new ReplayRecorder(d, method, makeTuning(options.tuning).rules, sim.state);
  for (let i = 0; !sim.result; i++) {
    sim.step({ pitch: Math.sin(i / 90), turn: Math.sin(i / 170), taps: i % 80 === 0 ? 1 : 0 });
    states.push(sim.state);
    rec.step(sim.state);
  }
  return { states, replay: rec.finish(sim.result, info), result: sim.result };
};
const angle = (a: Quat, b: Quat): number => (2 * Math.acos(Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w)))) / DEG;
/** 左の補強を外した発泡材の翼。カタパルトで左の翼が折れる */
const weak = edit(SAMPLE_GLIDER, (d, p) => {
  p<WingPart>('wing').material = 'foam';
  d.parts = d.parts.filter((x) => x.id !== 'brace-left');
});

describe('リプレイの記録と再生', () => {
  const cases: [string, Design, 'run' | 'push' | 'catapult'][] = [
    ...SAMPLES.map((d): [string, Design, 'run'] => [d.name, d, 'run']), ['翼が折れる機体', weak, 'catapult'],
  ];
  test.each(cases)('%s: どの時刻でも、位置、姿勢、損傷が飛行と一致する', (_, d, method) => {
    const { states, replay, result } = record(d, method);
    const player = new ReplayPlayer(parseReplay(structuredClone(replay))!);
    expect(player.endTime).toBe(result.time);
    for (const s of states) {
      const f = player.at(s.time);
      expect(Math.hypot(f.position.x - s.position.x, f.position.y - s.position.y, f.position.z - s.position.z)).toBeLessThan(0.1);
      expect(angle(f.q, s.q)).toBeLessThan(1);
      expect(f.broken).toEqual(s.broken);
      // 距離は台を離れた所と折り返しで折れ線になるため、コマの間（最大 0.55 m）でわずかにずれる
      expect(Math.abs(f.distance - s.distance)).toBeLessThan(0.3);
      expect(Math.abs(f.stamina - s.stamina)).toBeLessThan(1);
      expect(player.crossingAt(s.time)).toEqual(s.lastCrossing);
    }
    const [end, last] = [player.at(result.time), states.at(-1)!];
    expect(end.distance).toBeCloseTo(result.distance, 3);
    end.controls.forEach((c, i) => {
      expect(c.partId).toBe(last.controls[i]!.partId);
      expect(Math.abs(c.deg - last.controls[i]!.deg)).toBeLessThan(0.3);
    });
    end.wingFlex.forEach((w, i) => {
      expect(w).toMatchObject({ partId: last.wingFlex[i]!.partId, side: last.wingFlex[i]!.side });
      expect(w.tip).toBeCloseTo(last.wingFlex[i]!.tip, 2);
    });
  });
  test('翼が折れた記録には、折れた時刻が残る', () => {
    const { replay } = record(weak, 'catapult');
    const e = replay.events.find((x) => x.kind === 'break')!;
    const player = new ReplayPlayer(replay);
    expect(player.at(e.time - 0.001).broken).toEqual([]);
    expect(player.at(e.time).broken.length).toBeGreaterThan(0);
    // 後の時刻から戻しても、同じ結果になる
    player.at(player.endTime);
    expect(player.at(e.time - 0.001).broken).toEqual([]);
  });
  test('リタイアしたフライトと、折り返しの通過も記録する', () => {
    const { replay } = record(SAMPLE_ARM, 'push', { tuning: { limits: { shoulder: 60 } } });
    expect(replay.result).toMatchObject({ outcome: 'retired', cause: { limit: 60 } });
    const turned = record(SAMPLE_GLIDER, 'push', { tuning: { rules: { turnDistance: 60 } } }).replay;
    expect(turned).toMatchObject({ turnDistance: 60, turnHalfWidth: 50 });
    expect(turned.events.map((e) => e.kind)).toEqual(['takeoff', 'turn', 'end']);
    expect(new ReplayPlayer(turned).crossingAt(turned.endTime)!.passed).toBe(true);
  });
  test('画面と同じ経路で記録でき、描画の回数で変わらない。終わる前は記録がない', () => {
    const play = (fps: number) => {
      const s = new FlightSession(SAMPLE_PROP, 'push', {}, new FlightInput());
      expect(s.replay(info)).toBeNull();
      for (let i = 1; !s.sim.result; i++) s.advanceReal(1 / fps, (i * 1000) / fps, 1);
      return s;
    };
    const [a, b] = [play(30), play(60)];
    expect(a.replay(info)).toEqual(b.replay(info));
    expect(a.replay({ id: '別', date: '' })).toBe(a.replay(info));
    expect(a.replay(info)!.result).toEqual(a.sim.result);
  });
  test('係数を変えて同じ機体を飛ばすと結果は変わるが、保存した記録の再生は変わらない', () => {
    const { replay } = record(SAMPLE_GLIDER);
    const saved = structuredClone(replay);
    const before = new ReplayPlayer(saved).at(5);
    const other = record(SAMPLE_GLIDER, 'push', { tuning: { env: { g: 5 }, rules: { turnDistance: 50 } } });
    expect(other.result.distance).not.toBeCloseTo(replay.result.distance, 0);
    expect(new ReplayPlayer(saved).at(5)).toEqual(before);
    expect(saved).toEqual(replay);
  });
  test('5 分の記録は 400 KB 以下', () => {
    expect(frameBytes(SAMPLE_PROP.parts.filter((p) => p.type === 'control').length, 4) * 20 * 300).toBeLessThan(400 * 1024);
  });
});

describe('保存した記録の検査', () => {
  const good = record(SAMPLE_ARM).replay;
  test('正しい記録は、そのまま読める', () => expect(parseReplay(structuredClone(good))).toEqual(good));
  const broken: [string, (r: Record<string, unknown> & Replay) => void][] = [
    ['知らない形式', (r) => { Object.assign(r, { schema: 2 }); }],
    ['コマの長さが合わない', (r) => { r.frames = r.frames.slice(1); }],
    ['コマの数が合わない', (r) => { r.frameCount += 1; }],
    ['コマがない', (r) => { Object.assign(r, { frames: null }); }],
    ['位置が有限でない', (r) => { new DataView(r.frames).setFloat32(frameBytes(r.controlIds.length, r.flexIds.length), NaN, true); }],
    ['機体が壊れている', (r) => { Object.assign(r, { design: { schema: 1 } }); }],
    ['時刻が合わない', (r) => { r.endTime *= 2; }],
    ['出来事が壊れている', (r) => { Object.assign(r, { events: [{ time: 1, kind: 'break' }] }); }],
    ['結果がない', (r) => { Object.assign(r, { result: undefined }); }],
  ];
  test.each(broken)('%s記録は、例外を出さずに除く', (_, f) => {
    const r = structuredClone(good) as Record<string, unknown> & Replay;
    f(r);
    expect(parseReplay(r)).toBeNull();
  });
  test.each([null, 1, 'x', [], {}])('記録でない値 %j も除く', (v) => expect(parseReplay(v)).toBeNull());
  test('上限を超えると古い順に消す。読めない記録を先に消し、最も新しいものは残す', () => {
    const items = Array.from({ length: MAX_REPLAYS + 2 }, (_, i) => ({ id: `${i}`, date: `2027-01-${String(i + 1).padStart(2, '0')}`, bytes: 10 }));
    expect(overflow(items.slice(0, MAX_REPLAYS))).toEqual([]);
    expect(overflow(items).sort()).toEqual(['0', '1']);
    expect(overflow([...items.slice(0, MAX_REPLAYS), { id: '壊れた', date: '', bytes: 0 }])).toEqual(['壊れた']);
    const big = [{ id: 'a', date: '1', bytes: MAX_REPLAY_BYTES }, { id: 'b', date: '2', bytes: MAX_REPLAY_BYTES * 2 }];
    expect(overflow(big)).toEqual(['a']);
    expect(replayBytes(good)).toBeGreaterThan(good.frames.byteLength);
  });
});
