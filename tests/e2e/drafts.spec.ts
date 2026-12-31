// 編集中の下書き。再読み込み、ブラウザの「戻る」、壊れた下書き、件数の上限、2 つのタブ。
import type { Page } from '@playwright/test';
import { SAMPLE_GLIDER } from '../../src/core/design/samples';
import type { Design, WingPart } from '../../src/core/design/types';
import { enter, expect, id, open, savedDesigns, test, withDesigns } from './helpers';

const craft = (key: string, name = key): Design => ({ ...structuredClone(SAMPLE_GLIDER), id: key, name });
const editSaved = async (page: Page, key: string) => { await id(page, `craft-${key}`).click(); await id(page, 'to-editor').click(); };
const setSpan = async (page: Page, span: number) => { await id(page, 'part-wing').click(); await enter(page, 'field-span', span); };
const rename = async (page: Page, name: string) => { await id(page, 'tab-check').click(); await id(page, 'field-name').fill(name); };
const draftNames = (page: Page): Promise<string[]> => page.evaluate(() =>
  (JSON.parse(localStorage.getItem('birdman.drafts') ?? '{"items":[]}') as { items: { design: Design }[] }).items.map((d) => d.design.name));
const spanOf = (d: Design): number => (d.parts.find((p) => p.id === 'wing') as WingPart).span;

for (const way of ['再読み込み', 'ブラウザの戻る'] as const) {
  test(`${way}の後、編集の続きから直して保存できる。保存すると下書きは消える`, async ({ page }) => {
    await withDesigns(page, [craft('mine', '自分の機体')]);
    await page.goto('./icon.svg'); // 「戻る」で移る先
    await open(page);
    await editSaved(page, 'mine');
    await setSpan(page, 21);
    if (way === '再読み込み') await page.reload();
    else { await page.goBack(); await expect(id(page, 'to-home')).toHaveCount(0); await page.goForward(); }
    await expect(id(page, 'draft')).toContainText('自分の機体');
    // 保存するまで、保存した機体は変わらない
    expect(spanOf((await savedDesigns(page))[0]!)).toBe(18);
    await id(page, 'resume-draft').click();
    await id(page, 'part-wing').click();
    await expect(id(page, 'field-span')).toHaveValue('21');
    await id(page, 'undo').click();
    await expect(id(page, 'field-span')).toHaveValue('18');
    expect(await draftNames(page)).toEqual([]);
    await enter(page, 'field-span', 22);
    await id(page, 'save').click();
    await expect(id(page, 'editor-message')).toContainText('保存しました');
    await id(page, 'to-home').click();
    await expect(id(page, 'draft')).toHaveCount(0);
    expect((await savedDesigns(page)).map(spanOf)).toEqual([22]);
    await page.reload();
    await expect(id(page, 'to-launch')).toBeVisible();
    await expect(id(page, 'draft')).toHaveCount(0);
  });
}

test('一から作る途中の機体も続きから直せる。捨てるときは確認が出て、保存した機体は残る', async ({ page }) => {
  await withDesigns(page, [craft('mine', '自分の機体')]);
  await open(page);
  await id(page, 'new-design').click();
  await rename(page, '途中の機体');
  await page.reload();
  await id(page, 'discard-draft').click();
  await id(page, 'keep-draft').click();
  await id(page, 'resume-draft').click();
  await id(page, 'tab-check').click();
  await expect(id(page, 'field-name')).toHaveValue('途中の機体');
  await page.reload();
  await id(page, 'discard-draft').click();
  await id(page, 'confirm-discard-draft').click();
  await expect(id(page, 'draft')).toHaveCount(0);
  await page.reload();
  await expect(id(page, 'to-launch')).toBeVisible();
  await expect(id(page, 'draft')).toHaveCount(0);
  expect((await savedDesigns(page)).map((d) => d.name)).toEqual(['自分の機体']);
});

test('壊れた下書きがあっても始められ、読める下書きは続けられる', async ({ page }) => {
  const good = { design: craft('good', '読める下書き'), base: craft('good'), guided: false };
  const wrong = { ...good, design: { ...craft('bad'), parts: 'x' } };
  for (const [raw, count] of [
    ['{', 0], ['null', 0], ['[]', 0], ['{"schema":9,"items":[]}', 0], ['{"schema":1,"items":{}}', 0],
    [JSON.stringify({ schema: 1, items: [null, 3, {}, { design: good.design }, wrong, good] }), 1],
  ] as const) {
    await open(page);
    await page.evaluate((v) => localStorage.setItem('birdman.drafts', v), raw);
    await page.reload();
    await expect(id(page, 'to-launch')).toBeVisible();
    await expect(id(page, 'draft')).toHaveCount(count);
  }
  await id(page, 'resume-draft').click();
  await rename(page, '直した');
  expect(await draftNames(page)).toEqual(['直した']);
});

test('下書きは新しい 5 件が残り、続けるか捨てると、次の下書きが出る', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page);
  for (let i = 1; i <= 6; i++) {
    await id(page, 'new-design').click();
    await rename(page, `下書き ${i}`);
    await page.reload();
    await expect(id(page, 'draft')).toContainText(`下書き ${i}`);
  }
  expect(await draftNames(page)).toEqual([6, 5, 4, 3, 2].map((i) => `下書き ${i}`));
  await id(page, 'discard-draft').click();
  await id(page, 'confirm-discard-draft').click();
  await expect(id(page, 'draft')).toContainText('下書き 5');
});

test('2 つのタブで別の機体を編集しても、両方の下書きが残る。片方の保存で、もう片方の下書きは消えない', async ({ page, context }) => {
  await open(page);
  const other = await context.newPage();
  await open(other);
  for (const [p, name] of [[page, 'タブ A'], [other, 'タブ B']] as const) {
    await p.bringToFront();
    await id(p, 'new-design').click();
    await rename(p, name);
  }
  expect((await draftNames(page)).sort()).toEqual(['タブ A', 'タブ B']);
  await page.bringToFront();
  await id(page, 'save').click();
  await expect(id(page, 'editor-message')).toContainText('保存しました');
  expect(await draftNames(page)).toEqual(['タブ B']);
  await other.reload();
  await id(other, 'resume-draft').click();
  await id(other, 'save').click();
  await expect(id(other, 'editor-message')).toContainText('保存しました');
  expect((await savedDesigns(other)).map((d) => d.name).sort()).toEqual(['タブ A', 'タブ B']);
});

// 不具合 B-13
test('同じ機体を開いた別のタブが何も変えずに戻っても、編集中の下書きは消えない', async ({ page, context }) => {
  await withDesigns(page, [craft('mine', '自分の機体')]);
  await open(page);
  const other = await context.newPage();
  await open(other);
  await editSaved(other, 'mine');
  await page.bringToFront();
  await editSaved(page, 'mine');
  await setSpan(page, 21);
  await other.bringToFront();
  await id(other, 'to-home').click();
  await page.bringToFront();
  await page.reload();
  await expect(id(page, 'draft')).toBeVisible();
});

test('保存先がいっぱいで下書きを残せなくても、編集を続けられる', async ({ page }) => {
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) { if (k === 'birdman.drafts') throw new DOMException('いっぱい', 'QuotaExceededError'); set.call(this, k, v); };
  });
  await open(page);
  await id(page, 'new-design').click();
  await rename(page, '残せない');
  await id(page, 'save').click();
  await expect(id(page, 'editor-message')).toContainText('保存しました');
});
