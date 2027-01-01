// 乱暴な操作、非表示からの復帰、壊れた保存データ。
import { advance, angles, expect, id, land, open, savedDesigns, state, takeOff, test } from './helpers';

test('押し続けと連打をしても、着水まで進み、結果が出る', async ({ page }) => {
  await open(page);
  for (const craft of ['glider', 'prop', 'arm', 'body']) {
    await takeOff(page, craft, 'push');
    await page.keyboard.down('ArrowUp');
    await page.keyboard.down('ArrowRight');
    for (let i = 0; i < 30; i++) {
      for (let k = 0; k < 5; k++) await page.keyboard.press('Space');
      if ((await page.evaluate(() => window.__birdman!.screen())) !== 'flight') break;
      await advance(page, 0.2);
    }
    await page.keyboard.up('ArrowUp');
    await page.keyboard.up('ArrowRight');
    await land(page);
    await id(page, 'to-home').click();
  }
});

test('反対向きのキーを同時に押すと打ち消し合い、離すと残った向きになる', async ({ page }) => {
  await open(page);
  await takeOff(page, 'glider', 'push');
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.down('ArrowRight');
  await advance(page, 1);
  expect((await angles(page)).deg.rudder).toBeCloseTo(0, 9);
  await page.keyboard.up('ArrowLeft');
  await advance(page, 1);
  expect(Math.abs((await angles(page)).deg.rudder!)).toBeGreaterThan(10);
  await page.keyboard.up('ArrowRight');
});

test('画面が隠れると操作が切れ、戻った時に時間が飛ばない', async ({ page }) => {
  await open(page);
  await takeOff(page, 'glider', 'push');
  await advance(page, 2);
  await page.keyboard.down('ArrowUp');
  await advance(page, 1);
  expect(Math.abs((await angles(page)).deg.elevator!)).toBeGreaterThan(5);
  const before = (await state(page)).time;
  // 隠れている間は描画が止まる。描画の間が空いた状態を、処理を止めて作る
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.__birdman!.setTimeScale(1);
    const end = performance.now() + 3000;
    while (performance.now() < end) { /* 待つ */ }
    document.dispatchEvent(new Event('visibilitychange'));
    window.__birdman!.setTimeScale(0);
  });
  expect((await state(page)).time - before).toBeLessThan(1);
  await advance(page, 0.6);
  expect((await angles(page)).deg.elevator).toBeCloseTo(0, 9);
});

for (const raw of ['{', 'null', '[]', '{"schema":9}', '{"schema":1,"best":{"distance":1e999}}', '{"schema":1,"best":{"distance":-5,"designName":"","method":"push","date":""}}']) {
  test(`壊れた保存データ ${raw} でも始められ、新しい記録を保存できる`, async ({ page }) => {
    await page.addInitScript((v) => {
      if (sessionStorage.getItem('done')) return;
      sessionStorage.setItem('done', '1');
      localStorage.setItem('birdman.records', v);
    }, raw);
    await open(page);
    await expect(id(page, 'best')).toHaveText('まだなし');
    await expect(page.getByRole('alert')).toContainText('読めなかった');
    await page.getByRole('alert').getByRole('button').click();
    await takeOff(page, 'body', 'push');
    const d = await land(page);
    await page.reload();
    await expect(id(page, 'best')).toHaveText(`${d.toFixed(1)} m`);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
}

test('記録と設定の両方が壊れていても、同じ知らせは 1 回だけ出る', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('birdman.records', '{');
    localStorage.setItem('birdman.settings', '{');
  });
  await open(page);
  await expect(page.getByRole('alert')).toHaveCount(1);
});

test('壊れた設定の知らせは、次に開いたときには出ない', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('done')) return;
    sessionStorage.setItem('done', '1');
    localStorage.setItem('birdman.settings', '{');
  });
  await open(page);
  await expect(page.getByRole('alert')).toHaveCount(1);
  await open(page);
  await expect(id(page, 'to-settings')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('発進の連打、中断、再挑戦を繰り返しても、画面が 1 つだけ残る', async ({ page }) => {
  await open(page);
  for (let i = 0; i < 5; i++) {
    await id(page, 'to-launch').dblclick();
    if (await id(page, 'launch').isVisible()) await id(page, 'launch').click();
    await expect(id(page, 'flight-view')).toHaveCount(1);
    await advance(page, 0.5);
    await id(page, 'abort').click();
    await expect(page.locator('main')).toHaveCount(1);
    await expect(id(page, 'to-launch')).toBeVisible();
  }
});

test('2 つのタブで開いていても、片方で保存した機体と、高いほうの自己記録が消えない', async ({ page, context }) => {
  // 2 つの画面を CPU で描くため、ほかのテストと並ぶと 1 分近くかかる。単独では改善前も今も約 24 秒
  test.setTimeout(120_000);
  const other = await context.newPage();
  await open(page);
  await open(other);
  for (const [p, name] of [[page, 'タブ A の機体'], [other, 'タブ B の機体']] as const) {
    await p.bringToFront();
    await id(p, 'new-design').click();
    await id(p, 'tab-check').click();
    await id(p, 'field-name').fill(name);
    await id(p, 'save').click();
    await expect(id(p, 'editor-message')).toContainText('保存しました');
    await id(p, 'to-home').click();
  }
  await page.bringToFront();
  await takeOff(page, 'glider', 'push');
  const best = await land(page);
  await other.bringToFront();
  await takeOff(other, 'body', 'push');
  await land(other);
  await other.reload();
  await expect.soft(id(other, 'best')).toHaveText(`${best.toFixed(1)} m`);
  expect((await savedDesigns(other)).map((d) => d.name).sort()).toEqual(['タブ A の機体', 'タブ B の機体']);
});
