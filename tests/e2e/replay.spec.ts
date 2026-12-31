// 段階 6: リプレイの再生、一覧、視点の切り替え。
import type { Page } from '@playwright/test';
import type { SimState } from '../../src/core/physics/sim';
import { Touch, advance, bigArms, expect, id, land, launch, open, press, state, test, weakWing, withDesigns } from './helpers';

const ready = (page: Page) => page.evaluate(() => window.__birdman!.setTimeScale(0));
const replay = (page: Page) => page.evaluate(() => window.__birdman!.replayState()!);
/** 飛ばしながら、いくつかの時刻の状態を残す */
const fly = async (page: Page, craft: string, method: 'push' | 'catapult', key?: string): Promise<SimState[]> => {
  await id(page, `craft-${craft}`).click();
  await id(page, 'to-launch').click();
  await launch(page, method);
  if (key) await page.keyboard.down(key);
  const out: SimState[] = [];
  for (let i = 0; i < 400; i++) {
    await advance(page, 0.31);
    out.push(await state(page));
    if ((await page.evaluate(() => window.__birdman!.screen())) !== 'flight') break;
  }
  if (key) await page.keyboard.up(key);
  await expect(id(page, 'result-distance')).toBeVisible();
  return out;
};
/** 再生の時刻を動かし、飛行中に残した状態と比べる */
const compare = async (page: Page, states: SimState[]) => {
  await ready(page);
  if ((await id(page, 'play').textContent()) === '停止') await id(page, 'play').click();
  const step = Math.max(1, Math.floor(states.length / 12));
  for (const s of states.filter((_, i) => i % step === 0 || i === states.length - 1)) {
    await id(page, 'seek').fill(String(Math.round(s.time * 100) / 100));
    const r = await replay(page);
    const lag = Math.abs(r.time - s.time); // スライダーの目盛りの分
    expect(lag).toBeLessThanOrEqual(0.0111);
    const gap = Math.hypot(r.position.x - s.position.x, r.position.y - s.position.y, r.position.z - s.position.z);
    expect(gap).toBeLessThan(0.1 + lag * Math.hypot(s.velocity.x, s.velocity.y, s.velocity.z));
    const dot = Math.abs(r.q.x * s.q.x + r.q.y * s.q.y + r.q.z * s.q.z + r.q.w * s.q.w);
    expect((2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI).toBeLessThan(1 + (lag * Math.hypot(s.omega.x, s.omega.y, s.omega.z) * 180) / Math.PI);
    if (s.broken.every((b) => Math.abs(b.time - s.time) > 0.02)) expect(r.broken).toEqual(s.broken);
  }
};

for (const [name, craft, method, ending, key] of [
  ['滑空機', 'sample-glider', 'push', '着水', 'ArrowRight'], ['リタイアする機体', 'big-arms', 'push', 'リタイア', undefined], ['翼が折れる機体', 'weak', 'catapult', '着水', undefined],
] as const) {
  test(`AC-6-01 AC-6-03 ${name}: 結果からも、再読み込みの後の一覧からも再生でき、飛行と一致する`, async ({ page }) => {
    await withDesigns(page, [bigArms, weakWing]);
    await open(page);
    const states = await fly(page, craft, method, key);
    const distance = (await id(page, 'result-distance').textContent())!;
    await id(page, 'to-replay').click();
    await compare(page, states);
    await expect(id(page, 'replay-time')).toContainText(ending);
    await expect(id(page, 'hud-distance')).toHaveText(distance);
    await id(page, 'to-back').click();
    await expect(id(page, 'result-distance')).toHaveText(distance);
    await open(page);
    await id(page, 'to-replays').click();
    const items = id(page, 'replay-list').locator('button.card');
    await expect(items).toHaveCount(1);
    await expect(items).toContainText(distance);
    if (ending === 'リタイア') await expect(items).toContainText('リタイア');
    await items.click();
    await compare(page, states);
    await expect(id(page, 'replay-time')).toContainText(ending);
    await id(page, 'to-back').click();
    await expect(id(page, 'replay-list')).toBeVisible();
  });
}

test('AC-6-01 再生は自動で進んで終わりで止まり、もう一度再生できる。過去のフライトを選べ、1 件ずつ消せる', async ({ page }) => {
  await open(page);
  for (const craft of ['sample-body', 'sample-arm']) {
    await fly(page, craft, 'push');
    await id(page, 'to-home').click();
  }
  await id(page, 'to-replays').click();
  const items = id(page, 'replay-list').locator('button.card');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('バードマン'); // 新しい順
  await page.evaluate(() => window.__birdman!.setTimeScale(4));
  await items.nth(1).click();
  await expect(page.locator('.replay-title')).toContainText('なにも付けない');
  await expect(id(page, 'replay-time')).toContainText('着水', { timeout: 20_000 });
  await expect(id(page, 'play')).toHaveText('再生');
  const end = (await replay(page)).time;
  await ready(page);
  await id(page, 'play').click();
  expect((await replay(page)).time).toBeLessThan(end);
  await id(page, 'to-back').click();
  await page.locator('[data-testid^="delete-replay-"]').first().click();
  await id(page, 'confirm-delete-replay').click();
  await expect(items).toHaveCount(1);
  await expect(items).toContainText('なにも付けない');
  await page.reload();
  await id(page, 'to-replays').click();
  await expect(items).toHaveCount(1);
});

test.describe('スマホの縦画面', () => {
  test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: { width: 375, height: 667 } });
  test('AC-6-02 再生中に、タッチで操縦者の視点と外からの視点を切り替えられる', async ({ page }) => {
    await open(page);
    const touch = await Touch.on(page);
    await id(page, 'craft-sample-glider').click();
    await id(page, 'to-launch').click();
    await launch(page, 'push');
    await land(page);
    await press(page, touch, 'to-replay');
    await ready(page);
    await id(page, 'seek').fill('8');
    const eye = () => page.evaluate(() => {
      const [c, r] = [window.__birdman!.camera().position, window.__birdman!.replayState()!];
      return { view: r.view, away: Math.hypot(c.x - r.position.x, c.y - r.position.y, c.z - r.position.z) };
    });
    for (const view of ['outside', 'pilot', 'outside', 'pilot'] as const) {
      await expect.poll(async () => (await eye()).view).toBe(view);
      if (view === 'pilot') await expect.poll(async () => (await eye()).away).toBeLessThan(1.5);
      else await expect.poll(async () => (await eye()).away).toBeGreaterThan(5);
      expect((await replay(page)).time).toBeCloseTo(8, 1); // 切り替えても時刻は変わらない
      await press(page, touch, 'view-toggle');
    }
  });
});

test('壊れたリプレイの記録があっても、一覧が開き、ほかの記録を再生できる', async ({ page }) => {
  await open(page);
  await fly(page, 'sample-body', 'push');
  await id(page, 'to-home').click();
  await page.evaluate(() => new Promise<void>((ok, ng) => {
    const q = indexedDB.open('birdman', 1);
    q.onerror = () => ng(q.error);
    q.onsuccess = () => {
      const t = q.result.transaction('replays', 'readwrite');
      t.objectStore('replays').put({ id: 'bad-1' });
      t.objectStore('replays').put({ id: 'bad-2', schema: 1, frames: new ArrayBuffer(3) });
      t.oncomplete = () => { q.result.close(); ok(); };
    };
  }));
  await id(page, 'to-replays').click();
  const items = id(page, 'replay-list').locator('button.card');
  await expect(items).toHaveCount(1);
  await items.click();
  await expect(id(page, 'replay-time')).toBeVisible();
});
