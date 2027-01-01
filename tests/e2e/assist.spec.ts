// 段階 11: 操縦の補助の設定、表示、自己記録、3 つの道具での操縦、リプレイ、サンプル飛行。
import type { Page } from '@playwright/test';
import before from '../unit/fixtures/before-improve.json' with { type: 'json' };
import { SAMPLE_PROP } from '../../src/core/design/samples';
import { Touch, advance, angles, expect, id, land, launch, layout, open, press, putOldReplays, state, steerMouse, stored, takeOff, test, withDesigns } from './helpers';

const SIZES = [['縦 375×667', 375, 667], ['横 667×375', 667, 375], ['PC 1280×720', 1280, 720]] as const;
/** 操縦の補助を示す文字。発進方法の説明の「補助者」は除く */
const NOTE = /補助(?!者)/;
const settle = (page: Page) => page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
const operation = (page: Page) => page.evaluate(() => window.__birdman!.operation());
const setAssist = async (page: Page, on: boolean) => {
  await id(page, 'to-settings').click();
  await id(page, 'assist-enabled').setChecked(on);
  await id(page, 'to-home').click();
};
/** 機体の左右の傾き（度）。右が正 */
const roll = async (page: Page): Promise<number> => {
  const { x, y, z, w } = (await state(page)).q;
  return (Math.atan2(-2 * (x * y + w * z), 1 - 2 * (x * x + z * z)) * 180) / Math.PI;
};
const seek = async (page: Page, t: number) => {
  if ((await id(page, 'play').textContent()) === '停止') await id(page, 'play').click();
  await id(page, 'seek').fill(String(t));
};

test('AC-11-01 AC-11-13 AC-11-14 初期値は「なし」。選ぶと再読み込みしても残り、発進と結果に出て、自己記録は別に残る', async ({ page }) => {
  await open(page);
  await id(page, 'to-settings').click();
  await expect(id(page, 'assist-enabled')).not.toBeChecked();
  await id(page, 'to-home').click();
  const shown: Record<string, string> = {};
  for (const [on, craft] of [[false, 'glider'], [true, 'arm']] as const) {
    await setAssist(page, on);
    await open(page);
    await id(page, 'to-settings').click();
    expect(await id(page, 'assist-enabled').isChecked()).toBe(on);
    await id(page, 'to-home').click();
    await expect(id(page, 'best')).toHaveText('まだなし');
    await id(page, `craft-sample-${craft}`).click();
    await id(page, 'to-launch').click();
    await expect(page.locator('#ui').getByText(NOTE)).toHaveCount(on ? 1 : 0);
    await launch(page, 'push');
    shown[String(on)] = `${(await land(page)).toFixed(1)} m`;
    await expect(id(page, 'result-best')).toHaveText(shown[String(on)]!);
    await expect(id(page, 'result-assist')).toHaveCount(on ? 1 : 0);
    if (on) await expect(id(page, 'result-assist')).toHaveText('あり');
    else await expect(page.locator('#ui')).not.toContainText(NOTE);
    await id(page, 'to-home').click();
  }
  // 補助ありの短い記録は、補助なしの長い記録と比べられない
  expect(shown['true']).not.toBe(shown['false']);
  for (const on of [false, true, false]) {
    await setAssist(page, on);
    await expect(id(page, 'best')).toHaveText(shown[String(on)]!);
    if (on) await expect(page.locator('.best')).toContainText('補助あり'); else await expect(page.locator('.best')).not.toContainText(NOTE);
  }
  await id(page, 'to-replays').click();
  const rows = id(page, 'replay-list').locator('button.card');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: '補助あり' })).toHaveCount(1);
});

test('AC-11-01 AC-11-13 AC-11-15 前の版のデータがある端末では「なし」で始まり、何も変わらず、古いリプレイも再生できる', async ({ page }) => {
  await page.addInitScript((storage) => {
    if (sessionStorage.getItem('old')) return;
    sessionStorage.setItem('old', '1');
    for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
  }, before.storage as Record<string, string>);
  await open(page);
  await putOldReplays(page, 1);
  const was = await stored(page);
  const record = `${(JSON.parse(before.storage['birdman.records']) as { best: { distance: number } }).best.distance.toFixed(1)} m`;
  await expect(id(page, 'best')).toHaveText(record);
  await id(page, 'to-settings').click();
  await expect(id(page, 'assist-enabled')).not.toBeChecked();
  await id(page, 'to-home').click();
  expect(await stored(page)).toEqual(was);
  await setAssist(page, true);
  await expect(id(page, 'best')).toHaveText('まだなし');
  await expect(id(page, 'draft')).toContainText('編集中の滑空機');
  await id(page, 'to-replays').click();
  const item = id(page, 'replay-old-0');
  await expect(item).not.toContainText(NOTE);
  await item.click();
  await seek(page, before.replay.endTime);
  await expect(id(page, 'hud-distance')).toHaveText(`${before.replay.result.distance.toFixed(1)} m`);
  await id(page, 'to-home').click();
  const now = await stored(page);
  expect(now.replays).toEqual(was.replays);
  const { 'birdman.settings': a, ...rest } = now.local;
  const { 'birdman.settings': b, ...restWas } = was.local;
  expect(rest).toEqual(restWas);
  expect(JSON.parse(a!)).toMatchObject({ ...JSON.parse(b!) as object, assist: true });
  await setAssist(page, false);
  await expect(id(page, 'best')).toHaveText(record);
});

test('AC-11-01 飛行中に別のタブで設定を変えても、その飛行は変わらず、次の発進から使われる', async ({ page, context }) => {
  await open(page);
  /** 右を 2 秒続けて離し、3 秒たった時の、離した後の舵と傾き */
  const fly = async (during?: () => Promise<void>) => {
    await advance(page, 3);
    await page.keyboard.down('ArrowRight');
    await advance(page, 2);
    await page.keyboard.up('ArrowRight');
    await during?.();
    await advance(page, 3);
    return roll(page);
  };
  await takeOff(page, 'glider', 'push');
  const off = await fly(async () => {
    const other = await context.newPage();
    await open(other);
    await setAssist(other, true);
    await other.close();
    await page.bringToFront();
  });
  expect(off).toBeGreaterThan(3);
  await land(page);
  await expect(id(page, 'result-assist')).toHaveCount(0);
  await open(page);
  await takeOff(page, 'glider', 'push');
  expect(Math.abs(await fly())).toBeLessThan(off / 2);
  await land(page);
  await expect(id(page, 'result-assist')).toHaveText('あり');
});

test.describe('3 つの道具', () => {
  test.use({ hasTouch: true });
  test('AC-11-05 AC-11-15 指、マウス、矢印キーのどれでも補助が効き、離すと戻る。リプレイは人の操作を示し、設定を変えても同じ動きになる', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);
    await setAssist(page, true);
    const touch = await Touch.on(page);
    for (const way of ['key', 'touch', 'mouse'] as const) {
      await takeOff(page, 'glider', 'push');
      if (way === 'mouse') { await steerMouse(page, { pitch: 0, turn: 0 }); await settle(page); }
      await advance(page, 3);
      if (way === 'key') await page.keyboard.down('ArrowRight');
      else if (way === 'touch') await touch.drag(500, 300, 120, 0);
      else await steerMouse(page, { pitch: 0, turn: 1 });
      await settle(page);
      await advance(page, 1);
      const held = (await angles(page)).deg.rudder!;
      await advance(page, 1);
      if (way === 'key') await page.keyboard.up('ArrowRight');
      else if (way === 'touch') await touch.end();
      else await page.mouse.move(645, 363);
      await settle(page);
      await advance(page, 0.5);
      // 離すと、補助が逆へ舵を切って傾きを戻す
      const back = (await angles(page)).deg.rudder!;
      expect(Math.sign(back), way).toBe(-Math.sign(held));
      expect(Math.abs(back), way).toBeGreaterThan(1);
      const middle = await state(page);
      await advance(page, 5.5);
      expect(Math.abs(await roll(page)), way).toBeLessThanOrEqual(2);
      await land(page);
      await id(page, 'to-home').click();
      // 補助なしの設定に変えてから再生する
      await setAssist(page, false);
      await id(page, 'to-replays').click();
      await id(page, 'replay-list').locator('button.card').first().click();
      for (const [t, text] of [[2, '操作なし'], [4, '右へ'], [5.5, '操作なし'], [9, '操作なし']] as const) {
        await seek(page, t);
        expect((await operation(page))!.text, `${way} ${t}`).toBe(text);
      }
      await seek(page, 5.5);
      const r = await page.evaluate(() => window.__birdman!.replayState()!);
      expect(Math.hypot(r.position.x - middle.position.x, r.position.y - middle.position.y, r.position.z - middle.position.z), way).toBeLessThan(0.2);
      await id(page, 'to-home').click();
      await setAssist(page, true);
    }
  });
});

test('AC-11-16 補助ありの設定でも、サンプル飛行の結果は同じで、補助の表示は出ない', async ({ page }) => {
  await open(page);
  const seen: unknown[] = [];
  for (const on of [false, true]) {
    await setAssist(page, on);
    for (const craft of ['glider', 'prop']) {
      await id(page, `craft-sample-${craft}`).click();
      await page.evaluate(() => window.__birdman!.setTimeScale(0));
      await id(page, 'to-sample').click();
      await expect(id(page, 'sample-label')).toBeVisible();
      await advance(page, 10);
      await expect(page.locator('#ui')).not.toContainText(NOTE);
      await advance(page, 1000);
      await expect(id(page, 'sample-distance')).toBeVisible();
      await expect(page.locator('#ui')).not.toContainText(NOTE);
      seen.push(await page.evaluate(() => window.__birdman!.result()));
      await id(page, 'to-home').click();
    }
  }
  expect(seen.slice(2)).toEqual(seen.slice(0, 2));
});

/** 文字が枠からはみ出すか、ほかの文字と重なっている所 */
const textProblems = (page: Page) => page.evaluate(() => {
  const bad: string[] = [];
  const texts = [...document.querySelectorAll<HTMLElement>('#ui strong, #ui small, #ui p, #ui h1, #ui .row > *, #ui .wind > span, #ui .best-text > *')].filter((e) => e.offsetParent !== null && e.textContent!.trim() !== '');
  for (const e of texts) {
    e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect();
    if (r.left < -0.5 || r.right > innerWidth + 0.5 || e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') bad.push(`${e.textContent} がはみ出す`);
    for (const o of texts) {
      if (o === e || o.contains(e) || e.contains(o)) continue;
      const b = o.getBoundingClientRect();
      // 一覧の中で、いま送られて見えない文字は除く
      const seen = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
      if (seen && (o.contains(seen) || seen.contains(o)) && seen.closest('.list') === o.closest('.list') && Math.min(r.right, b.right) - Math.max(r.left, b.left) > 1 && Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 1) bad.push(`${e.textContent} と ${o.textContent} が重なる`);
    }
  }
  return bad;
});
for (const [size, width, height] of SIZES) {
  test.describe(size, () => {
    test.use({ viewport: { width, height }, hasTouch: true });
    test(`AC-11-14 AC-8-08 ${size}: 補助ありの設定、発進、結果の画面が欠けず、重ならず、押せる`, async ({ page }) => {
      await withDesigns(page, [{ ...structuredClone(SAMPLE_PROP), id: 'mine', name: 'とても長い名前を付けた自分のプロペラ機の三号機' }]);
      await open(page);
      const touch = await Touch.on(page);
      const look = async (name: string) => {
        await settle(page);
        expect.soft((await layout(page)).bad, name).toEqual([]);
        expect.soft(await textProblems(page), name).toEqual([]);
      };
      await id(page, 'to-settings').click();
      await id(page, 'turn-distance').selectOption('1000');
      await id(page, 'assist-enabled').scrollIntoViewIfNeeded();
      await press(page, touch, 'assist-enabled');
      await expect(id(page, 'assist-enabled')).toBeChecked();
      await look('設定');
      await id(page, 'to-home').click();
      await look('ホーム');
      // 両方に効く機体、どちらにも効かない機体
      for (const [craft, text] of [['mine', '操縦の補助あり'], ['sample-body', '操縦の補助あり（この機体には効かない）']] as const) {
        await id(page, `craft-${craft}`).click();
        await id(page, 'to-launch').click();
        await expect(id(page, 'launch-assist')).toHaveText(text);
        await look(`発進 ${craft}`);
        await launch(page, 'catapult');
        await land(page);
        await expect(id(page, 'result-assist')).toBeVisible();
        await look(`結果 ${craft}`);
        await id(page, 'to-home').click();
      }
      await look('ホームの記録');
    });
  });
}
