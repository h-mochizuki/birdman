// 段階 5: リタイア、破損、着水のけがの表示と自己記録。
import { SAMPLE_BODY } from '../../src/core/design/samples';
import type { Design } from '../../src/core/design/types';
import { advance, bigArms, expect, id, land, launch, numberIn, open, state, test, weakWing, withDesigns } from './helpers';

test('AC-5-03 リタイアの画面に、部位、負荷、限界が出る。記録より遠くても自己記録は変わらず、再読み込みしても同じ', async ({ page }) => {
  // 低い記録がある状態から始める
  await page.addInitScript(() => {
    if (localStorage.getItem('birdman.records')) return;
    localStorage.setItem('birdman.records', JSON.stringify({ schema: 1, best: { distance: 0.5, designName: '前の機体', method: 'push', date: '2026-12-01T00:00:00.000Z' } }));
  });
  await withDesigns(page, [bigArms]);
  await open(page);
  await expect(id(page, 'best')).toHaveText('0.5 m');
  await id(page, 'craft-big-arms').click();
  await id(page, 'to-launch').click();
  await launch(page, 'push');
  await advance(page, 30);
  await expect(id(page, 'result-cause')).toBeVisible();
  const r = await page.evaluate(() => window.__birdman!.result()!);
  expect(r.outcome).toBe('retired');
  expect(r.distance).toBeGreaterThan(0.5);
  await expect(page.locator('.outcome')).toContainText('リタイア');
  const text = (await id(page, 'result-cause').textContent())!;
  expect(text).toMatch(/肩 \d+ N·m（限界 220 N·m）/);
  expect(Number(/肩 (\d+)/.exec(text)![1])).toBeGreaterThanOrEqual(220);
  expect(await numberIn(page, 'result-distance')).toBeCloseTo(r.distance, 1);
  await expect(id(page, 'result-best')).toHaveText('0.5 m');
  await id(page, 'to-home').click();
  await expect(id(page, 'best')).toHaveText('0.5 m');
  await page.reload();
  await expect(id(page, 'best')).toHaveText('0.5 m');
});

test('AC-5-04 翼が壊れても飛行が続き、壊れた所と着水時の距離が結果に出て、自己記録になる', async ({ page }) => {
  await withDesigns(page, [weakWing]);
  await open(page);
  await id(page, 'craft-weak').click();
  await id(page, 'to-launch').click();
  await launch(page, 'catapult');
  for (let i = 0; i < 100 && (await state(page)).broken.length === 0; i++) await advance(page, 0.05);
  expect((await state(page)).broken[0]!.partId).toBe('wing');
  await expect(page.locator('.notes')).toContainText('主翼');
  await expect(page.locator('.notes')).toContainText('壊れた');
  await expect(id(page, 'flight-view')).toBeVisible();
  const d = await land(page);
  await expect(id(page, 'result-broken')).toContainText('主翼');
  await expect(id(page, 'result-cause')).toHaveCount(0);
  expect(await numberIn(page, 'result-best')).toBeCloseTo(d, 1);
});

test('AC-5-13 着水の結果に、最も負荷の割合が大きい部位と負荷、けがの程度が出る。程度が違っても距離は同じ', async ({ page }) => {
  const names = { neck: '首', spine: '背骨', shoulderL: '左の肩', shoulderR: '右の肩', hipL: '左の股関節', hipR: '右の股関節' };
  const body: Design = { ...structuredClone(SAMPLE_BODY), id: 'me' };
  await withDesigns(page, [body]);
  await open(page);
  const distances = new Set<string>();
  for (const [spine, injury] of [[50_000, 'なし'], [4700, '軽い'], [2500, '重い']] as const) {
    await page.evaluate((s) => window.__birdman!.setOptions({ wind: { x: 0, y: 0, z: 0 }, tuning: { limits: { spine: s, neck: s / 10 } } }), spine);
    await id(page, 'craft-me').click();
    await id(page, 'to-launch').click();
    await launch(page, 'push');
    await land(page);
    const { worst } = (await page.evaluate(() => window.__birdman!.result()!)).impact!;
    await expect(id(page, 'result-injury')).toHaveText(injury);
    await expect(id(page, 'result-impact')).toHaveText(`${names[worst.part]} ${worst.value.toFixed(0)} ${worst.unit}（限界 ${worst.limit} ${worst.unit}）`);
    distances.add((await id(page, 'result-distance').textContent())!);
    await id(page, 'to-home').click();
  }
  expect(distances.size).toBe(1);
});

test('AC-5-15 リタイアを記録に含めるかは、設定画面に出さない', async ({ page }) => {
  await open(page);
  await id(page, 'to-settings').click();
  await expect(page.locator('#ui')).not.toContainText(/リタイア|記録/);
});
