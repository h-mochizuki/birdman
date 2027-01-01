// 段階 9（マウス操作）: 座標から操作への式、状態の移り変わり、クリック、カウント、記録。
import { describe, expect, test } from 'vitest';
import { FlightInput } from '../../src/app/input';
import { FlightSession } from '../../src/app/session';
import { SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import { OperationLog, operationView } from '../../src/core/operation';
import { MOUSE_DEAD, mouseFull, mouseSteer } from '../../src/core/swipe';

const STEP = 1 / 120;
const SIZES = [[375, 667], [667, 375], [1280, 720]] as const;
const [CX, CY] = [640, 360];
const NONE = { pitch: 0, turn: 0, taps: 0 };

/** 1280×720 の画面の入力。at は中央からのずれ（右と下が正）へカーソルを動かす */
const setup = (o: { invert?: boolean; align?: boolean } = {}) => {
  const input = new FlightInput();
  input.invertPitch = o.invert ?? false;
  input.setView(1280, 720, 0);
  let t = 0;
  const tick = (): number => (t += 10);
  const at = (dx: number, dy: number): void => input.mouseMove(CX + dx, CY + dy, tick());
  const read = () => input.sample(tick(), STEP);
  if (o.align !== false) at(0, 0);
  return { input, at, read, tick };
};

describe('座標から操作への式', () => {
  test.each(SIZES)('AC-9-03 %i×%i: 円の中は 0、縁から連続して増え、画面の中で最大に届いて変わらない', (w, h) => {
    const full = mouseFull(w, h);
    expect(full).toBeLessThan(Math.min(w, h) / 2);
    for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const amount = (d: number): number => {
        const s = mouseSteer(ux * d, uy * d, full);
        expect(ux === 0 ? s.x : s.y).toBe(0);
        return s.x * ux - s.y * uy + 0;
      };
      expect([0, 8, MOUSE_DEAD].map(amount)).toEqual([0, 0, 0]);
      expect(amount(MOUSE_DEAD + 1)).toBeGreaterThan(0);
      expect(amount(MOUSE_DEAD + 1)).toBeLessThanOrEqual(0.05);
      for (let d = MOUSE_DEAD; d < full; d++) expect(amount(d + 1)).toBeGreaterThan(amount(d));
      expect(amount(full - 1)).toBeLessThan(1);
      expect([full, full + 1, 5000].map(amount)).toEqual([1, 1, 1]);
    }
  });
  test('最大の距離は短い辺の 30% で、90〜200 px に収まる', () => {
    expect([...SIZES, [200, 900], [3000, 2000]].map(([w, h]) => mouseFull(w!, h!))).toEqual([112.5, 112.5, 200, 90, 200]);
  });
  test('AC-9-02 斜めでは両方が効き、十分に離せば両方とも最大になる', () => {
    const s = mouseSteer(60, -80, 200);
    expect(s.x).toBeCloseTo((0.6 * 84) / 184, 9);
    expect(s.y).toBeCloseTo((0.8 * 84) / 184, 9);
    expect(mouseSteer(300, -300, 200)).toEqual({ x: 1, y: 1 });
    expect(Math.hypot(mouseSteer(12, 12, 200).x, mouseSteer(12, 12, 200).y)).toBeLessThan(0.01);
  });
});

describe('マウスの操縦', () => {
  test('AC-9-02 ボタンを押さずに、上で機首上げ、右で右へ。止めている間は続き、円へ戻すと 0 になる', () => {
    const { at, read, input, tick } = setup();
    for (const [dx, dy, pitch, turn] of [[0, -200, 1, 0], [0, 200, -1, 0], [200, 0, 0, 1], [-200, 0, 0, -1], [0, -108, 0.5, 0]] as const) {
      at(dx, dy);
      expect(read()).toEqual({ pitch, turn, taps: 0 });
      for (let i = 0; i < 50; i++) expect(read()).toEqual({ pitch, turn, taps: 0 });
      input.mouseDown(tick());
      expect(read()).toEqual({ pitch, turn, taps: 1 });
      at(3, 3);
      expect(read()).toEqual(NONE);
    }
  });
  test('AC-9-04 反転では縦だけが逆になる。目印の方向は変わらない', () => {
    const { at, read, input } = setup({ invert: true });
    at(200, -200);
    expect(read()).toEqual({ pitch: -1, turn: 1, taps: 0 });
    expect(input.mouse).toMatchObject({ phase: 'active', x: 1, y: 1 });
    expect(input.mouse.angle).toBeCloseTo(-45, 9);
  });
  test('AC-9-10 横に大きく離れて量が頭打ちになっても、方向はカーソルの実際の方向を示す', () => {
    const { at, input } = setup();
    at(600, 200);
    expect(input.mouse.angle).toBeCloseTo((Math.atan2(200, 600) * 180) / Math.PI, 9);
  });
  test('カーソルの動きは、起きた時刻の刻みから効く', () => {
    const { input } = setup();
    input.mouseMove(CX + 200, CY, 100);
    expect(input.sample(99, STEP).turn).toBe(0);
    expect(input.sample(100, STEP).turn).toBe(1);
  });
});

describe('状態の移り変わり', () => {
  test('AC-9-05 合わせるまでは、どこへ動かしても 0。4 px 以上動くと waiting になり、円に入ると active になる', () => {
    const { input, at, read } = setup({ align: false });
    expect(input.mouse.phase).toBe('off');
    at(300, 200);
    at(302, 202);
    expect(input.mouse.phase).toBe('off');
    at(303, 203);
    expect(input.mouse.phase).toBe('waiting');
    at(-300, -200);
    expect(read()).toEqual(NONE);
    at(MOUSE_DEAD + 0.1, 0);
    expect([input.mouse.phase, read()]).toEqual(['waiting', NONE]);
    at(MOUSE_DEAD, 0);
    expect([input.mouse.phase, read()]).toEqual(['active', NONE]);
    at(200, 0);
    expect(read().turn).toBe(1);
  });
  test('円を飛び越えただけでは効かない。動いていないカーソルの通知では、使い始めたとみなさない', () => {
    const { input, at, read } = setup({ align: false });
    for (let i = 0; i < 5; i++) at(-200, 0);
    expect(input.mouse.phase).toBe('off');
    at(200, 0);
    expect([input.mouse.phase, read()]).toEqual(['waiting', NONE]);
  });
  test('大きさを知る前の移動は使わない', () => {
    const input = new FlightInput();
    input.mouseMove(0, 0, 1);
    input.mouseMove(50, 50, 2);
    expect(input.mouse).toEqual({ phase: 'off', x: 0, y: 0, angle: 0 });
  });
  test('AC-9-08 矢印キーが優先する。離しても合わせ直すまで効かず、押している間は円に入っても戻らない', () => {
    const { input, at, read, tick } = setup();
    at(200, 0);
    expect(read().turn).toBe(1);
    input.key('ArrowUp', true, false, tick());
    expect(input.mouse.phase).toBe('off');
    const first = read();
    expect(first.turn).toBe(0);
    expect(first.pitch).toBeCloseTo(STEP / 0.15, 9);
    at(0, 0);
    at(200, 0);
    for (let i = 0; i < 30; i++) read();
    expect(read()).toEqual({ pitch: 1, turn: 0, taps: 0 });
    input.mouseDown(tick());
    expect(read().taps).toBe(1);
    input.key('ArrowUp', false, false, tick());
    for (let i = 0; i < 30; i++) read();
    at(150, 0);
    expect(read()).toEqual(NONE);
    at(1, 0);
    at(200, 0);
    expect(read().turn).toBe(1);
  });
  test('AC-9-08 2 つ目の矢印キーを離しても、残りを押している間はマウスに戻らない。繰り返しの通知は新しく押したとみなさない', () => {
    const { input, at, tick } = setup();
    input.key('ArrowUp', true, false, tick());
    input.key('ArrowLeft', true, false, tick());
    input.key('ArrowLeft', false, false, tick());
    at(1, 1);
    expect(input.mouse.phase).toBe('off');
    at(100, 0);
    expect(input.mouse.phase).toBe('waiting');
    input.key('ArrowUp', true, true, tick());
    expect(input.mouse.phase).toBe('waiting');
  });
  test('AC-9-08 スペースキーとクリックでは、操縦が変わらない', () => {
    const { input, at, read, tick } = setup();
    at(200, 0);
    input.key(' ', true, false, tick());
    input.mouseDown(tick());
    expect([input.mouse.phase, read()]).toEqual(['active', { pitch: 0, turn: 1, taps: 2 }]);
  });
  test.each([['通知', false], ['範囲の外の位置', true]])('AC-9-09 画面の外へ出ると（%s）0 になり、合わせた後なら戻った位置から効く', (_, byMove) => {
    const { input, at, read, tick } = setup();
    const leave = (): void => { if (byMove) at(640, 0); else input.mouseLeave(tick()); };
    at(200, 0);
    leave();
    expect([input.mouse, read()]).toEqual([{ phase: 'outside', x: 0, y: 0, angle: 0 }, NONE]);
    at(200, 0); // 出る前と同じ位置に戻っても効く
    expect([input.mouse.phase, read().turn]).toEqual(['active', 1]);
    leave();
    input.key('ArrowDown', true, false, tick());
    expect([input.mouse.phase, read().pitch < 0]).toEqual(['off', true]);
  });
  test('AC-9-09 合わせる前とキーの優先中に外へ出た場合は、戻っても合わせるまで効かない', () => {
    const { input, at, read, tick } = setup({ align: false });
    at(300, 0);
    at(200, 0);
    input.mouseLeave(tick());
    at(150, 0);
    expect([input.mouse.phase, read()]).toEqual(['waiting', NONE]);
    at(0, 0);
    input.key('ArrowUp', true, false, tick());
    input.key('ArrowUp', false, false, tick());
    input.mouseLeave(tick());
    at(150, 0);
    for (let i = 0; i < 30; i++) read();
    expect(read()).toEqual(NONE);
  });
  test('指で操縦を始めると、マウスの操縦は止まる。指を離しても合わせ直すまで効かない', () => {
    const { input, at, read, tick } = setup();
    at(200, 0);
    input.down(5, 100, 100, tick());
    expect(input.mouse.phase).toBe('active');
    input.move(5, 100, 10, tick());
    expect([input.mouse.phase, read()]).toEqual(['off', { pitch: 1, turn: 0, taps: 0 }]);
    at(1, 0);
    expect(input.mouse.phase).toBe('off');
    input.up(5, tick());
    expect(read()).toEqual(NONE);
    at(0, 0);
    at(0, 200);
    expect(read().pitch).toBe(-1);
  });
  test('AC-9-03 画面の大きさが変わると 0 に戻り、新しい中央に合わせ直すと、新しい距離で最大になる', () => {
    for (const out of [false, true]) {
      const { input, at, read, tick } = setup();
      at(200, 0);
      if (out) input.mouseLeave(tick());
      input.setView(1280, 720, tick());
      expect(input.mouse.phase).toBe(out ? 'outside' : 'active');
      input.setView(667, 375, tick());
      expect([input.mouse, read()]).toEqual([{ phase: 'waiting', x: 0, y: 0, angle: 0 }, NONE]);
      input.mouseMove(333, 187, tick());
      input.mouseMove(333.5 + 112.5, 187.5, tick());
      expect(read().turn).toBe(1);
    }
    const { input, tick } = setup({ align: false });
    input.mouseMove(100, 100, tick());
    input.setView(667, 375, tick());
    input.mouseMove(200, 100, tick());
    expect(input.mouse.phase).toBe('off');
  });
  test('reset（非表示、選択から外れた）では off に戻り、押していたキーも忘れる', () => {
    const { input, at, read, tick } = setup();
    input.key('ArrowUp', true, false, tick());
    input.reset();
    at(0, 1);
    at(200, 0);
    expect(read().turn).toBe(1);
    input.reset();
    expect([input.mouse.phase, read()]).toEqual(['off', NONE]);
    at(150, 0);
    expect(read()).toEqual(NONE);
  });
});

describe('クリック', () => {
  test('AC-9-06 押した時刻の刻みで 1 回だけ数える。合わせる前も、指が触れていても数え、「中断」を妨げない', () => {
    const { input, at, read, tick } = setup({ align: false });
    input.mouseDown(100);
    expect(input.touching).toBe(false);
    expect(input.sample(99, STEP).taps).toBe(0);
    expect(input.sample(100, STEP).taps).toBe(1);
    expect(input.tapDelays).toEqual([0]);
    at(0, 0);
    for (let i = 0; i < 100; i++) { at(i, 0); expect(read().taps).toBe(0); }
    input.down(1, 10, 10, tick());
    input.mouseDown(tick());
    expect(read().taps).toBe(1);
  });
  test('AC-9-06 生身のみでは、クリックで腕を振る', () => {
    const fly = (click: boolean) => {
      const input = new FlightInput();
      const s = new FlightSession(SAMPLE_BODY, 'push', {}, input);
      s.advanceBy(2.2);
      if (click) input.mouseDown(1);
      s.advanceBy(0.1);
      return s.state.armAngle;
    };
    expect(fly(true)).not.toBe(fly(false));
  });
  const counted = (events: (i: FlightInput) => void, seconds = 20) => {
    const input = new FlightInput();
    input.setView(1280, 720, 0);
    const s = new FlightSession(SAMPLE_PROP, 'push', {}, input, { countdown: 3 });
    events(input);
    for (let i = 1; i <= seconds * 60; i++) s.advanceReal(1 / 60, (i * 1000) / 60, 1);
    return s;
  };
  test('AC-9-07 カウント中のクリックは、飛行の結果を変えない。開始の後のクリックは数える', () => {
    const none = counted(() => {});
    const busy = counted((i) => { for (let t = 100; t < 3000; t += 130) i.mouseDown(t); });
    expect(busy.state).toEqual(none.state);
    expect(counted((i) => i.mouseDown(3010)).state).not.toEqual(none.state);
  });
  test('AC-9-05 カウント中に合わせておけば、発進した時の位置から効く。合わせていなければ効かない', () => {
    const last = (...points: [number, number][]) => {
      let time = 500;
      const s = counted((i) => { for (const [x, y] of points) i.mouseMove(x, y, (time += 100)); }, 4);
      return s.state;
    };
    const right = last([900, 600], [CX, CY], [CX + 200, CY]);
    expect(Math.max(...right.controls.map((c) => Math.abs(c.deg)))).toBeGreaterThan(5);
    expect(last([900, 600], [CX + 200, CY])).toEqual(last());
  });
});

test.each([false, true])('AC-9-14 マウスの操縦とクリックが、操作した時刻と回数のままリプレイに残る（反転 %s）', (invert) => {
  const input = new FlightInput();
  input.invertPitch = invert;
  input.setView(1280, 720, 0);
  input.mouseMove(CX, CY, 1);
  const s = new FlightSession(SAMPLE_GLIDER, 'push', { wind: { x: 0, y: 0, z: 0 } }, input);
  const clicks = [500, 1100, 1733, 2400];
  const moves = [[700, 0, -108], [1500, 200, 0], [2200, 0, 0]] as const;
  const events = [
    ...clicks.map((t) => ({ t, run: () => input.mouseDown(t) })),
    ...moves.map(([t, dx, dy]) => ({ t, run: () => input.mouseMove(CX + dx, CY + dy, t) })),
  ].sort((a, b) => a.t - b.t);
  for (let i = 1; i <= 240; i++) {
    const wall = (i * 1000) / 60;
    while (events.length > 0 && events[0]!.t <= wall) events.shift()!.run();
    s.advanceReal(1 / 60, wall, 1);
  }
  s.advanceBy(900);
  const op = s.replay({ id: 'r', date: '' })!.operation!;
  const log = OperationLog.unpack(op.data, op.count)!;
  const view = (t: number) => operationView(log.at(t), op.invertPitch, 'none');
  const end = log.at(4);
  expect(end.tapCount).toBe(4);
  clicks.forEach((t, n) => {
    expect(log.at(t / 1000 - 0.02).tapCount).toBe(n);
    expect(log.at(t / 1000 + 0.02).tapCount).toBe(n + 1);
  });
  expect(log.at(0.68).pitch).toBe(0);
  expect(log.at(0.72).pitch).toBe(invert ? -0.5 : 0.5);
  expect(view(0.72).finger).toEqual({ x: 0, y: 0.5 });
  expect(view(0.72).words[0]).toBe(invert ? '機首下げ' : '機首上げ');
  expect(view(1.52).words[0]).toBe('右へ');
  expect(view(2.22).finger).toBeNull();
});
