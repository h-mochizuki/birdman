// 段階 10（音）: 音符、環境音の値、出来事の取り出し、音量の設定、鳴らせない環境、開始と停止。
// 波形そのものは Node では作れないため、画面のテスト（window.__birdman.renderSound）で確かめる。
import { readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import before from './fixtures/before-improve.json';
import { FlightInput } from '../../src/app/input';
import { FlightSession } from '../../src/app/session';
import { AppStorage } from '../../src/app/storage';
import { SoundEngine, type SoundEnv } from '../../src/audio/engine';
import { wrapLoop } from '../../src/audio/music';
import { buildCraft } from '../../src/core/design/build';
import { SAMPLES, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design } from '../../src/core/design/types';
import { OperationLog } from '../../src/core/operation';
import { type SimOptions, createSimulation } from '../../src/core/physics/sim';
import { parseReplay } from '../../src/core/replay';
import { LEVELS, SOUND, limiterCurve, softLimit } from '../../src/core/sound/config';
import { type Cue, CueTracker, ambienceValues, cuesBetween, replayCues, schedule } from '../../src/core/sound/cues';
import { SCORE_LENGTH, midiHz, scoreNotes } from '../../src/core/sound/score';
import { createSamplePilot } from '../../src/core/samplePilot';
import { edit, idle } from './helpers';

const info = { id: 'r', date: '2027-01-01T00:00:00.000Z' };
const names = (cues: readonly Cue[]): Record<string, number> => {
  const n: Record<string, number> = {};
  for (const c of cues) n[c.name] = (n[c.name] ?? 0) + 1;
  return n;
};

describe('BGM の音符', () => {
  const notes = scoreNotes();
  test('16 小節で 1 周 42.667 秒。旋律は小節を埋め、重ならず、終わりを超えない', () => {
    expect(SCORE_LENGTH).toBe(128);
    expect(SCORE_LENGTH * SOUND.music.eighth).toBeCloseTo(42.667, 3);
    const melody = notes.filter((n) => n.voice === 'melody');
    let end = 0;
    for (const n of melody) {
      expect(n.start).toBeGreaterThanOrEqual(end);
      end = n.start + n.length;
    }
    for (let bar = 0; bar < 16; bar++) {
      // 休みは小節の終わりだけにあるため、次の小節の旋律は頭から始まる
      expect(melody.some((n) => n.start === bar * 8), `${bar + 1} 小節`).toBe(true);
    }
    for (const n of notes) expect(n.start + n.length).toBeLessThanOrEqual(128);
  });
  test('音の範囲は MIDI 40〜84 で、声部ごとの数が合う', () => {
    for (const n of notes) expect(n.midi >= 40 && n.midi <= 84).toBe(true);
    const count = (v: string): number => notes.filter((n) => n.voice === v).length;
    expect([count('chord'), count('bass'), count('arpeggio')]).toEqual([64, 32, 128]);
    expect(midiHz(69)).toBe(440);
    expect(midiHz(81)).toBeCloseTo(880, 9);
  });
  test('1 周を超えた余韻を先頭に足し、最大値をそろえる', () => {
    const out = wrapLoop(Float32Array.from([1, 0, 0, -1, 1, 0.5]), 4, 0.2);
    expect([...out].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.2, 0.05, 0, -0.1]);
    expect([...wrapLoop(new Float32Array(4), 2, 0.2)]).toEqual([0, 0]);
  });
});

describe('環境音の値', () => {
  const at = (airspeed: number, height = 10, propRpm = 0) => ambienceValues({ airspeed, height, propRpm });
  test('AC-10-04 設計の例の値になる', () => {
    expect([5, 8, 12, 15].map((v) => Math.round(at(v).wind * 100) / 100)).toEqual([0.12, 0.27, 0.49, 0.68]);
    expect([5, 8, 12, 15].map((v) => at(v).windHz)).toEqual([525, 690, 910, 1075]);
    expect([30, 10, 5, 1].map((h) => Math.round(at(8, h).water * 100) / 100)).toEqual([0.02, 0.29, 0.54, 0.88]);
  });
  test('AC-10-04 AC-10-08 風は速いほど、水面は低いほど、プロペラは回るほど大きく、0〜1 に収まる', () => {
    for (let v = 0; v < 40; v++) {
      const [a, b] = [at(v), at(v + 1)];
      expect(b.wind).toBeGreaterThanOrEqual(a.wind);
      expect(b.windHz).toBeGreaterThanOrEqual(a.windHz);
      expect(at(8, v + 1).water).toBeLessThan(at(8, v).water);
      expect(at(8, 10, v * 10 + 10).propHz).toBeGreaterThan(at(8, 10, v * 10).propHz);
    }
    expect(at(8, 10, 4.9).prop).toBe(0);
    expect(at(8, 10, 100).prop).toBe(0.5);
    for (const x of [at(100, -5, 1e5), at(0, 1000, 0)]) for (const v of [x.wind, x.water, x.prop]) expect(v >= 0 && v <= 1).toBe(true);
    expect(at(8, -5).water).toBe(1);
    expect(at(8, 10, 1e5).propHz).toBe(40);
  });
  test('有限でない値は 0 とみなす', () => {
    expect(ambienceValues({ airspeed: NaN, height: Infinity, propRpm: NaN })).toEqual({ wind: 0, windHz: 250, water: 1, prop: 0, propHz: 0 });
  });
});

describe('音割れの防止', () => {
  test('0.8 まではそのまま、その先も増え続け、0.98 を超えない', () => {
    for (const x of [0, 0.3, -0.8, 0.8]) expect(softLimit(x)).toBe(x);
    expect(softLimit(-2)).toBe(-softLimit(2));
    const curve = limiterCurve();
    expect(curve).toHaveLength(6145);
    expect(curve[3072]).toBe(0);
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]!).toBeGreaterThanOrEqual(curve[i - 1]!);
      expect(Math.abs(curve[i]!)).toBeLessThanOrEqual(0.9800001);
      const x = 3 * ((2 * i) / 6144 - 1);
      if (Math.abs(x) <= 0.8) expect(curve[i]!).toBeCloseTo(x, 6);
    }
  });
});

/** サンプル飛行と同じ操作で、画面と同じ経路（FlightSession）を最後まで飛ばす */
const fly = (design: Design, options: SimOptions = {}, method: 'push' | 'catapult' = 'push') => {
  const pilot = createSamplePilot(design);
  const input = new FlightInput();
  const taps: number[] = [];
  let k = 0;
  const session = new FlightSession(design, method, options, input);
  // 自動操縦の操作を、人の操作として渡す。指の時刻のずれは入らない
  input.sample = () => {
    const c = pilot(session.sim.state);
    if (c.taps > 0) taps.push(k);
    k++;
    return c;
  };
  const cues: Cue[] = [];
  for (let i = 0; i < 200000 && !session.sim.result; i++) {
    session.advanceReal(1 / 60, i * (1000 / 60), 1);
    cues.push(...session.takeCues());
  }
  const replay = parseReplay(session.replay(info))!;
  return { session, cues, replay, taps, log: OperationLog.unpack(replay.operation!.data, replay.operation!.count) };
};

describe('出来事の取り出し', () => {
  const PEDAL = new Set(SAMPLES.filter((d) => buildCraft(d).hasPedal).map((d) => d.id));
  for (const design of SAMPLES) {
    test(`AC-10-07 AC-10-08 AC-10-09 AC-10-12 ${design.name}: 飛行とリプレイで、種類、回数、時刻が一致する`, () => {
      const { cues, replay, log, taps, session } = fly(design);
      const again = replayCues(replay, log);
      expect(names(again)).toEqual(names(cues));
      for (const name of ['pedal', 'flap', 'turn', 'break', 'splash']) {
        const [a, b] = [cues, again].map((l) => l.filter((c) => c.name === name));
        a!.forEach((c, i) => expect(Math.abs(c.time - b![i]!.time), `${name} ${i}`).toBeLessThan(0.1));
      }
      expect(again.map((c) => c.time)).toEqual([...again.map((c) => c.time)].sort((a, b) => a - b));
      const n = names(cues);
      expect(n.pedal ?? 0).toBe(PEDAL.has(design.id) ? taps.length : 0);
      if (PEDAL.has(design.id)) expect(taps.length).toBeGreaterThan(50);
      expect(n.turn ?? 0).toBe(session.sim.result!.turned ? 1 : 0);
      expect(n.splash).toBe(1);
      expect(cues.find((c) => c.name === 'splash')!.strength).toBeGreaterThan(0.55);
      expect(cues.find((c) => c.name === 'splash')!.strength).toBeLessThanOrEqual(1);
    });
  }
  test('AC-10-07 生身のみでは、腕の振りの音が 1 回ごとに鳴る', () => {
    const body = SAMPLES.find((d) => d.parts.length === 0)!;
    const sim = createSimulation(body, 'push', { start: { position: { x: 0, y: 200, z: 0 }, velocity: { x: 0, y: 0, z: -8 }, q: { x: 0, y: 0, z: 0, w: 1 }, omega: { x: 0, y: 0, z: 0 } } });
    const tracker = new CueTracker();
    for (let i = 0; i < 480; i++) {
      const input = { ...idle, taps: i % 120 === 10 ? 1 : 0 };
      sim.step(input);
      tracker.step(sim.state, input, sim.result);
    }
    expect(names(tracker.take())).toEqual({ flap: 4 });
  });
  test('AC-10-09 壊れた音は、近い時刻の破損をまとめ、離れた破損は分ける。リプレイも同じ', () => {
    const weak = edit(SAMPLE_GLIDER, (d, part) => {
      d.parts = d.parts.filter((p) => p.id !== 'brace-left');
      Object.assign(part('wing'), { material: 'foam' });
    });
    const { cues, replay, log, session } = fly(weak, {}, 'catapult');
    const times = session.sim.result!.broken.map((b) => b.time);
    expect(times.length).toBeGreaterThan(0);
    const groups = times.reduce<number[]>((g, t) => (g.length > 0 && t - g.at(-1)! <= 0.12 ? g : [...g, t]), []);
    expect(cues.filter((c) => c.name === 'break').map((c) => c.time)).toEqual(groups);
    expect(replayCues(replay, log).filter((c) => c.name === 'break').map((c) => c.time)).toEqual(groups);
  });
  test('AC-10-09 空中で時間の上限になった飛行では、着水の音を出さない', () => {
    const { cues, replay, log } = fly(SAMPLE_GLIDER, { tuning: { rules: { maxFlightTime: 3 } } });
    expect(replay.result.position.y).toBeGreaterThan(4);
    expect(names(cues).splash).toBeUndefined();
    expect(names(replayCues(replay, log)).splash).toBeUndefined();
  });
  test('AC-10-12 操縦の記録がない古いリプレイでは、漕ぎの音だけを出さない', () => {
    const { frames, ...rest } = structuredClone(before.replay);
    const old = parseReplay({ ...rest, frames: Uint8Array.from(Buffer.from(frames, 'base64')).buffer })!;
    expect(names(replayCues(old, null))).toEqual(expect.objectContaining({ splash: 1 }));
    const { replay } = fly(SAMPLE_PROP);
    expect(names(replayCues(replay, null)).pedal).toBeUndefined();
  });
  test('AC-10-05 カウントが終わった時に 1 回だけ発進の音を出す。カウントなしと、リプレイでは出さない', () => {
    const session = new FlightSession(SAMPLE_PROP, 'push', {}, new FlightInput(), { countdown: 3 });
    const counts: (number | null)[] = [];
    for (let i = 0; i < 200; i++) {
      session.advanceReal(1 / 60, i * (1000 / 60), 1);
      if (counts.at(-1) !== session.counting) counts.push(session.counting);
      if (session.counting !== null) expect(session.takeCues()).toEqual([]);
    }
    expect(counts).toEqual([3, 2, 1, null]);
    expect(session.takeCues().filter((c) => c.name === 'go')).toHaveLength(1);
    const skipped = new FlightSession(SAMPLE_PROP, 'push', {}, new FlightInput(), { countdown: 3 });
    skipped.advanceBy(0.1);
    expect(names(skipped.takeCues()).go).toBe(1);
    expect(names(fly(SAMPLE_GLIDER).cues).go).toBeUndefined();
  });
  test('AC-10-06 カウント中のタップは鳴らさず、数えたタップだけを鳴らす', () => {
    const input = new FlightInput();
    const session = new FlightSession(SAMPLE_PROP, 'push', {}, input, { countdown: 1 });
    input.key(' ', true, false, 500);
    for (let i = 1; i <= 90; i++) session.advanceReal(1 / 60, i * (1000 / 60), 1);
    expect(names(session.takeCues())).toEqual({ go: 1 });
    for (const [n, t] of [1520, 1860, 2190].entries()) {
      if (n % 2 === 0) input.key(' ', true, false, t); else input.mouseDown(t);
    }
    for (let i = 91; i <= 160; i++) session.advanceReal(1 / 60, i * (1000 / 60), 1);
    expect(names(session.takeCues())).toEqual({ pedal: 3 });
  });
  /** 1 秒に 3 回のタップで飛ばす。touch なら指で、スペースキーより約 0.15 秒遅れて数える */
  const tapping = (method: 'push' | 'run', touch: boolean, offset: number, until: number) => {
    const input = new FlightInput();
    const session = new FlightSession(SAMPLE_PROP, method, {}, input);
    const sample = input.sample.bind(input);
    let [before, all] = [session.sim.state, 0];
    /** 物理が数える条件を、刻みの前後の状態から別に求めたもの */
    const expected: number[] = [];
    let pending = 0;
    input.sample = (wall, dt) => {
      // 前の刻みの結果を見てから、次の刻みへ進む
      const now = session.sim.state;
      if (pending > 0 && now.postureBlend >= 1 && !before.exhausted) expected.push(now.time);
      before = now;
      const c = sample(wall, dt);
      pending = c.taps;
      all += c.taps;
      return c;
    };
    const cues: Cue[] = [];
    let next = offset;
    for (let i = 1; !session.sim.result; i++) {
      const t = (i * 1000) / 60;
      for (; next <= t && next < until; next += 1000 / 3) {
        if (touch) { input.down(1, 0, 0, next); input.up(1, next + 1); } else input.key(' ', true, false, next);
      }
      session.advanceReal(1 / 60, t, 1);
      cues.push(...session.takeCues());
    }
    const replay = parseReplay(structuredClone(session.replay(info)))!;
    const log = OperationLog.unpack(replay.operation!.data, replay.operation!.count)!;
    return { expected, all, log, replay, pedals: cues.filter((c) => c.name === 'pedal').map((c) => c.time) };
  };
  test.each([['push', false], ['push', true], ['run', false], ['run', true]] as const)('AC-10-06 AC-10-12 %s（指 %s）: 漕ぎと数えたタップだけで鳴り、リプレイの回数も境目までそろう', (method, touch) => {
    // タップの時刻を 1 刻みの数倍ずつずらし、体力が尽きる刻みと、足が乗る刻みをまたがせる
    for (let offset = 5; offset < 335; offset += 30) {
      const { expected, pedals, log, all, replay } = tapping(method, touch, offset, 60_000);
      expect(pedals).toEqual(expected);
      expect(pedals.length).toBeGreaterThan(0);
      expect(pedals.length).toBeLessThan(all);
      expect(log.taps()).toHaveLength(all);
      expect(log.at(1e6).tapCount).toBe(all);
      const again = replayCues(replay, log).filter((c) => c.name === 'pedal').map((c) => c.time);
      expect(again).toHaveLength(pedals.length);
      again.forEach((t, i) => {
        expect(pedals[i]! - t).toBeGreaterThan(touch ? 0.14 : 0);
        expect(pedals[i]! - t).toBeLessThan(touch ? 0.18 : 0.02);
      });
    }
  });
  test('AC-10-12 漕ぎと数えなかった印を保存する。回数の表示は変わらず、印のない古い記録ではすべてのタップで鳴る', () => {
    const log = new OperationLog();
    log.add(0, { ...idle, taps: 1 }, [], false);
    log.add(40, { ...idle, taps: 2 });
    // 触れた刻みが同じで、片方だけを数えた
    log.add(80, { ...idle, taps: 1 }, [], false);
    log.add(98, { ...idle, taps: 1 }, [18], true);
    log.add(120, { ...idle, taps: 1 }, [18], false);
    const { data, count } = log.pack(false);
    const steps = (times: number[]): number[] => times.map((t) => Math.round(t * 120));
    for (const l of [log, OperationLog.unpack(data, count)!]) {
      expect(steps(l.taps())).toEqual([0, 40, 80, 102]);
      expect(steps(l.pedals())).toEqual([40, 80]);
      expect(l.at(2).tapCount).toBe(6);
    }
    // 前の版が書いた形: 7 バイト目は回数だけ
    const old = new DataView(new ArrayBuffer(14));
    old.setUint8(6, 1);
    old.setUint32(7, 40, true);
    old.setUint8(13, 2);
    const read = OperationLog.unpack(old.buffer, 2)!;
    expect(steps(read.pedals())).toEqual([0, 40]);
    expect(read.at(2).tapCount).toBe(3);
  });
  test('AC-10-18 出来事の取り出しは、飛行の結果を変えない', () => {
    for (const design of SAMPLES) {
      const pilot = createSamplePilot(design);
      const sim = createSimulation(design, 'push');
      while (!sim.result) sim.step(pilot(sim.state));
      const { session } = fly(design);
      expect(session.sim.result).toEqual(sim.result);
      expect(session.state).toEqual(sim.state);
    }
  });
});

describe('再生の区間と、鳴らす時刻', () => {
  const at = (...t: number[]): Cue[] => t.map((time) => ({ name: 'pedal', time }));
  test('AC-10-13 区切り方によらず、重複も漏れもない', () => {
    const cues = at(0, 0.1, 0.2, 0.25, 0.9, 1);
    for (const step of [0.05, 0.1, 0.13, 0.25, 1]) {
      const got: Cue[] = [];
      for (let t = 0; t < 1;) {
        const to = Math.min(1, t + step);
        got.push(...cuesBetween(cues, t, to, to >= 1));
        t = to;
      }
      expect(got).toEqual(cues);
    }
  });
  test('実時間の間隔に直す。倍速では縮み、遅い描画でもリズムが残る', () => {
    const delays = (cues: Cue[], rate: number): number[] => schedule(cues, rate).map((s) => Math.round(s.delay * 1000) / 1000);
    expect(delays(at(5, 5.2), 1)).toEqual([0, 0.2]);
    expect(delays(at(5, 5.4, 5.8), 4)).toEqual([0, 0.1, 0.2]);
    expect(delays(at(5, 5.02, 5.2), 1)).toEqual([0, 0.2]);
    expect(schedule([{ name: 'turn', time: 5 }, { name: 'pedal', time: 5 }], 1)).toHaveLength(2);
    expect([schedule([], 1), schedule(at(1), 0)]).toEqual([[], []]);
  });
  test('長く進めたときは、終わりの 0.25 秒だけを鳴らす', () => {
    const cues = at(...Array.from({ length: 900 }, (_, i) => i / 1.5));
    expect(schedule([...cues, { name: 'splash', time: 600 }], 1).map((s) => s.cue.name)).toEqual(['splash']);
  });
});

describe('音量の設定', () => {
  const memory = (settings?: object) => {
    const data = new Map(settings ? [['birdman.settings', JSON.stringify(settings)]] : []);
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  };
  const old = { schema: 1, invertPitch: true, wind: false, quality: 'low', turnDistance: 1000 };
  test('AC-10-14 段階は、なし、小、中、大の順に大きくなる', () => {
    const v = LEVELS.map((l) => SOUND.level[l.id]);
    expect(v[0]).toBe(0);
    for (let i = 1; i < v.length; i++) expect(v[i]!).toBeGreaterThan(v[i - 1]!);
  });
  test('AC-10-15 古い設定はほかの項目を残して初期値になり、変えた音量は残る', () => {
    const m = memory(old);
    const s = new AppStorage(m);
    expect(s.loadSettings()).toEqual({ ...old, bgm: 'small', sfx: 'medium', assist: false });
    expect(s.notices).toEqual([]);
    s.changeSettings({ bgm: 'none' });
    expect(new AppStorage(m).loadSettings()).toEqual({ ...old, bgm: 'none', sfx: 'medium', assist: false });
  });
  test('読めない音量は、その項目だけを初期値にする', () => {
    const s = new AppStorage(memory({ ...old, bgm: 'loud', sfx: 'large' }));
    expect(s.loadSettings()).toEqual({ ...old, bgm: 'small', sfx: 'large', assist: false });
    expect(s.notices).toEqual([]);
    expect(new AppStorage(memory()).loadSettings()).toMatchObject({ bgm: 'small', sfx: 'medium' });
  });
});

/** 時刻を手で進める、偽の AudioContext */
class FakeAudio {
  state = 'suspended';
  currentTime = 0;
  sampleRate = 48000;
  destination = this.node();
  onstatechange: (() => void) | null = null;
  resumable = true;
  /** 始めて、まだ終わっていない音源 */
  sources = new Set<{ end: number; onended: (() => void) | null; loop: boolean }>();
  gains: { target: number }[] = [];
  private param() {
    const p = { value: 0, target: 0, setValueAtTime: (v: number) => { p.target = v; }, linearRampToValueAtTime: (v: number) => { p.target = v; },
      exponentialRampToValueAtTime: (v: number) => { p.target = v; }, setTargetAtTime: (v: number) => { p.target = v; } };
    return p;
  }
  private node() { return { connect() {}, disconnect() {}, gain: this.param(), frequency: this.param(), Q: this.param(), curve: null, oversample: '', type: '' }; }
  private source() {
    const s = { ...this.node(), end: Infinity, loop: false, onended: null as (() => void) | null, buffer: null, start: () => { this.sources.add(s); }, stop: (t: number) => { s.end = Math.min(s.end, t); } };
    return s;
  }
  createGain() { const n = this.node(); this.gains.push(n.gain); return n; }
  createBiquadFilter() { return this.node(); }
  createWaveShaper() { return this.node(); }
  createChannelSplitter() { return this.node(); }
  createOscillator() { return this.source(); }
  createBufferSource() { return this.source(); }
  createBuffer(_: number, length: number, sampleRate: number) { return { length, sampleRate, getChannelData: () => new Float32Array(length), copyToChannel() {} }; }
  resume() { return this.resumable ? Promise.resolve().then(() => { this.set('running'); }) : Promise.reject(new Error('拒否')); }
  suspend() { this.set('suspended'); return Promise.resolve(); }
  close() { this.set('closed'); return Promise.resolve(); }
  private set(s: string) { this.state = s; this.onstatechange?.(); }
  advance(seconds: number) {
    if (this.state !== 'running') return;
    this.currentTime += seconds;
    for (const s of [...this.sources]) if (s.end <= this.currentTime) { this.sources.delete(s); s.onended?.(); }
  }
}
class FakeOffline extends FakeAudio {
  constructor(_: number, readonly length: number, rate: number) { super(); this.sampleRate = rate; }
  startRendering() { return Promise.resolve({ sampleRate: this.sampleRate, getChannelData: () => new Float32Array(this.length).fill(0.5) }); }
}
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const setup = (over: Partial<SoundEnv> = {}) => {
  const audio = new FakeAudio();
  const clock = { now: 0 };
  const timers: (() => void)[] = [];
  let made = 0;
  const engine = new SoundEngine({
    createContext: () => { made++; return audio as unknown as AudioContext; }, Offline: FakeOffline as unknown as typeof OfflineAudioContext,
    activated: () => true, now: () => clock.now, later: (run) => { timers.push(run); }, ...over,
  });
  const played = (): string[] => engine.status().log.map((l) => l.name);
  return { audio, clock, timers, engine, played, made: () => made, pass: (s: number) => { clock.now += s * 1000; audio.advance(s); } };
};
const AIR = { height: 5, airspeed: 9, propRpm: 150 };

describe('音の開始と停止', () => {
  test('AC-10-16 最初の操作の前は鳴らさず、後から BGM が始まる。前に起きた音をまとめて鳴らさない', async () => {
    const t = setup();
    t.engine.prepare();
    t.engine.play('count');
    t.engine.ambience(AIR);
    await settle();
    expect(t.engine.status()).toMatchObject({ state: 'waiting', bgm: false, ambience: null, log: [] });
    expect(t.made()).toBe(0);
    t.engine.unlock();
    t.engine.unlock();
    await settle();
    expect(t.made()).toBe(1);
    expect(t.engine.status()).toMatchObject({ state: 'running', bgm: true, log: [] });
    expect(t.engine.status().ambience).not.toBeNull();
  });
  test('操作の直後でなければ始めない', () => {
    const t = setup({ activated: () => false });
    t.engine.unlock();
    expect(t.made()).toBe(0);
  });
  test('AC-10-16 始まるのを待つ間の音は、0.3 秒以内のものだけを鳴らす', async () => {
    const t = setup();
    t.audio.resume = () => new Promise(() => {});
    t.engine.unlock();
    t.engine.play('count');
    t.clock.now = 500;
    t.engine.play('button');
    t.clock.now = 700;
    t.audio.state = 'running';
    t.audio.onstatechange!();
    expect(t.played()).toEqual(['button']);
  });
  test('AC-10-16 鳴らせない環境では、例外も後の動作もない', async () => {
    const calls = (t: ReturnType<typeof setup>): void => {
      t.engine.setLevels('large', 'large');
      t.engine.prepare();
      t.engine.unlock();
      t.engine.scene('flight');
      t.engine.play('count');
      t.engine.ambience(AIR);
      t.engine.cut();
      t.engine.setHidden(true);
      t.engine.setHidden(false, true);
      t.timers.forEach((run) => run());
    };
    const none = setup({ createContext: () => { throw new ReferenceError('AudioContext is not defined'); }, Offline: undefined });
    calls(none);
    expect(none.engine.status().state).toBe('off');
    const refused = setup();
    refused.audio.resumable = false;
    calls(refused);
    await settle();
    expect(refused.engine.status()).toMatchObject({ state: 'waiting', log: [] });
    const broken = setup();
    broken.engine.unlock();
    await settle();
    broken.audio.createOscillator = () => { throw new Error('部品を作れない'); };
    calls(broken);
    await settle();
    expect(broken.engine.status()).toMatchObject({ state: 'off', active: 0, bgm: false });
  });
  test('曲を書き出せなくても、効果音は鳴る', async () => {
    const t = setup({ Offline: class { constructor() { throw new Error('作れない'); } } as unknown as typeof OfflineAudioContext });
    t.engine.unlock();
    await settle();
    t.engine.play('count');
    expect(t.engine.status()).toMatchObject({ state: 'running', bgm: false });
    expect(t.played()).toEqual(['count']);
  });
  test('AC-10-17 隠れると全部止まり、戻るとその画面の音だけが鳴る。拒まれても、次の操作で戻る', async () => {
    const t = setup();
    t.engine.unlock();
    await settle();
    t.engine.scene('flight');
    t.engine.ambience(AIR);
    t.engine.play('turn');
    t.engine.setHidden(true);
    expect(t.engine.status()).toMatchObject({ state: 'paused', bgm: false, ambience: null });
    t.pass(0.05);
    t.timers.forEach((run) => run());
    expect(t.audio.state).toBe('suspended');
    t.engine.play('pedal');
    t.engine.setHidden(false);
    await settle();
    expect(t.engine.status()).toMatchObject({ state: 'running', bgm: true });
    t.pass(1);
    expect(t.engine.status().active).toBe(0);
    expect(t.played()).toEqual(['turn']);
    t.engine.setHidden(true, true);
    expect(t.audio.state).toBe('suspended');
    t.audio.resumable = false;
    t.engine.setHidden(false);
    await settle();
    expect(t.engine.status().state).toBe('waiting');
    t.audio.resumable = true;
    t.engine.unlock();
    await settle();
    expect(t.engine.status().state).toBe('running');
  });
  test('AC-10-17 すぐに戻ったときは、後から来たタイマーで止めない', async () => {
    const t = setup();
    t.engine.unlock();
    await settle();
    t.engine.setHidden(true);
    t.engine.setHidden(false);
    t.timers.forEach((run) => run());
    expect(t.audio.state).toBe('running');
  });
  test('AC-10-17 場面を 10 回変えても、鳴り続ける音源は曲の 1 つだけになる', async () => {
    const t = setup();
    t.engine.unlock();
    await settle();
    expect(t.audio.sources.size).toBe(1);
    for (let i = 0; i < 10; i++) {
      t.engine.scene('flight');
      for (let k = 0; k < 5; k++) { t.engine.ambience({ ...AIR, height: k }); t.engine.play('pedal'); t.pass(0.02); }
      t.engine.play('best', { delay: 0.9 });
      t.engine.scene('menu');
      t.engine.play('button');
      t.pass(0.5);
      expect(t.audio.sources.size).toBe(1);
      expect(t.engine.status()).toMatchObject({ active: 0, ambience: null, bgm: true, scene: 'menu' });
    }
    expect(t.played()).not.toContain('best'); // 鳴る前に画面を移った
  });
  test('着水の音は次の画面で鳴り終わり、ボタンの音は画面が変わっても切れない', async () => {
    const t = setup();
    t.engine.unlock();
    await settle();
    t.engine.scene('flight');
    t.engine.play('splash');
    t.engine.play('button');
    t.engine.scene('menu', true);
    t.pass(0.02);
    expect(t.engine.status().active).toBe(2);
    t.pass(0.1);
    expect(t.engine.status().active).toBe(1);
    t.engine.scene('menu');
    t.pass(0.1);
    expect(t.engine.status().active).toBe(0);
  });
  test('同時に鳴らす効果音は 12 個まで', async () => {
    const t = setup();
    t.engine.unlock();
    await settle();
    for (let i = 0; i < 20; i++) t.engine.play('pedal');
    expect(t.engine.status().active).toBe(12);
    expect(t.played()).toHaveLength(12);
  });
  test('AC-10-14 「なし」では鳴らさず、戻すと鳴る。BGM と効果音は互いに影響しない', async () => {
    const t = setup();
    t.engine.setLevels('none', 'medium');
    t.engine.unlock();
    await settle();
    t.engine.play('pedal');
    expect(t.engine.status()).toMatchObject({ bgm: false, active: 1 });
    t.engine.setLevels('large', 'none');
    await settle();
    t.engine.play('pedal');
    t.engine.ambience(AIR);
    expect(t.engine.status()).toMatchObject({ bgm: true, ambience: null, levels: { bgm: 'large', sfx: 'none' } });
    expect(t.played()).toEqual(['pedal']);
    t.engine.setLevels('none', 'small');
    expect(t.engine.status().ambience).not.toBeNull();
    t.pass(1);
    expect(t.engine.status().bgm).toBe(false);
    t.engine.ambience(null);
    t.pass(1);
    expect(t.audio.sources.size).toBe(0);
  });
});

test('AC-10-21 音声ファイルを置かない', () => {
  const files = ['src', 'public'].flatMap((d) => readdirSync(d, { recursive: true }).map(String));
  expect(files.length).toBeGreaterThan(50);
  expect(files.filter((f) => /\.(mp3|wav|ogg|m4a|aac|flac|opus|webm|mid)$/i.test(f))).toEqual([]);
});
