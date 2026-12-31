// 段階 7: 折り返しの表示と、500 m を超える記録。
import type { Page } from '@playwright/test';
import { turnPilot } from '../unit/autopilot';
import { advance, angles, expect, id, land, launch, numberIn, open, state, test } from './helpers';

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

// 不具合 B-12
test('折り返しを通過する前は、戻る向きの案内と矢印を出さない', async ({ page }) => {
  await open(page);
  for (const craft of ['glider', 'prop']) {
    await begin(page, craft);
    await advance(page, 8);
    expect((await state(page)).turned).toBe(false);
    await expect(id(page, 'hud-home')).toBeHidden();
    await id(page, 'abort').click();
  }
});

test('折り返した後の案内は、発進地点の向きと合い、AC-4-15 の計器の値を出さない', async ({ page }) => {
  await open(page);
  const guide = id(page, 'hud-home');
  const names = ['前', '右前', '右', '右後ろ', '後ろ', '左後ろ', '左', '左前'];
  test.setTimeout(240_000);
  for (const side of [1, -1] as const) {
    // 近くの折り返しを通り、左右それぞれの旋回で発進地点へ戻る
    await page.evaluate(() => window.__birdman!.setOptions({ wind: { x: 0, y: 0, z: 0 }, tuning: { rules: { turnDistance: 120 } } }));
    await begin(page, 'prop');
    const pilot = turnPilot(side);
    await page.mouse.move(640, 400);
    await page.mouse.down();
    const seen = new Set<string>();
    for (let i = 0; i < 400 && seen.size < 4; i++) {
      const c = pilot(await state(page));
      await page.mouse.move(640 + c.turn * 90 + 13 * Number(i === 0), 400 - c.pitch * 90);
      if (i % 3 === 0) await page.keyboard.press('Space');
      await advance(page, 0.2222);
      if ((await page.evaluate(() => window.__birdman!.screen())) !== 'flight') break;
      if (!(await state(page)).turned) continue;
      const s = await state(page);
      const { heading } = await angles(page);
      // 発進地点（原点）の方位と機首の方位の差。機首から右回りの角度
      const home = (Math.atan2(-s.position.x, s.position.z) * 180) / Math.PI;
      const right = (((home - heading) % 360) + 360) % 360;
      const text = (await guide.innerText()).replace(/\s+/g, '');
      const name = text.split('発進地点は')[1]!;
      const gap = Math.abs(((names.indexOf(name) * 45 - right + 540) % 360) - 180);
      expect(gap, `${name} と、実際の ${right.toFixed(1)} 度`).toBeLessThanOrEqual(22.6);
      seen.add(name);
      const arrow = await guide.locator('i').evaluate((e) => { const m = new DOMMatrix(getComputedStyle(e).transform); return ((Math.atan2(m.b, m.a) * 180) / Math.PI + 360) % 360; });
      expect(Math.abs(((arrow - names.indexOf(name) * 45 + 540) % 360) - 180)).toBeLessThan(1);
      // 向き以外の値は出さない
      expect(text).not.toMatch(/\d|高度|速度|姿勢|度/);
    }
    await page.mouse.up();
    // 右へ回れば、発進地点は後ろから右を通って右前へ移る（自動操縦は発進地点ではなくコースに沿って戻るため、真正面とは限らない）
    expect([...seen], `旋回 ${side}`).toEqual(expect.arrayContaining(side === 1 ? ['後ろ', '右後ろ', '右', '右前'] : ['後ろ', '左後ろ', '左', '左前']));
    expect(seen.has(side === 1 ? '左' : '右')).toBe(false);
    await land(page);
    await id(page, 'to-home').click();
  }
});
