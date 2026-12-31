// 段階 1（滑空機で 1 回のフライト）の受け入れテスト。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { FlightInput } from '../../src/app/input';
import { FlightSession } from '../../src/app/session';
import { SAMPLES, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import { quatFromAxisAngle, vec } from '../../src/core/math';
import { createSimulation, levelStart } from '../../src/core/physics/sim';
import { TUNING } from '../../src/core/tuning';
import { isInView, pilotCamera, projectPoint } from '../../src/core/view';
import { flight, pitchOf, run } from '../unit/helpers';

test('AC-1-02 発進台は高さ 10 m、助走 10 m', () => {
  expect(TUNING.launch.height).toBe(10);
  expect(TUNING.launch.runway).toBe(10);
  const start = createSimulation(SAMPLE_GLIDER, 'push').state;
  expect(start.position.z).toBeCloseTo(10, 6);
});

test('AC-1-03 押し出しは補助者の力で加速し、台を離れると力が 0 になる', () => {
  let speed = 0;
  let flying = 0;
  flight(SAMPLE_GLIDER, 'push', { each: (s) => {
    const v = Math.hypot(s.velocity.x, s.velocity.y, s.velocity.z);
    if (s.phase === 'launch') {
      expect(s.externalForce).toBeGreaterThan(0);
      expect(v).toBeGreaterThan(speed);
      speed = v;
    } else {
      flying++;
      expect(s.externalForce).toBe(0);
    }
  } });
  expect(flying).toBeGreaterThan(120);
});

test('AC-1-04 滑空機はタップしても推力が 0 で、飛行結果も変わらない', () => {
  const tapped = flight(SAMPLE_GLIDER, 'push', { hz: 4, each: (s) => expect(s.thrust).toBe(0) });
  expect(tapped.result!.position).toEqual(flight(SAMPLE_GLIDER, 'push').result!.position);
});

test('AC-1-05 機首上げで無操作より機首が上がり、機首下げで下がる', () => {
  for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) for (const size of [0.3, 1]) {
    const pitch = (p: number) => pitchOf(run(createSimulation(d, 'push', { start: levelStart(8.9, 100) }), 1.5, { pilot: () => ({ pitch: p }) }));
    expect(pitch(size)).toBeGreaterThan(pitch(0) + 0.5);
    expect(pitch(-size)).toBeLessThan(pitch(0) - 0.5);
  }
});

test('AC-1-08 距離は、発進地点から着水地点までの水平の直線距離と 0.1 m 以内で一致する', () => {
  for (const d of SAMPLES) for (const turn of [0, 0.4, -1]) {
    const sim = flight(d, 'push', { pilot: () => ({ turn }) });
    const { position, distance } = sim.result!;
    expect(Math.abs(distance - Math.sqrt(position.x ** 2 + position.z ** 2))).toBeLessThan(0.1);
    expect(sim.state.distance).toBe(distance);
  }
});

describe('AC-1-11 パーツの映り方', () => {
  const camera = (aspect: number, posture: 'prone' | 'sit') =>
    pilotCamera({ position: vec(0, 10, 0), q: quatFromAxisAngle(vec(1, 0, 0), 0), postureBlend: 1, bodyShift: { x: 0, z: 0 } }, posture, aspect);
  const world = (x: number, y: number, z: number) => vec(x, 10 + y, z);
  test.each([375 / 667, 667 / 375, 16 / 9])('AC-1-11 縦横比 %d で、前のパーツは映り、後ろのパーツは映らない', (aspect) => {
    for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) {
      const c = camera(aspect, d.pilot.posture as 'prone' | 'sit');
      const front = d.id === 'sample-glider' ? world(0, -0.15, -2.2) : world(0, 0.95, -2.2);
      expect(isInView(front, c)).toBe(true);
      const tail = d.parts.find((p) => p.id === 'vtail')!.position;
      expect(isInView(world(tail.x, tail.y, tail.z), c)).toBe(false);
      expect(isInView(world(0, 0.5, 1), c)).toBe(false);
    }
  });
  test('AC-1-11 位置を変えると、映る位置も変わる', () => {
    const c = camera(375 / 667, 'prone');
    const at = (x: number, y: number) => projectPoint(world(x, y, -2.2), c);
    expect(at(0.2, 0).x).toBeGreaterThan(at(0, 0).x);
    expect(at(0, 0.2).y).toBeGreaterThan(at(0, 0).y);
    expect(isInView(world(8, 0, -2.2), c)).toBe(false);
  });
});

describe('AC-1-13 性能と表示の分離', () => {
  test('AC-1-13 core は、three、DOM、core の外のファイルを使わない', () => {
    const root = join(import.meta.dirname, '../../src/core');
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const text = readFileSync(join(root, f), 'utf8');
      const depth = f.split(/[\\/]/).length - 1;
      for (const [, from] of text.matchAll(/^(?:import|export)\b[^;]*?from ['"]([^'"]+)['"]/gm)) {
        expect(from!.startsWith('.'), `${f}: ${from}`).toBe(true);
        expect((from!.match(/\.\.\//g) ?? []).length, `${f}: ${from}`).toBeLessThanOrEqual(depth);
      }
      expect(text, f).not.toMatch(/\b(document|window|navigator|localStorage)\s*\./);
    }
  });
  test('AC-1-13 描画用のデータを毎回作っても、一度も作らなくても、飛行結果は同じ', () => {
    const play = (draw: boolean) => {
      const s = new FlightSession(SAMPLE_PROP, 'push', {}, new FlightInput());
      for (let i = 1; i <= 60 * 40; i++) {
        s.advanceReal(1 / 60, (i * 1000) / 60, 1);
        if (draw) {
          const f = s.frame();
          f.position.x += 5; // 表示側が写しを書き換えても影響しない
          f.bodyShift.x += 1;
        }
      }
      return s.state;
    };
    expect(play(true)).toEqual(play(false));
  });
});

describe('AC-1-15 固定の時間刻み', () => {
  interface Event { at: number; run(i: FlightInput): void }
  /** 画面と同じ経路（FlightInput と advanceReal）で、時刻 at（ミリ秒）の操作を次の描画で受け取る */
  const play = (fps: number, seconds: number, events: Event[]) => {
    const input = new FlightInput();
    const s = new FlightSession(SAMPLE_PROP, 'push', {}, input);
    let k = 0;
    for (let i = 1; i <= fps * seconds; i++) {
      const wall = (i * 1000) / fps;
      while (k < events.length && events[k]!.at <= wall) events[k++]!.run(input);
      s.advanceReal(1 / fps, wall, 1);
    }
    return s.state;
  };
  const key = (name: string, at: number, pressed: boolean): Event => ({ at, run: (i) => { i.key(name, pressed, false, at); } });
  const tap = (at: number): Event => ({ at: at + 60, run: (i) => { i.down(1, 50, 50, at); i.up(1, at + 60); } });
  const taps = Array.from({ length: 28 }, (_, i) => tap(103 + i * 671));

  test('AC-1-15 操作しなければ、30 fps と 60 fps の結果が一致する', () => {
    expect(play(30, 20, [])).toEqual(play(60, 20, []));
  });
  test('AC-1-15 同じ時刻に漕げば、30 fps と 60 fps の結果が一致する', () => {
    const a = play(60, 20, taps);
    expect(a.stamina).toBeLessThan(95);
    expect(play(30, 20, taps)).toEqual(a);
  });
  test('AC-1-15 同じ時刻に舵を操作すれば、30 fps と 60 fps の結果が一致する', () => {
    // 描画の間の時刻に押し、離す。30 fps では 1 回の描画の後半に当たる
    const events = [key('ArrowUp', 4020, true), key('ArrowUp', 5010, false), key('ArrowRight', 6020, true), key('ArrowRight', 8010, false)];
    const a = play(60, 20, events);
    const b = play(30, 20, events);
    expect(b.time).toBeCloseTo(a.time, 9);
    expect(b.position.x).toBeCloseTo(a.position.x, 6);
    expect(b.position.y).toBeCloseTo(a.position.y, 6);
    expect(b.position.z).toBeCloseTo(a.position.z, 6);
  });
});
