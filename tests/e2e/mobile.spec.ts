// スマホ相当の画面とタッチ操作。
import { Touch, advance, angles, expect, id, land, open, press, state, takeOff, test } from './helpers';
import type { Page } from '@playwright/test';
import { SAMPLE_PROP } from '../../src/core/design/samples';

test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: { width: 375, height: 667 } });

/** 見えているボタンが画面の内側にあり、中心が他の要素に隠れていないか */
const problems = (page: Page) => page.evaluate(() => {
  const bad: string[] = [];
  for (const e of document.querySelectorAll<HTMLElement>('#ui button, #ui input, #ui select')) {
    e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect();
    const name = e.dataset.testid ?? e.textContent ?? '';
    if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) bad.push(`${name} がはみ出す`);
    if (Math.min(r.width, r.height) < 24) bad.push(`${name} が小さい`);
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !(e === hit || e.contains(hit) || hit.contains(e))) bad.push(`${name} が隠れる`);
  }
  if (document.documentElement.scrollWidth > innerWidth) bad.push('横にはみ出す');
  return bad;
});
const scrolled = (page: Page) => page.evaluate(() =>
  [scrollX, scrollY, document.body.scrollTop, visualViewport!.offsetTop, visualViewport!.offsetLeft, visualViewport!.scale]);

for (const [name, size] of [['縦 375×667', { width: 375, height: 667 }], ['横 667×375', { width: 667, height: 375 }]] as const) {
  test(`AC-1-14 ${name}: タッチだけで通しで遊べ、ボタンがはみ出さず、スワイプでページが動かない`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page);
    const touch = await Touch.on(page);
    expect(await problems(page)).toEqual([]);
    await press(page, touch, 'to-settings');
    await expect(id(page, 'invert-pitch')).toBeVisible();
    expect(await problems(page)).toEqual([]);
    await press(page, touch, 'to-home');
    await press(page, touch, 'to-launch');
    await expect(id(page, 'launch')).toBeVisible();
    expect(await problems(page)).toEqual([]);
    await id(page, 'method-catapult').scrollIntoViewIfNeeded();
    await press(page, touch, 'method-catapult');
    await expect(id(page, 'method-catapult')).toHaveAttribute('aria-pressed', 'true');
    await page.evaluate(() => window.__birdman!.setTimeScale(0));
    await press(page, touch, 'launch');
    await expect(id(page, 'flight-view')).toBeVisible();
    expect(await problems(page)).toEqual([]);
    const before = await scrolled(page);
    const [cx, cy] = [size.width / 2, size.height / 2];
    for (const [dx, dy] of [[0, -150], [0, 150], [150, 0], [-150, 0]] as const) {
      await touch.drag(cx, cy, dx, dy);
      await touch.end();
    }
    await touch.drag(4, cy, 200, 0); // 端からのスワイプ
    await touch.end();
    expect(await scrolled(page)).toEqual(before);
    await expect(id(page, 'flight-view')).toBeVisible();
    await land(page);
    expect(await problems(page)).toEqual([]);
    await press(page, touch, 'retry');
    await expect(id(page, 'launch')).toBeVisible();
  });
}

test('AC-1-06 AC-2-05 上下と左右のスワイプで、その向きへ動く', async ({ page }) => {
  await open(page);
  const touch = await Touch.on(page);
  const swipe = async (dx: number, dy: number) => {
    await takeOff(page, 'glider', 'push');
    await advance(page, 2);
    if (dx || dy) await touch.drag(180, 330, dx, dy);
    await advance(page, 2);
    const a = await angles(page);
    if (dx || dy) await touch.end();
    await advance(page, 0.6);
    expect(Object.values((await angles(page)).deg).every((d) => Math.abs(d) < 1e-9)).toBe(true); // 離すと舵が戻る
    await id(page, 'abort').click();
    return a;
  };
  const none = await swipe(0, 0);
  expect((await swipe(0, -90)).pitch).toBeGreaterThan(none.pitch + 2);
  expect((await swipe(0, 90)).pitch).toBeLessThan(none.pitch - 2);
  expect((await swipe(90, 0)).heading).toBeGreaterThan(2);
  expect((await swipe(-90, 0)).heading).toBeLessThan(-2);
});

test('AC-3-02 1 本の指でスワイプを続けながら、別の指のタップで漕げる', async ({ page }) => {
  await open(page);
  await takeOff(page, 'prop', 'push');
  await advance(page, 2);
  const touch = await Touch.on(page);
  const hold = { x: 190, y: 300, id: 0 };
  await touch.drag(100, 300, 90, 0);
  for (let i = 0; i < 6; i++) {
    const second = { x: 300, y: 500, id: 1 };
    await touch.start(hold, second);
    await touch.end(second);
    await advance(page, 0.6);
  }
  const both = await state(page);
  expect(both.thrust).toBeGreaterThan(10);
  expect(Math.abs((await angles(page)).deg.rudder!)).toBeGreaterThan(10);
  expect((await angles(page)).heading).toBeGreaterThan(2);
  await touch.end();
});

test('AC-3-02 1 本の指のタップだけでも漕げる', async ({ page }) => {
  await open(page);
  await takeOff(page, 'prop', 'push');
  await advance(page, 2);
  const touch = await Touch.on(page);
  for (let i = 0; i < 5; i++) {
    await touch.tap(200, 400);
    await advance(page, 0.6);
  }
  expect((await state(page)).thrust).toBeGreaterThan(10);
});

test('AC-1-14 飛行中に画面を回転しても、続けて遊べる', async ({ page }) => {
  await open(page);
  await takeOff(page, 'glider', 'push');
  await advance(page, 3);
  for (const size of [{ width: 667, height: 375 }, { width: 375, height: 667 }]) {
    await page.setViewportSize(size);
    await expect.poll(() => page.evaluate(() => window.__birdman!.camera().aspect)).toBeCloseTo(size.width / size.height, 2);
    expect(await problems(page)).toEqual([]);
    await advance(page, 1);
  }
  const touch = await Touch.on(page);
  await touch.drag(180, 330, 0, -90);
  await advance(page, 0.5);
  expect(Math.abs((await angles(page)).deg.elevator!)).toBeGreaterThan(5);
  await touch.end();
  await land(page);
});

for (const [name, size] of [['縦', { width: 375, height: 667 }], ['横', { width: 667, height: 375 }]] as const) {
  test(`${name}: 飛び始めの説明が、読める計器、距離、体力、中断に重ならず、画面に収まる`, async ({ page }) => {
    await page.setViewportSize(size);
    for (const craft of ['glider', 'prop', 'arm', 'body']) {
      await open(page); // 同じ文の説明は、開いている間に 1 回だけ出る
      await takeOff(page, craft, 'push');
      await advance(page, 0.5);
      const help = page.locator('.help');
      await expect(help).toBeVisible();
      await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
      const box = (await help.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height);
      for (const other of [page.locator('.hud.left'), page.locator('.hud.right'), id(page, 'abort')]) {
        const o = (await other.boundingBox())!;
        const apart = o.x + o.width <= box.x || box.x + box.width <= o.x || o.y + o.height <= box.y || box.y + box.height <= o.y;
        expect(apart, `${craft} ${JSON.stringify([box, o])}`).toBe(true);
      }
      const readable = await page.evaluate(() => window.__birdman!.readableInstruments().map((r) => r.partId));
      expect(readable).toHaveLength(craft === 'prop' ? 2 : 0);
      for (const p of SAMPLE_PROP.parts.filter((x) => readable.includes(x.id))) {
        const at = await page.evaluate((v) => window.__birdman!.project(v), p.position);
        const [x, y] = [((at.x + 1) / 2) * size.width, ((1 - at.y) / 2) * size.height];
        expect(x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height, `${p.name}`).toBe(false);
      }
    }
  });
}
