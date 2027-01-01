import { type CDPSession, type Page, expect, test as base } from '@playwright/test';
import before from '../unit/fixtures/before-improve.json' with { type: 'json' };
import type { TestApi } from '../../src/app/testHook';
import { SAMPLE_ARM, SAMPLE_GLIDER } from '../../src/core/design/samples';
import type { Design } from '../../src/core/design/types';

declare global { interface Window { __birdman?: TestApi } }

/** 画面のエラーが 1 つでも出たら不合格にする */
export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await use(page);
    expect(errors).toEqual([]);
  },
});
export { expect };

export type Method = 'run' | 'push' | 'catapult';
export const METHODS: Method[] = ['run', 'push', 'catapult'];
export const id = (page: Page, name: string) => page.getByTestId(name);

/** 試験用の口を付けて開く。風は止め、発進前のカウントを省く（カウントそのものは improve.spec.ts で見る） */
export async function open(page: Page, path = './?test=1&countdown=0'): Promise<void> {
  await page.goto(path);
  await expect(id(page, 'to-launch')).toBeVisible();
  await page.evaluate(() => window.__birdman!.setOptions({ wind: { x: 0, y: 0, z: 0 } }));
}
/** ホームから発進まで、画面のボタンだけで進む。発進後は時間を止める */
export async function takeOff(page: Page, craft: string, method: Method): Promise<void> {
  await id(page, `craft-sample-${craft}`).click();
  await id(page, 'to-launch').click();
  await id(page, `method-${method}`).click();
  await page.evaluate(() => window.__birdman!.setTimeScale(0));
  await id(page, 'launch').click();
  await expect(id(page, 'flight-view')).toBeVisible();
}
export const advance = (page: Page, seconds: number) => page.evaluate((s) => window.__birdman!.advance(s), seconds);
export const state = (page: Page) => page.evaluate(() => window.__birdman!.state()!);
export const land = async (page: Page): Promise<number> => {
  await advance(page, 900);
  await expect(id(page, 'result-distance')).toBeVisible();
  return page.evaluate(() => window.__birdman!.result()!.distance);
};
/** 機首の角度と、上から見た向き（度）。上と右が正 */
export const angles = async (page: Page): Promise<{ pitch: number; heading: number; deg: Record<string, number> }> => {
  const s = await state(page);
  const { x, y, z, w } = s.q;
  const f = { x: -2 * (x * z + w * y), y: -2 * (y * z - w * x), z: -(1 - 2 * (x * x + y * y)) };
  return {
    pitch: (Math.asin(f.y) * 180) / Math.PI, heading: (Math.atan2(f.x, -f.z) * 180) / Math.PI,
    deg: Object.fromEntries(s.controls.map((c) => [c.partId, c.deg])),
  };
};

/** 実際のタッチ入力。points は、いま画面に触れているすべての指 */
export class Touch {
  private constructor(private readonly cdp: CDPSession) {}
  static async on(page: Page): Promise<Touch> { return new Touch(await page.context().newCDPSession(page)); }
  private send(type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number; id: number }[]) {
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  }
  start(...p: { x: number; y: number; id: number }[]) { return this.send('touchStart', p); }
  move(...p: { x: number; y: number; id: number }[]) { return this.send('touchMove', p); }
  /** 指を離す。p を渡すと、その指だけを離す（Chromium の実際の動きに合わせる） */
  end(...p: { x: number; y: number; id: number }[]) { return this.send('touchEnd', p); }
  /** 描画の遅い環境でも長押しにならないよう、離す指示を待たずに続けて送る */
  async tap(x: number, y: number): Promise<void> { await Promise.all([this.start({ x, y, id: 0 }), this.end()]); }
  /** 置いた指を動かして、そのまま止める */
  async drag(x: number, y: number, dx: number, dy: number): Promise<void> {
    await this.start({ x, y, id: 0 });
    for (let i = 1; i <= 4; i++) await this.move({ x: x + (dx * i) / 4, y: y + (dy * i) / 4, id: 0 });
  }
}
/** 1280×720 の画面で、マウスのカーソルを、この操作の量になる位置へ動かす（設計 16.1 の式の逆）。先に中央 (640, 360) を通る */
export async function steerMouse(page: Page, c: { pitch: number; turn: number }): Promise<void> {
  const size = Math.hypot(c.turn, c.pitch);
  const k = size === 0 ? 0 : (16 + size * (200 - 16)) / size;
  await page.mouse.move(640, 360);
  await page.mouse.move(640 + c.turn * k, 360 - c.pitch * k);
}
/** 要素の中心を指で触る */
export async function press(page: Page, touch: Touch, name: string): Promise<void> {
  const box = (await id(page, name).boundingBox())!;
  await touch.tap(box.x + box.width / 2, box.y + box.height / 2);
}

/** 保存済みの機体がある状態で始める。再読み込みでは、画面での変更を残す */
export const withDesigns = (page: Page, designs: Design[]) => page.addInitScript((items) => {
  if (sessionStorage.getItem('designs')) return;
  sessionStorage.setItem('designs', '1');
  localStorage.setItem('birdman.designs', JSON.stringify({ schema: 1, items }));
}, designs);
/** 端末に保存された機体 */
export const savedDesigns = (page: Page): Promise<Design[]> =>
  page.evaluate(() => (JSON.parse(localStorage.getItem('birdman.designs') ?? '{"items":[]}') as { items: Design[] }).items);
/** 発進の画面から発進する。発進後は時間を止める */
export async function launch(page: Page, method: Method): Promise<void> {
  await id(page, `method-${method}`).click();
  await page.evaluate(() => window.__birdman!.setTimeScale(0));
  await id(page, 'launch').click();
  await expect(id(page, 'flight-view')).toBeVisible();
}
/** 数値の欄に入力して確定する */
export async function enter(page: Page, name: string, value: number): Promise<void> {
  await id(page, name).fill(String(value));
  await id(page, name).blur();
}
export const numberIn = async (page: Page, name: string): Promise<number> => Number.parseFloat((await id(page, name).textContent())!.replace(/^[^\d-]*/, ''));

/** 設計画面で作れる寸法の機体。既定の限界のままで、肩のけがと翼の破損が起きる */
export const bigArms: Design = { ...structuredClone(SAMPLE_ARM), id: 'big-arms', name: '大きな羽' };
for (const p of bigArms.parts) if (p.id.startsWith('feather')) Object.assign(p, { span: 3, chord: 0.6, material: 'carbon' });
export const weakWing: Design = { ...structuredClone(SAMPLE_GLIDER), id: 'weak', name: '弱い翼', parts: structuredClone(SAMPLE_GLIDER.parts).filter((p) => p.id !== 'brace-left') };
Object.assign(weakWing.parts.find((p) => p.id === 'wing')!, { material: 'foam' });

/** 改善前のリプレイを n 件、端末に保存する */
export const putOldReplays = (page: Page, n: number) => page.evaluate(({ replay, count }) => new Promise<void>((ok, ng) => {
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
export const stored = (page: Page) => page.evaluate(() => new Promise<{ local: Record<string, string>; replays: string[] }>((ok, ng) => {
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

export interface Box { name: string; x: number; y: number; w: number; h: number }
/** 見えているボタンと入力欄を調べる。一覧の中は、送って見える位置で調べる */
export const layout = (page: Page) => page.evaluate(() => {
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
