// 段階 9: マウスの移動での操縦、クリックでの漕ぎ、目印、操作の説明。
import type { Locator, Page } from '@playwright/test';
import { DIAL_DIAMETER } from '../../src/core/instruments';
import { SAMPLE_PROP } from '../../src/core/design/samples';
import { turnPilot } from '../unit/autopilot';
import { Touch, advance, angles, expect, id, land, open, press, state, steerMouse, takeOff, test } from './helpers';

const SIZES = [['縦 375×667', 375, 667], ['横 667×375', 667, 375], ['PC 1280×720', 1280, 720]] as const;
const [CX, CY] = [640, 360];
const guide = (page: Page) => id(page, 'mouse-guide');
const phase = (page: Page) => guide(page).getAttribute('data-phase');
const operation = (page: Page) => page.evaluate(() => window.__birdman!.operation());
const screen = (page: Page) => page.evaluate(() => window.__birdman!.screen());
/** 描画を 2 回待つ。目印は描画のたびに変わる */
const settle = (page: Page) => page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
/** 中央からのずれへカーソルを動かす */
const move = async (page: Page, dx: number, dy: number) => { await page.mouse.move(CX + dx, CY + dy); await settle(page); };
const align = (page: Page) => move(page, 0, 0);
/** 舵の角度。操作が 0 なら 0 */
const rudders = async (page: Page) => { await advance(page, 0.5); const { deg } = await angles(page); return [deg.elevator! + 0, deg.rudder! + 0] as const; };
const toggleInvert = async (page: Page) => {
  await id(page, 'to-settings').click();
  await id(page, 'invert-pitch').click();
  await id(page, 'to-home').click();
};
/** 再生を止めて時刻を動かし、操縦の表示を読む */
const shownAt = async (page: Page, t: number) => {
  if ((await id(page, 'play').textContent()) === '停止') await id(page, 'play').click();
  await id(page, 'seek').fill(String(t));
  return (await operation(page))!;
};
/** ボタンの中心へカーソルを動かして、1 回だけ押す */
const clickOn = async (page: Page, target: Locator) => {
  await target.scrollIntoViewIfNeeded();
  const b = (await target.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
  await page.mouse.down();
  await page.mouse.up();
};

test('AC-9-01 AC-9-05 AC-9-07 マウスだけで、実時間のカウントから滑空機とプロペラ機を飛ばし、着水、結果、再挑戦まで続けられる', async ({ page }) => {
  test.setTimeout(240_000);
  await open(page, './?test=1');
  for (const craft of ['glider', 'prop'] as const) {
    await clickOn(page, id(page, `craft-sample-${craft}`));
    await clickOn(page, id(page, 'to-launch'));
    for (let round = 0; round < 2; round++) {
      await clickOn(page, id(page, 'method-push'));
      await clickOn(page, id(page, 'launch'));
      await expect(id(page, 'countdown')).toBeVisible();
      // カウントの間に合わせ、クリックもしてみる
      await align(page);
      await page.mouse.down();
      await page.mouse.up();
      await move(page, 0, -60);
      expect(await phase(page)).toBe('active');
      expect((await state(page)).time).toBe(0);
      await expect(id(page, 'countdown')).toBeHidden({ timeout: 20_000 });
      await page.evaluate(() => window.__birdman!.setTimeScale(0));
      await advance(page, 0.3);
      expect(Math.abs((await angles(page)).deg.elevator!)).toBeGreaterThan(1);
      const pilot = turnPilot(1);
      for (let i = 0; i < 90 && (await screen(page)) === 'flight'; i++) {
        await steerMouse(page, pilot(await state(page)));
        if (craft === 'prop' && i % 3 === 0) { await page.mouse.down(); await page.mouse.up(); }
        await advance(page, 0.2222);
      }
      if (craft === 'prop') expect((await state(page)).thrust).toBeGreaterThan(10);
      const d = await land(page);
      expect(d).toBeGreaterThan(craft === 'prop' ? 280 : 150);
      await expect(id(page, 'result-distance')).toHaveText(`${d.toFixed(1)} m`);
      // リプレイの始まりから操縦が効き、カウント中のクリックはない
      await clickOn(page, id(page, 'to-replay'));
      const first = await shownAt(page, 0);
      expect([first.text, first.tapCount]).toEqual(['機首上げ', 0]);
      await clickOn(page, id(page, 'to-back'));
      await page.evaluate(() => window.__birdman!.setTimeScale(1));
      await clickOn(page, id(page, 'retry'));
      await expect(id(page, 'launch')).toBeVisible();
    }
    await clickOn(page, id(page, 'to-home'));
  }
});

test('AC-9-02 AC-9-04 AC-9-05 合わせるまで効かず、合わせた後はボタンなしで上下左右と斜めに効く。反転では上下だけが逆になる', async ({ page }) => {
  await open(page);
  const seen: (readonly [number, number])[][] = [];
  for (const invert of [false, true]) {
    if (invert) await toggleInvert(page);
    await takeOff(page, 'glider', 'push');
    await move(page, 200, 0);
    await move(page, 0, -200);
    await move(page, -200, 150);
    expect(await phase(page)).toBe('waiting');
    expect(await rudders(page)).toEqual([0, 0]);
    const at = [];
    for (const [dx, dy] of [[0, -200], [0, 200], [200, 0], [-200, 0], [120, -120]] as const) {
      await align(page);
      expect(await rudders(page)).toEqual([0, 0]);
      await move(page, dx, dy);
      const now = await rudders(page);
      await page.mouse.down(); // 押したままでも変わらない
      expect(await rudders(page)).toEqual(now);
      await page.mouse.up();
      expect(await rudders(page)).toEqual(now);
      at.push(now);
    }
    seen.push(at);
    await clickOn(page, id(page, 'abort'));
  }
  const [plain, inverted] = seen as [(readonly [number, number])[], (readonly [number, number])[]];
  const [up, down, right, left, both] = plain as [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]];
  expect(Math.abs(up[0])).toBeGreaterThan(3);
  expect(up[1]).toBe(0);
  expect(Math.sign(down[0])).toBe(-Math.sign(up[0]));
  expect(Math.abs(right[1])).toBeGreaterThan(3);
  expect(right[0]).toBe(0);
  expect(Math.sign(left[1])).toBe(-Math.sign(right[1]));
  expect([Math.sign(both[0]), Math.sign(both[1])]).toEqual([Math.sign(up[0]), Math.sign(right[1])]);
  inverted.forEach(([e, r], i) => {
    expect(e).toBeCloseTo(-plain[i]![0], 6);
    expect(r).toBeCloseTo(plain[i]![1], 6);
  });
});

test('AC-9-02 上で機首が上がり、下で下がり、右で右へ、左で左へ曲がる', async ({ page }) => {
  await open(page);
  const fly = async (dx: number, dy: number) => {
    await takeOff(page, 'glider', 'push');
    await align(page);
    await advance(page, 2);
    await move(page, dx, dy);
    await advance(page, 2);
    const a = await angles(page);
    await clickOn(page, id(page, 'abort'));
    return a;
  };
  const none = await fly(0, 0);
  expect((await fly(0, -200)).pitch).toBeGreaterThan(none.pitch + 2);
  expect((await fly(0, 200)).pitch).toBeLessThan(none.pitch - 2);
  expect((await fly(200, 0)).heading).toBeGreaterThan(2);
  expect((await fly(-200, 0)).heading).toBeLessThan(-2);
});

test('AC-9-06 AC-9-08 AC-9-14 クリックは押すたびに 1 回。押し続け、動かしながら、右と中のボタンは増えない。キーの優先中も漕げ、リプレイに出る', async ({ page }) => {
  await open(page);
  await takeOff(page, 'prop', 'push');
  await advance(page, 1);
  const click = async (button: 'left' | 'right' | 'middle' = 'left') => { await page.mouse.down({ button }); await page.mouse.up({ button }); };
  await move(page, 300, 100);
  await click(); // 合わせる前。1 秒
  await advance(page, 1);
  await align(page);
  await move(page, 200, 0);
  await page.mouse.down(); // 2 秒。離さずに動かす
  await advance(page, 1);
  await page.mouse.move(CX - 200, CY, { steps: 10 });
  await settle(page);
  await advance(page, 1);
  await page.mouse.up();
  await click('right');
  await click('middle');
  await advance(page, 1);
  await page.keyboard.down('ArrowUp'); // 5 秒
  await click();
  await advance(page, 1);
  await page.keyboard.up('ArrowUp');
  await advance(page, 1); // 7 秒
  await page.mouse.click(CX - 200, CY, { clickCount: 3 }); // 続けて 3 回
  await advance(page, 1);
  expect(await page.evaluate(() => getSelection()!.toString())).toBe('');
  await expect(guide(page)).toBeHidden();
  await land(page);
  await id(page, 'to-replay').click();
  for (const [t, taps, text] of [
    [0.9, 0, '操作なし'], [1.05, 1, '漕ぐ'], [1.95, 1, '操作なし'], [2.05, 2, '右へ・漕ぐ'], [2.95, 2, '右へ'], [3.05, 2, '左へ'], [4.9, 2, '左へ'],
    [5.3, 3, '機首上げ・漕ぐ'], [6.5, 3, '操作なし'], [7.05, 6, '漕ぐ'], [2.05, 2, '右へ・漕ぐ'],
  ] as const) {
    const op = await shownAt(page, t);
    expect.soft([op.tapCount, op.text], `${t} 秒`).toEqual([taps, text]);
  }
});

test('AC-9-06 画面のどこをクリックしても 1 回と数える。中断の上だけは数えない', async ({ page }) => {
  await open(page);
  await takeOff(page, 'prop', 'push');
  await align(page);
  // 距離、体力、説明、目印の上を含む
  const spots: (readonly [number, number])[] = [[CX, CY], [CX + 120, CY], [5, 715], [1275, 5]];
  for (const box of [page.locator('.hud.left'), page.locator('.hud.right'), page.locator('.help')]) {
    const b = (await box.boundingBox())!;
    spots.push([b.x + b.width / 2, b.y + b.height / 2]);
  }
  for (const [x, y] of spots) { await page.mouse.click(x, y); await advance(page, 0.1); }
  await land(page);
  await id(page, 'to-replay').click();
  expect((await shownAt(page, 5)).tapCount).toBe(spots.length);
});

test('AC-9-08 AC-9-09 矢印キーが優先し、画面の外では 0 になり、決まりのとおりに戻る', async ({ page }) => {
  await open(page);
  await takeOff(page, 'glider', 'push');
  await align(page);
  await move(page, 200, 0);
  const right = (await rudders(page))[1];
  expect(Math.abs(right)).toBeGreaterThan(3);
  await page.keyboard.press('Space');
  expect((await rudders(page))[1]).toBeCloseTo(right, 6);
  await page.keyboard.down('ArrowLeft');
  expect(Math.sign((await rudders(page))[1])).toBe(-Math.sign(right));
  await expect(guide(page)).toBeHidden();
  await page.keyboard.up('ArrowLeft');
  await move(page, 190, 10);
  expect(await rudders(page)).toEqual([0, 0]);
  await align(page);
  await move(page, 200, 0);
  expect((await rudders(page))[1]).toBeCloseTo(right, 6);
  // 合わせた後に外へ出る
  const leave = async () => { await page.evaluate(() => document.documentElement.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))); await settle(page); };
  await leave();
  expect(await phase(page)).toBe('outside');
  expect(await rudders(page)).toEqual([0, 0]);
  await move(page, -200, 0);
  expect((await rudders(page))[1]).toBeCloseTo(-right, 6);
  // ボタンを押したまま外へ出る
  await page.mouse.down();
  await page.mouse.move(-30, CY);
  await settle(page);
  expect(await rudders(page)).toEqual([0, 0]);
  await page.mouse.up();
  await move(page, 200, 0);
  expect((await rudders(page))[1]).toBeCloseTo(right, 6);
  // キーの優先中に外へ出る
  await page.keyboard.press('ArrowUp');
  await leave();
  await move(page, 200, 20);
  expect(await rudders(page)).toEqual([0, 0]);
});

test('AC-9-03 飛行中に画面の大きさを変えても、合わせ直せば新しい中央から効く。選択から外れた後も同じ', async ({ page }) => {
  await open(page);
  await takeOff(page, 'glider', 'push');
  await align(page);
  await move(page, 200, 0);
  const full = (await rudders(page))[1];
  for (const [, width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await settle(page);
    if (width !== 1280) expect(await rudders(page)).toEqual([0, 0]);
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.move(width / 2 + 200 * Number(width === 1280) + 113 * Number(width !== 1280), height / 2);
    expect((await rudders(page))[1]).toBeCloseTo(full, 6);
    const ring = (await id(page, 'mouse-ring').boundingBox())!;
    expect([ring.x + ring.width / 2, ring.y + ring.height / 2]).toEqual([width / 2, height / 2]);
  }
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await move(page, 190, 0);
  await move(page, 180, 0);
  expect(await rudders(page)).toEqual([0, 0]);
  await align(page);
  await move(page, 200, 0);
  expect((await rudders(page))[1]).toBeCloseTo(full, 6);
});

test('AC-9-14 反転の設定のマウスの飛行は、リプレイの言葉が機首の向き、指がカーソルの向きになる', async ({ page }) => {
  await open(page);
  await toggleInvert(page);
  await takeOff(page, 'prop', 'push');
  await align(page);
  await advance(page, 1);
  await move(page, 0, 200); // 反転では、下で機首上げ
  await page.mouse.down();
  await page.mouse.up();
  await advance(page, 1);
  await move(page, 300, -300);
  await advance(page, 1);
  await align(page);
  await land(page);
  await id(page, 'to-replay').click();
  for (const [t, text, finger] of [[0.9, '操作なし', null], [1.1, '機首上げ・漕ぐ', { x: 0, y: -1 }], [2.1, '機首下げ・右へ・漕ぐ', { x: 1, y: 1 }], [3.1, '操作なし', null]] as const) {
    const op = await shownAt(page, t);
    expect.soft(op.finger, `${t} 秒`).toEqual(finger);
    // 「漕ぐ」は、しばらく出続ける
    expect.soft(op.text.replace('・漕ぐ', ''), `${t} 秒`).toBe(text.replace('・漕ぐ', ''));
  }
  await expect(guide(page)).toHaveCount(0);
  await page.mouse.move(700, 300, { steps: 5 });
  await expect(guide(page)).toHaveCount(0);
});

test('AC-9-15 合わせる前も、操縦中も、カウント中も、「中断」は 1 回のクリックで効き、漕ぎに数えない', async ({ page }) => {
  // 操縦だけでも体力を使うため、漕いだかはペダルの回転で見る。1 回漕げば、1 秒後も回っている
  await open(page);
  await takeOff(page, 'prop', 'push');
  await page.mouse.click(300, 500);
  await advance(page, 1);
  expect((await state(page)).pedalRpm).toBeGreaterThan(0);
  for (const [path, aligned] of [['./?test=1&countdown=0', false], ['./?test=1&countdown=0', true], ['./?test=1', true]] as const) {
    await open(page, path);
    await takeOff(page, 'prop', 'push');
    if (aligned) { await align(page); await page.mouse.move(300, 200, { steps: 5 }); } else await page.mouse.move(300, 500, { steps: 3 });
    if (!path.endsWith('0')) await expect(id(page, 'countdown')).toBeVisible();
    const b = (await id(page, 'abort').boundingBox())!;
    await page.mouse.move(b.x + 30, b.y + 20, { steps: 5 });
    // 押しただけでは中断しないため、その間に漕いだかを見る
    await page.mouse.down();
    if (path.endsWith('0')) { await advance(page, 1); expect((await state(page)).pedalRpm).toBe(0); }
    await page.mouse.up();
    expect(await screen(page)).toBe('home');
  }
});

test('AC-9-16 AC-9-10 サンプル飛行中にカーソルを動かしてクリックしても、結果は変わらず、目印も出ない', async ({ page }) => {
  await open(page);
  const run = async (craft: string, act: boolean) => {
    await id(page, `craft-sample-${craft}`).click();
    await page.evaluate(() => window.__birdman!.setTimeScale(0));
    await id(page, 'to-sample').click();
    await expect(id(page, 'sample-label')).toBeVisible();
    for (let i = 0; i < 12; i++) {
      if (act) {
        await align(page);
        await move(page, i % 2 ? 250 : -250, -150);
        await page.mouse.down();
        await page.mouse.up();
      }
      await advance(page, 0.25);
    }
    await expect(guide(page)).toHaveCount(0);
    await advance(page, 1000);
    const r = await page.evaluate(() => window.__birdman!.result()!);
    await id(page, 'to-home').click();
    return r;
  };
  for (const craft of ['glider', 'body']) expect(await run(craft, true)).toEqual(await run(craft, false));
});

// ---- 目印と説明 ----

interface Rect { x: number; y: number; width: number; height: number }
const apart = (a: Rect, b: Rect): boolean => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
/** 計器の描かれる範囲 */
const dials = async (page: Page): Promise<[string, Rect][]> => {
  const { width, height } = page.viewportSize()!;
  const ids = await page.evaluate(() => window.__birdman!.readableInstruments().map((r) => r.partId));
  const out: [string, Rect][] = [];
  for (const p of SAMPLE_PROP.parts.filter((x) => ids.includes(x.id))) {
    const at = (dx: number, dy: number) => page.evaluate((v) => window.__birdman!.project(v), { x: p.position.x + dx, y: p.position.y + dy, z: p.position.z });
    const [c, e, t] = [await at(0, 0), await at(DIAL_DIAMETER / 2, 0), await at(0, DIAL_DIAMETER / 2)];
    const r = Math.max((Math.hypot(e.x - c.x, e.y - c.y) / 2) * width, (Math.hypot(t.x - c.x, t.y - c.y) / 2) * height);
    out.push([p.name, { x: ((c.x + 1) / 2) * width - r, y: ((1 - c.y) / 2) * height - r, width: 2 * r, height: 2 * r }]);
  }
  return out;
};

for (const [size, width, height] of SIZES) {
  test(`AC-9-10 AC-9-11 AC-9-12 ${size}: 目印と説明が、距離、体力、中断、計器、カウントと重ならず、はみ出さない`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const craft of ['glider', 'prop', 'arm', 'body'] as const) {
      await open(page, './?test=1');
      await page.evaluate(() => window.__birdman!.setTimeScale(0));
      await takeOff(page, craft, 'push');
      const box = async (l: Locator) => (await l.boundingBox())!;
      const inside = (b: Rect, name: string) => expect.soft(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, `${craft} ${name} ${JSON.stringify(b)}`).toBe(true);
      // 発進をマウスで押しただけでは出ず、動かすと促す
      await expect(guide(page)).toBeHidden();
      await page.mouse.move(width / 2 + 60, height / 2 + 70, { steps: 4 });
      await settle(page);
      await expect(id(page, 'countdown')).toBeVisible();
      await expect(id(page, 'mouse-prompt')).toHaveText('円に合わせる');
      await expect(id(page, 'mouse-prompt')).toBeVisible();
      const help = page.locator('.help');
      await expect(help).toContainText('マウス');
      if (craft !== 'glider') await expect(help).toContainText('クリック');
      await expect(help).not.toContainText(/スワイプ|タップ/);
      const fixed: [string, Rect][] = [['距離', await box(page.locator('.hud.left'))], ['体力', await box(page.locator('.hud.right'))], ['中断', await box(id(page, 'abort'))], ...await dials(page)];
      expect(fixed.length).toBe(craft === 'prop' ? 5 : 3);
      const over = async (waiting: boolean) => {
        const marks: [string, Rect][] = [['円', await box(id(page, 'mouse-ring'))], ['方向', await box(id(page, 'mouse-needle'))]];
        if (waiting) marks.push(['促し', await box(id(page, 'mouse-prompt'))], ['説明', await box(help)]);
        for (const [name, b] of marks) {
          inside(b, name);
          for (const [other, o] of fixed) expect.soft(apart(b, o), `${craft}: ${name}と${other} ${JSON.stringify([b, o])}`).toBe(true);
        }
        if (!waiting) return;
        const count = await box(id(page, 'countdown'));
        const [prompt, about] = [marks[2]![1], marks[3]![1]];
        expect.soft(apart(prompt, about), `${craft}: 促しと説明`).toBe(true);
        expect.soft(apart(count, about), `${craft}: カウントと説明`).toBe(true);
        const gap = Math.max(about.y - (count.y + count.height), count.y - (about.y + about.height));
        test.info().annotations.push({ type: '説明とカウントの間', description: `${craft} ${gap.toFixed(1)} px` });
      };
      await over(true);
      await page.mouse.move(width / 2, height / 2);
      await settle(page);
      await expect(id(page, 'mouse-prompt')).toBeHidden();
      await expect(id(page, 'mouse-ring')).toBeVisible();
      await expect(id(page, 'mouse-needle')).toBeHidden();
      // どの向きでも、線はカーソルの方向を指す
      const r = Math.min(width, height) * 0.35;
      for (const deg of [0, 45, 90, 135, 180, -135, -90, -45]) {
        const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
        await page.mouse.move(width / 2 + c * r, height / 2 + s * r);
        await settle(page);
        const b = await box(id(page, 'mouse-needle'));
        const [dx, dy] = [b.x + b.width / 2 - width / 2, b.y + b.height / 2 - height / 2];
        expect(Math.hypot(dx, dy)).toBeGreaterThan(16);
        expect(dx * c + dy * s, `${deg} 度`).toBeCloseTo(Math.hypot(dx, dy), 0);
        await over(false);
      }
    }
  });
}

test('AC-9-11 AC-4-15 目印は、高度、姿勢、速度が変わっても動かず、数字を出さない', async ({ page }) => {
  await open(page);
  await takeOff(page, 'glider', 'push');
  await align(page);
  await move(page, 150, -60);
  const look = () => guide(page).evaluate((e) => [e.outerHTML, ...[...e.children].map((c) => JSON.stringify(c.getBoundingClientRect()))]);
  const first = await look();
  const heights = new Set<number>();
  for (let i = 0; i < 12 && (await screen(page)) === 'flight'; i++) {
    await advance(page, 0.5);
    await settle(page);
    heights.add(Math.round((await state(page)).position.y * 10));
    expect(await look()).toEqual(first);
  }
  expect(heights.size).toBeGreaterThan(5);
  expect(await guide(page).innerText()).not.toMatch(/\d|高度|速度|姿勢/);
});

test('AC-9-10 AC-9-13 キーボードだけで飛ぶ間は、目印が出ない', async ({ page }) => {
  await open(page);
  await takeOff(page, 'glider', 'push');
  for (const key of ['ArrowUp', 'ArrowRight', 'Space']) {
    await page.keyboard.press(key, { delay: 50 });
    await advance(page, 0.5);
    await settle(page);
    await expect(guide(page)).toBeHidden();
  }
});

test.describe('タッチ', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 667 } });
  test('AC-9-10 AC-9-12 AC-9-13 タッチでは説明がスワイプとタップで、目印は出ず、1 回のタップは 1 回だけ数える', async ({ page }) => {
    await open(page);
    const touch = await Touch.on(page);
    await press(page, touch, 'craft-sample-prop');
    await press(page, touch, 'to-launch');
    await press(page, touch, 'method-push');
    await page.evaluate(() => window.__birdman!.setTimeScale(0));
    await press(page, touch, 'launch');
    await expect(id(page, 'flight-view')).toBeVisible();
    await expect(page.locator('.help')).toContainText('スワイプ');
    await expect(page.locator('.help')).toContainText('タップ');
    await expect(page.locator('.help')).not.toContainText(/マウス|クリック/);
    for (let i = 0; i < 6; i++) {
      await touch.tap(187 + i, 333); // 中央の円の中
      await settle(page);
      await advance(page, 0.6);
      await expect(guide(page)).toBeHidden();
    }
    await touch.drag(187, 333, 90, 0);
    await settle(page);
    await advance(page, 1);
    expect(Math.abs((await angles(page)).deg.rudder!)).toBeGreaterThan(3);
    await expect(guide(page)).toBeHidden();
    await touch.end();
    await land(page);
    await press(page, touch, 'to-replay');
    expect((await shownAt(page, 6)).tapCount).toBe(6);
  });
});

test('AC-9-10 AC-9-13 ペンは指と同じに扱い、目印を出さない', async ({ page }) => {
  await open(page);
  await takeOff(page, 'glider', 'push');
  const cdp = await page.context().newCDPSession(page);
  const pen = async (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number, y: number) => {
    await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen' });
    await settle(page);
  };
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: CX, y: CY, button: 'none', buttons: 0, pointerType: 'pen' });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: CX + 200, y: CY, button: 'none', buttons: 0, pointerType: 'pen' });
  await settle(page);
  expect(await rudders(page)).toEqual([0, 0]); // 触れずに動かしても効かない
  await pen('mousePressed', 300, 500);
  for (const d of [30, 60, 90]) await pen('mouseMoved', 300 + d, 500);
  expect(Math.abs((await rudders(page))[1])).toBeGreaterThan(3);
  await expect(guide(page)).toBeHidden();
  await pen('mouseReleased', 390, 500);
  expect(await rudders(page)).toEqual([0, 0]);
});
