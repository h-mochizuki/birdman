// 通しの操作、記録、設定、配信。期待値は docs/acceptance.md から決める。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join, normalize } from 'node:path';
import { METHODS, Touch, advance, angles, expect, id, land, open, state, takeOff, test } from './helpers';

const text = async (page: Parameters<typeof id>[0], name: string) => Number.parseFloat((await id(page, name).textContent())!);

test('AC-1-01 滑空機の選択、発進、飛行、着水、結果、再挑戦を続けて行える', async ({ page }) => {
  // 時間を操作せず、実時間（倍速）で流す
  await open(page);
  await id(page, 'craft-sample-glider').click();
  await expect(id(page, 'craft-sample-glider')).toHaveAttribute('aria-pressed', 'true');
  await id(page, 'to-launch').click();
  for (let round = 0; round < 2; round++) {
    await id(page, 'method-push').click();
    await page.evaluate(() => window.__birdman!.setTimeScale(8));
    await id(page, 'launch').click();
    await expect(id(page, 'hud-distance')).toBeVisible();
    await expect(id(page, 'result-distance')).toBeVisible({ timeout: 45_000 });
    expect(await text(page, 'result-distance')).toBeGreaterThan(50);
    await id(page, 'retry').click();
    await expect(id(page, 'launch')).toBeVisible();
  }
});

test('AC-1-09 結果に距離が出る。自己記録は上回ったときだけ更新され、再読み込みしても残る', async ({ page }) => {
  await open(page);
  await expect(id(page, 'best')).toHaveText('まだなし');
  const fly = async (craft: string) => {
    await takeOff(page, craft, 'push');
    const d = await land(page);
    expect(await text(page, 'result-distance')).toBeCloseTo(d, 1);
    const best = await text(page, 'result-best');
    await id(page, 'to-home').click();
    return { d, best };
  };
  const first = await fly('body');
  expect(first.best).toBeCloseTo(first.d, 1);
  const second = await fly('glider');
  expect(second.d).toBeGreaterThan(first.d);
  expect(second.best).toBeCloseTo(second.d, 1);
  const third = await fly('body');
  expect(third.best).toBeCloseTo(second.d, 1);
  await page.reload();
  expect(await text(page, 'best')).toBeCloseTo(second.d, 1);
});

test.describe('タッチ', () => {
  test.use({ hasTouch: true });
  test('AC-1-07 設定で反転すると上下スワイプが逆になり、戻すと元に戻る。再読み込みしても残る', async ({ page }) => {
    await open(page);
    const touch = await Touch.on(page);
    const swipeUp = async () => {
      await takeOff(page, 'glider', 'push');
      await advance(page, 2);
      await touch.drag(200, 400, 0, -60);
      // 指の動きは描画に合わせて届くため、最後の動きが届くまで待つ
      await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
      await advance(page, 0.5);
      const { elevator } = (await angles(page)).deg;
      await touch.end();
      await id(page, 'abort').click();
      return elevator!;
    };
    const toggle = async () => {
      await id(page, 'to-settings').click();
      await id(page, 'invert-pitch').click();
      await id(page, 'to-home').click();
    };
    const normal = await swipeUp();
    expect(Math.abs(normal)).toBeCloseTo((60 / 90) * 10, 3); // 60 px のスワイプの分。舵の最大は 10 度
    await toggle();
    expect(await swipeUp()).toBeCloseTo(-normal, 3);
    await open(page);
    expect(await swipeUp()).toBeCloseTo(-normal, 3);
    await toggle();
    expect(await swipeUp()).toBeCloseTo(normal, 3);
  });
});

test('AC-1-06 AC-2-05 矢印キーで機首の上下と左右を操作できる', async ({ page }) => {
  await open(page);
  const hold = async (key: string | null) => {
    await takeOff(page, 'glider', 'push');
    await advance(page, 2);
    if (key) await page.keyboard.down(key);
    await advance(page, 2);
    const a = await angles(page);
    if (key) await page.keyboard.up(key);
    await id(page, 'abort').click();
    return a;
  };
  const none = await hold(null);
  expect((await hold('ArrowUp')).pitch).toBeGreaterThan(none.pitch + 2);
  expect((await hold('ArrowDown')).pitch).toBeLessThan(none.pitch - 2);
  expect((await hold('ArrowRight')).heading).toBeGreaterThan(2);
  expect((await hold('ArrowLeft')).heading).toBeLessThan(-2);
});

test('AC-1-10 飛行中は距離が常に表示され、機首を上げると水平線が下へ、傾けると傾いて見える', async ({ page }) => {
  await open(page);
  await takeOff(page, 'glider', 'push');
  /** 視点の向きから求めた、画面中央での水平線の高さ（上が正）と傾き */
  const horizon = () => page.evaluate(() => {
    const { q, fovDeg } = window.__birdman!.camera();
    const up = { x: 2 * (q.x * q.y + q.w * q.z), y: 1 - 2 * (q.x * q.x + q.z * q.z), z: 2 * (q.y * q.z - q.w * q.x) };
    return { y: up.z / up.y / Math.tan((fovDeg * Math.PI) / 360), tilt: Math.atan2(up.x, up.y) };
  });
  await advance(page, 3);
  const level = await horizon();
  await page.keyboard.down('ArrowUp');
  await advance(page, 1.2);
  await page.keyboard.up('ArrowUp');
  const raised = await horizon();
  expect(raised.y).toBeLessThan(level.y - 0.05);
  await page.keyboard.down('ArrowRight');
  await advance(page, 4);
  await page.keyboard.up('ArrowRight');
  expect(Math.abs((await horizon()).tilt)).toBeGreaterThan(0.05);
  for (let i = 0; i < 5; i++) {
    const s = await state(page);
    if (!(await id(page, 'hud-distance').isVisible())) break;
    expect(await text(page, 'hud-distance')).toBeCloseTo(s.distance, 1);
    await expect(id(page, 'hud-stamina')).toBeVisible();
    await advance(page, 1);
  }
});

test('AC-1-17 ビルドしたファイルだけを、サブディレクトリの簡易サーバーから開いて遊べる', async ({ page }) => {
  const root = join(import.meta.dirname, '../../dist');
  const types: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
  const missing: string[] = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    const file = path.startsWith('/games/birdman/') ? path.slice('/games/birdman/'.length) || 'index.html' : null;
    readFile(join(root, normalize(`/${file}`))).then((body) => {
      if (file === null) throw new Error('範囲外');
      res.setHeader('content-type', types[file.split('.').at(-1)!] ?? 'application/octet-stream');
      res.end(body);
    }).catch(() => { missing.push(path); res.statusCode = 404; res.end(); });
  });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const outside: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith(origin) && !/^(data|blob):/.test(r.url())) outside.push(r.url()); });
  try {
    await open(page, `${origin}/games/birdman/?test=1&countdown=0`);
    await takeOff(page, 'glider', 'push');
    expect(await land(page)).toBeGreaterThan(50);
    expect(missing).toEqual([]);
    expect(outside).toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('AC-2-01 3 つの発進方法を画面で選べ、離陸速度と飛距離が異なる', async ({ page }) => {
  await open(page);
  const out: { v: number; d: number }[] = [];
  for (const m of METHODS) {
    await takeOff(page, 'glider', m);
    await land(page);
    out.push(await page.evaluate(() => { const r = window.__birdman!.result()!; return { v: r.takeoffSpeed, d: r.distance }; }));
    await id(page, 'to-home').click();
  }
  expect(out[0]!.v).toBeLessThan(out[1]!.v);
  expect(out[1]!.v).toBeLessThan(out[2]!.v);
  expect(new Set(out.map((x) => Math.round(x.d))).size).toBe(3);
});

for (const m of METHODS) {
  test(`AC-3-01 AC-3-10 プロペラ機で ${m} から飛び、スペースキーで漕ぐと伸び、体力の表示が減って戻る`, async ({ page }) => {
    await open(page);
    await takeOff(page, 'prop', m);
    const still = await land(page);
    await id(page, 'to-home').click();
    await takeOff(page, 'prop', m);
    await expect(id(page, 'hud-stamina')).toHaveText('100');
    await advance(page, 4);
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Space');
      await advance(page, 0.6);
    }
    const s = await state(page);
    expect(s.thrust).toBeGreaterThan(10);
    const low = await text(page, 'hud-stamina');
    expect(low).toBeLessThan(90);
    expect(Math.abs(low - s.stamina)).toBeLessThanOrEqual(1);
    await advance(page, 12);
    expect(await text(page, 'hud-stamina')).toBeGreaterThan(low);
    expect(await land(page)).toBeGreaterThan(still * 1.2);
  });
  test(`AC-3-11 AC-3-12 操縦者だけで ${m} から飛び込み、腕を振っても距離の差は 1 m 以内`, async ({ page }) => {
    await open(page);
    await takeOff(page, 'body', m);
    const still = await land(page);
    expect(await text(page, 'result-distance')).toBeCloseTo(still, 1);
    await id(page, 'to-home').click();
    await takeOff(page, 'body', m);
    while ((await state(page)).phase === 'launch') await advance(page, 0.1);
    for (let i = 0; i < 4; i++) { await page.keyboard.press('Space'); await advance(page, 0.35); }
    expect((await state(page)).stamina).toBeLessThan(100);
    expect(Math.abs((await land(page)) - still)).toBeLessThanOrEqual(1);
  });
}

test('AC-3-02 の補足: 滑空機の後にプロペラ機へ替えても、漕ぎ方の説明が出る', async ({ page }) => {
  await open(page);
  await takeOff(page, 'glider', 'push');
  await id(page, 'abort').click();
  await takeOff(page, 'prop', 'push');
  await expect(page.locator('.help')).toContainText('漕ぐ');
});
