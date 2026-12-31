// 機体の設計画面（docs/design.md 16.4）。3D で形を見ながら、編集欄で値を変える。
import { type Balance, analyzeBalance } from '../../core/design/advice';
import { designSummary } from '../../core/design/build';
import { copyDesign } from '../../core/design/edit';
import type { Design } from '../../core/design/types';
import { validateDesign } from '../../core/design/validate';
import { IDENTITY, clamp, vec } from '../../core/math';
import type { CraftFrame } from '../../core/view';
import { TUNING } from '../../core/tuning';
import type { Screen } from '../../app/router';
import type { AppContext } from '../context';
import { newDesignId } from '../context';
import { askDialog } from '../dialog';
import { button, el } from '../dom';
import type { Field } from './fields';
import type { EditorState, TabId } from './state';
import { checkTab, partsTab, pilotTab, wiringTab } from './tabs';

/** 各タブが使う、画面の操作 */
export interface Editor {
  readonly state: EditorState;
  readonly element: HTMLElement;
  /** 取付点を選ばず、自由に置く方式か */
  freePlacement: boolean;
  /** 「くわしい設定」を開いているか */
  detailsOpen: boolean;
  /** 一から作る順番を案内するか */
  readonly guided: boolean;
  /** 機体を差し替え、表示する値を更新する。key が同じ変更は、元に戻すときに 1 回にまとめる */
  change(next: Design, key?: string): void;
  select(partId: string | null): void;
  openTab(tab: TabId): void;
  /** 編集欄を作り直す */
  render(): void;
  say(text: string): void;
  viewCheck(): void;
  duplicate(): void;
  remove(): void;
}

const TABS: readonly { id: TabId; name: string; build: (ed: Editor) => Field[] }[] = [
  { id: 'parts', name: 'パーツ', build: partsTab }, { id: 'pilot', name: '操縦者', build: pilotTab },
  { id: 'wiring', name: 'つなぎ方', build: wiringTab }, { id: 'check', name: '確認', build: checkTab },
];
const VIEWS = [
  { id: 'iso', name: '斜め', yaw: Math.PI - 0.75, pitch: 0.35 }, { id: 'front', name: '前', yaw: Math.PI, pitch: 0.02 },
  { id: 'side', name: '横', yaw: Math.PI / 2, pitch: 0.02 }, { id: 'top', name: '上', yaw: 0, pitch: 1.5 },
] as const;
const cgText = (z: number): string => `腰の${z >= 0 ? '後ろ' : '前'} ${Math.abs(z).toFixed(2)} m`;

/** 重心の位置の良し悪し。「確認」タブと同じ計算を使う */
const cgNote = (b: Balance, top: number): { text: string; good: boolean } => {
  if (b.kind === 'noLift') return { text: '翼なし', good: true };
  if (b.kind === 'noseDown') return { text: '前すぎ', good: false };
  if (b.kind !== 'ok') return { text: '後ろすぎ', good: false };
  if (b.nearStall) return { text: 'やや後ろ', good: false };
  if (b.trim.speed > top && b.slowest <= top) return { text: 'やや前', good: false };
  return { text: 'ちょうどよい', good: true };
};

export const editorScreen = (ctx: AppContext, state: EditorState): Screen => {
  let fields: Field[] = [];
  /** 機体の全体が入る大きさ。縦の画面では幅が足りないため、小さくする */
  const fit = (): number => (ctx.stage.aspect < 1 ? 0.62 : 0.85);
  const view = { yaw: VIEWS[0].yaw as number, pitch: VIEWS[0].pitch as number, zoom: fit() };
  const area = el('div', { class: 'editor-view', testid: 'editor-view' });
  const message = el('p', { class: 'editor-message', role: 'status', testid: 'editor-message' });
  const mass = el('b', { testid: 'summary-mass' });
  const cg = el('b', { testid: 'summary-cg' });
  const cgState = el('em', { testid: 'summary-cg-note' });
  const wing = el('b', { testid: 'summary-area' });
  const body = el('div', { class: 'editor-body', testid: 'editor-body' });
  const undo = button('元に戻す', 'undo', () => { state.undo(); keepDraft(); show(); ed.render(); });
  const tabs = TABS.map((t) => ({ t, node: button(t.name, `tab-${t.id}`, () => ed.openTab(t.id)) }));

  /** 保存していない変更がある間だけ、下書きを端末に残す */
  const keepDraft = (): void => {
    if (state.dirty) ctx.drafts.put({ design: state.design, base: state.base, guided: !ctx.isDerived(state.design.id) });
    else ctx.drafts.remove(state.design.id);
  };
  const save = (): boolean => {
    const r = validateDesign(state.design);
    if (!r.ok) { ed.say(`保存できません。${r.errors[0]}`); return false; }
    const done = ctx.saveDesign(state.design);
    ed.say(done.text);
    if (!done.ok) return false;
    state.markSaved();
    keepDraft();
    ctx.design = state.design;
    return true;
  };
  const leave = (): void => { ctx.drafts.remove(state.design.id); ctx.editor = null; ctx.goHome(); };
  const back = (): void => {
    if (!state.dirty) { leave(); return; }
    askDialog(element, '保存していない変更があります', [], [
      { text: '編集を続ける', testid: 'keep-editing' }, { text: '保存しない', testid: 'discard', kind: 'danger', run: leave },
      { text: '保存して戻る', testid: 'save-and-leave', kind: 'primary', run: () => { if (save()) leave(); } },
    ]);
  };
  const fly = (): void => {
    if (!save()) return;
    ctx.design = state.design;
    ctx.goLaunch();
  };
  const element = el('main', { class: 'screen editor' }, area,
    el('header', { class: 'editor-bar' },
      button('戻る', 'to-home', back), undo,
      button('保存', 'save', () => { save(); }), button('保存して飛ぶ', 'fly', fly, 'primary')),
    message,
    el('div', { class: 'editor-views', role: 'group', 'aria-label': '見る向き' },
      ...VIEWS.map((v) => button(v.name, `view-${v.id}`, () => { view.yaw = v.yaw; view.pitch = v.pitch; view.zoom = fit(); }))),
    el('section', { class: 'editor-panel' },
      el('div', { class: 'summary' },
        el('span', {}, '総重量', mass), el('span', {}, '重心 ', cgState, cg), el('span', {}, '翼面積', wing)),
      el('nav', { class: 'tabs' }, ...tabs.map((x) => x.node)), body));

  /** 機体の形と、つねに出す値を更新する */
  const show = (): void => {
    const s = designSummary(state.design);
    ctx.stage.show(state.design);
    ctx.stage.mark(state.selected, s.cg);
    mass.textContent = `${s.mass.toFixed(1)} kg`;
    cg.textContent = cgText(s.cg.z);
    const note = cgNote(analyzeBalance(state.design).balance, TUNING.launch.catapult.maxSpeed);
    cgState.textContent = note.text;
    cgState.classList.toggle('bad', !note.good);
    wing.textContent = `${s.wingArea.toFixed(1)} m²`;
    undo.disabled = !state.canUndo;
  };
  let timer = 0;
  const ed: Editor = {
    state, element, freePlacement: false, detailsOpen: false, guided: !ctx.isDerived(state.design.id),
    change: (next, key = '') => {
      const { selected } = state;
      state.change(next, key, performance.now());
      keepDraft();
      show();
      // 開いていたパーツが消えたら、その欄は更新できないため、一覧に戻す
      if (state.selected !== selected) ed.render();
      else for (const f of fields) f.refresh();
    },
    select: (partId) => {
      state.selected = partId;
      state.tab = 'parts';
      show();
      ed.render();
    },
    openTab: (tab) => {
      if (tab === 'parts' || state.tab !== tab) state.selected = null;
      state.tab = tab;
      show();
      ed.render();
    },
    render: () => {
      const top = body.scrollTop;
      ed.detailsOpen = body.querySelector('details')?.open ?? ed.detailsOpen;
      const key = `${state.tab}/${state.selected ?? ''}`;
      fields = TABS.find((t) => t.id === state.tab)!.build(ed);
      body.replaceChildren(...fields.map((f) => f.element));
      for (const f of fields) f.refresh();
      for (const x of tabs) x.node.setAttribute('aria-pressed', String(x.t.id === state.tab));
      // 同じ欄を作り直したときは、見ていた場所を保つ
      body.scrollTop = body.dataset.key === key ? top : 0;
      body.dataset.key = key;
    },
    say: (text) => {
      message.textContent = text;
      clearTimeout(timer);
      timer = window.setTimeout(() => { message.textContent = ''; }, 4000);
    },
    viewCheck: () => ctx.goViewCheck(),
    duplicate: () => {
      if (state.dirty && !save()) return;
      ctx.goEditor(copyDesign(state.design, newDesignId(), `${state.design.name}の写し`), 'new');
    },
    remove: () => { ctx.removeDesign(state.design.id); leave(); },
  };

  // 3D の操作: ドラッグで回し、2 本の指とホイールで拡大し、触れたパーツを選ぶ
  const fingers = new Map<number, { x: number; y: number }>();
  let moved = 0;
  let pinch = 0;
  const spread = (): number => { const [a, b] = [...fingers.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
  area.addEventListener('pointerdown', (e) => {
    try { area.setPointerCapture(e.pointerId); } catch { /* 続ける */ }
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (fingers.size === 0) moved = 0;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = spread();
    if (fingers.size > 1) moved = Infinity;
  });
  area.addEventListener('pointermove', (e) => {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    const [dx, dy] = [e.clientX - f.x, e.clientY - f.y];
    f.x = e.clientX;
    f.y = e.clientY;
    if (fingers.size === 1) {
      moved += Math.hypot(dx, dy);
      if (moved < 8) return;
      view.yaw -= dx * 0.01;
      view.pitch = clamp(view.pitch + dy * 0.01, -0.5, 1.5);
    } else if (fingers.size === 2) {
      const now = spread();
      if (pinch > 10) view.zoom = clamp((view.zoom * now) / pinch, 0.3, 6);
      pinch = now;
    }
  });
  const release = (e: PointerEvent, tap: boolean): void => {
    if (!fingers.delete(e.pointerId)) return;
    pinch = spread();
    if (!tap || fingers.size > 0 || moved >= 8) return;
    const id = ctx.stage.pick(e.clientX, e.clientY);
    if (id) ed.select(id);
  };
  area.addEventListener('pointerup', (e) => release(e, true));
  area.addEventListener('pointercancel', (e) => release(e, false));
  area.addEventListener('wheel', (e) => {
    e.preventDefault();
    view.zoom = clamp(view.zoom * Math.exp(-e.deltaY * 0.001), 0.3, 6);
  }, { passive: false });

  const frame: CraftFrame = {
    position: vec(0, 30, -60), q: IDENTITY, bodyShift: { x: 0, z: 0 }, postureBlend: 1, armAngle: 0, struggling: false, controls: [],
    wingFlex: [], broken: [], airVelocity: vec(), pedalAngle: 0.6, propAngle: 0.5, propRpm: 0, time: 0,
  };
  show();
  ed.render();
  if (state.resumed) {
    state.resumed = false;
    ed.say('前回の編集の続きです。「元に戻す」で、編集する前に戻せます。');
  }
  return {
    name: 'editor', element,
    frame: () => {
      const { aspect } = ctx.stage;
      ctx.stage.renderOutside(frame, view.yaw, view.pitch, aspect < 1 ? { x: 0, y: 0.26 } : { x: 0.22, y: 0 }, view.zoom);
    },
    leave: () => {
      clearTimeout(timer);
      ctx.stage.mark(null, null);
    },
  };
};
