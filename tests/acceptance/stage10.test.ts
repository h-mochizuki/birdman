// 段階 10（音）の受け入れテスト。期待値は docs/acceptance.md 12 章から決める。
// 実際に出る音と波形は tests/e2e/sound.spec.ts で確かめる。
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import before from '../unit/fixtures/before-improve.json';
import { FlightInput } from '../../src/app/input';
import { FlightSession } from '../../src/app/session';
import { AppStorage } from '../../src/app/storage';
import { SAMPLES, SAMPLE_ARM, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design, LaunchMethod } from '../../src/core/design/types';
import { OperationLog } from '../../src/core/operation';
import { type Input, createSimulation } from '../../src/core/physics/sim';
import { ReplayPlayer, parseReplay } from '../../src/core/replay';
import { createSamplePilot } from '../../src/core/samplePilot';
import { type Cue, ambienceValues, cuesBetween, replayCues, schedule } from '../../src/core/sound/cues';
import { SCORE_LENGTH, midiHz, scoreNotes } from '../../src/core/sound/score';
import { SOUND } from '../../src/core/sound/config';

const METHODS: LaunchMethod[] = ['run', 'push', 'catapult'];
const idle: Input = { pitch: 0, turn: 0, taps: 0 };
/** 鳴らすことになった音。at は鳴る時刻、wall は 0 から始まる実時間（秒） */
interface Played { name: string; at: number; time: number }
type Act = { at: number; run: (i: FlightInput) => void };
const space = (at: number): Act => ({ at, run: (i) => i.key(' ', true, false, at * 1000) });
const click = (at: number): Act => ({ at, run: (i) => i.mouseDown(at * 1000) });
const touch = (at: number): Act[] => [{ at, run: (i) => i.down(9, 300, 300, at * 1000) }, { at: at + 0.08, run: (i) => i.up(9, (at + 0.08) * 1000) }];
const count = (p: readonly { name: string }[], name: string): number => p.filter((x) => x.name === name).length;
const tally = (p: readonly { name: string }[]): Record<string, number> => Object.fromEntries([...new Set(p.map((x) => x.name))].sort().map((n) => [n, count(p, n)]));

/** 画面と同じ順番（描画ごとに進め、起きた出来事を鳴らす）で飛ばす */
const fly = (design: Design, method: LaunchMethod, acts: Act[], o: { fps?: number; until?: number; pilot?: boolean } = {}) => {
  const { fps = 60, until = 900 } = o;
  const input = new FlightInput();
  const session = new FlightSession(design, method, {}, input);
  const counted: number[] = [];
  const pilot = o.pilot ? createSamplePilot(design) : null;
  const sample = input.sample.bind(input);
  input.sample = (wall, dt) => {
    const c = pilot ? pilot(session.sim.state) : sample(wall, dt);
    if (c.taps > 0) counted.push(session.sim.state.time + dt);
    return c;
  };
  const queue = [...acts].sort((a, b) => a.at - b.at);
  const played: Played[] = [];
  for (let n = 1; !session.sim.result && n / fps < until; n++) {
    const wall = n / fps;
    while (queue[0] && queue[0].at <= wall) queue.shift()!.run(input);
    session.advanceReal(1 / fps, wall * 1000, 1);
    for (const { cue, delay } of schedule(session.takeCues(), 1)) played.push({ name: cue.name, at: wall + delay, time: cue.time });
  }
  const recorded = session.replay({ id: 'r', date: '2027-01-01T00:00:00.000Z' });
  return { session, played, counted, replay: recorded && parseReplay(structuredClone(recorded))! };
};
/** リプレイを最後まで、描画ごとに進めて鳴らす */
const playBack = (replay: NonNullable<ReturnType<typeof fly>['replay']>, rate: number, fps = 60): Played[] => {
  const log = replay.operation ? OperationLog.unpack(replay.operation.data, replay.operation.count) : null;
  const cues: Cue[] = replayCues(replay, log);
  const played: Played[] = [];
  for (let n = 1, t = 0; t < replay.endTime; n++) {
    const from = t;
    t = Math.min(replay.endTime, t + rate / fps);
    for (const { cue, delay } of schedule(cuesBetween(cues, from, t, t >= replay.endTime), rate)) played.push({ name: cue.name, at: n / fps + delay, time: cue.time });
  }
  return played;
};
const random = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const weak: Design = { ...structuredClone(SAMPLE_GLIDER), id: 'weak', parts: structuredClone(SAMPLE_GLIDER.parts).filter((p) => p.id !== 'brace-left') };
Object.assign(weak.parts.find((p) => p.id === 'wing')!, { material: 'foam' });

describe('AC-10-06 漕ぎの音', () => {
  test.each([60, 30, 10])('1 秒に 3 回まで、スペースキー、クリック、指のタップのどれでも、数えた回数だけ 0.1 秒以内に鳴る（毎秒 %i 回の描画）', (fps) => {
    const at = Array.from({ length: 15 }, (_, i) => 2 + i * 0.34);
    const acts = at.flatMap((t, i) => (i % 3 === 0 ? [space(t)] : i % 3 === 1 ? [click(t)] : touch(t)));
    const { played, counted } = fly(SAMPLE_PROP, 'push', acts, { fps, until: 8 });
    const pedals = played.filter((p) => p.name === 'pedal');
    expect(counted).toHaveLength(15);
    expect(pedals).toHaveLength(15);
    pedals.forEach((p, i) => {
      expect(p.time).toBeCloseTo(counted[i]!, 6);
      // 実時間 0 で発進しているため、鳴る時刻との差がそのまま遅れになる。描画の間隔の分は避けられない
      expect(p.at - counted[i]!).toBeGreaterThan(-1e-6);
      expect(p.at - counted[i]!).toBeLessThanOrEqual(0.1 + 1 / 120);
    });
  });

  /** 途中までは同じ操作をし、since の後だけタップを足しても、飛行が全く変わらなければ、漕ぎと数えていない */
  const ignored = (method: LaunchMethod, taps: (k: number) => boolean, extra: (k: number) => boolean, steps: number): boolean => {
    const [a, b] = [createSimulation(SAMPLE_PROP, method), createSimulation(SAMPLE_PROP, method)];
    for (let k = 0; k < steps && !a.result; k++) {
      a.step({ ...idle, taps: taps(k) ? 1 : 0 });
      b.step({ ...idle, taps: taps(k) || extra(k) ? 1 : 0 });
    }
    return JSON.stringify([a.state, a.result]) === JSON.stringify([b.state, b.result]);
  };
  test('体力が尽きて漕げない間は、タップしても鳴らない', () => {
    // 1 秒に 3 回で漕ぎ続けて体力を使い切る
    const sim = createSimulation(SAMPLE_PROP, 'push');
    let k = 0;
    for (; !sim.result && !sim.state.exhausted; k++) sim.step({ ...idle, taps: k % 40 === 0 ? 1 : 0 });
    expect(sim.state.exhausted).toBe(true);
    const from = k + 12;
    expect(ignored('push', (i) => i < k && i % 40 === 0, (i) => i >= from && (i - from) % 40 === 0, from + 200)).toBe(true);
    const since = from / 120;
    const acts = Array.from({ length: Math.ceil(k / 40) }, (_, i) => space(i / 3 + 0.001));
    const { session, played } = fly(SAMPLE_PROP, 'push', [...acts, ...[0.1, 0.45, 0.8].map((t) => space(since + t))], { until: since + 1.2 });
    expect(session.state.exhausted).toBe(true);
    expect(played.filter((p) => p.name === 'pedal' && p.time > since)).toEqual([]);
  });
  test('自走で走っている間と、足をペダルに乗せるまでは、タップしても鳴らない', () => {
    const early = (i: number): boolean => i % 40 === 20 && i < 120;
    expect(ignored('run', () => false, early, 900)).toBe(true);
    const { played } = fly(SAMPLE_PROP, 'run', [0.17, 0.5, 0.83].map(space), { until: 1.2 });
    expect(count(played, 'pedal')).toBe(0);
  });
});

describe('AC-10-07 AC-10-08 機体ごとの音', () => {
  test.each(METHODS.flatMap((m) => [0.2, 0.34, 0.67].map((gap) => [m, gap] as const)))('生身 %s: %f 秒ごとのタップで、腕を振った回数だけ鳴り、漕ぎの音は鳴らない', (method, gap) => {
    for (const design of [SAMPLE_BODY, SAMPLE_ARM]) {
      const { session, played, replay } = fly(design, method, Array.from({ length: 40 }, (_, i) => space(0.05 + i * gap)));
      // 腕が止まった所から動き始めた回数を、同じ操作の計算だけの飛行から数える
      const sim = createSimulation(design, method);
      const log = OperationLog.unpack(replay!.operation!.data, replay!.operation!.count)!;
      const taps = new Set(log.taps().map((t) => Math.round(t * 120)));
      let flaps = 0;
      const starts: number[] = [];
      for (let k = 0; !sim.result; k++) {
        const was = sim.state.armAngle;
        sim.step({ ...idle, taps: taps.has(k) ? 1 : 0 });
        if (was === 0 && sim.state.armAngle < 0) { flaps++; starts.push(sim.state.time); }
      }
      expect(sim.state).toEqual(session.sim.state);
      const sounds = played.filter((p) => p.name === 'flap');
      // 振り始めてすぐに着水した 1 回は、まだ音の始まりに届かない
      const due = starts.filter((t) => sim.state.time - t > 0.1);
      expect(flaps).toBeGreaterThan(0);
      expect(sounds.length).toBeGreaterThanOrEqual(due.length);
      expect(sounds.length).toBeLessThanOrEqual(flaps);
      sounds.forEach((p, i) => expect(Math.abs(p.at - starts[i]!)).toBeLessThan(0.1));
      expect(count(played, 'pedal')).toBe(0);
    }
  });
  test('滑空機では、タップしても漕ぎの音は鳴らず、プロペラの音の値も 0 のまま', () => {
    const { session, played } = fly(SAMPLE_GLIDER, 'push', Array.from({ length: 20 }, (_, i) => space(0.1 + i * 0.4)), { until: 9 });
    expect(tally(played)).toEqual({});
    expect(ambienceValues({ height: 5, airspeed: 9, propRpm: session.state.propRpm }).prop).toBe(0);
  });
  test('プロペラの音は、回っていない間は 0 で、回転が上がると刻みが速くなる', () => {
    const at = (propRpm: number) => ambienceValues({ height: 5, airspeed: 9, propRpm });
    expect(at(0).prop).toBe(0);
    for (const [a, b] of [[30, 60], [60, 120], [120, 180], [180, 240]] as const) {
      expect(at(a).prop).toBeGreaterThan(0);
      expect(at(b).propHz).toBeGreaterThan(at(a).propHz * 1.2);
    }
  });
});

test.each(METHODS)('AC-10-09 %s: 折り返し、破損、着水は、起きた時から 0.1 秒以内に 1 回ずつ鳴る', (method) => {
  for (const fps of [60, 12]) {
    const turned = fly(SAMPLE_PROP, method, [], { fps, pilot: true });
    const { result, state } = turned.session.sim;
    expect(result!.turned).toBe(true);
    for (const [name, time] of [['turn', state.lastCrossing!.time], ['splash', result!.time]] as const) {
      const sounds = turned.played.filter((p) => p.name === name);
      expect(sounds.map((p) => p.time)).toEqual([time]);
      expect(Math.abs(sounds[0]!.at - time)).toBeLessThanOrEqual(0.1);
    }
  }
  const broken = fly(weak, method, []);
  const times = broken.session.sim.result!.broken.map((b) => b.time);
  const sounds = broken.played.filter((p) => p.name === 'break');
  // どの破損にも、0.12 秒以内に始まった音がある。破損より多くは鳴らない
  for (const t of times) expect(sounds.some((p) => t - p.time >= 0 && t - p.time <= 0.12)).toBe(true);
  for (const p of sounds) expect(Math.abs(p.at - p.time)).toBeLessThanOrEqual(0.1);
  expect(sounds.length).toBeLessThanOrEqual(times.length);
  expect(count(broken.played, 'splash')).toBe(1);
});
test('AC-10-09 弱い翼のカタパルトでは、破損が実際に起きている', () => {
  expect(count(fly(weak, 'catapult', []).played, 'break')).toBeGreaterThan(0);
});

describe('AC-10-12 リプレイの音', () => {
  test.each([...SAMPLES, weak].map((d) => [d.name, d] as const))('%s: 乱数の操作で飛んだ後、1 倍で最後まで再生すると、種類と回数が飛行と一致し、時刻は 0.1 秒以内', (_, design) => {
    let silent = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const r = random(seed * 977);
      const acts: Act[] = [];
      for (let t = 0.2; t < 40; t += 0.12 + r()) {
        // 1 回の飛行では 1 つの道具で漕ぐ。指だけは 0.15 秒遅れて数えるため、混ぜると同じ瞬間に重なることがある（B-20）
        acts.push(...(seed % 3 === 0 ? [space(t)] : seed % 3 === 1 ? touch(t) : [click(t)]));
        const key = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'][Math.floor(r() * 4)]!;
        if (r() < 0.3) acts.push({ at: t, run: (i) => i.key(key, true, false, t * 1000) }, { at: t + 0.2, run: (i) => i.key(key, false, false, (t + 0.2) * 1000) });
      }
      const { played, counted, replay, session } = fly(design, METHODS[seed % 3]!, acts);
      const again = playBack(replay!, 1);
      expect(tally(again)).toEqual(tally(played));
      // 漕ぎの音は、表示するタップの時刻に合う
      const log = OperationLog.unpack(replay!.operation!.data, replay!.operation!.count)!;
      if (design.id === SAMPLE_PROP.id) {
        // 表示には、漕ぎと数えなかったタップも含む
        expect(log.at(replay!.endTime).tapCount).toBe(counted.length);
        expect(count(again, 'pedal')).toBe(count(played, 'pedal'));
        expect(count(again, 'pedal')).toBeGreaterThan(5);
        silent += counted.length - count(again, 'pedal');
      }
      for (const p of again.filter((x) => x.name === 'pedal')) expect(log.at(p.at).tapAges[0]).toBeLessThan(0.1);
      // 腕の振りは、表示する腕が下がり始める時刻に合う
      const player = new ReplayPlayer(replay!);
      for (const p of again.filter((x) => x.name === 'flap')) expect(player.at(Math.min(replay!.endTime, p.at + 0.05)).armAngle).toBeLessThan(player.at(p.at - 0.1).armAngle);
      for (const b of again.filter((x) => x.name === 'break')) expect(session.sim.result!.broken.some((e) => Math.abs(e.time - b.at) < 0.1)).toBe(true);
      // 発進の音は、リプレイでは鳴らない（AC-10-05）
      expect(count(again, 'go') + count(again, 'count')).toBe(0);
    }
    // 4 回の中に、表示だけで鳴らないタップを含む飛行がある
    if (design.id === SAMPLE_PROP.id) expect(silent).toBeGreaterThan(5);
  });
  test.each(['run', 'push'] as const)('AC-10-06 %s: 指のタップが、足がペダルに乗る境目や体力の尽きる境目をまたいでも、飛行に効いたタップだけで鳴り、リプレイの回数と表示も合う', (method) => {
    const straddled = { sounded: 0, silent: 0 };
    const at = (steps: number[]): number[] => steps.map((k) => (k + 1) / 120 + 0.002);
    const rhythm = (n: number, from = 0): number[] => Array.from({ length: n }, (_, i) => from + i * 40);
    // 1 秒に 3 回漕いで、体力が尽きる刻み
    const base = method === 'push' ? fly(SAMPLE_PROP, 'push', at(rhythm(48)).flatMap(touch)) : null;
    const spent = base ? createSimulation(SAMPLE_PROP, 'push') : null;
    const before = new Set(base?.counted.map((t) => Math.round(t * 120) - 1));
    let last = 0;
    while (spent && !spent.state.exhausted) spent.step({ ...idle, taps: before.has(last++) ? 1 : 0 });
    // 触れてから数えるまでの 18 刻みの間に、境目が入る回と入らない回を作る。
    // 体力は漕ぐほど減り、全部をずらすと境目も動くため、尽きる頃の 1 回だけをずらす
    for (let phase = 0; phase < 10; phase++) {
      const steps0 = method === 'run' ? rhythm(18, phase * 4) : [...rhythm(48).filter((k) => k < last - 30), last - 26 + phase * 3, ...rhythm(3, last + 60)];
      const touched = at(steps0);
      const { played, counted, replay, session } = fly(SAMPLE_PROP, method, touched.flatMap(touch));
      const steps = counted.map((t) => Math.round(t * 120) - 1);
      const taps = new Set(steps);
      const sounded = new Set(played.filter((p) => p.name === 'pedal').map((p) => Math.round(p.time * 120) - 1));
      // 音とは別に、同じ操作の計算だけの飛行から、境目と、漕ぎが効く状態でタップを扱った刻みを求める
      const sim = createSimulation(SAMPLE_PROP, method);
      const works = new Set<number>();
      let edge = 0;
      for (let k = 0; !sim.result; k++) {
        const tired = sim.state.exhausted;
        sim.step({ ...idle, taps: taps.has(k) ? 1 : 0 });
        const { postureBlend, exhausted } = sim.state;
        if (taps.has(k) && postureBlend >= 1 && !tired) works.add(k);
        if (edge === 0 && (method === 'run' ? postureBlend >= 1 : exhausted)) edge = k + 1;
      }
      expect(sim.state).toEqual(session.sim.state);
      expect(edge).toBeGreaterThan(0);
      expect([...sounded], `${phase}: 境目 ${edge}`).toEqual([...works]);
      // 鳴らなかったタップをすべて抜いても、飛行は全く変わらない
      const without = createSimulation(SAMPLE_PROP, method);
      for (let k = 0; !without.result; k++) without.step({ ...idle, taps: sounded.has(k) ? 1 : 0 });
      expect([without.state, without.result]).toEqual([sim.state, sim.result]);
      const log = OperationLog.unpack(replay!.operation!.data, replay!.operation!.count)!;
      const again = playBack(replay!, 1).filter((p) => p.name === 'pedal');
      for (const [i, k] of steps.entries()) {
        const shown = touched[i]!;
        // リプレイでは、触れた時に表示し、効いたタップだけ、その時に鳴る
        expect(log.taps().some((t) => Math.abs(t - shown) < 0.02)).toBe(true);
        expect(again.some((p) => Math.abs(p.time - shown) < 0.02)).toBe(works.has(k));
        if (shown * 120 < edge && k >= edge) straddled[works.has(k) ? 'sounded' : 'silent']++;
      }
      expect(again).toHaveLength(count(played, 'pedal'));
      expect(log.at(replay!.endTime).tapCount).toBe(counted.length);
    }
    // 走っている間に触れて、乗った後に数えたタップは鳴る。体力の残る間に触れて、尽きた後に数えたタップは鳴らない
    expect(straddled[method === 'run' ? 'sounded' : 'silent']).toBeGreaterThanOrEqual(4);
    expect(straddled[method === 'run' ? 'silent' : 'sounded']).toBe(0);
  }, 90_000);
  test('漕ぎと数えたかどうかが残っていない古い記録も、操縦の記録がないリプレイも、エラーなく再生できる。古い記録の表示は変わらず、タップごとに鳴る', () => {
    const { played, replay } = fly(SAMPLE_PROP, 'push', Array.from({ length: 48 }, (_, i) => space(0.05 + i / 3)));
    const now = OperationLog.unpack(replay!.operation!.data, replay!.operation!.count)!;
    // 前の版は、7 バイト目にタップの回数だけを書いた
    const old = structuredClone(replay!);
    const bytes = new Uint8Array(old.operation!.data);
    let marks = 0;
    for (let i = 6; i < bytes.length; i += 7) { if (bytes[i]! > 127) marks++; bytes[i] = bytes[i]! & 0x7f; }
    expect(marks).toBeGreaterThan(5);
    const read = parseReplay(old)!;
    const log = OperationLog.unpack(read.operation!.data, read.operation!.count)!;
    for (let t = 0; t <= replay!.endTime; t += 0.05) expect(log.at(t)).toEqual(now.at(t));
    const sounds = tally(playBack(read, 1));
    expect(sounds).toEqual({ ...tally(played), pedal: log.at(replay!.endTime).tapCount });
    const none = structuredClone(replay!);
    delete none.operation;
    const { pedal, ...others } = tally(played);
    expect(pedal).toBeGreaterThan(5);
    expect(tally(playBack(parseReplay(none)!, 1))).toEqual(others);
  });
  test('サンプル飛行でも、自動操縦のタップと同じ回数だけ漕ぎの音が鳴る。2 倍と 4 倍の再生でも音の数は変わらない', () => {
    const { played, counted, replay } = fly(SAMPLE_PROP, 'push', [], { pilot: true });
    expect(count(played, 'pedal')).toBe(counted.length);
    expect(counted.length).toBeGreaterThan(50);
    for (const rate of [2, 4]) expect(tally(playBack(replay!, rate))).toEqual(tally(played));
  });
});

test('AC-10-02 1 周は 4/4 拍子の 16 小節ちょうどで、つなぎ目でも拍の間隔が変わらない', () => {
  const beat = 2 * SOUND.music.eighth;
  const seconds = SCORE_LENGTH * SOUND.music.eighth;
  expect(Math.abs(seconds / beat - Math.round(seconds / beat)) * beat).toBeLessThan(0.02);
  const starts = scoreNotes().filter((n) => n.voice === 'arpeggio').map((n) => n.start).sort((a, b) => a - b);
  expect(new Set(starts.map((s, i) => (starts[i + 1] ?? starts[0]! + SCORE_LENGTH) - s))).toEqual(new Set([1]));
  for (const rate of SOUND.music.rates) expect(Math.abs(Math.round(seconds * rate) / rate - seconds)).toBeLessThan(0.001);
});

describe('AC-10-14 AC-10-15 音量の設定', () => {
  const memory = (init: Record<string, string> = {}) => {
    const data = new Map(Object.entries(init));
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  };
  test('初期値は BGM が小、効果音が中。片方を変えても、もう片方は変わらず、開き直しても残る', () => {
    const m = memory();
    expect(new AppStorage(m).loadSettings()).toMatchObject({ bgm: 'small', sfx: 'medium' });
    for (const level of ['none', 'small', 'medium', 'large'] as const) {
      new AppStorage(m).changeSettings({ bgm: level });
      expect(new AppStorage(m).loadSettings()).toMatchObject({ bgm: level, sfx: 'medium' });
    }
    new AppStorage(m).changeSettings({ sfx: 'none' });
    expect(new AppStorage(m).loadSettings()).toMatchObject({ bgm: 'large', sfx: 'none' });
  });
  test('音のない版のデータから始めて音量を変えても、機体、記録、ほかの設定が 1 文字も変わらない', () => {
    const m = memory(before.storage);
    const s = new AppStorage(m);
    expect(s.loadSettings()).toMatchObject({ bgm: 'small', sfx: 'medium' });
    s.changeSettings({ bgm: 'large', sfx: 'small' });
    for (const [k, v] of Object.entries(before.storage)) {
      if (k !== 'birdman.settings') expect(m.data.get(k)).toBe(v);
    }
    expect(JSON.parse(m.data.get('birdman.settings')!)).toMatchObject({ ...JSON.parse(before.storage['birdman.settings']) as object, bgm: 'large', sfx: 'small' });
    expect(s.notices).toEqual([]);
  });
  test('壊れた音量の値でも、知らせを出さず初期値になり、ほかの設定は残る', () => {
    for (const bad of [null, 3, 'LARGE', {}, '']) {
      const s = new AppStorage(memory({ 'birdman.settings': JSON.stringify({ schema: 1, invertPitch: true, wind: false, quality: 'low', turnDistance: 5000, bgm: bad, sfx: bad }) }));
      expect(s.loadSettings()).toEqual({ schema: 1, invertPitch: true, wind: false, quality: 'low', turnDistance: 5000, bgm: 'small', sfx: 'medium', assist: false });
      expect(s.notices).toEqual([]);
    }
  });
});

test('AC-10-18 音の出来事を取り出しながらの飛行と、計算だけの飛行が、途中も結果も一致する', () => {
  for (const design of [...SAMPLES, weak]) for (const method of METHODS) {
    const { session, replay } = fly(design, method, Array.from({ length: 30 }, (_, i) => space(0.3 + i * 0.41)));
    const log = OperationLog.unpack(replay!.operation!.data, replay!.operation!.count)!;
    const taps = new Set(log.taps().map((t) => Math.round(t * 120)));
    const sim = createSimulation(design, method);
    for (let k = 0; !sim.result; k++) sim.step({ ...idle, taps: taps.has(k) ? 1 : 0 });
    expect(session.sim.result).toEqual(sim.result);
    expect(session.sim.state).toEqual(sim.state);
  }
});

describe('AC-10-21 音の作り方', () => {
  test('音声ファイルがなく、依存パッケージは許可された一覧のまま', () => {
    const files = ['src', 'public'].flatMap((d) => readdirSync(d, { recursive: true }).map(String));
    expect(files.filter((f) => /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba|webm|mid|midi|mp4)$/i.test(f))).toEqual([]);
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as Record<'dependencies' | 'devDependencies', Record<string, string>>;
    expect(Object.keys(pkg.dependencies)).toEqual(['three']);
    expect(Object.keys(pkg.devDependencies).sort()).toEqual(['@playwright/test', '@types/node', '@types/three', 'typescript', 'vite', 'vitest']);
    const code = readdirSync('src/audio').map((f) => readFileSync(`src/audio/${f}`, 'utf8')).join('\n');
    expect(code).not.toMatch(/fetch\(|XMLHttpRequest|new Audio\(|https?:|data:audio/);
  });
  test('曲は、楽譜の音符だけから作る', () => {
    expect(scoreNotes().length).toBeGreaterThan(200);
    expect(midiHz(60)).toBeCloseTo(261.63, 1);
  });
});
