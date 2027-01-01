// 段階 8（遊んだ後の改善）: 折り返しの距離、カウント、サンプル飛行、操縦の記録、改善前のデータ。
import { describe, expect, test } from 'vitest';
import before from './fixtures/before-improve.json';
import { DraftStore } from '../../src/app/drafts';
import { FlightInput } from '../../src/app/input';
import { summaryOf } from '../../src/app/replayStore';
import { FlightSession } from '../../src/app/session';
import { AppStorage, DEFAULT_SETTINGS } from '../../src/app/storage';
import { countdownSeconds } from '../../src/app/testHook';
import { TURN_DISTANCES, advanceCourse, courseDistance, courseSettings, turnDistanceText } from '../../src/core/course';
import { SAMPLES, SAMPLE_ARM, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design, LaunchMethod } from '../../src/core/design/types';
import { OperationLog, operationView } from '../../src/core/operation';
import { type Input, type SimState, createSimulation } from '../../src/core/physics/sim';
import { type Replay, ReplayPlayer, ReplayRecorder, parseReplay, replayBytes } from '../../src/core/replay';
import { createSamplePilot } from '../../src/core/samplePilot';
import { TUNING, makeTuning } from '../../src/core/tuning';

const memory = (init: Record<string, string> = {}) => {
  const data = new Map(Object.entries(init));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
};
const info = { id: 'r', date: '2027-01-01T00:00:00.000Z' };
const STEP = 1 / 120;

describe('改善前のデータ（f04bf0c のコードで作った固定のデータ）', () => {
  const oldReplay = (): unknown => {
    const { frames, ...rest } = structuredClone(before.replay);
    return { ...rest, frames: Uint8Array.from(Buffer.from(frames, 'base64')).buffer };
  };
  test('AC-8-04 機体、下書き、設定、自己記録を失わず、書き換えない。1 km と 5 km の記録は「なし」', () => {
    const m = memory(before.storage);
    const s = new AppStorage(m);
    expect(s.loadDesigns().map((d) => d.name)).toEqual(['自分のプロペラ機', '自分の滑空機']);
    expect(new DraftStore(m).list().map((d) => [d.design.name, d.base.name])).toEqual([['編集中の滑空機', '自分の滑空機']]);
    expect(s.loadSettings()).toEqual({ schema: 1, invertPitch: true, wind: false, quality: 'low', turnDistance: 500, bgm: 'small', sfx: 'medium', assist: false });
    expect(s.loadBests()).toEqual({ 500: JSON.parse(before.storage['birdman.records']).best, 1000: null, 5000: null });
    expect(s.loadBest()!.distance).toBeGreaterThan(300);
    expect(s.notices).toEqual([]);
    expect(Object.fromEntries(m.data)).toEqual(before.storage);
  });
  test('AC-8-17 リプレイは 500 m として再生でき、操縦の記録はない', () => {
    const r = parseReplay(oldReplay())!;
    expect(r).toMatchObject({ turnDistance: 500, id: 'replay-old' });
    expect('operation' in r).toBe(false);
    expect(summaryOf(r).turnDistance).toBe(500);
    expect(new ReplayPlayer(r).at(r.endTime).distance).toBeCloseTo(r.result.distance, 3);
  });
  test('AC-8-18 同じ機体、発進、風、操作で、飛行の結果が変わらない', () => {
    for (const f of before.flights) {
      const sim = createSimulation(SAMPLES.find((d) => d.id === f.design)!, f.method as LaunchMethod, { wind: { x: 0.6, y: 0, z: 0.8 } });
      for (let i = 0; !sim.result; i++) sim.step({ pitch: 0.3 * Math.sin(i / 90), turn: 0.4 * Math.sin(i / 170), taps: i % 80 === 0 ? 1 : 0 });
      const { distance, time, takeoffSpeed, position, outcome } = sim.result;
      expect({ distance, time, takeoffSpeed, position, outcome }, `${f.design} ${f.method}`).toEqual(f.result);
      expect(sim.state.stamina).toBe(f.stamina);
    }
  });
});

describe('折り返しの距離', () => {
  test('AC-8-03 自己記録は距離ごとに分かれ、ほかの距離の記録は変わらない', () => {
    const m = memory();
    const s = new AppStorage(m);
    const best = { distance: 700, designName: '機体', method: 'push' as const, date: '' };
    s.saveBest(best, 1000);
    s.saveBest({ ...best, distance: 300 }, 5000);
    expect(new AppStorage(m).loadBests()).toEqual({ 500: null, 1000: best, 5000: { ...best, distance: 300 } });
    expect(s.saveBest({ ...best, distance: 600 }, 1000).distance).toBe(700);
    m.data.set('birdman.records.1000', '{');
    expect(new AppStorage(m).loadBests()).toEqual({ 500: null, 1000: null, 5000: { ...best, distance: 300 } });
    expect(m.data.get('birdman.records.1000.broken')).toBe('{');
  });
  test.each([undefined, 700, '500', null])('設定の距離が %j なら 500 m とし、ほかの設定は残す', (turnDistance) => {
    const m = memory({ 'birdman.settings': JSON.stringify({ ...DEFAULT_SETTINGS, invertPitch: true, turnDistance }) });
    const s = new AppStorage(m);
    expect(s.loadSettings()).toMatchObject({ invertPitch: true, turnDistance: 500 });
    expect(s.notices).toEqual([]);
  });
  test.each(TURN_DISTANCES)('AC-8-02 折り返し %i m でも、範囲内なら通過、範囲外なら距離はそこまで', (d) => {
    const { rules } = makeTuning({ rules: courseSettings(d) });
    const at = (x: number, s: number) => ({ x, y: 5, z: -s });
    const start = { turned: false, lastCrossing: null };
    const inside = advanceCourse(start, at(50, d - 1), at(50, d + 1), 1, rules);
    expect(inside.turned).toBe(true);
    expect(courseDistance(at(80, d - 120), true, rules)).toBeCloseTo(d + 120, 6);
    const outside = advanceCourse(start, at(50.2, d - 1), at(50.2, d + 1), 1, rules);
    expect(outside).toMatchObject({ turned: false, lastCrossing: { passed: false } });
    expect(courseDistance(at(50.2, d + 90), false, rules)).toBe(d);
    expect(advanceCourse(outside, at(10, d - 1), at(10, d + 1), 2, rules).turned).toBe(true);
  });
  test('選んだ距離を読み戻せる。5 km だけ飛行時間の上限を延ばす', () => {
    const m = memory();
    new AppStorage(m).changeSettings({ turnDistance: 5000 });
    expect(new AppStorage(m).loadSettings().turnDistance).toBe(5000);
    expect(TURN_DISTANCES.map((d) => courseSettings(d).maxFlightTime)).toEqual([900, 900, 2000]);
    expect(TURN_DISTANCES.map(turnDistanceText)).toEqual(['500 m', '1 km', '5 km']);
  });
});

describe('発進前のカウント', () => {
  /** 60 fps で seconds 秒進める。wall は秒 */
  const play = (s: FlightSession, from: number, seconds: number) => {
    for (let i = 1; i <= Math.round(seconds * 60); i++) s.advanceReal(1 / 60, (from + i / 60) * 1000, 1);
  };
  test('AC-8-05 AC-8-06 3、2、1 と数え、その間は何も変わらない。終わると、余った時間から飛び始める', () => {
    const s = new FlightSession(SAMPLE_PROP, 'push', {}, new FlightInput(), { countdown: 3 });
    const first = s.state;
    const seen: (number | null)[] = [];
    for (let i = 1; i <= 179; i++) {
      s.advanceReal(1 / 60, (i * 1000) / 60, 1);
      if (seen.at(-1) !== s.counting) seen.push(s.counting);
      expect(s.state).toBe(first);
    }
    expect(seen).toEqual([3, 2, 1]);
    play(s, 179 / 60, 1 / 60);
    expect([s.counting, s.remaining, s.state.time]).toEqual([null, null, 0]);
    play(s, 3, 1);
    expect(s.state.time).toBeCloseTo(1, 6);
  });
  test('AC-8-06 カウント中に押したタップとキーは数えず、押し続けも繰り返しも漕ぎにならない。結果は、押さなかった飛行と同じ', () => {
    const fly = (events: (i: FlightInput) => void) => {
      const input = new FlightInput();
      const s = new FlightSession(SAMPLE_PROP, 'push', {}, input, { countdown: 3 });
      events(input);
      play(s, 0, 30);
      return s;
    };
    const none = fly(() => {});
    const busy = fly((i) => {
      i.key(' ', true, false, 500);
      i.key(' ', true, true, 2990);
      i.key(' ', true, true, 3100);
      i.down(1, 0, 0, 2950); // 数えるのは 0.15 秒後だが、押したのはカウント中
      i.up(1, 3050);
    });
    expect(busy.state).toEqual(none.state);
    const after = fly((i) => i.key(' ', true, false, 3001));
    expect(after.state.propRpm).not.toBe(none.state.propRpm);
  });
  test('カウント中から押し続けた矢印キーは発進の時から変化し、指はすぐに効く', () => {
    const i = new FlightInput();
    i.key('ArrowRight', true, false, 100);
    i.key('ArrowUp', true, false, 100);
    i.key('ArrowUp', false, false, 200);
    i.start(3000);
    expect(i.sample(3000 + 8, STEP)).toMatchObject({ pitch: 0, turn: STEP / 0.15 });
    const j = new FlightInput();
    j.down(1, 0, 0, 100);
    j.move(1, 45, 0, 200);
    j.start(3000);
    expect(j.sample(3000, STEP).turn).toBe(0.5);
    // 操縦の指がある間の、別の指のタップ
    j.down(2, 0, 0, 2900);
    expect(j.sample(3100, STEP).taps).toBe(0);
    j.down(3, 0, 0, 3200);
    expect(j.sample(3400, STEP).taps).toBe(1);
  });
  test('描画を待たずに進めると、残りを飛ばす。カウント中のタップは数えない', () => {
    const input = new FlightInput();
    const s = new FlightSession(SAMPLE_PROP, 'push', {}, input, { countdown: 3 });
    input.key(' ', true, false, 100);
    s.advanceBy(0);
    expect([s.counting, s.state.time]).toEqual([null, 0]);
    s.advanceBy(4);
    const plain = new FlightSession(SAMPLE_PROP, 'push', {}, new FlightInput());
    plain.advanceBy(4);
    expect(s.state).toEqual(plain.state);
  });
  test('時間の倍率はカウントにも効く。リプレイにカウントの時間は入らない', () => {
    const s = new FlightSession(SAMPLE_BODY, 'push', {}, new FlightInput(), { countdown: 3 });
    s.advanceReal(1 / 60, 1000, 0);
    expect(s.remaining).toBe(3);
    s.advanceReal(0.2, 1200, 10);
    expect(s.remaining).toBeCloseTo(1, 9);
    s.advanceBy(100);
    expect(s.replay(info)!.endTime).toBe(s.sim.result!.time);
    expect(s.sim.result!.time).toBeLessThan(4);
  });
  test.each([['?test=1', 3], ['?test=1&countdown=0', 0], ['?countdown=0', 3], ['?test=1&countdown=9', 3], ['?test=1&countdown=x', 3], ['', 3]] as const)(
    'URL %s では %i 秒', (search, n) => expect(countdownSeconds(search)).toBe(n));
});

describe('サンプル飛行', () => {
  const fly = (d: Design) => {
    const sim = createSimulation(d, 'push');
    const pilot = createSamplePilot(d);
    const inputs: Input[] = [];
    const states: SimState[] = [];
    while (!sim.result) {
      states.push(sim.state);
      const i = pilot(sim.state);
      inputs.push(i);
      sim.step(i);
    }
    return { inputs, states, result: sim.result };
  };
  const flights = new Map(SAMPLES.map((d) => [d.id, fly(d)]));
  const idle = (d: Design) => {
    const sim = createSimulation(d, 'push');
    while (!sim.result) sim.step({ pitch: 0, turn: 0, taps: 0 });
    return sim.result;
  };
  test.each(SAMPLES.map((d) => [d.name, d] as const))('AC-8-09 AC-8-12 %s: リタイアも破損もせずに着水し、無操作より長く飛ぶ', (_, d) => {
    const { result } = flights.get(d.id)!;
    expect(result.outcome).toBe('landed');
    expect(result.broken).toEqual([]);
    expect(result.distance).toBeGreaterThan(idle(d).distance);
    // 羽のない体は、どう飛び込んでも限界を超える（無操作でも 1.33 倍）
    if (d.id !== SAMPLE_BODY.id) expect(result.impact!.worst.ratio).toBeLessThan(0.9);
  });
  test('プロペラ機は折り返しの目印の近くを通り、900 m 以上飛んで、浜の手前に着水する', () => {
    const { result, states } = flights.get(SAMPLE_PROP.id)!;
    expect(result.turned).toBe(true);
    expect(Math.abs(states.at(-1)!.lastCrossing!.x)).toBeLessThan(20);
    expect(result.distance).toBeGreaterThan(900);
    expect(result.position.z).toBeLessThan(50); // 浜は 80 m から
  });
  test.each(SAMPLES.map((d) => [d.name, d] as const))('AC-8-11 %s: 人がまねできる操作だけを使う', (_, d) => {
    const { inputs } = flights.get(d.id)!;
    for (const key of ['pitch', 'turn'] as const) {
      let way = 0;
      let last = -Infinity;
      inputs.forEach((i, k) => {
        const now = Math.sign(i[key] - (inputs[k - 1]?.[key] ?? 0));
        if (now === 0) return;
        if (way !== 0 && now !== way) {
          expect(k - last).toBeGreaterThanOrEqual(120);
          last = k;
        }
        way = now;
      });
      expect(inputs.every((i) => Math.abs(i[key]) <= 1 && Number.isInteger(Math.round(i[key] * 90 * 1e6) / 1e6))).toBe(true);
    }
    const taps = inputs.flatMap((i, k) => (i.taps > 0 ? [k] : []));
    expect(inputs.every((i) => i.taps <= 1)).toBe(true);
    const gaps = taps.slice(1).map((k, n) => k - taps[n]!);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    for (const g of gaps) {
      expect(g).toBeGreaterThanOrEqual(40);
      expect(Math.abs(g / mean - 1)).toBeLessThan(0.2);
    }
  });
  test.each(SAMPLES.map((d) => [d.name, d] as const))('AC-8-11 %s: 同じ動きのスワイプとタップを人の操作として与えても、同じ結果になる', (_, d) => {
    const { inputs, result } = flights.get(d.id)!;
    const input = new FlightInput();
    const sim = createSimulation(d, 'push');
    let down = false;
    inputs.forEach((i, k) => {
      const t = k * 10;
      const on = i.pitch !== 0 || i.turn !== 0;
      if (on && !down) input.down(1, 200, 300, t);
      if (on) input.move(1, 200 + Math.round(i.turn * 90), 300 - Math.round(i.pitch * 90), t);
      if (!on && down) input.up(1, t);
      down = on;
      if (i.taps > 0) input.key(' ', true, false, t);
      sim.step(input.sample(t, STEP));
    });
    expect(sim.result).toEqual(result);
  });
  test('AC-8-10 画面と同じ経路でも同じ結果になり、指やキーは効かず、リプレイを作らない', () => {
    const input = new FlightInput();
    const s = new FlightSession(SAMPLE_GLIDER, 'push', {}, input, { countdown: 3, sample: true });
    input.key('ArrowRight', true, false, 0);
    s.advanceBy(1000);
    expect(s.sim.result).toEqual(flights.get(SAMPLE_GLIDER.id)!.result);
    expect(s.replay(info)).toBeNull();
    expect(s.operations!.at(20).pitch).toBe(flights.get(SAMPLE_GLIDER.id)!.inputs[2400]!.pitch);
  });
});

describe('操縦の記録と表示', () => {
  const op = (pitch: number, turn: number, tapAges: number[] = []) => ({ pitch, turn, tapAges, tapCount: tapAges.length });
  test('AC-8-14 記録した操作とタップの回数が、どの時刻でも飛行中の操作と一致する。行き来しても変わらない', () => {
    const inputs: Input[] = [];
    const input = new FlightInput();
    const f = new FlightSession(SAMPLE_PROP, 'push', {}, input);
    const sample = input.sample.bind(input);
    input.sample = (wall, dt) => { const i = sample(wall, dt); inputs.push(i); return i; };
    for (let k = 1; !f.sim.result; k++) {
      const t = (k * 1000) / 60;
      if (k % 41 === 0 && k < 1500) input.key(' ', true, false, t - 3);
      if (k % 200 === 50) input.key('ArrowUp', true, false, t - 5);
      if (k % 200 === 90) input.key('ArrowUp', false, false, t - 5);
      if (k % 300 === 100) { input.down(1, 0, 0, t - 9); input.move(1, -70, 20, t - 8); }
      if (k % 300 === 180) input.up(1, t - 2);
      f.advanceReal(1 / 60, t, 1);
    }
    const r = parseReplay(structuredClone(f.replay(info)!))!;
    const log = OperationLog.unpack(r.operation!.data, r.operation!.count)!;
    let taps = 0;
    const total = inputs.map((i) => (taps += i.taps));
    const order = inputs.map((_, k) => k).filter((k) => k % 7 === 0);
    for (const k of [...order, ...order.slice().reverse()]) {
      const at = log.at(k / 120);
      expect(Math.abs(at.pitch - inputs[k]!.pitch)).toBeLessThanOrEqual(0.5 / 90 + 1e-9);
      expect(Math.abs(at.turn - inputs[k]!.turn)).toBeLessThanOrEqual(0.5 / 90 + 1e-9);
      expect(at.tapCount).toBe(total[k]);
    }
    expect(taps).toBeGreaterThan(20);
    expect(log.at(r.endTime).tapCount).toBe(taps);
    expect(replayBytes(r)).toBeGreaterThan(r.frames.byteLength + r.operation!.data.byteLength);
  });
  test('B-16 指のタップは触れた刻みに残る。数えるまでに変わったスワイプも正しく残り、数える前に終わったタップは残らない', () => {
    const inputs: Input[] = [];
    const input = new FlightInput();
    const f = new FlightSession(SAMPLE_GLIDER, 'push', {}, input);
    const sample = input.sample.bind(input);
    input.sample = (wall, dt) => { const i = sample(wall, dt); inputs.push(i); return i; };
    const touched: number[] = [];
    for (let k = 1; !f.sim.result; k++) {
      const t = (k * 1000) / 60;
      // 操縦の指を動かし続けながら、別の指で 0.1 秒ごとにタップする。0.15 秒の遅れの間に次のタップも入る
      if (k === 10) input.down(1, 0, 0, t - 4);
      if (k > 10 && k < 300) input.move(1, 20 + (k % 50), k % 30, t - 4);
      if (k === 300) input.up(1, t - 4);
      if (k > 20 && k < 290 && k % 6 === 0) { input.down(2, 300, 300, t - 2); touched.push(t - 2); }
      // 指 1 本で、離すまでが長いタップ
      if (k > 320 && k % 60 === 0) { input.down(3, 300, 300, t - 2); touched.push(t - 2); }
      if (k > 320 && k % 60 === 15) input.up(3, t - 2);
      f.advanceReal(1 / 60, t, 1);
    }
    const counted = inputs.reduce((n, i) => n + i.taps, 0);
    const r = parseReplay(structuredClone(f.replay(info)!))!; // 番号が増える順でなければ、操縦の記録は除かれる
    const log = OperationLog.unpack(r.operation!.data, r.operation!.count)!;
    const shown: number[] = [];
    inputs.forEach((i, k) => {
      const at = log.at(k / 120);
      expect(at.pitch * 90).toBeCloseTo(Math.round(i.pitch * 90), 6);
      expect(at.turn * 90).toBeCloseTo(Math.round(i.turn * 90), 6);
      while (shown.length < at.tapCount) shown.push((k * 1000) / 120);
    });
    expect(counted).toBeGreaterThan(40);
    expect(shown).toHaveLength(counted);
    shown.forEach((t, i) => expect(Math.abs(t - touched[i]!)).toBeLessThan(20));
  });
  test('B-16 数えられる前に飛行が終わったタップは残さない', () => {
    const fly = (from: number) => {
      const input = new FlightInput();
      const f = new FlightSession(SAMPLE_BODY, 'push', {}, input);
      let sent = false;
      for (let k = 1; !f.sim.result; k++) {
        const t = (k * 1000) / 60;
        if (!sent && t >= from) { input.down(1, 0, 0, from); input.up(1, from + 1); sent = true; }
        f.advanceReal(1 / 60, t, 1);
      }
      const { operation, endTime } = f.replay(info)!;
      return { endTime, sent, taps: OperationLog.unpack(operation!.data, operation!.count)!.at(1e6).tapCount };
    };
    const end = fly(Infinity).endTime * 1000;
    expect(fly(end - 100)).toMatchObject({ sent: true, taps: 0 });
    expect(fly(end - 250)).toMatchObject({ sent: true, taps: 1 });
  });
  test('遅れのあるタップを、前の刻みの記録の間に入れる。同じ刻みなら回数を足す', () => {
    const log = new OperationLog();
    log.add(0, { pitch: 0, turn: 0, taps: 0 });
    log.add(10, { pitch: 1, turn: 0, taps: 0 });
    log.add(20, { pitch: 1, turn: 1, taps: 3 }, [15, 10, 0]);
    log.add(21, { pitch: 1, turn: 1, taps: 1 }, [16]);
    const read = OperationLog.unpack(log.pack(false).data, 4)!;
    for (const l of [log, read]) {
      expect([0, 5, 10, 20].map((k) => l.at(k / 120)).map((o) => [o.pitch, o.turn, o.tapCount])).toEqual([[0, 0, 0], [0, 0, 2], [1, 0, 3], [1, 1, 4]]);
    }
  });
  test('直前 3 秒のタップを、新しい順の経過時間で返す', () => {
    const log = new OperationLog();
    for (let k = 0; k <= 600; k++) log.add(k, { pitch: 0, turn: 0, taps: k % 120 === 0 ? 1 : 0 });
    const { tapAges, tapCount } = log.at(4.5);
    expect(tapCount).toBe(5);
    expect(tapAges.map((a) => Math.round(a * 10) / 10)).toEqual([0.5, 1.5, 2.5]);
    expect(new OperationLog().at(1)).toEqual({ pitch: 0, turn: 0, tapAges: [], tapCount: 0 });
  });
  test('AC-8-13 操作の意味を言葉で示す。同時なら両方、何もなければ指もない', () => {
    expect(operationView(op(0.5, -0.2, [0.1]), false, 'pedal')).toMatchObject({ words: ['機首上げ', '左へ', '漕ぐ'], tapping: true, finger: { x: -0.2, y: 0.5 } });
    expect(operationView(op(-1, 1), false, 'pedal').words).toEqual(['機首下げ', '右へ']);
    expect(operationView(op(0, 0, [0.5]), false, 'flap')).toMatchObject({ words: ['腕を振る'], tapping: false, finger: null });
    expect(operationView(op(0, 0, [0.1]), false, 'none').words).toEqual(['タップ']);
    expect(operationView(op(0, 0, [0.9]), false, 'pedal')).toMatchObject({ words: [], finger: null });
  });
  test.each([
    [1 / 90, 1, ['右へ']], [8 / 90, -1, ['左へ']], [9 / 90, 1, ['機首上げ', '右へ']], [-1, 8 / 90, ['機首下げ']], [-1, -9 / 90, ['機首下げ', '左へ']],
    [3 / 90, -5 / 90, ['左へ']], [-5 / 90, 3 / 90, ['機首下げ']], [2 / 90, 2 / 90, ['機首上げ']], [0, 1 / 90, ['右へ']],
  ] as const)('操作の言葉は、10%% 未満の向きを出さない。どちらも 10%% 未満なら大きい方だけ（縦 %f、左右 %f）', (pitch, turn, words) => {
    const v = operationView(op(pitch, turn), false, 'none');
    expect(v.words).toEqual(words);
    expect(v.finger).toEqual({ x: turn, y: pitch });
  });
  test('AC-8-15 キーボードと、同じ動きのスワイプは同じ表示になる。反転では指の動きだけが上下逆になる', () => {
    const view = (invert: boolean, act: (i: FlightInput) => void) => {
      const input = new FlightInput();
      input.invertPitch = invert;
      const s = new FlightSession(SAMPLE_GLIDER, 'push', {}, input);
      act(input);
      s.advanceBy(1000);
      const { operation } = s.replay(info)!;
      expect(operation!.invertPitch).toBe(invert);
      return operationView(OperationLog.unpack(operation!.data, operation!.count)!.at(2), operation!.invertPitch, 'none');
    };
    const key = (i: FlightInput) => { i.key('ArrowUp', true, false, 0); };
    const swipe = (dy: number) => (i: FlightInput) => { i.down(1, 0, 0, 0); i.move(1, 0, dy, 0); };
    expect(view(false, key)).toEqual(view(false, swipe(-90)));
    expect(view(true, key)).toEqual(view(true, swipe(90)));
    expect(view(true, key)).toMatchObject({ words: ['機首上げ'], finger: { x: 0, y: -1 } });
  });
  const good = (): Replay => {
    const s = new FlightSession(SAMPLE_ARM, 'push', {}, new FlightInput());
    s.advanceBy(1000);
    return structuredClone(s.replay(info)!);
  };
  const broken: [string, (o: NonNullable<Replay['operation']>) => unknown][] = [
    ['長さが合わない', (o) => ({ ...o, count: o.count + 1 })], ['データがない', (o) => ({ ...o, data: null })],
    ['反転の設定がない', (o) => ({ ...o, invertPitch: undefined })], ['件数が数でない', (o) => ({ ...o, count: 'x' })],
    ['値が範囲の外', (o) => { new DataView(o.data).setInt8(4, 100); return o; }],
    ['番号が増えない', (o) => { const data = new Uint8Array(14); data.set(new Uint8Array(o.data).slice(0, 7)); return { ...o, count: 2, data: data.buffer }; }],
    ['記録でない', () => 'x'],
  ];
  test.each(broken)('操縦の記録の%sときは、それだけを除いて再生できる', (_, f) => {
    const r = good();
    expect(parseReplay(r)!.operation!.count).toBeGreaterThan(0);
    const read = parseReplay({ ...r, operation: f(r.operation!) })!;
    expect(read.frameCount).toBe(r.frameCount);
    expect('operation' in read).toBe(false);
  });
  test('2000 秒の上限まで飛んだ記録も読める', () => {
    const sim = createSimulation(SAMPLE_BODY, 'push');
    const { state } = sim;
    const rec = new ReplayRecorder(SAMPLE_BODY, 'push', makeTuning({ rules: courseSettings(5000) }).rules, state);
    const n = courseSettings(5000).maxFlightTime * 120;
    for (let k = 1; k <= n; k++) rec.step({ ...state, time: k * TUNING.sim.dt, phase: k === n ? 'ended' : 'flight' }, { pitch: 0, turn: 0, taps: 0 });
    while (!sim.result) sim.step({ pitch: 0, turn: 0, taps: 0 });
    const r = parseReplay(rec.finish(sim.result, info));
    expect(r).toMatchObject({ frameCount: 40001, turnDistance: 5000, operation: { count: 1 } });
  });
});
