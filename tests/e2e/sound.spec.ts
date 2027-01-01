// 段階 10: 音。ゲームが報告する記録だけでなく、ブラウザーの出力の直前の波形と、鳴り続けている音源も調べる。
import type { Page } from '@playwright/test';
import { build } from 'vite';
import type { Level, OneShot } from '../../src/core/sound/config';
import type { RenderName, RenderOptions } from '../../src/audio/render';
import { Touch, advance, bigArms, expect, id, land, launch, open, state, takeOff, test, weakWing, withDesigns } from './helpers';

interface Probe {
  /** 最初に押した時刻と、BGM の音源を始めた時刻 */
  pressedAt: number | null; loopAt: number | null;
  made: number; live: Set<AudioScheduledSourceNode>; loops: number; outputs: AudioNode[]; context: AudioContext | null;
  /** 出力の、直前 seconds 秒の最大値。止まっていれば 0 */
  peak(seconds: number): number;
  /** カウントの文字と、それが画面に出る描画の始まりの時刻。描画ごとのリプレイの時刻と、表示しているタップの回数 */
  counts: { text: string; at: number }[]; clock: { at: number; time: number; taps: number }[];
}
declare global { interface Window { probe: Probe } }

/** 出力の手前で波形を分けて取り、始めた音源を数える。製品の動きは変えない */
const listen = (page: Page) => page.addInitScript(() => {
  const Real = window.AudioContext;
  const p: Probe = { pressedAt: null, loopAt: null, made: 0, live: new Set(), loops: 0, outputs: [], context: null, peak: () => 0, counts: [], clock: [] };
  window.probe = p;
  window.addEventListener('pointerdown', (e) => { p.pressedAt ??= e.timeStamp; }, true);
  let tap: AnalyserNode | null = null;
  const connect = AudioNode.prototype.connect as (...a: unknown[]) => AudioNode;
  AudioNode.prototype.connect = function (this: AudioNode, ...a: unknown[]) {
    if (a[0] instanceof AudioDestinationNode && !(this.context instanceof OfflineAudioContext)) {
      p.outputs.push(this);
      tap ??= new AnalyserNode(this.context, { fftSize: 32768 });
      connect.call(this, tap);
    }
    return connect.apply(this, a);
  } as AudioNode['connect'];
  window.AudioContext = class extends Real { constructor(o?: AudioContextOptions) { super(o); p.made++; p.context = this; } };
  for (const C of [AudioBufferSourceNode, OscillatorNode]) {
    const start = C.prototype.start as (...a: number[]) => void;
    C.prototype.start = function (this: AudioScheduledSourceNode, ...a: number[]) {
      if (!(this.context instanceof OfflineAudioContext)) {
        p.live.add(this);
        if (this instanceof AudioBufferSourceNode && this.buffer!.numberOfChannels === 2) { p.loops++; p.loopAt ??= performance.now(); }
        this.addEventListener('ended', () => p.live.delete(this));
      }
      start.apply(this, a);
    };
  }
  p.peak = (seconds) => {
    if (!tap || p.context?.state !== 'running') return 0;
    const data = new Float32Array(tap.fftSize);
    tap.getFloatTimeDomainData(data);
    return data.subarray(-Math.ceil(seconds * tap.context.sampleRate)).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  };
  /** いまの描画の始まり。描画そのものにかかる時間（GPU のない環境で長い）を、ずれに含めない */
  let drawn = 0;
  new MutationObserver(() => {
    const text = document.querySelector('[data-testid=countdown]')?.textContent ?? '';
    if (text === (p.counts.at(-1)?.text ?? '')) return;
    // 描画の中で変わった文字は、その描画で出る。「3」だけは、発進のボタンを押した時に入り、次の描画で出る
    p.counts.push({ text, at: text === '3' ? Infinity : drawn });
  }).observe(document, { subtree: true, childList: true, characterData: true });
  const watch = () => {
    requestAnimationFrame(watch);
    const seek = document.querySelector<HTMLInputElement>('[data-testid=seek]');
    // ゲームの描画の直前に呼ばれるため、見えているのは 1 つ前の描画の内容になる
    if (seek) p.clock.push({ at: drawn, time: seek.valueAsNumber, taps: window.__birdman!.operation()?.tapCount ?? 0 });
    drawn = performance.now();
    for (const c of p.counts) c.at = Math.min(c.at, drawn);
  };
  requestAnimationFrame(watch);
});
const sound = (page: Page) => page.evaluate(() => window.__birdman!.sound());
const names = async (page: Page, but: string[] = ['button']) => (await sound(page)).log.map((l) => l.name).filter((n) => !but.includes(n));
const tally = (list: string[]) => Object.fromEntries([...new Set(list)].sort().map((n) => [n, list.filter((x) => x === n).length]));
const peak = (page: Page, seconds = 0.3) => page.evaluate((s) => window.probe.peak(s), seconds);
const now = (page: Page) => page.evaluate(() => performance.now());
const scale = (page: Page, n: number) => page.evaluate((v) => window.__birdman!.setTimeScale(v), n);
const screen = (page: Page) => page.evaluate(() => window.__birdman!.screen());
/** 音を鳴らせるようにする */
const begin = async (page: Page) => {
  await page.locator('h1').first().click();
  await expect.poll(async () => (await sound(page)).state).toBe('running');
};
const levels = async (page: Page, bgm: Level, sfx: Level) => {
  await id(page, 'to-settings').click();
  await id(page, 'bgm-level').selectOption(bgm);
  await id(page, 'sfx-level').selectOption(sfx);
  await id(page, 'to-home').click();
};
/** 画面を隠す、戻す。ヘッドレスではタブの切り替えで隠れないため、通知を作って送る */
const hide = (page: Page, hidden: boolean) => page.evaluate((h) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);

test('AC-10-01 AC-10-05 AC-10-06 AC-10-16 最初の操作の後に BGM が始まり、プロペラ機のカウントから着水まで、それぞれの場面の音が鳴る', async ({ page }) => {
  await listen(page);
  await open(page, './?test=1');
  // カーソルの移動は操作に数えない。鳴らず、音の部品も作らない
  await page.mouse.move(300, 300);
  await page.waitForTimeout(600);
  expect(await sound(page)).toMatchObject({ state: 'waiting', bgm: false, log: [], ambience: null });
  expect(await page.evaluate(() => window.probe.made)).toBe(0);
  await id(page, 'craft-sample-prop').click();
  // 波形を見に行く処理は、描画の遅い環境では 0.5 秒ほど遅れるため、始まった時刻は音源で測る
  await page.waitForFunction(() => window.probe.loopAt !== null && window.probe.peak(0.05) > 0.005);
  expect(await page.evaluate(() => window.probe.loopAt! - window.probe.pressedAt!)).toBeLessThan(1000);
  await id(page, 'to-launch').click();
  await id(page, 'method-push').click();
  await id(page, 'launch').click();
  await expect(id(page, 'countdown')).toHaveText('2', { timeout: 20_000 });
  for (let i = 0; i < 3; i++) await page.keyboard.press('Space');
  // 環境音は、カウント中から鳴る
  expect((await sound(page)).ambience!.water).toBeGreaterThan(0);
  await expect(id(page, 'countdown')).toBeHidden({ timeout: 20_000 });
  expect(tally(await names(page))).toEqual({ count: 3, go: 1 });
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Space'); await page.waitForTimeout(330); }
  const flying = await sound(page);
  expect(tally(flying.log.map((l) => l.name).filter((n) => n !== 'button'))).toEqual({ count: 3, go: 1, pedal: 6 });
  for (const key of ['wind', 'water', 'prop'] as const) expect(flying.ambience![key], key).toBeGreaterThan(0.02);
  expect(flying.scene).toBe('flight');
  // 表示が変わってから、音が鳴るまで
  const shown = await page.evaluate(() => window.probe.counts);
  expect(shown.map((c) => c.text)).toEqual(['3', '2', '1', '']);
  flying.log.filter((l) => l.name === 'count' || l.name === 'go').forEach((l, n) => expect(Math.abs(l.at - shown[n]!.at), `${n} 番目`).toBeLessThan(100));

  await land(page);
  const landed = await now(page);
  // 着水の音だけは鳴り終わるまで残ってよい
  await expect.poll(async () => (await sound(page)).log.some((l) => l.name === 'best')).toBe(true);
  expect(await sound(page)).toMatchObject({ scene: 'menu', ambience: null, bgm: true });
  await page.waitForFunction((t) => performance.now() - t > 2700, landed);
  expect((await sound(page)).active).toBe(0);
  expect(await page.evaluate(() => window.probe.live.size)).toBe(1);
  expect(tally(await names(page))).toEqual({ count: 3, go: 1, pedal: 6, splash: 1, best: 1 });
  expect(await peak(page)).toBeGreaterThan(0.005);
});

test('AC-10-02 AC-10-03 AC-10-12 どの画面でも同じ BGM が途切れずに流れ、飛行、サンプル飛行、リプレイでは小さくなる', async ({ page }) => {
  await listen(page);
  await open(page);
  await begin(page);
  await levels(page, 'large', 'none');
  /** 0.7 秒ごとに 2 回の最大値。場面の音量が落ち着いてから測る */
  const loudness = async () => {
    await page.waitForTimeout(1500);
    const a = await peak(page, 0.65);
    await page.waitForTimeout(700);
    return Math.max(a, await peak(page, 0.65));
  };
  const check = async (kind: 'menu' | 'flight', name: string) => {
    expect(await screen(page)).toBe(name);
    expect(await sound(page), name).toMatchObject({ bgm: true, scene: kind });
    expect(await page.evaluate(() => [window.probe.loops, window.probe.live.size]), name).toEqual([1, 1]);
    return loudness();
  };
  const menu = [await check('menu', 'home')];
  await id(page, 'to-settings').click();
  menu.push(await check('menu', 'settings'));
  await id(page, 'to-home').click();
  await id(page, 'to-editor').click();
  menu.push(await check('menu', 'editor'));
  await id(page, 'to-home').click();
  await takeOff(page, 'glider', 'push');
  const quiet = [await check('flight', 'flight')];
  await land(page);
  menu.push(await check('menu', 'result'));
  await id(page, 'to-replay').click();
  quiet.push(await check('flight', 'replay'));
  await id(page, 'to-home').click();
  await id(page, 'to-sample').click();
  quiet.push(await check('flight', 'sample'));
  for (const q of quiet) {
    expect(q).toBeGreaterThan(0.01);
    expect(q).toBeLessThan(Math.min(...menu));
  }
});

test.describe('タッチ', () => {
  test.use({ hasTouch: true });
  test('AC-10-06 AC-10-12 指、スペースキー、クリックの漕ぎは、数えた回数だけ同じ音が鳴り、1 倍のリプレイでも同じ回数が表示と合う', async ({ page }) => {
    await listen(page);
    await open(page);
    await begin(page);
    await id(page, 'craft-sample-prop').click();
    await id(page, 'to-launch').click();
    await id(page, 'method-push').click();
    const touch = await Touch.on(page);
    await id(page, 'launch').click();
    for (let i = 0; i < 9; i++) {
      if (i % 3 === 0) await touch.tap(200, 500);
      else if (i % 3 === 1) await page.keyboard.press('Space');
      else { await page.mouse.move(640, 300); await page.mouse.down(); await page.mouse.up(); }
      await page.waitForTimeout(400);
    }
    expect(tally(await names(page, ['button', 'go']))).toEqual({ pedal: 9 });
    await page.keyboard.down('ArrowDown');
    await expect(id(page, 'result-distance')).toBeVisible({ timeout: 30_000 });
    await page.keyboard.up('ArrowDown');
    await page.waitForTimeout(1300);
    const first = (await sound(page)).log;
    const flown = tally(first.map((l) => l.name).filter((n) => ['pedal', 'splash', 'break', 'flap', 'turn'].includes(n)));
    expect(flown).toMatchObject({ pedal: 9, splash: 1 });

    await id(page, 'to-replay').click();
    await expect(id(page, 'play')).toHaveText('再生', { timeout: 40_000 });
    const again = (await sound(page)).log.slice(first.length).filter((l) => l.name !== 'button');
    expect(tally(again.map((l) => l.name))).toEqual(flown); // カウント、発進、自己記録の音は鳴らない
    await page.waitForTimeout(300);
    const clock = await page.evaluate(() => window.probe.clock);
    /** その内容を初めて表示した描画と、音が鳴った時刻の差 */
    const late = (at: number, shown: (c: (typeof clock)[number]) => boolean) => Math.abs(at - clock.find(shown)!.at);
    // 漕ぎは、タップの回数の表示と比べる。着水などは再生の時刻と比べる（スライダーの目盛りが 0.01 秒のため、ちょうど境目なら前後どちらの描画でもよい）
    for (const l of again.filter((x) => x.name !== 'pedal')) {
      const ends = [l.time! - 0.011, Math.min(l.time! + 0.011, clock.at(-1)!.time)];
      expect(Math.min(...ends.map((t) => late(l.at, (c) => c.time >= t))), `${l.name} ${l.time}`).toBeLessThanOrEqual(100);
    }
    again.filter((l) => l.name === 'pedal').forEach((l, n) => expect(late(l.at, (c) => c.taps > n), `${n} 回目のタップ`).toBeLessThanOrEqual(100));
    expect((await page.evaluate(() => window.__birdman!.operation()))!.tapCount).toBe(9);
  });

  test('AC-10-06 AC-10-12 足がペダルに乗る前と、体力が尽きた後は、指、スペースキー、クリックのどれでも鳴らず、リプレイでは表示だけが出る', async ({ page }) => {
    test.setTimeout(120_000);
    await listen(page);
    await open(page);
    await begin(page);
    const touch = await Touch.on(page);
    await takeOff(page, 'prop', 'run');
    const pedals = async () => (await names(page)).filter((n) => n === 'pedal').length;
    /** 進めた後、描画を待つ。1 回の描画の間に続けて進めると、設計のとおり、最後の 0.25 秒より前の音は省かれる */
    const go = async (seconds: number) => {
      await advance(page, seconds);
      await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
    };
    /** 3 つの道具で 1 回ずつ。時間は止めてあり、1 回ごとに 0.4 秒進める */
    const each = async () => {
      await touch.tap(200, 500);
      await page.waitForTimeout(100);
      await go(0.4);
      await page.keyboard.press('Space');
      await go(0.4);
      await page.mouse.move(640, 300);
      await page.mouse.down();
      await page.mouse.up();
      await go(0.4);
    };
    await each();
    expect((await state(page)).postureBlend).toBeLessThan(1);
    expect(await pedals()).toBe(0);
    while ((await state(page)).postureBlend < 1) await go(0.1);
    await each();
    expect(await pedals()).toBe(3);
    let n = 3;
    for (; !(await state(page)).exhausted; n++) {
      await page.keyboard.press('Space');
      await go(1 / 3);
      expect(n).toBeLessThan(200);
    }
    expect(await pedals()).toBe(n);
    expect(await page.evaluate(() => window.__birdman!.result())).toBeNull();
    await each();
    expect(await pedals()).toBe(n);
    // 再生を短くするため、機首を下げて早く着水させる
    await page.keyboard.down('ArrowDown');
    await land(page);
    await page.keyboard.up('ArrowDown');
    await page.waitForTimeout(1300);

    const before = (await sound(page)).log.length;
    await scale(page, 1);
    await id(page, 'to-replay').click();
    // 走っている間のタップは、表示に出るが、鳴らない
    await page.waitForFunction(() => (window.__birdman!.operation()?.tapCount ?? 0) >= 3);
    expect((await sound(page)).log.slice(before).filter((l) => l.name === 'pedal')).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('silent-taps.png') });
    await expect(id(page, 'play')).toHaveText('再生', { timeout: 60_000 });
    expect((await sound(page)).log.slice(before).filter((l) => l.name === 'pedal')).toHaveLength(n);
    expect((await page.evaluate(() => window.__birdman!.operation()))!.tapCount).toBe(n + 6);
  });
});

test('AC-10-07 AC-10-08 AC-10-09 AC-10-10 機体に合う音だけが鳴り、更新の音は自己記録を更新した結果の画面だけで 1 回鳴る', async ({ page }) => {
  await listen(page);
  await withDesigns(page, [bigArms, weakWing]);
  await open(page);
  await begin(page);
  let seen = 0;
  /** 発進から結果までに鳴った音 */
  const fly = async (craft: string, method: 'push' | 'catapult', tap: boolean) => {
    await id(page, `craft-${craft}`).click();
    await id(page, 'to-launch').click();
    await launch(page, method);
    // 発進台を離れるまでは、腕を振らない
    for (let i = 0; i < 30 && tap && (await screen(page)) === 'flight'; i++) {
      await page.keyboard.press('Space');
      await advance(page, 0.1);
      await page.waitForTimeout(90);
    }
    for (let i = 0; i < 40 && (await screen(page)) === 'flight'; i++) await advance(page, 0.2);
    if ((await screen(page)) === 'flight') await land(page);
    await page.waitForTimeout(1300);
    const all = (await sound(page)).log.map((l) => l.name);
    const mine = tally(all.slice(seen).filter((n) => n !== 'button' && n !== 'go'));
    seen = all.length;
    return mine;
  };
  const home = () => id(page, 'to-home').click();
  const body = await fly('sample-body', 'push', true);
  expect(body).toMatchObject({ splash: 1, best: 1 });
  expect(body.flap).toBeGreaterThan(0);
  expect(Object.keys(body).sort()).toEqual(['best', 'flap', 'splash']);
  // 結果からリプレイを見て戻っても、もう一度は鳴らない
  await scale(page, 1);
  await id(page, 'to-replay').click();
  await expect(id(page, 'play')).toHaveText('再生', { timeout: 40_000 });
  await id(page, 'to-back').click();
  await page.waitForTimeout(1200);
  const after = (await sound(page)).log.map((l) => l.name).slice(seen);
  expect(tally(after.filter((n) => n !== 'button'))).toEqual({ flap: body.flap, splash: 1 });
  seen += after.length;
  await home();
  // 滑空機はタップしても鳴らず、記録を更新する
  expect(await fly('sample-glider', 'push', true)).toEqual({ splash: 1, best: 1 });
  await home();
  // 更新しなかった飛行
  expect((await fly('sample-body', 'push', false)).best).toBeUndefined();
  await home();
  const broken = await fly('weak', 'catapult', false);
  expect(broken.break).toBeGreaterThan(0);
  expect(broken).toMatchObject({ splash: 1 });
  await home();
  const retired = await fly('big-arms', 'push', false);
  expect((await page.evaluate(() => window.__birdman!.result()!)).outcome).toBe('retired');
  expect([retired.best, retired.splash]).toEqual([undefined, undefined]);
  await home();
  // サンプル飛行は、記録を消した端末でも鳴らさない
  await page.evaluate(() => localStorage.removeItem('birdman.records'));
  await id(page, 'craft-sample-glider').click();
  await id(page, 'to-sample').click();
  await advance(page, 900);
  await page.waitForTimeout(1200);
  expect(await screen(page)).toBe('sampleEnd');
  const sample = (await sound(page)).log.map((l) => l.name).slice(seen);
  expect(tally(sample.filter((n) => n !== 'button' && n !== 'go'))).toEqual({ splash: 1 });
});

test('AC-10-11 どの画面でも、ボタンは 1 回押すごとに 1 回だけ鳴り、押せないボタンと、ボタンでない所では鳴らない', async ({ page }) => {
  await listen(page);
  await open(page);
  await begin(page);
  const count = async () => (await names(page, [])).filter((n) => n === 'button').length;
  const one = async (name: string, how: 'click' | 'key' = 'click') => {
    const was = await count();
    if (how === 'click') await id(page, name).click(); else { await id(page, name).focus(); await page.keyboard.press('Enter'); }
    expect((await count()) - was, name).toBe(1);
  };
  expect(await count()).toBe(0); // 見出しのクリック
  await one('craft-sample-glider');
  await one('to-settings', 'key');
  await one('to-home');
  await one('to-editor');
  const was = await count();
  const undo = page.locator('button:disabled').first();
  await expect(undo).toBeVisible();
  const box = (await undo.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(await count()).toBe(was);
  await one('to-home');
  await one('to-launch');
  await one('method-catapult');
  await scale(page, 0);
  await one('launch');
  await page.mouse.click(640, 300);
  await one('abort');
  await takeOff(page, 'body', 'push');
  await land(page);
  for (const name of ['to-replay', 'play', 'speed', 'view-toggle', 'to-back', 'retry', 'to-home', 'to-replays', 'to-home']) await one(name);
});

test('AC-10-13 リプレイは、停止で飛行の音が消え、再開で戻る。位置を変えても間の音は鳴らず、環境音は新しい位置に合う。4 倍でも鳴り続けない', async ({ page }) => {
  await listen(page);
  await open(page);
  await begin(page);
  await levels(page, 'none', 'large');
  await takeOff(page, 'prop', 'push');
  for (let i = 0; i < 16; i++) { await page.keyboard.press('Space'); await advance(page, 0.5); }
  await land(page);
  await scale(page, 1);
  await id(page, 'to-replay').click();
  await expect.poll(() => peak(page, 0.1)).toBeGreaterThan(0.01);
  await id(page, 'play').click();
  await page.waitForTimeout(500);
  // BGM が「なし」なので、飛行の音が残っていれば出力に出る
  expect(await peak(page, 0.05)).toBeLessThan(0.0005);
  expect(await sound(page)).toMatchObject({ ambience: null, active: 0 });
  const stopped = (await names(page)).length;
  for (const t of [7, 1, 5, 2]) await id(page, 'seek').fill(String(t));
  await page.waitForTimeout(300);
  expect((await names(page)).length).toBe(stopped);
  expect(await peak(page, 0.05)).toBeLessThan(0.0005);
  await id(page, 'play').click();
  await expect.poll(() => peak(page, 0.1)).toBeGreaterThan(0.01);

  // 再生しながら前後へ動かす。鳴る音は、移った先より後の出来事だけ
  for (const t of [7.2, 0.5, 6.2]) {
    const from = (await sound(page)).log.length;
    await id(page, 'seek').fill(String(t));
    await page.waitForTimeout(450);
    const { s, r } = await page.evaluate(() => ({ s: window.__birdman!.sound(), r: window.__birdman!.replayState()! }));
    for (const l of s.log.slice(from).filter((x) => x.name !== 'button' && x.time !== null)) {
      expect(l.time!).toBeGreaterThanOrEqual(t - 0.02);
      expect(l.time!).toBeLessThanOrEqual(r.time + 0.02);
    }
    expect(Math.abs(s.ambience!.water - Math.exp(-Math.max(0, r.position.y) / 8))).toBeLessThan(0.05);
  }
  for (const speed of ['2 倍', '4 倍']) {
    await id(page, 'speed').click();
    await expect(id(page, 'speed')).toHaveText(speed);
    await id(page, 'seek').fill('0');
    await page.waitForTimeout(700);
    expect(await peak(page, 0.6)).toBeLessThan(1);
  }
  const end = await page.evaluate(() => window.__birdman!.result()!.time);
  await id(page, 'seek').fill(String(end - 3));
  await expect(id(page, 'play')).toHaveText('再生', { timeout: 20_000 });
  await page.waitForTimeout(1400);
  expect(await peak(page, 0.1)).toBeLessThan(0.0005);
  expect(await page.evaluate(() => window.probe.live.size)).toBe(0);
});

test('AC-10-14 AC-10-15 音量を画面で別々に選べ、鳴っている音に 0.5 秒以内に効き、再読み込みしても残る。段階 9 の設定は失われない', async ({ page }) => {
  await listen(page);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('old')) return;
    sessionStorage.setItem('old', '1');
    localStorage.setItem('birdman.settings', JSON.stringify({ schema: 1, invertPitch: true, wind: false, quality: 'low', turnDistance: 1000 }));
  });
  await open(page);
  await begin(page);
  await id(page, 'to-settings').click();
  const [bgm, sfx] = [id(page, 'bgm-level'), id(page, 'sfx-level')];
  for (const s of [bgm, sfx]) expect(await s.locator('option').allTextContents()).toEqual(['なし', '小', '中', '大']);
  await expect(bgm).toHaveValue('small');
  await expect(sfx).toHaveValue('medium');
  await expect(id(page, 'invert-pitch')).toBeChecked();
  await expect(id(page, 'wind-enabled')).not.toBeChecked();
  await expect(id(page, 'quality')).toHaveValue('low');
  await expect(id(page, 'turn-distance')).toHaveValue('1000');
  // 1 周のうちで大きさが変わるため、選ぶ前後のすぐ近くで比べる。段階の間は 1.7 倍以上ある
  await bgm.selectOption('none');
  await page.waitForTimeout(500);
  expect(await peak(page, 0.05)).toBeLessThan(0.0005);
  const heard: number[] = [];
  for (const level of ['small', 'medium', 'large'] as const) {
    await bgm.selectOption(level);
    await page.waitForTimeout(1900);
    heard.push(await peak(page, 0.7));
  }
  expect(heard[0]!).toBeGreaterThan(0.01);
  expect(heard[2]!).toBeGreaterThan(heard[0]! * 1.5);
  await bgm.selectOption('small');
  await page.waitForTimeout(500);
  expect(await peak(page, 0.05)).toBeLessThan(heard[2]! * 0.5);
  await expect(sfx).toHaveValue('medium');
  // 効果音を「なし」にしても BGM は続く
  await sfx.selectOption('none');
  await page.waitForTimeout(500);
  expect(await sound(page)).toMatchObject({ bgm: true, levels: { bgm: 'small', sfx: 'none' } });
  expect(await peak(page, 0.5)).toBeGreaterThan(0.005);
  await bgm.selectOption('large');
  await open(page);
  await begin(page);
  expect((await sound(page)).levels).toEqual({ bgm: 'large', sfx: 'none' });
  await id(page, 'to-settings').click();
  await expect(bgm).toHaveValue('large');
  await expect(sfx).toHaveValue('none');
  await expect(id(page, 'turn-distance')).toHaveValue('1000');
  // 両方「なし」では、飛んでも何も出ない
  await bgm.selectOption('none');
  await id(page, 'to-home').click();
  await takeOff(page, 'prop', 'push');
  await page.keyboard.press('Space');
  await advance(page, 1);
  await page.waitForTimeout(600);
  expect(await peak(page, 0.1)).toBe(0);
  expect(await page.evaluate(() => window.probe.live.size)).toBe(0);
});

test('AC-10-16 AC-10-18 音を鳴らせない 4 つの環境でも、発進から再挑戦まで遊べ、エラーも警告も出ず、結果は音ありと音量なしとも一致する', async ({ browser }) => {
  test.setTimeout(150_000);
  const results: string[] = [];
  for (const kind of ['ある', '音量なし', 'AudioContext がない', '作れない', 'resume を拒む', '途中で部品を作れない'] as const) {
    const page = await browser.newPage();
    const messages: string[] = [];
    page.on('pageerror', (e) => messages.push(e.message));
    page.on('console', (m) => { if (!/GPU stall|GL Driver/.test(m.text())) messages.push(`${m.type()} ${m.text()}`); });
    await page.addInitScript((k) => {
      localStorage.setItem('birdman.settings', JSON.stringify({ schema: 1, invertPitch: false, wind: false, quality: 'low', turnDistance: 500, bgm: k === '音量なし' ? 'none' : 'large', sfx: k === '音量なし' ? 'none' : 'large' }));
      const w = window as unknown as Record<string, unknown>;
      if (k === 'AudioContext がない') { delete w.AudioContext; delete w.OfflineAudioContext; delete w.webkitAudioContext; }
      if (k === '作れない') w.AudioContext = class { constructor() { throw new DOMException('作れない', 'NotSupportedError'); } };
      if (k === 'resume を拒む') {
        AudioContext.prototype.resume = () => Promise.reject(new DOMException('拒否', 'NotAllowedError'));
        Object.defineProperty(AudioContext.prototype, 'state', { get: () => 'suspended' });
      }
      if (k === '途中で部品を作れない') AudioContext.prototype.createOscillator = () => { throw new DOMException('失敗', 'InvalidStateError'); };
    }, kind);
    await open(page);
    const flown: unknown[] = [];
    await takeOff(page, 'prop', 'push');
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press('Space');
        await advance(page, 0.6);
      }
      flown.push(await state(page));
      await land(page);
      flown.push(await page.evaluate(() => window.__birdman!.result()));
      if (round === 1) break;
      await id(page, 'retry').click();
      await launch(page, 'catapult');
    }
    await id(page, 'to-replay').click();
    await id(page, 'play').click();
    await id(page, 'to-home').click();
    const status = await sound(page);
    expect(status.state, kind).toBe(kind === 'ある' || kind === '音量なし' ? 'running' : kind === 'resume を拒む' ? 'waiting' : 'off');
    if (kind === 'ある') expect(status.log.length).toBeGreaterThan(15); else expect(status.log.length, kind).toBeLessThan(5);
    expect(messages, kind).toEqual([]);
    results.push(JSON.stringify(flown));
    await page.close();
  }
  expect(new Set(results).size).toBe(1);
});

test('AC-10-17 隠れると 0.5 秒以内に全部止まり、戻るとその画面の音だけが鳴る。発進と中断を 10 回繰り返しても、鳴り続ける音が増えない', async ({ page }) => {
  await listen(page);
  await open(page);
  await begin(page);
  await takeOff(page, 'prop', 'push');
  await scale(page, 1);
  await page.keyboard.press('Space');
  await page.waitForTimeout(700);
  expect((await sound(page)).ambience).not.toBeNull();
  await hide(page, true);
  await page.waitForTimeout(450);
  expect(await page.evaluate(() => window.probe.context!.state)).toBe('suspended');
  expect(await sound(page)).toMatchObject({ state: 'paused', ambience: null, bgm: false });
  const was = (await names(page)).length;
  for (let i = 0; i < 3; i++) await page.keyboard.press('Space');
  await hide(page, false);
  await expect.poll(async () => (await sound(page)).state).toBe('running');
  await expect.poll(() => peak(page, 0.2)).toBeGreaterThan(0.005);
  expect((await sound(page)).ambience).not.toBeNull();
  // 隠れていた間の音を、まとめて鳴らさない
  expect((await names(page)).length).toBe(was);
  // 隠れている間に止まったままの画面でも、ホームへ戻れば飛行の音は残らない
  await id(page, 'abort').click();
  await page.waitForTimeout(500);
  expect(await sound(page)).toMatchObject({ ambience: null, active: 0, bgm: true });

  await levels(page, 'none', 'large');
  for (let i = 0; i < 10; i++) {
    await takeOff(page, 'prop', 'catapult');
    await page.keyboard.press('Space');
    await advance(page, 0.4);
    await page.waitForTimeout(80);
    await id(page, 'abort').click();
  }
  await page.waitForTimeout(500);
  expect(await peak(page, 0.05)).toBeLessThan(0.0005);
  expect(await page.evaluate(() => window.probe.live.size)).toBe(0);
  for (const from of ['to-sample', 'replay'] as const) {
    if (from === 'replay') {
      await takeOff(page, 'glider', 'push');
      await land(page);
    }
    await scale(page, 1);
    await id(page, from === 'replay' ? 'to-replay' : from).click();
    await expect.poll(() => peak(page, 0.1), from).toBeGreaterThan(0.005);
    await id(page, from === 'replay' ? 'to-home' : 'abort').click();
    await page.waitForTimeout(500);
    expect(await peak(page, 0.05), from).toBeLessThan(0.0005);
  }
});

test('AC-10-21 すべての画面を回って飛んでも、開いた場所の外への通信も、音声ファイルの取得もない', async ({ page }) => {
  const urls: string[] = [];
  page.on('request', (r) => urls.push(r.url()));
  await open(page);
  await begin(page);
  await levels(page, 'large', 'large');
  await id(page, 'to-editor').click();
  await id(page, 'to-home').click();
  await takeOff(page, 'prop', 'push');
  await land(page);
  await id(page, 'to-replay').click();
  await page.waitForTimeout(500);
  await id(page, 'to-home').click();
  await id(page, 'to-sample').click();
  await advance(page, 400);
  await page.waitForTimeout(1000);
  const out = urls.filter((u) => !u.startsWith('http://127.0.0.1:4173/') && !/^(blob|data):/.test(u));
  expect(out).toEqual([]);
  expect(urls.filter((u) => /\.(mp3|wav|ogg|m4a|aac|flac|opus|mid)|^data:audio/i.test(u))).toEqual([]);
});

// ---- 波形 ----

const RATE = 44100;
/** ゲームと同じ経路で書き出した波形 */
const wave = async (page: Page, name: RenderName, o: RenderOptions = {}): Promise<Float32Array> => {
  const { wav } = await page.evaluate(([n, x]) => window.__birdman!.renderSound(n, { ...x, wav: true }), [name, o] as const);
  const b = Buffer.from(wav!, 'base64').subarray(44);
  return Float32Array.from({ length: b.length / 2 }, (_, i) => b.readInt16LE(i * 2) / 32767);
};
const top = (d: Float32Array): number => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (d: Float32Array): number => Math.sqrt(d.reduce((a, v) => a + v * v, 0) / d.length);
/** 0 を横切る回数（毎秒）。高い音ほど多い */
const crossings = (d: Float32Array): number => { let n = 0; for (let i = 1; i < d.length; i++) if (d[i - 1]! < 0 !== d[i]! < 0) n++; return n / (d.length / RATE); };
/** 大きさの波の 1 秒あたりの数。20〜50 Hz までの刻みを数える */
const pulses = (d: Float32Array): number => {
  const n = Math.round(RATE / 200);
  const e = Array.from({ length: Math.floor(d.length / n) }, (_, i) => rms(d.subarray(i * n, (i + 1) * n)));
  const mean = e.reduce((a, v) => a + v, 0) / e.length;
  // 自己相関が最も高くなる間隔
  const score = (lag: number): number => { let s = 0; for (let i = 0; i + lag < e.length; i++) s += (e[i]! - mean) * (e[i + lag]! - mean); return s / (e.length - lag); };
  let best = 8;
  for (let lag = 8; lag < 130; lag++) if (score(lag) > score(best) * 1.1) best = lag;
  return 200 / best;
};

test('AC-10-03 AC-10-04 AC-10-06 AC-10-08 AC-10-09 AC-10-14 書き出した波形の大きさ、高さ、長さが基準に合う', async ({ page }) => {
  await open(page);
  // 漕ぎ: 0.2 秒以下で、1 秒に 3 回でも次の音の前に最大の 10% 以下まで下がる
  const pedal = await wave(page, 'pedal');
  const loud = [...pedal.keys()].filter((i) => Math.abs(pedal[i]!) > top(pedal) * 0.1);
  expect(pedal.length / RATE).toBeLessThanOrEqual(0.2);
  expect(loud.at(-1)! / RATE).toBeLessThan(0.2);
  expect(loud[0]! / RATE).toBeLessThan(0.01);

  // 初期値の音量で、カウントと漕ぎは飛行中の BGM より大きい。飛行中の BGM はホームより小さい
  const normal: RenderOptions = { bgm: 'small', sfx: 'medium' };
  const [quiet, menu] = [await wave(page, 'flightBgm', normal), await wave(page, 'bgm', normal)];
  for (const name of ['count', 'pedal'] as const) expect(top(await wave(page, name, normal)), name).toBeGreaterThan(top(quiet));
  expect(rms(quiet)).toBeLessThan(rms(menu));
  expect(top(quiet)).toBeLessThan(top(menu));
  expect(top(quiet)).toBeGreaterThan(0.005);
  // AC-10-02 つなぎ目の後の波形が、始まりと 1 標本もずれずに同じになる
  const loop = Math.round((128 / 3) * RATE);
  const [a, b] = [menu.subarray(Math.round(0.9 * RATE), Math.round(0.99 * RATE)), menu.subarray(loop)];
  const gap = (shift: number): number => a.reduce((s, v, i) => s + Math.abs(v - (b[Math.round(0.9 * RATE) + i + shift] ?? 0)), 0) / a.length;
  let best = 0;
  for (let s = -400; s <= 400; s++) if (gap(s) < gap(best)) best = s;
  expect(Math.abs(best) / RATE).toBeLessThan(0.02);
  expect(gap(best)).toBeLessThan(rms(a) * 0.05);

  const air = (height: number, airspeed: number, propRpm = 0) => ({ air: { height, airspeed, propRpm } });
  const wind = [], water = [], prop = [];
  for (const v of [5, 8, 12]) wind.push(await wave(page, 'wind', air(1e9, v)));
  for (const h of [10, 5, 1]) water.push(await wave(page, 'water', air(h, 0)));
  for (const rpm of [60, 120, 180]) prop.push(await wave(page, 'prop', air(1e9, 0, rpm)));
  for (const i of [1, 2]) {
    expect(rms(wind[i]!)).toBeGreaterThan(rms(wind[i - 1]!) * 1.1);
    expect(crossings(wind[i]!)).toBeGreaterThan(crossings(wind[i - 1]!) * 1.05);
    expect(rms(water[i]!)).toBeGreaterThan(rms(water[i - 1]!) * 1.1);
    expect(pulses(prop[i]!)).toBeGreaterThan(pulses(prop[i - 1]!) * 1.2);
  }
  expect(top(await wave(page, 'prop', air(1e9, 0, 0)))).toBe(0);

  // 段階ごとに大きくなり、なしでは無音。効果音の設定は環境音に効き、BGM の設定は効かない
  const step: Level[] = ['none', 'small', 'medium', 'large'];
  for (const [name, key, other] of [['pedal', 'sfx', 'bgm'], ['wind', 'sfx', 'bgm'], ['flightBgm', 'bgm', 'sfx']] as const) {
    const v = [];
    for (const level of step) v.push(top(await wave(page, name, { [key]: level, [other]: 'none' })));
    expect(v[0], name).toBe(0);
    for (const i of [1, 2, 3]) expect(v[i]!, name).toBeGreaterThan(v[i - 1]! * 1.3);
    expect(top(await wave(page, name, { [key]: 'large', [other]: 'large' })), name).toBe(v[3]);
  }

  // 折り返し、破損、着水、カウント、発進は、互いに違う音
  const shots = ['count', 'go', 'turn', 'break', 'splash', 'pedal', 'flap'] as const;
  const sounds = [];
  for (const n of shots) sounds.push({ n, d: await wave(page, n) });
  for (const x of sounds) for (const y of sounds) {
    if (x.n >= y.n) continue;
    const [len, pitch] = [x.d.length / y.d.length, crossings(x.d) / crossings(y.d)];
    expect(Math.max(len, 1 / len, pitch, 1 / pitch), `${x.n} と ${y.n}`).toBeGreaterThan(1.15);
  }
});

type Op = ['play', OneShot] | ['scene', 'menu' | 'flight'] | ['cut'] | ['setLevels', Level, Level] | ['setHidden', boolean] | ['ambience', { height: number; airspeed: number; propRpm: number } | null];
/** scene は、鳴り始める前からの場面 */
interface Take { seconds: number; levels: [Level, Level]; scene?: 'menu' | 'flight'; ops: [at: number, ...Op][] }
/** SoundEngine をそのまま OfflineAudioContext で動かし、途中で操作した波形を 1 標本ずつ得る */
const engineReady = async (page: Page) => {
  const out = await build({ configFile: false, logLevel: 'silent', build: { write: false, lib: { entry: 'src/audio/engine.ts', formats: ['iife'], name: 'BirdmanSound' } } });
  const { code } = (Array.isArray(out) ? out[0]! : out as Extract<typeof out, { output: unknown }>).output[0];
  await page.addScriptTag({ content: `${code}\nwindow.BirdmanSound = BirdmanSound;` });
  await page.evaluate(() => {
    const { SoundEngine } = (window as unknown as { BirdmanSound: typeof import('../../src/audio/engine') }).BirdmanSound;
    (window as unknown as { take: unknown }).take = async (t: Take) => {
      const ac = new OfflineAudioContext(1, Math.round(t.seconds * 44100), 44100);
      const fake = new Proxy(ac, {
        get: (o, k) => {
          if (k === 'state') return 'running';
          if (k === 'resume' || k === 'suspend' || k === 'close') return () => Promise.resolve();
          const v = Reflect.get(o, k, o) as unknown;
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(o) : v;
        },
        set: () => true,
      });
      const engine = new SoundEngine({ createContext: () => fake as unknown as AudioContext, Offline: OfflineAudioContext, activated: () => true, now: () => ac.currentTime * 1000, later: () => {} });
      engine.setLevels('large', 'large');
      engine.scene(t.scene ?? 'menu');
      if (t.levels[0] !== 'none') {
        engine.unlock();
        while (!engine.status().bgm) await new Promise((r) => { setTimeout(r, 20); });
        engine.setLevels(...t.levels);
      } else {
        engine.setLevels(...t.levels);
        engine.unlock();
      }
      const at = new Map<number, Op[]>();
      for (const [s, ...op] of t.ops) at.set(s, [...(at.get(s) ?? []), op as Op]);
      const run = (ops: Op[]) => { for (const [name, ...a] of ops) (engine[name] as (...x: unknown[]) => void)(...a); };
      for (const [s, ops] of at) { if (s === 0) run(ops); else void ac.suspend(s).then(() => { run(ops); return ac.resume(); }); }
      const data = (await ac.startRendering()).getChannelData(0);
      let text = '';
      const bytes = new Uint8Array(data.buffer);
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    };
  });
};
const take = async (page: Page, t: Take): Promise<Float32Array> => {
  const b = Buffer.from(await page.evaluate((x) => (window as unknown as { take: (t: Take) => Promise<string> }).take(x), t), 'base64');
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
/** from 秒から to 秒までの、隣り合う標本の差の最大 */
const jump = (d: Float32Array, from = 0, to = d.length / RATE): number => {
  let m = 0;
  for (let i = Math.max(1, Math.round(from * RATE)); i < Math.min(d.length, to * RATE); i++) m = Math.max(m, Math.abs(d[i]! - d[i - 1]!));
  return m;
};
const SHOTS: OneShot[] = ['count', 'go', 'pedal', 'flap', 'turn', 'break', 'splash', 'best', 'button'];

test('AC-10-19 効果音は、始まりと終わりと、どこで止めても、音量を変えても、普通に鳴らすときより大きな段差を出さない', async ({ page }) => {
  await open(page);
  await engineReady(page);
  for (const name of SHOTS) {
    const plain = await take(page, { seconds: 1.5, levels: ['none', 'large'], ops: [[0.1, 'play', name]] });
    expect(top(plain), name).toBeGreaterThan(0.05);
    const first = plain.findIndex((v) => v !== 0);
    const last = plain.length - 1 - [...plain].reverse().findIndex((v) => v !== 0);
    expect(Math.abs(plain[first]!), `${name} の始まり`).toBeLessThan(0.005);
    expect(Math.abs(plain[last]!), `${name} の終わり`).toBeLessThan(0.005);
    const limit = jump(plain) * 1.0001; // 浮動小数の丸めの分
    const length = (last - first) / RATE;
    for (const part of [0.03, 0.15, 0.3, 0.6, 0.9]) {
      const at = 0.11 + length * part;
      for (const op of [['cut'], ['scene', 'menu'], ['setHidden', true], ['setLevels', 'none', 'none'], ['setLevels', 'none', 'small']] as Op[]) {
        // 画面が変わると音が切れるよう、飛行の場面から始める
        const d = await take(page, { seconds: 1.5, levels: ['none', 'large'], scene: 'flight', ops: [[0.1, 'play', name], [at, ...op]] });
        expect(jump(d), `${name} を ${at.toFixed(3)} 秒で ${op.join()}`).toBeLessThanOrEqual(limit);
        // 隠れたときは 50 ミリ秒後に処理全体が止まる。その時に残る値も段差になる
        if (op[0] === 'setHidden') expect(top(d.subarray(Math.round((at + 0.05) * RATE)))).toBeLessThanOrEqual(limit);
        if (name !== 'button' && op[0] === 'cut') expect(top(d.subarray(Math.round((at + 0.1) * RATE))), `${name} は止まる`).toBe(0);
      }
    }
  }
});

test('AC-10-19 BGM は、始まり、つなぎ目、音量、場面、停止で段差を出さない', async ({ page }) => {
  test.setTimeout(120_000); // 1 周分を書き出す
  await open(page);
  await engineReady(page);
  // BGM: 1 周とつなぎ目
  for (const kind of ['menu', 'flight'] as const) {
    const whole = await take(page, { seconds: 44, levels: ['large', 'none'], scene: kind, ops: [] });
    const loop = 128 / 3;
    const limit = jump(whole, 2, loop - 0.5) * 1.0001;
    expect(jump(whole, 0, 1), `${kind} の始まり`).toBeLessThanOrEqual(limit);
    expect(jump(whole, loop - 0.1, loop + 0.1), `${kind} のつなぎ目`).toBeLessThanOrEqual(limit);
    for (const at of [1.37, 2.03, 3.51]) {
      const ops: Op[] = [['setLevels', 'none', 'none'], ['setLevels', 'small', 'none'], ['setHidden', true]];
      for (const op of ops) {
        const d = await take(page, { seconds: at + 0.7, levels: ['large', 'none'], scene: kind, ops: [[at, ...op]] });
        expect(jump(d, at - 0.01), `${kind} ${at} 秒で ${op.join()}`).toBeLessThanOrEqual(limit);
        if (op[1] !== 'small') expect(top(d.subarray(Math.round((at + 0.5) * RATE)))).toBeLessThan(0.0001);
      }
      const up = await take(page, { seconds: at + 0.7, levels: ['small', 'none'], scene: kind, ops: [[at, 'setLevels', 'large', 'none']] });
      expect(jump(up, at - 0.01), `${kind} ${at} 秒で大`).toBeLessThanOrEqual(limit);
    }
  }
  const ref = jump(await take(page, { seconds: 8, levels: ['large', 'none'], ops: [] }), 1);
  for (const [from, to] of [['menu', 'flight'], ['flight', 'menu']] as const) {
    expect(jump(await take(page, { seconds: 4, levels: ['large', 'none'], scene: from, ops: [[2.03, 'scene', to]] }), 1.9)).toBeLessThanOrEqual(ref);
  }
});
test('AC-10-19 環境音も、始まり、音量、停止で段差を出さず、全部を重ねても 1.0 を超えない', async ({ page }) => {
  await open(page);
  await engineReady(page);
  // 環境音は 1 つずつ。大きさと音色を急に変えた時も見る
  const still = { height: 1e9, airspeed: 0, propRpm: 0 };
  for (const [name, full, low] of [['風', { ...still, airspeed: 20 }, { ...still, airspeed: 5 }], ['水面', { ...still, height: 0 }, { ...still, height: 10 }], ['プロペラ', { ...still, propRpm: 300 }, { ...still, propRpm: 60 }]] as const) {
    const plain = await take(page, { seconds: 5, levels: ['none', 'large'], ops: [[0, 'ambience', full]] });
    const limit = jump(plain, 1) * 1.0001;
    expect(top(plain), name).toBeGreaterThan(0.05);
    expect(jump(plain, 0, 1), `${name} の始まり`).toBeLessThanOrEqual(limit);
    for (const op of [['ambience', null], ['ambience', low], ['setHidden', true], ['setLevels', 'none', 'none'], ['setLevels', 'none', 'small']] as Op[]) {
      const d = await take(page, { seconds: 3, levels: ['none', 'large'], scene: 'flight', ops: [[0, 'ambience', full], [2.01, ...op]] });
      expect(jump(d, 2), `${name} ${op.join()}`).toBeLessThanOrEqual(limit);
      if (op[1] === null || op[0] === 'setHidden') expect(top(d.subarray(Math.round(2.51 * RATE))), `${name} は 0.5 秒で消える`).toBeLessThan(0.0005);
    }
  }
  // 飛行中に同時に起こり得る音すべて。少しずつずらしても重ねても超えない
  const storm = { height: 0, airspeed: 40, propRpm: 400 };
  const all: Op[] = (['go', 'pedal', 'flap', 'turn', 'break', 'splash', 'button'] as const).map((n) => ['play', n]);
  const worst: number[] = [];
  for (const shift of [0, 0.01, 0.03]) {
    const d = await take(page, { seconds: 2.5, levels: ['large', 'large'], scene: 'flight', ops: [[0, 'ambience', storm], ...all.map((op, i): [number, ...Op] => [0.5 + i * shift, ...op])] });
    worst.push(top(d));
  }
  for (const w of worst) { expect(w).toBeGreaterThan(0.5); expect(w).toBeLessThan(1); }
  // 出力の直前は、必ず抑える曲線を通る
  const page2 = await page.context().newPage();
  await listen(page2);
  await open(page2);
  await begin(page2);
  expect(await page2.evaluate(() => window.probe.outputs.map((n) => (n instanceof WaveShaperNode ? [n.oversample, n.curve!.every((v) => Math.abs(v) < 0.99)] : n.constructor.name)))).toEqual([['none', true]]);
  await page2.close();
});

test.describe('設定の画面', () => {
  for (const [name, width, height] of [['縦 375×667', 375, 667], ['横 667×375', 667, 375], ['PC 1280×720', 1280, 720]] as const) {
    test(`AC-10-14 AC-8-08 ${name}: 音量の行が欠けず、ほかの行と重ならず、選べる`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await id(page, 'to-settings').click();
      const rows = page.locator('.setting');
      await expect(rows).toHaveCount(7);
      const list = (await page.locator('.list').boundingBox())!;
      for (let i = 0; i < 7; i++) {
        const row = rows.nth(i);
        await row.scrollIntoViewIfNeeded();
        const r = await row.evaluate((e) => {
          const box = (n: Element) => { const { left, right, top, bottom } = n.getBoundingClientRect(); return { left, right, top, bottom }; };
          return { row: box(e), parts: [...e.querySelectorAll('strong, small, select, input')].map(box), next: e.nextElementSibling && box(e.nextElementSibling) };
        });
        for (const p of r.parts) {
          expect(p.left).toBeGreaterThanOrEqual(r.row.left - 0.5);
          expect(p.right).toBeLessThanOrEqual(r.row.right + 0.5);
          expect(p.top).toBeGreaterThanOrEqual(r.row.top - 0.5);
          expect(p.bottom).toBeLessThanOrEqual(r.row.bottom + 0.5);
          // 見える範囲に全部入る
          expect(p.top).toBeGreaterThanOrEqual(list.y - 0.5);
          expect(p.bottom).toBeLessThanOrEqual(list.y + list.height + 0.5);
        }
        const [text, control] = [r.parts.slice(0, -1), r.parts.at(-1)!];
        for (const t of text) expect(t.right).toBeLessThanOrEqual(control.left + 0.5);
        if (r.next) expect(r.next.top).toBeGreaterThanOrEqual(r.row.bottom - 0.5);
      }
      await id(page, 'bgm-level').selectOption('medium');
      await id(page, 'sfx-level').selectOption('large');
      expect((await sound(page)).levels).toEqual({ bgm: 'medium', sfx: 'large' });
    });
  }
});
