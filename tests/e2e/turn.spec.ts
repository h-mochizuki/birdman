// 段階 7: 折り返しの表示と、500 m を超える記録。
import type { Page } from '@playwright/test';
import { turnPilot } from '../unit/autopilot';
import { advance, expect, id, land, launch, numberIn, open, state, test } from './helpers';

const gate = (page: Page) => page.evaluate(() => window.__birdman!.turnGate());
const begin = async (page: Page, craft: string) => { await id(page, `craft-sample-${craft}`).click(); await id(page, 'to-launch').click(); await launch(page, 'push'); };

test('AC-7-01 目印と両端の柱が飛行中に見え、設定値を変えると、描く位置と判定の両方が変わる', async ({ page }) => {
  await open(page);
  const positions = async () => {
    // 描いた後の位置を読む
    await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
    return Object.fromEntries((await gate(page)).map((g) => [g.name, g]));
  };
  await begin(page, 'glider');
  await advance(page, 3);
  const base = await positions();
  expect([base.center, base.left, base.right].map((g) => [g!.position.x, g!.position.z])).toEqual([[0, -500], [-50, -500], [50, -500]]);
  for (const g of Object.values(base)) expect(g.visible, g.name).toBe(true);
  expect(base.left!.x).toBeLessThan(base.center!.x);
  expect(base.right!.x).toBeGreaterThan(base.center!.x);
  await id(page, 'abort').click();

  for (const [rules, x, z, passed] of [[{ turnDistance: 120 }, 50, -120, true], [{ turnDistance: 120, turnHalfWidth: 0 }, 0, -120, true], [{ turnHalfWidth: 20 }, 20, -500, false]] as const) {
    await page.evaluate((r) => window.__birdman!.setOptions({ wind: { x: 0, y: 0, z: 0 }, tuning: { rules: r } }), rules);
    await begin(page, 'glider');
    await advance(page, 3);
    const now = await positions();
    expect([now.center!.position.z, now.left!.position.x + 0, now.right!.position.x]).toEqual([z, x === 0 ? 0 : -x, x]);
    await land(page);
    expect((await page.evaluate(() => window.__birdman!.result()!)).turned).toBe(passed);
    await id(page, 'to-home').click();
  }
});

test('AC-7-03 AC-7-04 画面の操作だけで折り返しを通過し、飛行中、結果、自己記録、リプレイに、500 m を超える同じ距離が出る', async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  await begin(page, 'prop');
  const pilot = turnPilot(1);
  const [cx, cy] = [640, 400];
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  let shown = 0;
  let passed = false;
  let s = await state(page);
  for (let i = 0; i < 2000; i++) {
    const c = pilot(s);
    // 90 px で最大になるスワイプで、小さな操作も伝える
    await page.mouse.move(cx + c.turn * 90 + 13 * Number(i === 0), cy - c.pitch * 90);
    if (i % 3 === 0) await page.keyboard.press('Space');
    await advance(page, 0.2222);
    if ((await page.evaluate(() => window.__birdman!.screen())) !== 'flight') break;
    s = await state(page);
    shown = await numberIn(page, 'hud-distance');
    expect(shown).toBeCloseTo(s.distance, 1);
    if (s.turned && !passed) { passed = true; await expect(id(page, 'hud-turn')).toHaveText('折り返し通過'); }
    // 1000 m で頭打ちになるため、途中で降りて、上限ではない値を比べる
    if (s.distance > 620) break;
  }
  await page.mouse.up();
  expect(passed).toBe(true);
  const d = await land(page);
  expect(d).toBeGreaterThan(600);
  expect(d).toBeLessThan(1000);
  expect(d).toBeGreaterThanOrEqual(shown);
  const text = `${d.toFixed(1)} m`;
  await expect(id(page, 'result-distance')).toHaveText(text);
  await expect(id(page, 'result-best')).toHaveText(text);
  await expect(id(page, 'result-turn')).toContainText('通過');
  await id(page, 'to-replay').click();
  await page.evaluate(() => window.__birdman!.setTimeScale(0));
  await id(page, 'seek').fill(await id(page, 'seek').getAttribute('max') as string);
  await expect(id(page, 'hud-distance')).toHaveText(text);
  await id(page, 'to-back').click();
  await id(page, 'to-home').click();
  await expect(id(page, 'best')).toHaveText(text);
  await open(page);
  await expect(id(page, 'best')).toHaveText(text);
});

test('AC-7-06 範囲の外で越えると、範囲外の知らせが出て、距離は折り返しまでで止まる', async ({ page }) => {
  await open(page);
  // 近くの狭い折り返しを、横風で流されて越える
  await page.evaluate(() => window.__birdman!.setOptions({ wind: { x: 3, y: 0, z: 0 }, tuning: { rules: { turnDistance: 100, turnHalfWidth: 2 } } }));
  await begin(page, 'glider');
  for (let i = 0; i < 200 && (await state(page)).lastCrossing === null; i++) await advance(page, 0.1);
  await expect(id(page, 'hud-turn')).toContainText('範囲外（右に');
  await expect(id(page, 'hud-distance')).toHaveText('100.0 m');
  await advance(page, 1);
  await expect(id(page, 'hud-distance')).toHaveText('100.0 m');
  await land(page);
  await expect(id(page, 'result-turn')).toContainText('範囲外');
});
