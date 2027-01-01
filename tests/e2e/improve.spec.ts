// 段階 8: 折り返しの距離の選択、発進前のカウント、ボタンの配置、サンプル飛行、操縦の内容の表示。
import type { Page } from '@playwright/test';
import before from '../unit/fixtures/before-improve.json' with { type: 'json' };
import { DIAL_DIAMETER } from '../../src/core/instruments';
import { SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { Design } from '../../src/core/design/types';
import { Touch, advance, angles, bigArms, expect, id, land, launch, open, state, takeOff, test, withDesigns } from './helpers';

const SIZES = [['縦 375×667', 375, 667], ['横 667×375', 667, 375], ['PC 1280×720', 1280, 720]] as const;
const CRAFTS = ['glider', 'prop', 'arm', 'body'] as const;
const DISTANCES = [['500', '500 m'], ['1000', '1 km'], ['5000', '5 km']] as const;
const operation = (page: Page) => page.evaluate(() => window.__birdman!.operation());
const screen = (page: Page) => page.evaluate(() => window.__birdman!.screen());
/** 描画を 2 回待ち、配置と視点を落ち着かせる */
const settle = (page: Page) => page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
const choose = async (page: Page, value: string) => {
  await id(page, 'to-settings').click();
  await id(page, 'turn-distance').selectOption(value);
  await id(page, 'to-home').click();
};
const sample = async (page: Page, craft: string) => {
  await id(page, `craft-sample-${craft}`).click();
  await page.evaluate(() => window.__birdman!.setTimeScale(0));
  await id(page, 'to-sample').click();
  await expect(id(page, 'sample-label')).toBeVisible();
};

/** 改善前のリプレイを n 件、端末に保存する */
const putOldReplays = (page: Page, n: number) => page.evaluate(({ replay, count }) => new Promise<void>((ok, ng) => {
  const q = indexedDB.open('birdman', 1);
  q.onupgradeneeded = () => { q.result.createObjectStore('replays', { keyPath: 'id' }); };
  q.onerror = () => ng(q.error);
  q.onsuccess = () => {
    const t = q.result.transaction('replays', 'readwrite');
    const frames = Uint8Array.from(atob(replay.frames), (c) => c.charCodeAt(0)).buffer;
    for (let i = 0; i < count; i++) {
      t.objectStore('replays').put({ ...replay, id: `old-${i}`, date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(), frames });
    }
    t.oncomplete = () => { q.result.close(); ok(); };
    t.onerror = () => ng(t.error);
  };
}), { replay: before.replay, count: n });
/** 端末に保存されたもの全体。リプレイは中身も文字にして比べる */
const stored = (page: Page) => page.evaluate(() => new Promise<{ local: Record<string, string>; replays: string[] }>((ok, ng) => {
  const q = indexedDB.open('birdman', 1);
  q.onupgradeneeded = () => { q.result.createObjectStore('replays', { keyPath: 'id' }); };
  q.onerror = () => ng(q.error);
  q.onsuccess = () => {
    const all = q.result.transaction('replays').objectStore('replays').getAll() as IDBRequest<Record<string, unknown>[]>;
    all.onsuccess = () => {
      q.result.close();
      ok({
        local: { ...localStorage },
        replays: all.result.map((r) => JSON.stringify(r, (_, v: unknown) => (v instanceof ArrayBuffer ? Array.from(new Uint8Array(v)).join() : v))),
      });
    };
  };
}));

// ---- 折り返しの距離 ----

test('AC-8-01 AC-7-01 折り返しの距離を選べ、再読み込みしても残り、次の発進の目印と説明に使われる', async ({ page }) => {
  await open(page);
  await id(page, 'to-settings').click();
  const select = id(page, 'turn-distance');
  await expect(select).toHaveValue('500');
  expect(await select.locator('option').allTextContents()).toEqual(DISTANCES.map((d) => d[1]));
  await id(page, 'to-home').click();
  for (const [value, text] of [...DISTANCES].reverse()) {
    await choose(page, value);
    await open(page);
    await id(page, 'to-settings').click();
    await expect(select).toHaveValue(value);
    await id(page, 'to-home').click();
    await takeOff(page, 'prop', 'push');
    await advance(page, 1);
    await settle(page);
    const gate = await page.evaluate(() => window.__birdman!.turnGate());
    expect(Object.fromEntries(gate.map((g) => [g.name, [g.position.x + 0, g.position.z]])))
      .toEqual({ center: [0, -Number(value)], left: [-50, -Number(value)], right: [50, -Number(value)] });
    await expect(page.locator('.help')).toContainText(`${text} 先`);
    await id(page, 'abort').click();
  }
});

test('AC-8-03 AC-1-09 自己記録は距離ごとに別で、ホームと結果に、どの距離の記録かが出る', async ({ page }) => {
  await open(page);
  const best: Record<string, string> = {};
  for (const [value, text, craft] of [['500', '500 m', 'glider'], ['1000', '1 km', 'arm'], ['5000', '5 km', 'body']] as const) {
    await choose(page, value);
    await expect(page.locator('.best')).toContainText(`折り返し ${text}`);
    await expect(id(page, 'best')).toHaveText('まだなし');
    await takeOff(page, craft, 'push');
    best[value] = `${(await land(page)).toFixed(1)} m`;
    await expect(page.locator('.row', { has: id(page, 'result-best') })).toContainText(`折り返し ${text}`);
    await expect(id(page, 'result-best')).toHaveText(best[value]!);
    await id(page, 'to-home').click();
  }
  expect(new Set(Object.values(best)).size).toBe(3);
  await open(page);
  for (const [value] of DISTANCES) { await choose(page, value); await expect(id(page, 'best')).toHaveText(best[value]!); }
  // 短い飛行では、どの距離の記録も変わらない
  await choose(page, '1000');
  await takeOff(page, 'body', 'push');
  await land(page);
  await expect(id(page, 'result-best')).toHaveText(best['1000']!);
  await id(page, 'to-home').click();
  for (const [value] of DISTANCES) { await choose(page, value); await expect(id(page, 'best')).toHaveText(best[value]!); }
});

test('AC-8-04 AC-8-17 改善前のデータがある端末で、機体、下書き、設定、記録、リプレイが残り、古いリプレイは 500 m で再生できる', async ({ page }) => {
  await page.addInitScript((storage) => {
    if (sessionStorage.getItem('old')) return;
    sessionStorage.setItem('old', '1');
    for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
  }, before.storage as Record<string, string>);
  await open(page);
  await putOldReplays(page, 1);
  const was = await stored(page);
  const record = (JSON.parse(before.storage['birdman.records']) as { best: { distance: number } }).best;
  await expect(id(page, 'best')).toHaveText(`${record.distance.toFixed(1)} m`);
  for (const d of (JSON.parse(before.storage['birdman.designs']) as { items: Design[] }).items) await expect(id(page, `craft-${d.id}`)).toContainText(d.name);
  await expect(id(page, 'draft')).toContainText('編集中の滑空機');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await stored(page)).toEqual(was);
  await id(page, 'to-settings').click();
  await expect(id(page, 'invert-pitch')).toBeChecked();
  await expect(id(page, 'wind-enabled')).not.toBeChecked();
  await expect(id(page, 'quality')).toHaveValue('low');
  await expect(id(page, 'turn-distance')).toHaveValue('500');
  await id(page, 'to-home').click();
  for (const value of ['1000', '5000']) { await choose(page, value); await expect(id(page, 'best')).toHaveText('まだなし'); }
  // 設定が 5 km のまま、古いリプレイを開く
  await id(page, 'to-replays').click();
  const item = id(page, 'replay-old-0');
  await expect(item).toContainText('折り返し 500 m');
  await item.click();
  await settle(page);
  expect((await page.evaluate(() => window.__birdman!.turnGate())).find((g) => g.name === 'center')!.position.z).toBe(-500);
  await expect(id(page, 'operation-text')).toHaveText('操縦の記録なし');
  await expect(id(page, 'operation-taps')).toBeHidden();
  await expect(id(page, 'operation-finger')).toBeHidden();
  await id(page, 'play').click();
  await id(page, 'seek').fill((await id(page, 'seek').getAttribute('max'))!);
  await expect(id(page, 'hud-distance')).toHaveText(`${before.replay.result.distance.toFixed(1)} m`);
  await id(page, 'to-home').click();
  await choose(page, '500');
  await expect(id(page, 'best')).toHaveText(`${record.distance.toFixed(1)} m`);
});

test('AC-8-17 設定を変えた後も、飛んだときの折り返しの距離で再生する', async ({ page }) => {
  await open(page);
  await choose(page, '1000');
  await takeOff(page, 'glider', 'push');
  await land(page);
  await id(page, 'to-home').click();
  await choose(page, '5000');
  await id(page, 'to-replays').click();
  const item = id(page, 'replay-list').locator('button.card');
  await expect(item).toContainText('折り返し 1 km');
  await item.click();
  await settle(page);
  expect((await page.evaluate(() => window.__birdman!.turnGate())).find((g) => g.name === 'center')!.position.z).toBe(-1000);
});

// ---- 発進前のカウント（countdown=0 を使わず、実時間で見る） ----

/**
 * 発進のボタンを押し、表示した数と、それぞれが変わった時刻（ミリ秒）を、描画のたびに調べる。
 * 時刻からは、描画が 0.25 秒を超えて止まった分を除く。GPU のない環境では、最初の描画の準備で 1 秒近く止まることがあり、
 * その間はカウントも止まる（設計 16.6）。除いた分は stall で返す
 */
const watchCount = (page: Page, press: string) => page.evaluate((button) => new Promise<{ seen: [string, number][]; still: boolean; stall: number }>((ok) => {
  const api = window.__birdman!;
  document.querySelector<HTMLElement>(`[data-testid="${button}"]`)!.click();
  const seen: [string, number][] = [];
  const shown = () => { const e = document.querySelector<HTMLElement>('[data-testid="countdown"]'); return e && e.offsetParent !== null ? e.textContent! : ''; };
  const first = JSON.stringify(api.state());
  let still = true;
  let last = performance.now();
  let stall = 0;
  const look = () => {
    const n = shown();
    const now = performance.now();
    stall += Math.max(0, now - last - 250);
    last = now;
    if (seen.length === 0 || seen.at(-1)![0] !== n) seen.push([n, now - stall]);
    if (n === '') { ok({ seen, still, stall }); return; }
    still &&= JSON.stringify(api.state()) === first && api.state()!.time === 0;
    requestAnimationFrame(look);
  };
  look();
}), press);

test('AC-8-05 AC-8-06 最初の発進、再挑戦、サンプル飛行で、3、2、1 を約 1 秒ずつ数え、その間は何も動かない。リプレイでは数えない', async ({ page }) => {
  await open(page, './?test=1');
  const check = async (press: string) => {
    const { seen, still, stall } = await watchCount(page, press);
    test.info().annotations.push({ type: 'カウント', description: `${press}: ${seen.map((s) => Math.round(s[1] - seen[0]![1])).join()} ミリ秒、止まった分 ${Math.round(stall)}` });
    expect(seen.map((s) => s[0]), press).toEqual(['3', '2', '1', '']);
    const gaps = seen.slice(1).map((s, i) => (s[1] - seen[i]![1]) / 1000);
    for (const g of gaps) expect(Math.abs(g - 1), `${press} ${gaps}`).toBeLessThan(0.4);
    expect(Math.abs(gaps.reduce((a, b) => a + b, 0) - 3), `${press} ${gaps}`).toBeLessThanOrEqual(0.5);
    expect(still, press).toBe(true);
  };
  await id(page, 'craft-sample-body').click();
  await id(page, 'to-launch').click();
  await check('launch');
  await land(page);
  await id(page, 'retry').click();
  await check('launch');
  await land(page);
  await id(page, 'to-replay').click();
  await expect.poll(() => page.evaluate(() => window.__birdman!.replayState()!.time)).toBeGreaterThan(0.1);
  await expect(id(page, 'countdown')).toHaveCount(0);
  await id(page, 'to-home').click();
  await check('to-sample');
});

test('AC-8-06 カウント中にスペースキーとマウスを何度押しても、飛行の結果は何もしない場合と同じ。押し続けた矢印キーは発進後に効く', async ({ page }) => {
  await open(page, './?test=1');
  const fly = async (act: () => Promise<void>) => {
    await id(page, 'craft-sample-body').click();
    await id(page, 'to-launch').click();
    await id(page, 'launch').click();
    await act();
    await expect(id(page, 'result-distance')).toBeVisible({ timeout: 30_000 });
    const r = await page.evaluate(() => window.__birdman!.result()!);
    await id(page, 'to-replay').click();
    const end = Number(await id(page, 'seek').getAttribute('max'));
    await id(page, 'to-home').click();
    return { r, end };
  };
  const still = await fly(async () => {});
  const busy = await fly(async () => {
    let n = 0;
    while (((await page.evaluate(() => window.__birdman!.countdown())) ?? 0) > 0.6) {
      await page.keyboard.press('Space');
      await page.mouse.click(600, 400);
      n++;
    }
    expect(n).toBeGreaterThan(3);
  });
  expect(busy.r).toEqual(still.r);
  expect(busy.end).toBeCloseTo(still.r.time, 1); // カウントの 3 秒は入らない
  await id(page, 'craft-sample-glider').click();
  await id(page, 'to-launch').click();
  await id(page, 'launch').click();
  await page.keyboard.down('ArrowRight');
  expect((await state(page)).time).toBe(0);
  await expect.poll(async () => Math.abs((await angles(page)).deg.rudder ?? 0), { timeout: 20_000 }).toBeGreaterThan(5);
  await page.keyboard.up('ArrowRight');
});

// ---- ボタンの配置 ----

interface Box { name: string; x: number; y: number; w: number; h: number }
/** 見えているボタンと入力欄を調べる。一覧の中は、送って見える位置で調べる */
const layout = (page: Page) => page.evaluate(() => {
  const bad: string[] = [];
  const boxes: { name: string; x: number; y: number; w: number; h: number }[] = [];
  const modal = document.querySelector('.dialog');
  const items = [...(modal ?? document).querySelectorAll<HTMLElement>('button, input, select')].filter((e) => e.offsetParent !== null);
  const box = (e: HTMLElement) => e.getBoundingClientRect();
  for (const e of items) {
    e.scrollIntoView({ block: 'nearest' });
    const r = box(e);
    const name = e.dataset.testid ?? e.textContent!;
    if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) bad.push(`${name} がはみ出す`);
    if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) bad.push(`${name} の文字があふれる`);
    for (const [fx, fy] of [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5]] as const) {
      const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
      if (!hit || !(e === hit || e.contains(hit) || (e.tagName === 'INPUT' && hit.contains(e)))) { bad.push(`${name} が隠れる`); break; }
    }
    for (const other of items) {
      if (other === e || other.contains(e) || e.contains(other)) continue;
      const o = box(other);
      const over = Math.min(r.right, o.right) - Math.max(r.left, o.left) > 1 && Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 1;
      // 一覧の中で、いま送られて見えない項目は除く
      const visible = document.elementFromPoint(o.left + o.width / 2, o.top + o.height / 2);
      if (over && visible && (visible === other || other.contains(visible))) bad.push(`${name} と ${other.dataset.testid ?? other.textContent} が重なる`);
    }
    if (e.closest('.command-bar')) boxes.push({ name, x: r.left, y: r.top, w: r.width, h: r.height });
  }
  if (document.documentElement.scrollWidth > innerWidth) bad.push('横にはみ出す');
  const bar = document.querySelector<HTMLElement>('.command-bar');
  return { bad, boxes, bar: bar && { name: 'bar', x: box(bar).left, y: box(bar).top, w: box(bar).width, h: box(bar).height } };
}) as Promise<{ bad: string[]; boxes: Box[]; bar: Box | null }>;

for (const [size, width, height] of SIZES) {
  test(`AC-8-07 AC-8-08 ${size}: 全画面でボタンがはみ出さず、重ならず、ホームと戻ると主な操作が同じ場所にある`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height });
    await withDesigns(page, [{ ...structuredClone(SAMPLE_PROP), id: 'mine', name: 'とても長い名前を付けた自分のプロペラ機の三号機' }, bigArms]);
    await open(page);
    const seen = new Set<string>();
    const places: Record<'bar' | 'home' | 'back' | 'primary', Map<string, string>> = { bar: new Map(), home: new Map(), back: new Map(), primary: new Map() };
    const look = async (name: string, o: { home?: string; back?: string; primary?: string } = {}) => {
      await settle(page);
      const { bad, boxes, bar } = await layout(page);
      expect.soft(bad, name).toEqual([]);
      seen.add(name);
      const note = (kind: keyof typeof places, b: Box | null | undefined, edge = (x: Box) => [x.x, x.y, x.w, x.h]) => {
        expect.soft(b, `${name} ${kind}`).toBeTruthy();
        if (b) places[kind].set(edge(b).map((v) => v.toFixed(0)).join(), name);
      };
      if (bar) note('bar', bar);
      const find = (n: string) => boxes.find((b) => b.name === n);
      if (o.home) note('home', find(o.home));
      if (o.back) note('back', find(o.back));
      // 主な操作は幅が文字で変わるため、右端と上下の位置を比べる
      if (o.primary) note('primary', find(o.primary), (b) => [b.x + b.w, b.y, b.h]);
    };
    await look('ホーム（サンプル機）', { primary: 'to-launch' });
    await id(page, 'craft-mine').click();
    await look('ホーム（保存した機体）', { primary: 'to-launch' });
    await id(page, 'delete-design').click();
    await look('削除の確認');
    await id(page, 'keep-design').click();
    await id(page, 'to-settings').click();
    await look('設定', { home: 'to-home' });
    await id(page, 'to-home').click();
    await id(page, 'to-replays').click();
    await look('リプレイの一覧（空）', { home: 'to-home' });
    await id(page, 'to-home').click();
    await id(page, 'to-editor').click();
    for (const tab of ['parts', 'pilot', 'wiring', 'check']) {
      await id(page, `tab-${tab}`).click();
      await look(`設計 ${tab}`, { home: 'to-home', primary: 'fly' });
    }
    await id(page, 'to-view-check').click();
    await look('視界の確認', { back: 'to-editor' });
    await id(page, 'to-editor').click();
    await id(page, 'tab-check').click();
    await id(page, 'field-name').fill('変えた名前');
    await id(page, 'field-name').blur();
    await id(page, 'to-home').click();
    await look('保存していない変更の確認');
    await id(page, 'discard').click();
    await id(page, 'craft-big-arms').click();
    await id(page, 'to-launch').click();
    await look('発進', { home: 'to-home', primary: 'launch' });
    await launch(page, 'push');
    await look('飛行中');
    await land(page);
    await look('結果（リタイア）', { home: 'to-home', primary: 'retry' });
    await id(page, 'to-replay').click();
    await look('再生（外から）', { home: 'to-home', back: 'to-back', primary: 'play' });
    await id(page, 'view-toggle').click();
    await look('再生（操縦席から）', { home: 'to-home', back: 'to-back', primary: 'play' });
    // 再生の操作は、すべて下端の帯とその上の段にある
    const strip = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, input')].filter((e) => !e.closest('.command-bar')).map((e) => e.dataset.testid));
    expect(strip).toEqual([]);
    await id(page, 'to-back').click();
    await id(page, 'to-home').click();
    await id(page, 'to-replays').click();
    await expect(id(page, 'replay-list').locator('button.card')).toHaveCount(1);
    await look('リプレイの一覧', { home: 'to-home' });
    await page.locator('[data-testid^="delete-replay-"]').click();
    await look('リプレイを消す確認');
    await id(page, 'keep-replay').click();
    await id(page, 'to-home').click();
    await sample(page, 'arm');
    await look('サンプル飛行');
    await advance(page, 100);
    await look('サンプル飛行の終わり', { home: 'to-home', primary: 'to-launch' });
    for (const [kind, at] of Object.entries(places)) expect.soft([...at.entries()], `${kind} の場所`).toHaveLength(1);
    expect(seen.size).toBe(20);
  });
}

// ---- サンプル飛行 ----

test('AC-8-09 AC-8-10 サンプル 4 機のサンプル飛行を最後まで見ても、途中でやめても、保存したものは何も変わらない', async ({ page }) => {
  await open(page);
  await choose(page, '1000');
  await takeOff(page, 'body', 'catapult');
  await land(page);
  await id(page, 'to-home').click();
  await putOldReplays(page, 20); // 上限まで入れる。1 件は上で飛んだもの
  await id(page, 'to-replays').click();
  const rows = id(page, 'replay-list').locator('button.card');
  await expect(rows.first()).toBeVisible();
  const list = await rows.allTextContents();
  expect(list.length).toBeGreaterThanOrEqual(20);
  await id(page, 'to-home').click();
  const was = await stored(page);
  for (const craft of CRAFTS) {
    for (const way of ['途中でやめる', '最後まで見る'] as const) {
      await sample(page, craft);
      expect(await screen(page)).toBe('sample');
      await expect(id(page, 'sample-label')).toHaveText('サンプル飛行');
      await advance(page, 2);
      // 見る人の操作は効かない
      await page.keyboard.press('Space');
      await page.keyboard.press('ArrowLeft');
      if (way === '途中でやめる') {
        await id(page, 'abort').click();
      } else {
        await advance(page, 1000);
        expect(await screen(page)).toBe('sampleEnd');
        const r = await page.evaluate(() => window.__birdman!.result()!);
        expect(r.outcome).toBe('landed');
        await expect(id(page, 'sample-distance')).toHaveText(`${r.distance.toFixed(1)} m`);
        await id(page, 'to-home').click();
      }
      expect(await screen(page)).toBe('home');
      await expect(id(page, `craft-sample-${craft}`)).toHaveAttribute('aria-pressed', 'true');
    }
  }
  expect(await stored(page)).toEqual(was);
  await id(page, 'to-replays').click();
  await expect(rows.first()).toBeVisible();
  expect(await rows.allTextContents()).toEqual(list);
});

// ---- 操縦の内容の表示 ----

interface Rect { x: number; y: number; width: number; height: number }
const apart = (a: Rect, b: Rect): boolean => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
/** 操縦の表示が、計器、距離、体力、画面の中央（縦横それぞれの半分）と重ならないこと */
const clear = async (page: Page, design: Design, label: string) => {
  const { width, height } = page.viewportSize()!;
  const panel = (await id(page, 'operation').boundingBox())!;
  const others: [string, Rect][] = [
    ['距離', (await page.locator('.hud.left').boundingBox())!], ['体力', (await page.locator('.hud.right').boundingBox())!],
    ['中央', { x: width / 4, y: height / 4, width: width / 2, height: height / 2 }],
  ];
  const ids = await page.evaluate(() => window.__birdman!.readableInstruments().map((r) => r.partId));
  for (const p of design.parts.filter((x) => ids.includes(x.id))) {
    const at = (dx: number, dy: number) => page.evaluate((v) => window.__birdman!.project(v), { x: p.position.x + dx, y: p.position.y + dy, z: p.position.z });
    const [c, e, t] = [await at(0, 0), await at(DIAL_DIAMETER / 2, 0), await at(0, DIAL_DIAMETER / 2)];
    const [rx, ry] = [(Math.hypot(e.x - c.x, e.y - c.y) / 2) * width, (Math.hypot(t.x - c.x, t.y - c.y) / 2) * height];
    const r = Math.max(rx, ry);
    others.push([p.name, { x: ((c.x + 1) / 2) * width - r, y: ((1 - c.y) / 2) * height - r, width: 2 * r, height: 2 * r }]);
  }
  for (const [name, r] of others) expect.soft(apart(panel, r), `${label}: ${name} ${JSON.stringify([panel, r])}`).toBe(true);
  expect.soft(panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= width && panel.y + panel.height <= height, `${label}: はみ出し`).toBe(true);
  return ids.length;
};
/** 計器のない機体の画面で、距離と体力のほかに数字や高度などを出していないか */
const onlyTwo = async (page: Page) => {
  const text = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.notes, .operation, .sample-label')].map((e) => e.innerText).join());
  expect(text).not.toMatch(/\d|高度|速度|姿勢/);
  expect(await page.evaluate(() => window.__birdman!.readableInstruments())).toEqual([]);
};

/** 指の位置から期待する言葉。10% 以上の向きを出す。どちらも 10% 未満なら大きい方、同じ量なら縦（lead の決定、057） */
const steerWords = (finger: { x: number; y: number } | null): string[] => {
  if (!finger) return [];
  const [px, py] = [Math.round(finger.x * 90), Math.round(finger.y * 90)];
  const up = py > 0 ? '機首上げ' : '機首下げ';
  const side = px > 0 ? '右へ' : '左へ';
  if (Math.abs(px) < 9 && Math.abs(py) < 9) return [Math.abs(px) > Math.abs(py) ? side : up];
  return [...(Math.abs(py) >= 9 ? [up] : []), ...(Math.abs(px) >= 9 ? [side] : [])];
};

for (const [size, width, height] of SIZES) {
  test(`AC-8-13 AC-8-16 AC-4-15 ${size}: 4 機のサンプル飛行で、操縦の内容が言葉と指とタップで出て、計器、距離、体力、中央に重ならない`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await open(page);
    for (const craft of CRAFTS) {
      const design = craft === 'prop' ? SAMPLE_PROP : SAMPLE_GLIDER;
      await sample(page, craft);
      const words = new Set<string>();
      const [step, times] = craft === 'prop' ? [5, 36] : craft === 'glider' ? [1.5, 22] : [0.25, 16];
      for (let i = 0; i < times; i++) {
        await advance(page, step);
        if ((await screen(page)) !== 'sample') break;
        const op = (await operation(page))!;
        op.text.split('・').forEach((w) => words.add(w));
        await expect(id(page, 'operation-text')).toHaveText(op.text);
        expect(await id(page, 'operation-finger').isVisible()).toBe(op.finger !== null);
        // 指の向きと言葉が合う（反転の設定なし）。10% 未満のずれは、もう一方に隠れる
        expect(op.text.split('・').filter((w) => !['操作なし', '漕ぐ', '腕を振る'].includes(w))).toEqual(steerWords(op.finger));
        if (op.finger === null && !/漕ぐ|腕を振る/.test(op.text)) expect(op.text).toBe('操作なし');
        if (i % 6 === 0) {
          await settle(page);
          expect(await clear(page, design, `${craft} ${i}`)).toBe(craft === 'prop' ? 2 : 0);
          if (craft !== 'prop') await onlyTwo(page);
        }
      }
      if (craft === 'prop') expect([...words]).toEqual(expect.arrayContaining(['機首上げ', '機首下げ', '左へ', '右へ', '漕ぐ']));
      if (craft === 'arm' || craft === 'body') expect([...words]).toEqual(expect.arrayContaining(['機首上げ', '腕を振る']));
      await id(page, (await screen(page)) === 'sample' ? 'abort' : 'to-home').click();
    }
  });
}

/** 再生を止めて、時刻を動かす */
const seek = async (page: Page, t: number) => {
  if ((await id(page, 'play').textContent()) === '停止') await id(page, 'play').click();
  await id(page, 'seek').fill(String(t));
};

test.describe('タッチ', () => {
  test.use({ hasTouch: true });
  test('AC-8-13 AC-8-15 反転の設定で、キーとタッチで同じ操作をして飛ぶと、リプレイに同じ内容が出る。指は実際の向き、言葉は機首の向き', async ({ page }) => {
    await open(page);
    await id(page, 'to-settings').click();
    await id(page, 'invert-pitch').click();
    await id(page, 'to-home').click();
    const touch = await Touch.on(page);
    const shown = [];
    for (const way of ['key', 'touch'] as const) {
      await takeOff(page, 'prop', 'push');
      await advance(page, 2);
      // 下へスワイプすると、反転の設定では機首が上がる
      const hold = { x: 400, y: 390, id: 0 };
      if (way === 'key') await page.keyboard.down('ArrowUp'); else await touch.drag(400, 300, 0, 90);
      await settle(page); // 指の動きは描画に合わせて届く
      await advance(page, 1);
      if (way === 'key') await page.keyboard.press('Space');
      else { await touch.start(hold, { x: 700, y: 500, id: 1 }); await touch.end({ x: 700, y: 500, id: 1 }); }
      await advance(page, 1);
      if (way === 'key') await page.keyboard.up('ArrowUp'); else await touch.end(hold);
      await advance(page, 2);
      await land(page);
      await id(page, 'to-replay').click();
      const at = [];
      for (const t of [1.5, 2.9, 3.1, 3.9, 5, 3.1, 1.5]) { // 行き来しても、その時刻の操作になる
        await seek(page, t);
        const op = (await operation(page))!;
        at.push({ text: op.text, finger: op.finger, taps: op.tapCount });
      }
      shown.push(at);
      await id(page, 'to-home').click();
    }
    const down = { x: 0, y: -1 };
    expect(shown[0]).toEqual([
      { text: '操作なし', finger: null, taps: 0 }, { text: '機首上げ', finger: down, taps: 0 }, { text: '機首上げ・漕ぐ', finger: down, taps: 1 },
      { text: '機首上げ', finger: down, taps: 1 }, { text: '操作なし', finger: null, taps: 1 },
      { text: '機首上げ・漕ぐ', finger: down, taps: 1 }, { text: '操作なし', finger: null, taps: 0 },
    ]);
    expect(shown[1]).toEqual(shown[0]);
  });

  test('AC-8-13 指の 10% 未満のずれは、リプレイの言葉に出ない。指の位置はそのまま出る', async ({ page }) => {
    await open(page);
    const touch = await Touch.on(page);
    await takeOff(page, 'glider', 'push');
    // 右と下が正の px。最大の操作は 90 px
    const moves = [
      [90, 1, '右へ'], [-90, -8, '左へ'], [90, -9, '機首上げ・右へ'], [8, 90, '機首下げ'], [-9, 90, '機首下げ・左へ'],
      [5, 3, '右へ'], [3, -5, '機首上げ'], [-4, 4, '機首下げ'],
    ] as const;
    await touch.start({ x: 600, y: 350, id: 0 });
    for (const [dx, dy] of moves) {
      await touch.move({ x: 600 + dx, y: 350 + dy, id: 0 });
      await settle(page);
      await advance(page, 1);
    }
    await touch.end({ x: 596, y: 354, id: 0 });
    await land(page);
    await id(page, 'to-replay').click();
    for (const [i, [dx, dy, text]] of moves.entries()) {
      await seek(page, i + 0.5);
      const op = (await operation(page))!;
      expect.soft(op.text).toBe(text);
      await expect.soft(id(page, 'operation-text')).toHaveText(text);
      expect.soft([Math.round(op.finger!.x * 90), Math.round(op.finger!.y * 90)]).toEqual([dx, -dy]);
    }
  });

  test('AC-8-14 実時間で飛んで画面をタップすると、リプレイのタップが触れた時刻と 0.1 秒以内で合う', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await open(page);
    const touch = await Touch.on(page);
    await id(page, 'craft-sample-prop').click();
    await id(page, 'to-launch').click();
    await id(page, 'method-push').click();
    await id(page, 'launch').click();
    await expect(id(page, 'flight-view')).toBeVisible();
    // 触れた時刻と、描くたびの実時間と飛行時間の組を残す
    interface Log { down: { at: number; flown: number }[]; frames: [number, number][] }
    await page.evaluate(() => {
      const log: Log = { down: [], frames: [] };
      (window as unknown as { log: Log }).log = log;
      window.addEventListener('pointerdown', (e) => { log.down.push({ at: e.timeStamp, flown: window.__birdman!.state()!.time }); }, true);
      const frame = (now: number) => {
        // ほかの描画の処理が終わってから読む
        setTimeout(() => { const s = window.__birdman!.state(); if (s) log.frames.push([now, s.time]); });
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    await page.waitForTimeout(1500);
    for (let i = 0; i < 14; i++) {
      await touch.tap(200, 400);
      await page.waitForTimeout(600);
    }
    await page.evaluate(() => window.__birdman!.setTimeScale(0));
    const { down, frames } = await page.evaluate(() => (window as unknown as { log: Log }).log);
    await land(page);
    await id(page, 'to-replay').click();
    const shown: number[] = [];
    for (let t = 0; t <= 20; t += 2) {
      await seek(page, t);
      const now = await page.evaluate(() => window.__birdman!.replayState()!.time);
      for (const age of (await operation(page))!.tapAges) if (shown.every((x) => Math.abs(x - (now - age)) > 0.004)) shown.push(now - age);
    }
    shown.sort((a, b) => a - b);
    // 触れた時刻を、前後の描画の間を補って飛行時間に直す。GPU のない試験環境では、触れたことがページに届く前に
    // 先の時刻まで飛行が進むことがある。その分は製品の遅れではないため、届いた時点の飛行時間から数える
    const late = down.map(({ at, flown }, i) => {
      const n = frames.findIndex(([wall]) => wall >= at);
      const [[w0, s0], [w1, s1]] = [frames[n - 1]!, frames[n]!];
      const touched = s0 + ((s1 - s0) * (at - w0)) / (w1 - w0);
      return shown[i]! - Math.max(touched, flown);
    });
    expect(shown).toHaveLength(14);
    for (const l of late) expect(Math.abs(l), JSON.stringify(late)).toBeLessThanOrEqual(0.1);
  });
});

for (const [size, width, height] of SIZES) {
  test(`AC-8-16 AC-4-15 ${size}: 操縦席からのリプレイで、操縦の表示が計器、距離、体力、中央、下の帯に重ならない`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    for (const [craft, design] of [['prop', SAMPLE_PROP], ['glider', SAMPLE_GLIDER]] as const) {
      await takeOff(page, craft, 'push');
      await page.keyboard.down('ArrowUp');
      await advance(page, 1);
      await page.keyboard.press('Space');
      await page.keyboard.up('ArrowUp');
      await land(page);
      await id(page, 'to-replay').click();
      await id(page, 'view-toggle').click();
      for (const t of [0, 1.2, 10]) {
        await seek(page, t);
        await settle(page);
        expect(await clear(page, design, `${craft} ${t}`)).toBe(craft === 'prop' ? 2 : 0);
        expect(apart((await id(page, 'operation').boundingBox())!, (await id(page, 'command-bar').boundingBox())!)).toBe(true);
        if (craft === 'glider') await onlyTwo(page);
      }
      await id(page, 'to-home').click();
    }
  });
}
