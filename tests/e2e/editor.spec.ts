// 段階 4: 機体エディタ、視界の確認、計器。
import { SAMPLE_ARM, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import { wingArea } from '../../src/core/design/build';
import type { Design, InstrumentPart, Part, WingPart } from '../../src/core/design/types';
import {
  Touch, advance, angles, enter, expect, id, land, launch, numberIn, open, press, savedDesigns, state, test, withDesigns,
} from './helpers';
import type { Page } from '@playwright/test';

const TYPES = ['wing', 'hTail', 'vTail', 'control', 'frame', 'pedal', 'transmission', 'propeller', 'wheel', 'float', 'wire', 'instrument'] as const;
const mine = (d: Design, name = 'テスト機', parts: Part[] = []): Design => ({ ...structuredClone(d), id: 'mine', name, parts: [...structuredClone(d.parts), ...parts] });
const partIn = <T extends Part>(d: Design, partId: string): T => d.parts.find((p) => p.id === partId) as T;
const edit = async (page: Page, craft: string) => { await id(page, `craft-${craft}`).click(); await id(page, 'to-editor').click(); };
const openMore = async (page: Page) => { if (!(await page.locator('details').evaluate((e) => (e as HTMLDetailsElement).open))) await id(page, 'more-fields').click(); };
const save = async (page: Page): Promise<Design> => {
  await id(page, 'save').click();
  await expect(id(page, 'editor-message')).toContainText('保存しました');
  return (await savedDesigns(page))[0]!;
};

test.describe('スマホの縦画面', () => {
  test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: { width: 375, height: 667 } });
  test('AC-4-01 AC-4-02 一から作り、保存して飛ばし、結果から設計に戻って直し、再挑戦できる。再読み込みしても残る', async ({ page }) => {
    await open(page);
    const touch = await Touch.on(page);
    const tap = async (name: string) => { await id(page, name).scrollIntoViewIfNeeded(); await press(page, touch, name); };
    await tap('new-design');
    await expect(id(page, 'summary-mass')).toHaveText('60.0 kg');
    for (const g of ['wing', 'frame', 'hTail', 'vTail', 'control', 'control']) {
      await expect(id(page, `guide-${g}`)).toBeVisible();
      await tap(`guide-${g}`);
    }
    await expect(id(page, 'guide-done')).toBeVisible();
    await tap('fly');
    await launch(page, 'push');
    const first = await land(page);
    expect(first).toBeGreaterThan(100);
    await tap('to-editor');
    await tap('part-wing-1');
    await tap('field-span-dec');
    await tap('field-span-dec');
    await expect(id(page, 'field-span')).toHaveValue('17');
    await tap('fly');
    await expect(id(page, 'launch')).toBeVisible();
    await launch(page, 'push');
    const second = await land(page);
    expect(Math.abs(second - first)).toBeGreaterThan(1);
    await tap('retry');
    await expect(id(page, 'launch')).toBeVisible();
    const before = await savedDesigns(page);
    expect(before).toHaveLength(1);
    expect(before[0]!.parts.length).toBeGreaterThanOrEqual(8);
    await open(page);
    expect(await savedDesigns(page)).toEqual(before);
    await tap(`craft-${before[0]!.id}`);
    await tap('to-launch');
    await launch(page, 'push');
    expect(await land(page)).toBeCloseTo(second, 6);
  });
  test('設計画面のどのタブでも、ボタンと欄が画面の幅に収まり、44 px 以上で押せる', async ({ page }) => {
    await withDesigns(page, [mine(SAMPLE_PROP)]);
    await open(page);
    await edit(page, 'mine');
    const bad = () => page.evaluate(() => {
      const out: string[] = [];
      for (const e of document.querySelectorAll<HTMLElement>('#ui button, #ui input, #ui select, #ui summary')) {
        if (e.closest('details:not([open])') && e.tagName !== 'SUMMARY') continue;
        e.scrollIntoView({ block: 'center' });
        const r = e.getBoundingClientRect();
        const name = e.dataset.testid ?? e.textContent;
        if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) out.push(`${name} がはみ出す`);
        if (r.height < 43.5 && !(e instanceof HTMLInputElement && e.type === 'checkbox')) out.push(`${name} の高さ ${r.height.toFixed(0)}`);
      }
      if (document.documentElement.scrollWidth > innerWidth) out.push('横にはみ出す');
      return out;
    });
    for (const tab of ['parts', 'pilot', 'wiring', 'check']) { await id(page, `tab-${tab}`).click(); expect(await bad(), tab).toEqual([]); }
    for (const part of ['wing', 'boom', 'rudder', 'brace-left', 'drive', 'prop', 'altimeter']) {
      await id(page, 'tab-parts').click();
      await id(page, `part-${part}`).click();
      if (await page.locator('details').count()) await openMore(page);
      expect(await bad(), part).toEqual([]);
    }
  });
});

test('AC-4-01 AC-4-02 サンプル機を元に直して保存でき、元のサンプル機は変わらない', async ({ page }) => {
  await open(page);
  await edit(page, 'sample-glider');
  await id(page, 'part-wing').click();
  await enter(page, 'field-chord', 1.25);
  const d = await save(page);
  expect(partIn<WingPart>(d, 'wing').chord).toBe(1.25);
  expect(d.id).not.toBe('sample-glider');
  await id(page, 'to-home').click();
  await page.reload();
  await expect(id(page, `craft-${d.id}`)).toBeVisible();
  expect(await savedDesigns(page)).toEqual([d]);
  await edit(page, 'sample-glider');
  await id(page, 'part-wing').click();
  await expect(id(page, 'field-chord')).toHaveValue('1.1');
});

test('AC-4-03 AC-4-07 すべての種類を画面で加えると重くなり、位置と角度を自由な値に変えられ、削除できる', async ({ page }) => {
  test.setTimeout(150_000); // 12 種類の欄を順に操作する
  await withDesigns(page, [mine(SAMPLE_GLIDER)]);
  await open(page);
  await edit(page, 'mine');
  let mass = await numberIn(page, 'summary-mass');
  for (const type of TYPES) {
    await id(page, 'tab-parts').click();
    await id(page, `add-${type}`).click();
    await expect(id(page, 'delete-part')).toBeVisible();
    const now = await numberIn(page, 'summary-mass');
    expect(now, type).toBeGreaterThanOrEqual(mass);
    mass = now;
  }
  const all = await save(page);
  const added = all.parts.filter((p) => !SAMPLE_GLIDER.parts.some((q) => q.id === p.id));
  for (const type of TYPES) expect(added.some((p) => p.type === type), type).toBe(true);
  for (const p of added.filter((x) => x.type !== 'control')) {
    await id(page, 'tab-parts').click();
    await id(page, `part-${p.id}`).click();
    for (const [key, v] of [['x', 0.123], ['y', 0.456], ['z', -1.789]] as const) await enter(page, `field-${key}`, v);
    if (['wing', 'hTail', 'vTail', 'propeller', 'float', 'instrument'].includes(p.type)) {
      await openMore(page);
      for (const [key, v] of [['rx', 12.5], ['ry', -7.25], ['rz', 33]] as const) await enter(page, `field-${key}`, v);
    }
  }
  const moved = await save(page);
  for (const p of added.filter((x) => x.type !== 'control')) {
    const now = partIn(moved, p.id);
    expect(now.position, p.id).toEqual({ x: 0.123, y: 0.456, z: -1.789 });
    if (['wing', 'hTail', 'vTail', 'propeller', 'float', 'instrument'].includes(p.type)) expect(now.rotationDeg, p.id).toEqual({ x: 12.5, y: -7.25, z: 33 });
  }
  for (const p of added) {
    await id(page, 'tab-parts').click();
    if ((await id(page, `part-${p.id}`).count()) === 0) continue; // 翼と一緒に消えた舵
    await id(page, `part-${p.id}`).click();
    await id(page, 'delete-part').click();
    await id(page, 'confirm-delete').click();
    await expect(id(page, `part-${p.id}`)).toHaveCount(0);
  }
  expect((await save(page)).parts).toEqual(SAMPLE_GLIDER.parts);
  await id(page, 'undo').click();
  await expect(id(page, 'editor-body')).toBeVisible();
});

test('AC-4-04 AC-4-05 取付点を選んで付けられる。操縦者は一覧にあり、削除できない', async ({ page }) => {
  await withDesigns(page, [mine(SAMPLE_GLIDER)]);
  await open(page);
  await edit(page, 'mine');
  await expect(page.locator('.pilot-row')).toContainText('操縦者');
  expect(await page.locator('.pilot-row button, button.pilot-row').count()).toBe(0);
  await id(page, 'add-wheel').click();
  await id(page, 'attach-mode').selectOption('point');
  const options = await id(page, 'attach-point').locator('option').evaluateAll((list) => list.map((o) => (o as HTMLOptionElement).value).filter(Boolean));
  for (const need of ['harness', 'torso', 'armL', 'armR', 'legL', 'legR', 'boom/rear', 'wing/tip-left']) expect(options).toContain(need);
  for (const [point, attach] of [
    ['armR', { kind: 'segment', segment: 'armR' }], ['torso', { kind: 'segment', segment: 'torso' }], ['legL', { kind: 'segment', segment: 'legL' }],
    ['boom/rear', { kind: 'part', partId: 'boom' }], ['wing/tip-left', { kind: 'part', partId: 'wing' }], ['harness', { kind: 'harness' }],
  ] as const) {
    await id(page, 'attach-point').selectOption(point);
    await expect(id(page, 'attach-point')).toHaveValue(point);
    const w = (await save(page)).parts.find((p) => p.type === 'wheel')!;
    expect(w.attach, point).toEqual(attach);
    if (point === 'boom/rear') expect(w.position).toEqual({ x: 0, y: 0.45, z: 5 });
    if (point === 'wing/tip-left') expect(w.position.x).toBeLessThan(-8.5);
  }
  // 操縦者のほかをすべて消しても、操縦者は残り、飛べる
  for (const p of (await savedDesigns(page))[0]!.parts) {
    await id(page, 'tab-parts').click();
    if ((await id(page, `part-${p.id}`).count()) === 0) continue;
    await id(page, `part-${p.id}`).click();
    await id(page, 'delete-part').click();
    await id(page, 'confirm-delete').click();
  }
  await expect(id(page, 'summary-mass')).toHaveText('60.0 kg');
  await id(page, 'fly').click();
  await launch(page, 'push');
  expect(await land(page)).toBeGreaterThan(3);
});

test('AC-4-08 AC-4-10 翼の設定を変えると表示がすぐ変わり、飛行の計算と一致し、飛距離も変わる', async ({ page }) => {
  await withDesigns(page, [mine(SAMPLE_GLIDER)]);
  await open(page);
  await id(page, 'craft-mine').click();
  await id(page, 'to-launch').click();
  await launch(page, 'push');
  let last = await land(page);
  await id(page, 'to-editor').click();
  const read = async () => ({ mass: await numberIn(page, 'summary-mass'), area: await numberIn(page, 'summary-area'), cg: await id(page, 'summary-cg').textContent() });
  const changes: [string, () => Promise<unknown>, Partial<Record<'mass' | 'area', boolean>>][] = [
    ['span', () => enter(page, 'field-span', 20), { mass: true, area: true }],
    ['chord', () => enter(page, 'field-chord', 1.3), { mass: true, area: true }],
    ['airfoil', () => id(page, 'field-airfoil').selectOption('highLift'), {}],
    ['dihedral', () => enter(page, 'field-dihedralDeg', 0), {}],
    ['material', () => id(page, 'field-material').selectOption('aluminum'), { mass: true }],
  ];
  for (const [name, change, expected] of changes) {
    await id(page, 'tab-parts').click();
    await id(page, 'part-wing').click();
    const before = await read();
    await change();
    const after = await read(); // 確定や保存を待たない
    for (const k of ['mass', 'area'] as const) expect(after[k] !== before[k], `${name} ${k}`).toBe(expected[k] === true);
    await id(page, 'fly').click();
    await launch(page, 'push');
    const s = await state(page);
    expect(Math.abs(s.mass - after.mass), name).toBeLessThanOrEqual(0.051);
    expect(after.cg).toContain(`${s.cg.z >= 0 ? '後ろ' : '前'} ${Math.abs(s.cg.z).toFixed(2)}`);
    expect(after.area).toBeCloseTo(wingArea(partIn<WingPart>((await savedDesigns(page))[0]!, 'wing')), 1);
    const d = await land(page);
    expect(Math.abs(d - last), name).toBeGreaterThan(0.1);
    last = d;
    await id(page, 'to-editor').click();
  }
});

test('AC-4-11 つなぎ方で、舵を動かす操作を変えられる。外すと動かず、体重移動になる', async ({ page }) => {
  await withDesigns(page, [mine(SAMPLE_GLIDER)]);
  await open(page);
  await edit(page, 'mine');
  const fly = async (key: string) => {
    await id(page, 'fly').click();
    await launch(page, 'push');
    await advance(page, 2);
    await page.keyboard.down(key);
    await advance(page, 0.6);
    const s = await state(page);
    await page.keyboard.up(key);
    await land(page);
    await id(page, 'to-editor').click();
    await id(page, 'tab-wiring').click();
    return { elevator: s.controls.find((c) => c.partId === 'elevator')!.deg, shift: s.bodyShift };
  };
  const mass = await numberIn(page, 'summary-mass');
  expect(Math.abs((await fly('ArrowUp')).elevator)).toBeGreaterThan(5);
  // 左右の操作で動くように変える
  await enter(page, 'field-pitchGain-elevator', 0);
  await enter(page, 'field-turnGain-elevator', 1);
  expect(Math.abs((await fly('ArrowRight')).elevator)).toBeGreaterThan(5);
  const up = await fly('ArrowUp');
  expect(up.elevator).toBe(0);
  expect(up.shift.z).toBeGreaterThan(0.03);
  await id(page, 'connect-elevator').uncheck();
  expect(await numberIn(page, 'summary-mass')).toBeLessThanOrEqual(mass);
  expect((await fly('ArrowRight')).elevator).toBe(0);
  expect((await savedDesigns(page))[0]!.parts.some((p) => p.type === 'wire' && p.targetId === 'elevator')).toBe(false);
  await id(page, 'connect-elevator').check();
  expect(Math.abs((await fly('ArrowUp')).elevator)).toBeGreaterThan(5);
});

test('AC-4-12 AC-4-13 伝達の方式、ギア比、ペダルと伝達部とプロペラの位置を画面で変え、飛行に反映できる', async ({ page }) => {
  await withDesigns(page, [mine(SAMPLE_PROP)]);
  await open(page);
  await edit(page, 'mine');
  const fly = async () => {
    await id(page, 'fly').click();
    await launch(page, 'push');
    await advance(page, 3);
    for (let i = 0; i < 12; i++) { await page.keyboard.press('Space'); await advance(page, 0.7); }
    const s = await state(page);
    await land(page);
    await id(page, 'to-editor').click();
    return s;
  };
  const masses: string[] = [];
  await id(page, 'tab-wiring').click();
  for (const method of ['chain', 'belt', 'shaft']) {
    await id(page, 'field-method').selectOption(method);
    masses.push((await id(page, 'summary-mass').textContent())!);
  }
  expect(new Set(masses).size).toBe(3);
  await id(page, 'field-method').selectOption('chain');
  await enter(page, 'field-gearRatio', 1.3);
  const low = await fly();
  await id(page, 'tab-wiring').click();
  await enter(page, 'field-gearRatio', 1.9);
  const high = await fly();
  expect(low.propRpm / low.pedalRpm).toBeCloseTo(1.3, 2);
  expect(high.propRpm / high.pedalRpm).toBeCloseTo(1.9, 2);
  expect(high.legTorque).toBeGreaterThan(low.legTorque);
  expect(high.stamina).toBeLessThan(low.stamina);
  for (const [part, z] of [['pedal', -0.7], ['drive', -1.2], ['prop', -2.4]] as const) {
    await id(page, 'tab-parts').click();
    await id(page, `part-${part}`).click();
    await enter(page, 'field-z', z);
  }
  const d = await save(page);
  for (const [part, z] of [['pedal', -0.7], ['drive', -1.2], ['prop', -2.4]] as const) expect(partIn(d, part).position.z).toBe(z);
});

const dial = (partId: string, kind: InstrumentPart['kind'], x: number, y: number, z: number): InstrumentPart =>
  ({ id: partId, name: partId, type: 'instrument', attach: { kind: 'harness' }, position: { x, y, z }, rotationDeg: { x: 0, y: 0, z: 0 }, kind });
test('AC-4-15 計器のない機体では、高度、姿勢、対気速度が画面のどこにも出ない', async ({ page }) => {
  await open(page);
  await id(page, 'craft-sample-glider').click();
  await id(page, 'to-launch').click();
  await launch(page, 'push');
  await advance(page, 3);
  for (let i = 0; i < 5; i++) {
    const text = (await page.locator('body').innerText()).replace(/\s+/g, '');
    const s = await state(page);
    expect(text).not.toMatch(/高度|速度|姿勢|m\/s|度/);
    // 出ている数値は、距離と体力だけ
    const numbers = (text.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    expect(numbers.sort((a, b) => a - b)).toEqual([Math.ceil(s.stamina), Number(s.distance.toFixed(1))].sort((a, b) => a - b));
    expect(await page.evaluate(() => window.__birdman!.readableInstruments())).toEqual([]);
    await advance(page, 5);
    if (i === 0) await advance(page, 3); // 説明が消えるまで待つ
  }
});

test('AC-4-14 AC-4-15 AC-4-18 視界に入る計器だけが読め、視界の確認の結果と飛行中が一致する（縦と横）', async ({ page }) => {
  const d = mine(SAMPLE_BODY, '計器', [
    dial('front', 'altimeter', 0, 0, -1.6), dial('behind', 'airspeed', 0, 0.1, 1.5), dial('side', 'attitude', 0.75, 0, -1.6), dial('far', 'yawString', 0, 0.1, -6),
    dial('speed', 'airspeed', -0.15, -0.1, -1.6),
  ]);
  await withDesigns(page, [d]);
  await open(page);
  const seen: string[][] = [];
  for (const size of [{ width: 375, height: 667 }, { width: 667, height: 375 }]) {
    await page.setViewportSize(size);
    await edit(page, 'mine');
    await id(page, 'tab-check').click();
    await id(page, 'to-view-check').click();
    const readable: string[] = [];
    for (const p of d.parts) {
      const text = (await id(page, `instrument-${p.id}`).textContent())!;
      expect(text).toMatch(/^読め(る|ない)/);
      if (text.startsWith('読める')) readable.push(p.id);
    }
    await id(page, 'to-editor').click();
    await id(page, 'fly').click();
    await launch(page, 'push');
    await advance(page, 1.8);
    const values = await page.evaluate(() => window.__birdman!.readableInstruments());
    expect(values.map((v) => v.partId)).toEqual(readable);
    const s = await state(page);
    expect(values.find((v) => v.partId === 'front')!.text).toBe(`${s.position.y.toFixed(1)} m`);
    expect(values.find((v) => v.partId === 'speed')!.text).toBe(`${Math.hypot(s.airVelocity.x, s.airVelocity.y, s.airVelocity.z).toFixed(1)} m/s`);
    expect(readable).not.toContain('behind');
    seen.push(readable);
    await id(page, 'abort').click();
  }
  expect(seen[0]).not.toContain('side');
  expect(seen[1]).toContain('side');
});

test('AC-4-17 視界の確認では、飛行中と同じ位置にパーツが見え、傾けると水平線の見え方が変わる', async ({ page }) => {
  await withDesigns(page, [mine(SAMPLE_PROP)]);
  await open(page);
  await edit(page, 'mine');
  await id(page, 'tab-check').click();
  await id(page, 'to-view-check').click();
  const points = [...SAMPLE_PROP.parts.filter((p) => ['prop', 'altimeter', 'airspeed', 'seat', 'wing'].includes(p.id)).map((p) => p.position), { x: 0.4, y: 0.2, z: -3 }];
  const project = () => page.evaluate((list) => list.map((p) => window.__birdman!.project(p)), points);
  const check = await project();
  const horizon = () => page.evaluate(() => {
    const { q, fovDeg } = window.__birdman!.camera();
    const up = { x: 2 * (q.x * q.y + q.w * q.z), y: 1 - 2 * (q.x * q.x + q.z * q.z), z: 2 * (q.y * q.z - q.w * q.x) };
    return { y: up.z / up.y / Math.tan((fovDeg * Math.PI) / 360), tilt: (Math.atan2(up.x, up.y) * 180) / Math.PI };
  });
  const level = await horizon();
  await id(page, 'tilt-pitch').fill('15');
  const raised = await horizon();
  expect(raised.y).toBeLessThan(level.y - 0.2);
  await id(page, 'tilt-pitch').fill('-15');
  expect((await horizon()).y).toBeGreaterThan(level.y + 0.2);
  await id(page, 'tilt-pitch').fill('0');
  for (const v of [30, -30]) {
    await id(page, 'tilt-roll').fill(String(v));
    expect(Math.abs((await horizon()).tilt)).toBeCloseTo(30, 0);
  }
  await id(page, 'to-editor').click();
  await id(page, 'fly').click();
  await launch(page, 'push');
  await advance(page, 4);
  (await project()).forEach((p, i) => {
    expect(p.x).toBeCloseTo(check[i]!.x, 6);
    expect(p.y).toBeCloseTo(check[i]!.y, 6);
    expect(p.visible).toBe(check[i]!.visible);
  });
});

test('AC-4-06 姿勢を画面で選ぶと、重心と視点が変わり、腕の羽の見え方も変わる', async ({ page }) => {
  await withDesigns(page, [mine(SAMPLE_ARM)]);
  await open(page);
  await edit(page, 'mine');
  const out: { cg: string; eye: number; feather: boolean }[] = [];
  for (const posture of ['prone', 'sit', 'legsDown']) {
    await id(page, 'tab-pilot').click();
    await id(page, `posture-${posture}`).click();
    const cg = (await id(page, 'summary-cg').textContent())!;
    const right = partIn<WingPart>(await save(page), 'feather-right');
    await id(page, 'tab-check').click();
    await id(page, 'to-view-check').click();
    // 羽の付け根の、前の縁から後ろの縁まで
    const feather = await page.evaluate((w) => [-0.25, 0, 0.25, 0.5].some((c) =>
      window.__birdman!.project({ x: w.position.x + 0.05, y: w.position.y, z: w.position.z + c * w.chord }).visible), right);
    const eye = await page.evaluate(() => window.__birdman!.camera().position.y);
    out.push({ cg, eye, feather });
    await id(page, 'to-editor').click();
  }
  expect(new Set(out.map((o) => o.cg)).size).toBe(3);
  expect(new Set(out.map((o) => o.eye.toFixed(2))).size).toBe(3);
  expect(out.map((o) => o.feather)).toEqual([false, true, true]);
});

test('保存していない変更は、確認してから捨てる。同じ欄の範囲外の値は、範囲に収まる', async ({ page }) => {
  await withDesigns(page, [mine(SAMPLE_GLIDER)]);
  await open(page);
  await edit(page, 'mine');
  await id(page, 'part-wing').click();
  await enter(page, 'field-span', 9999);
  await expect(id(page, 'field-span')).toHaveValue('40');
  await enter(page, 'field-span', -5);
  await expect(id(page, 'field-span')).toHaveValue('0.2');
  await id(page, 'field-span').fill('');
  await id(page, 'field-span').blur();
  await expect(id(page, 'field-span')).toHaveValue('0.2');
  await id(page, 'to-home').click();
  await id(page, 'keep-editing').click();
  await id(page, 'to-home').click();
  await id(page, 'discard').click();
  expect(partIn<WingPart>((await savedDesigns(page))[0]!, 'wing').span).toBe(18);
  await edit(page, 'mine');
  await id(page, 'part-wing').click();
  await expect(id(page, 'field-span')).toHaveValue('18');
});

test('つなぎ方の言葉が、飛ばしたときの舵の動きと、機首の動きに合う', async ({ page }) => {
  test.setTimeout(150_000);
  await withDesigns(page, [mine(SAMPLE_GLIDER)]);
  await open(page);
  await edit(page, 'mine');
  for (const [control, key, press, gain] of [
    ['elevator', 'pitchGain', 'ArrowUp', -1], ['elevator', 'pitchGain', 'ArrowUp', 0.5], ['elevator', 'pitchGain', 'ArrowUp', 0],
    ['rudder', 'turnGain', 'ArrowRight', -0.5], ['rudder', 'turnGain', 'ArrowRight', 1],
  ] as const) {
    await id(page, 'tab-wiring').click();
    await enter(page, `field-${key}-${control}`, gain);
    const words = (await id(page, `gain-${key}-${control}`).textContent())!;
    await id(page, 'fly').click();
    await launch(page, 'push');
    await advance(page, 1.2);
    const before = await angles(page);
    await page.keyboard.down(press);
    await advance(page, 1.5);
    const after = await angles(page);
    await page.keyboard.up(press);
    // 滑空機では、舵角の正が、水平尾翼で後ろの縁が下へ、垂直尾翼で左へ動く向き（AC-4-11 と同じ決まり）
    const deg = after.deg[control]!;
    if (gain === 0) { expect(words).toContain('動かない'); expect(deg).toBe(0); } else {
      const side = control === 'elevator' ? (deg < 0 ? '上へ' : '下へ') : deg < 0 ? '右へ' : '左へ';
      expect(words).toContain(`後ろの縁が${side} ${Math.abs(deg)} 度`);
      const change = control === 'elevator' ? after.pitch - before.pitch : after.heading - before.heading;
      expect(Math.abs(change)).toBeGreaterThan(1);
      expect(words).toContain(control === 'elevator' ? (change > 0 ? '機首が上がる' : '機首が下がる') : change > 0 ? '右へ曲がる' : '左へ曲がる');
      expect(words.includes('操作と逆')).toBe(change < 0);
    }
    await id(page, 'abort').click();
    await edit(page, 'mine');
  }
});

test('重心の言葉が、飛ばした結果に合う。主翼をずらすと、言葉と飛距離が変わる', async ({ page }) => {
  await withDesigns(page, [mine(SAMPLE_GLIDER)]);
  await open(page);
  await edit(page, 'mine');
  const out: Record<string, number> = {};
  for (const z of [-0.96, -0.36, 0.04, 0.44, 1.24]) {
    await id(page, 'tab-parts').click();
    await id(page, 'part-wing').click();
    await enter(page, 'field-z', z);
    const note = (await id(page, 'summary-cg-note').textContent())!;
    await id(page, 'fly').click();
    await launch(page, 'push');
    out[note] = await land(page);
    await id(page, 'to-editor').click();
  }
  expect(Object.keys(out)).toEqual(['後ろすぎ', 'やや後ろ', 'ちょうどよい', 'やや前', '前すぎ']);
  for (const [note, distance] of Object.entries(out)) if (note !== 'ちょうどよい') expect(distance, note).toBeLessThan(out['ちょうどよい']! / 3);
});
