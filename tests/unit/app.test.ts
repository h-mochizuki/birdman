import { describe, expect, test } from 'vitest';
import { FlightInput } from '../../src/app/input';
import { FixedRunner } from '../../src/app/loop';
import { FlightSession } from '../../src/app/session';
import { AppStorage, DEFAULT_SETTINGS } from '../../src/app/storage';
import { SAMPLE_PROP } from '../../src/core/design/samples';
import { createSimulation, type Input } from '../../src/core/physics/sim';

describe('時間の進め方', () => {
  const play = (fps: number, seconds: number) => {
    const sim = createSimulation(SAMPLE_PROP, 'push');
    let n = 0;
    const control = (t: number): Input => {
      const due = Math.floor((t + 1e-9) * 1.5) + 1;
      const taps = due - n;
      n = due;
      return { pitch: t > 4 && t < 6 ? 0.5 : 0, turn: t > 5 ? 0.3 : 0, taps };
    };
    const runner = new FixedRunner(sim);
    for (let i = 0; i < fps * seconds; i++) runner.advance(1 / fps, control);
    return sim.state;
  };
  test('描画が 30、60、144 fps のどれでも、結果が一致する', () => {
    const a = play(60, 20);
    expect(a.time).toBeCloseTo(20, 6);
    expect(play(30, 20)).toEqual(a);
    expect(play(144, 20)).toEqual(a);
  });
  test('間が空いても、進める時間には上限がある', () => {
    const s = new FlightSession(SAMPLE_PROP, 'push', {}, new FlightInput());
    s.advanceReal(10, 10_000, 1);
    expect(s.state.time).toBeCloseTo(0.25, 6);
    s.advanceReal(0.1, 10_100, 0);
    expect(s.state.time).toBeCloseTo(0.25, 6);
  });
});

describe('操作', () => {
  const settle = (i: FlightInput, wall = 0) => { let s = i.sample(wall, 1 / 120); for (let k = 0; k < 30; k++) s = i.sample(wall, 1 / 120); return s; };
  test('スワイプは上が機首上げ、右が右。離すと戻り、設定で上下だけ反転する', () => {
    const i = new FlightInput();
    i.down(1, 100, 100, 0);
    i.move(1, 145, 10);
    expect(i.sample(0, 0.01)).toMatchObject({ pitch: 1, turn: 0.5 });
    i.up(1, 900);
    expect(i.sample(2000, 0.01)).toEqual({ pitch: 0, turn: 0, taps: 0 });
    i.invertPitch = true;
    i.down(1, 100, 100, 0);
    i.move(1, 145, 10);
    expect(i.sample(0, 0.01)).toMatchObject({ pitch: -1, turn: 0.5 });
  });
  test('矢印キーは反転の影響を受けず、滑らかに変わる', () => {
    const i = new FlightInput();
    i.invertPitch = true;
    expect(i.key('ArrowUp', true, false, 0)).toBe(true);
    expect(i.sample(0, 0.03).pitch).toBeCloseTo(0.2, 6);
    expect(settle(i).pitch).toBe(1);
    i.key('ArrowUp', false, false, 0);
    expect(settle(i).pitch).toBe(0);
    expect(i.key('a', true, false, 0)).toBe(false);
  });
  test('短く触れて離すとタップになり、長押しとスワイプはならない', () => {
    const i = new FlightInput();
    i.down(1, 0, 0, 1000);
    i.up(1, 1100);
    expect(i.sample(1100, 0.01).taps).toBe(0);
    expect(i.sample(1150, 0.01).taps).toBe(1);
    expect(i.sample(1200, 0.01).taps).toBe(0);
    i.down(1, 0, 0, 2000);
    i.up(1, 2400);
    expect(i.sample(9999, 0.01).taps).toBe(0);
  });
  test('スワイプを続けながら、別の指でタップできる', () => {
    const i = new FlightInput();
    i.down(1, 0, 0, 0);
    i.move(1, 90, 0);
    i.down(2, 300, 300, 500);
    i.move(2, 300, 200);
    i.up(2, 550);
    expect(i.sample(700, 0.01)).toEqual({ pitch: 0, turn: 1, taps: 1 });
  });
  test('キーとスワイプは、起きた時刻の刻みから効く', () => {
    const i = new FlightInput();
    i.key('ArrowRight', true, false, 1000);
    i.key('ArrowRight', false, false, 1050);
    expect(i.sample(999, 0.15).turn).toBe(0);
    expect(i.sample(1000, 0.15).turn).toBe(1);
    expect(i.sample(1050, 0.15).turn).toBe(0);
    i.down(1, 0, 0, 2000);
    i.move(1, 90, 0, 2040);
    i.up(1, 2080);
    expect(i.sample(2039, 0.01).turn).toBe(0);
    expect(i.sample(2040, 0.01).turn).toBe(1);
    expect(i.sample(2080, 0.01).turn).toBe(0);
  });
  test('刻みの途中で描画される速さでも、舵の操作の結果が一致する', () => {
    const play = (fps: number) => {
      const input = new FlightInput();
      const s = new FlightSession(SAMPLE_PROP, 'push', {}, input);
      const events = [{ at: 3007, on: true }, { at: 4011, on: false }];
      for (let k = 1; k <= fps * 8; k++) {
        const wall = (k * 1000) / fps;
        while (events[0] && events[0].at <= wall) { const e = events.shift()!; input.key('ArrowRight', e.on, false, e.at); }
        s.advanceReal(1 / fps, wall, 1);
      }
      return s.state;
    };
    const a = play(60);
    expect(Math.abs(a.position.x)).toBeGreaterThan(0.1);
    expect(play(144).position.x).toBeCloseTo(a.position.x, 9);
  });
  test('スペースキーの繰り返しは数えない', () => {
    const i = new FlightInput();
    i.key(' ', true, false, 10);
    i.key(' ', true, true, 40);
    expect(i.sample(50, 0.01).taps).toBe(1);
  });
});

describe('保存', () => {
  const memory = (init: Record<string, string> = {}) => {
    const data = new Map(Object.entries(init));
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  };
  const best = { distance: 12, designName: '機体', method: 'push' as const, date: '2026-12-31' };
  test('保存した記録と設定を読み戻せる', () => {
    const m = memory();
    new AppStorage(m).saveBest(best);
    new AppStorage(m).saveSettings({ ...DEFAULT_SETTINGS, invertPitch: true });
    const s = new AppStorage(m);
    expect(s.loadBest()).toEqual(best);
    expect(s.loadSettings().invertPitch).toBe(true);
    expect(s.notices).toEqual([]);
  });
  test('自己記録は、別のタブの記録と比べて高い方を残す', () => {
    const m = memory();
    const [one, two] = [new AppStorage(m), new AppStorage(m)];
    expect([one.loadBest(), two.loadBest()]).toEqual([null, null]);
    one.saveBest({ ...best, distance: 228 });
    expect(two.saveBest(best).distance).toBe(228);
    expect(one.loadBest()!.distance).toBe(228);
    expect(two.saveBest({ ...best, distance: 300 }).distance).toBe(300);
    expect(one.loadBest()!.distance).toBe(300);
  });
  test('設定は、変えた項目だけを、別のタブが保存した内容に合わせる。残せないときも、開いている間は効く', () => {
    const m = memory();
    const [one, two] = [new AppStorage(m), new AppStorage(m)];
    one.changeSettings({ invertPitch: true });
    expect(two.changeSettings({ wind: false })).toEqual({ ...DEFAULT_SETTINGS, invertPitch: true, wind: false });
    const s = new AppStorage({ getItem: m.getItem, setItem: () => { throw new Error('容量不足'); } });
    s.changeSettings({ quality: 'low' });
    expect(s.changeSettings({ wind: true })).toEqual({ ...DEFAULT_SETTINGS, invertPitch: true, wind: true, quality: 'low' });
  });
  test.each(['{', '1', '{"schema":2}', '{"schema":1,"best":{"distance":"x"}}'])('壊れた記録 %s は退避し、初期値で始める', (raw) => {
    const m = memory({ 'birdman.records': raw });
    const s = new AppStorage(m);
    expect(s.loadBest()).toBeNull();
    expect(m.data.get('birdman.records.broken')).toBe(raw);
    expect(s.notices).toHaveLength(1);
  });
  test('記録と設定の両方が壊れていても、知らせは 1 つで、次に開いたときは出ない', () => {
    const m = memory({ 'birdman.records': '{', 'birdman.settings': '{' });
    const s = new AppStorage(m);
    s.loadBest();
    s.loadSettings();
    expect(s.notices).toHaveLength(1);
    const next = new AppStorage(m);
    expect(next.loadBest()).toBeNull();
    expect(next.loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(next.notices).toEqual([]);
  });
  test('保存できなくても例外にならず、1 回だけ知らせる', () => {
    const s = new AppStorage({ getItem: () => null, setItem: () => { throw new Error('容量不足'); } });
    s.saveBest(best);
    s.saveBest(best);
    expect(s.notices).toHaveLength(1);
    expect(new AppStorage(null).loadBest()).toBeNull();
  });
});
