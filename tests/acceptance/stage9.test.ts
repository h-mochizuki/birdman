// 段階 9（マウス操作）の受け入れテスト。画面の分は tests/e2e/mouse.spec.ts。
import { describe, expect, test } from 'vitest';
import { FlightInput } from '../../src/app/input';
import { FlightSession } from '../../src/app/session';
import { SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design } from '../../src/core/design/types';
import { OperationLog, operationView } from '../../src/core/operation';

const STEP = 1 / 120;
const SIZES = [[375, 667], [667, 375], [1280, 720]] as const;
/** 設計 16.1 の値。円の半径と、操作が最大になる距離 */
const DEAD = 16;
const fullOf = (w: number, h: number): number => Math.min(200, Math.max(90, 0.3 * Math.min(w, h)));
const WAYS = [['上', 0, -1, 1, 0], ['下', 0, 1, -1, 0], ['右', 1, 0, 0, 1], ['左', -1, 0, 0, -1]] as const;

/** 時刻を進めながら操作する人。move は中央からのずれ（右と下が正） */
const player = (o: { size?: readonly [number, number]; invert?: boolean } = {}) => {
  const input = new FlightInput();
  input.invertPitch = o.invert ?? false;
  let [w, h] = o.size ?? [1280, 720];
  let t = 1000;
  input.setView(w, h, t);
  const next = (): number => (t += 20);
  const read = () => { const { pitch, turn, taps } = input.sample(next(), STEP); return { pitch, turn, taps }; };
  const steer = (): [number, number] => { const s = read(); return [s.pitch, s.turn]; };
  return {
    input, next, read, steer,
    move: (dx: number, dy: number) => input.mouseMove(w / 2 + dx, h / 2 + dy, next()),
    leave: () => input.mouseLeave(next()),
    click: () => input.mouseDown(next()),
    key: (name: string, down: boolean) => input.key(name, down, false, next()),
    resize: (size: readonly [number, number]) => { [w, h] = size; input.setView(w, h, next()); },
    /** キーの操作は 0.15 秒で変わるため、落ち着くまで読む */
    settle: () => { for (let i = 0; i < 30; i++) read(); return steer(); },
  };
};

describe('操縦の向きと量', () => {
  test('AC-9-02 合わせた後は、ずれの向きに操作が続き、円へ戻すと 0。斜めは両方が効く', () => {
    const p = player();
    p.move(0, 0);
    for (const [name, x, y, pitch, turn] of WAYS) {
      p.move(x * 90, y * 90);
      const first = p.steer();
      expect(first.map(Math.sign), name).toEqual([pitch, turn]);
      for (let i = 0; i < 600; i++) expect(p.steer()).toEqual(first);
      p.move(3, -3);
      expect(p.steer()).toEqual([0, 0]);
    }
    p.move(80, -80);
    const [pitch, turn] = p.steer();
    expect(pitch).toBeGreaterThan(0.1);
    expect(turn).toBeCloseTo(pitch, 9);
  });
  test.each(SIZES)('AC-9-03 %i×%i と、ほかの大きさから変えた後: 円の中は 0、縁の 1 px 外は 5%% 以下、離れるほど増え、画面の中で最大に届いて変わらない', (w, h) => {
    const others = SIZES.filter((s) => s[0] !== w);
    for (const from of [null, ...others]) {
      const p = player({ size: from ?? [w, h] });
      if (from) { p.move(0, 0); p.move(70, 30); p.read(); p.resize([w, h]); }
      p.move(1, 1);
      const full = fullOf(w, h);
      for (const [name, x, y, sp, st] of WAYS) {
        const edge = (x === 0 ? h : w) / 2 - 1;
        let before = 0;
        for (let d = 1; d <= edge; d++) {
          p.move(x * d, y * d);
          const [pitch, turn] = p.steer();
          const amount = pitch * sp + turn * st;
          expect(sp === 0 ? pitch : turn, name).toBe(0);
          if (d <= DEAD) expect(amount).toBe(0);
          if (d === DEAD + 1) { expect(amount).toBeGreaterThan(0); expect(amount).toBeLessThanOrEqual(0.05); }
          expect(amount, `${name} ${d}`).toBeGreaterThanOrEqual(before);
          if (d >= full) expect(amount).toBe(1);
          before = amount;
        }
        expect(before, `${name}の端`).toBe(1);
        p.move(0, 0);
      }
      // 斜めのどの方向でも、離れるほど減らない
      for (let deg = 0; deg < 360; deg += 7) {
        const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
        let was = [0, 0];
        for (let d = 2; d < Math.min(w, h) / 2; d += 3) {
          p.move(c * d, s * d);
          const now = p.steer().map(Math.abs);
          expect(now[0]!).toBeGreaterThanOrEqual(was[0]! - 1e-12);
          expect(now[1]!).toBeGreaterThanOrEqual(was[1]! - 1e-12);
          was = now;
        }
      }
    }
  });
  test('AC-9-04 反転では上下だけが逆になり、左右は変わらない', () => {
    const [a, b] = [player(), player({ invert: true })];
    for (const p of [a, b]) p.move(0, 0);
    for (const [dx, dy] of [[0, -100], [0, 300], [70, 0], [-120, 45], [33, -71]] as const) {
      a.move(dx, dy);
      b.move(dx, dy);
      const [pitch, turn] = a.steer();
      expect(b.steer()).toEqual([pitch === 0 ? 0 : -pitch, turn]);
    }
  });
});

describe('効き始めと、ほかの入力との切り替え', () => {
  test('AC-9-05 合わせるまでは、どこへ動かしても 0 のまま', () => {
    for (const [w, h] of SIZES) {
      const p = player({ size: [w, h] });
      for (let x = 5; x < w; x += 41) {
        for (let y = 5; y < h; y += 41) {
          if (Math.hypot(x - w / 2, y - h / 2) <= DEAD) continue;
          p.move(x - w / 2, y - h / 2);
          expect(p.steer()).toEqual([0, 0]);
        }
      }
      p.move(0, 10);
      p.move(0, -fullOf(w, h));
      expect(p.steer()).toEqual([1, 0]);
    }
  });
  test.each([['ArrowUp', 1, 0], ['ArrowDown', -1, 0], ['ArrowRight', 0, 1], ['ArrowLeft', 0, -1]] as const)('AC-9-08 %s を押すとキーだけが効き、離しても合わせ直すまでカーソルは効かない', (name, pitch, turn) => {
    const p = player();
    p.move(0, 0);
    p.move(-60, 60);
    const mouse = p.steer();
    p.key(' ', true);
    p.key(' ', false);
    expect(p.read()).toEqual({ pitch: mouse[0], turn: mouse[1], taps: 1 });
    p.key(name, true);
    // 押した時点で、マウスの分は残らない
    const [fp, ft] = p.steer();
    expect(Math.abs(fp) + Math.abs(ft)).toBeLessThan(0.1);
    p.move(-90, 90);
    expect(p.settle()).toEqual([pitch, turn]);
    p.click();
    expect(p.read()).toEqual({ pitch, turn, taps: 1 });
    p.key(name, false);
    p.move(-100, 20);
    expect(p.settle()).toEqual([0, 0]);
    p.move(0, 0);
    p.move(200, 0);
    expect(p.steer()).toEqual([0, 1]);
  });
  test('AC-9-09 外へ出ると 0。合わせた後なら戻った位置から効き、合わせる前とキーの優先中なら効かない', () => {
    const p = player();
    p.move(200, 0);
    p.leave();
    p.move(0, 300);
    expect(p.settle()).toEqual([0, 0]);
    p.move(0, 0);
    p.move(0, 200);
    expect(p.steer()).toEqual([-1, 0]);
    p.leave();
    expect(p.settle()).toEqual([0, 0]);
    p.move(200, 0);
    expect(p.steer()).toEqual([0, 1]);
    // ボタンを押したまま外へ出ると、画面の外の座標が届く
    p.move(700, 0);
    expect(p.settle()).toEqual([0, 0]);
    p.move(-200, 0);
    expect(p.steer()).toEqual([0, -1]);
    p.key('ArrowUp', true);
    p.leave();
    p.key('ArrowUp', false);
    p.move(200, 0);
    expect(p.settle()).toEqual([0, 0]);
  });
});

// ---- 飛行と記録 ----

type Act = [time: number, run: (i: FlightInput) => void];
/** 実時間と同じ経路で、描画のたびに進めて着水まで飛ぶ。時刻は発進からのミリ秒 */
const fly = (design: Design, acts: Act[], o: { invert?: boolean; countdown?: number; frame?: number } = {}) => {
  const input = new FlightInput();
  input.invertPitch = o.invert ?? false;
  input.setView(1280, 720, -1e6);
  const session = new FlightSession(design, 'push', { wind: { x: 0, y: 0, z: 0 } }, input, { countdown: o.countdown ?? 0 });
  const list = [...acts].sort((a, b) => a[0] - b[0]);
  const frame = o.frame ?? 1000 / 60;
  let k = 0;
  const from = -(o.countdown ?? 0) * 1000;
  let low = 100;
  for (let n = 1; !session.sim.result && n < 100_000; n++) {
    const now = from + n * frame;
    for (; k < list.length && list[k]![0] <= now; k++) list[k]![1](input);
    session.advanceReal(frame / 1000, now, 1);
    low = Math.min(low, session.state.stamina);
  }
  const replay = session.replay({ id: 'r', date: '2027-01-01T00:00:00.000Z' })!;
  const { data, count, invertPitch } = replay.operation!;
  const log = OperationLog.unpack(data, count)!;
  return { result: session.sim.result!, low, log, invertPitch };
};
const go = (t: number, dx: number, dy: number): Act => [t, (i) => i.mouseMove(640 + dx, 360 + dy, t)];
const click = (t: number): Act => [t, (i) => i.mouseDown(t)];
const at = (log: OperationLog, ms: number): number[] => { const a = log.at(ms / 1000); return [a.pitch, a.turn, a.tapCount]; };

describe('飛行と記録', () => {
  test('AC-9-06 クリックは 0.05 秒以内に 1 回。押している間の移動でも増えず、操縦の量は変わらない', () => {
    const p = player();
    for (const aligned of [false, true]) {
      if (aligned) p.move(0, 0);
      p.move(200, 0);
      const before = p.steer();
      p.click();
      expect(p.read()).toEqual({ pitch: before[0], turn: before[1], taps: 1 });
      for (let i = 0; i < 50; i++) { p.move(200 + i, 0); expect(p.read()).toEqual({ pitch: before[0], turn: before[1], taps: 0 }); }
    }
    // 飛行の記録での遅れ
    const beats = Array.from({ length: 12 }, (_, n) => 1000 + n * 661);
    const { log } = fly(SAMPLE_PROP, beats.map(click));
    beats.forEach((t, n) => { expect(at(log, t - 10)[2]).toBe(n); expect(at(log, t + 50)[2]).toBe(n + 1); });
  });
  test('AC-9-06 生身のみでは、クリックで腕を振って体力が減る。スペースキーと同じになる', () => {
    const times = [1600, 2100, 2600]; // 発進台を離れた後
    const still = fly(SAMPLE_BODY, []);
    const flap = fly(SAMPLE_BODY, times.map(click));
    const space = fly(SAMPLE_BODY, times.map((t): Act => [t, (i) => i.key(' ', true, false, t)]));
    expect(operationView(flap.log.at(1.7), false, 'flap').words).toEqual(['腕を振る']);
    expect(still.low).toBe(100);
    expect(flap.low).toBeLessThan(100);
    expect([flap.result, flap.low]).toEqual([space.result, space.low]);
  });
  test.each([['滑空機', SAMPLE_GLIDER], ['プロペラ機', SAMPLE_PROP], ['生身', SAMPLE_BODY]] as const)('AC-9-07 %s: カウント中のクリックは数えず、結果も変えない', (_, d) => {
    const still = fly(d, [], { countdown: 3 });
    const clicks = Array.from({ length: 30 }, (__, n) => click(-2950 + n * 100)); // 最後は、始まる 0.05 秒前
    clicks.push([30, (i) => i.mouseDown(-10)]); // 始まる直前に押し、始まった後に届く
    const busy = fly(d, clicks, { countdown: 3 });
    expect(busy.result).toEqual(still.result);
    expect(busy.log.at(1e4).tapCount).toBe(0);
  });
  test('AC-9-05 カウント中に合わせると、発進した時点のカーソルの位置から効く。合わせなければ効かない', () => {
    const ready = fly(SAMPLE_GLIDER, [go(-2000, 300, 0), go(-1500, 0, 0), go(-700, 0, -200)], { countdown: 3 });
    expect(at(ready.log, 0)).toEqual([1, 0, 0]);
    const late = fly(SAMPLE_GLIDER, [go(-2000, 300, 0), go(-700, 0, -200), go(2000, -200, 0)], { countdown: 3 });
    for (const t of [0, 1000, 3000, 9000]) expect(at(late.log, t)).toEqual([0, 0, 0]);
    expect(late.result).toEqual(fly(SAMPLE_GLIDER, [], { countdown: 3 }).result);
  });
  test.each([[false, 60], [true, 60], [false, 20], [true, 144]] as const)('AC-9-14 反転 %s、毎秒 %i 回の描画: マウスの操縦とクリックの時刻が 0.1 秒以内で、スワイプとタップと同じ形で出る', (invert, fps) => {
    // 2 秒ごとに向きを変え、その間にクリックする
    const ways = [[0, -200], [200, 0], [0, 200], [-200, 0], [200, -200]] as const;
    const acts: Act[] = [go(500, 0, 0)];
    const fingers: Act[] = [];
    ways.forEach(([dx, dy], n) => {
      const t = 1000 + n * 2000;
      acts.push(go(t, dx, dy), go(t + 1000, 0, 0), click(t + 500));
      fingers.push([t, (i) => i.down(1, 600, 300, t)], [t, (i) => i.move(1, 600 + (dx / 200) * 90, 300 + (dy / 200) * 90, t)], [t + 1000, (i) => i.up(1, t + 1000)],
        [t + 500, (i) => i.down(2, 100, 300, t + 500)], [t + 550, (i) => i.up(2, t + 550)]);
    });
    const o = { invert, frame: 1000 / fps };
    const mouse = fly(SAMPLE_PROP, acts, o);
    const touch = fly(SAMPLE_PROP, fingers, o);
    expect(mouse.invertPitch).toBe(invert);
    ways.forEach(([dx, dy], n) => {
      const t = 1000 + n * 2000;
      const pitch = (-Math.sign(dy) * (invert ? -1 : 1)) + 0;
      expect(at(mouse.log, t - 100)).toEqual([0, 0, n]);
      expect(at(mouse.log, t + 100)).toEqual([pitch, Math.sign(dx), n]);
      expect(at(mouse.log, t + 400)).toEqual([pitch, Math.sign(dx), n]);
      expect(at(mouse.log, t + 600)).toEqual([pitch, Math.sign(dx), n + 1]);
      expect(at(mouse.log, t + 1100)).toEqual([0, 0, n + 1]);
      // 言葉は機首の実際の向き、指は実際に動かした向き
      const view = operationView(mouse.log.at((t + 600) / 1000), invert, 'pedal');
      expect(view.words).toEqual([pitch > 0 ? '機首上げ' : pitch < 0 ? '機首下げ' : '', dx > 0 ? '右へ' : dx < 0 ? '左へ' : '', '漕ぐ'].filter((x) => x));
      expect(view.finger).toEqual({ x: Math.sign(dx), y: -Math.sign(dy) + 0 });
      const other = operationView(touch.log.at((t + 600) / 1000), invert, 'pedal');
      expect([other.words, other.finger, other.tapping]).toEqual([view.words, view.finger, view.tapping]);
    });
  });
});

/** 指とキーの乱数の操作を与え、読んだ操作の列を 1 つの数にまとめる */
const digest = (seed: number): [hash: string, taps: number] => {
  let r = seed;
  const rnd = (n: number): number => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return Math.floor((r / 2 ** 32) * n); };
  const input = new FlightInput();
  input.invertPitch = seed % 2 === 1;
  input.setView(1280, 720, 0);
  const names = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '];
  const held = new Set<string>();
  const on = new Map<number, [number, number]>();
  let hash = 2166136261;
  const mix = (v: number): void => { hash = Math.imul(hash ^ (Math.round(v * 1e6) | 0), 16777619) >>> 0; };
  let taps = 0;
  for (let k = 0; k < 6000; k++) {
    const t = k * 8;
    if (k === 900) input.start(t);
    if (rnd(12) === 0) {
      const f = rnd(3);
      const p = on.get(f);
      if (!p) { const q: [number, number] = [rnd(1280), rnd(720)]; on.set(f, q); input.down(f, q[0], q[1], t); } else if (rnd(8) === 0) { on.delete(f); input.cancel(f, t); } else if (rnd(2) === 0) { on.delete(f); input.up(f, t); } else { p[0] += rnd(121) - 60; p[1] += rnd(121) - 60; input.move(f, p[0], p[1], t); }
    }
    if (rnd(25) === 0) {
      const n = names[rnd(5)]!;
      const down = !held.has(n);
      if (down) held.add(n); else held.delete(n);
      input.key(n, down, false, t);
      if (down) input.key(n, true, true, t); // 押し続けの通知
    }
    if (k === 4000) { input.reset(); held.clear(); on.clear(); }
    const s = input.sample(t, STEP);
    taps += s.taps;
    for (const v of [s.pitch, s.turn, s.taps, Number(input.touching), ...input.tapDelays]) mix(v);
  }
  return [hash.toString(16), taps];
};
// マウス操作を加える前のコード（b612fee）で得た値
const OLD = [
  ['f62e1b60', 124], ['99151480', 106], ['9ce9fa8c', 110], ['e18022b3', 114], ['2c733409', 104], ['6a4e636a', 117], ['9c3eb832', 104], ['7990dce7', 119],
];
test('AC-9-13 指とキーボードだけの操作の列は、マウス操作を加える前と同じ操縦の量、漕ぎの時刻と回数になる', () => {
  expect([1, 2, 3, 4, 5, 6, 7, 8].map(digest)).toEqual(OLD);
});
