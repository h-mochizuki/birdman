import '../ui/style.css';
import { instrumentText, instrumentValues, readableInstruments } from '../core/instruments';
import { SAMPLES, SAMPLE_GLIDER } from '../core/design/samples';
import { copyDesign } from '../core/design/edit';
import { TURN_DISTANCES } from '../core/course';
import { vec } from '../core/math';
import { updateBest } from '../core/records';
import { SoundEngine, browserEnv } from '../audio/engine';
import { SOUND } from '../core/sound/config';
import { makeTuning } from '../core/tuning';
import { pilotCamera } from '../core/view';
import { Stage } from '../render/scene';
import { type AppContext, newDesignId } from '../ui/context';
import { el } from '../ui/dom';
import { editorScreen } from '../ui/editor/screen';
import { EditorState } from '../ui/editor/state';
import { homeScreen } from '../ui/home';
import { type FlightScreen, flightScreen } from '../ui/hud';
import { launchScreen } from '../ui/launchScreen';
import { replayListScreen } from '../ui/replayList';
import { type ReplayScreen, replayScreen } from '../ui/replayScreen';
import { sampleEndScreen } from '../ui/sampleEnd';
import { resultScreen } from '../ui/result';
import { settingsScreen } from '../ui/settings';
import { type ViewCheckScreen, viewCheckScreen } from '../ui/viewCheck';
import { type Draft, DraftStore } from './drafts';
import { ReplayStore } from './replayStore';
import { type Screen, Router } from './router';
import type { FlightSession } from './session';
import { AppStorage, MAX_DESIGNS, browserStore } from './storage';
import { countdownSeconds, installTestHook } from './testHook';

const uiRoot = document.getElementById('ui')!;

const showToast = (text: string, action = '閉じる', onclose: () => void = () => {}): void => {
  const close = el('button', { type: 'button', onclick: () => { toast.remove(); onclose(); } }, action);
  const toast = el('div', { class: 'toast', role: 'alert' }, el('span', {}, text), close);
  document.body.append(toast);
};

const start = (): void => {
  const stage = new Stage(document.getElementById('stage') as HTMLCanvasElement);
  const store = browserStore();
  const storage = new AppStorage(store);
  const drafts = new DraftStore(store);
  const router = new Router(uiRoot);
  const replays = new ReplayStore();
  const sound = new SoundEngine(browserEnv());
  let replay: ReplayScreen | null = null;
  /** keepTail なら、着水や破損の音を、次の画面で鳴り終わらせる */
  const show = (screen: Screen, keepTail = false): void => {
    if (screen !== replay) replay = null;
    if (screen !== check) check = null;
    router.show(screen);
    sound.scene(['flight', 'sample', 'replay'].includes(screen.name) ? 'flight' : 'menu', keepTail);
  };
  let flight: FlightScreen | null = null;
  let last: FlightSession | null = null;
  let check: ViewCheckScreen | null = null;
  /** 一から作った機体。保存するまでは案内を出す */
  const fromScratch = new Set<string>();

  const flushNotices = (): void => {
    for (const text of storage.notices.filter((t) => !shown.has(t))) {
      shown.add(text);
      showToast(text);
    }
  };
  const shown = new Set<string>();
  /** ほかのタブが保存した内容を取り込む */
  const refresh = (): void => {
    ctx.designs = storage.loadDesigns();
    for (const assist of [false, true]) {
      const bests = ctx.bests[assist ? 'assist' : 'plain'];
      for (const d of TURN_DISTANCES) {
        const [best, now] = [storage.loadBest(d, assist), bests[d]];
        if (best && (!now || best.distance > now.distance)) bests[d] = best;
      }
    }
    const now = ctx.designs.find((d) => d.id === ctx.design.id);
    if (now) ctx.design = now;
    else if (!SAMPLES.some((s) => s.id === ctx.design.id)) ctx.design = SAMPLE_GLIDER;
  };
  const openEditor = (state: EditorState): void => { ctx.editor = state; show(editorScreen(ctx, state)); };
  const editorFrom = (draft: Draft): EditorState => {
    if (draft.guided) fromScratch.add(draft.design.id);
    const saved = ctx.designs.find((d) => d.id === draft.design.id);
    const state = new EditorState(saved ?? draft.base, saved !== undefined);
    state.change(draft.design);
    state.resumed = true;
    return state;
  };

  const ctx: AppContext = {
    stage, storage, replays, drafts, sound, settings: storage.loadSettings(), bests: { plain: storage.loadBests(), assist: storage.loadBests(true) }, countdown: countdownSeconds(window.location.search),
    design: SAMPLE_GLIDER, designs: storage.loadDesigns(), editor: null, method: 'push', wind: vec(), testOptions: {}, timeScale: 1, helped: new Set(),
    controls: window.matchMedia('(hover: hover) and (pointer: fine)').matches ? 'pc' : 'touch',
    goHome: () => { flight = null; last = null; refresh(); show(homeScreen(ctx)); flushNotices(); },
    goLaunch: () => { flight = null; last = null; show(launchScreen(ctx)); },
    goFlight: () => { flight = flightScreen(ctx); last = flight.session; show(flight); },
    goSample: () => { flight = flightScreen(ctx, true); last = flight.session; show(flight); },
    goSampleEnd: (session) => { flight = null; show(sampleEndScreen(ctx, session), true); },
    goResult: (session) => {
      flight = null;
      const info = { id: `replay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, date: new Date().toISOString() };
      const recorded = session.replay(info);
      refresh();
      const bests = ctx.bests[session.assist ? 'assist' : 'plain'];
      const before = bests[session.course];
      const after = updateBest(before, session.sim.result!, makeTuning(session.options.tuning).rules, {
        designName: session.design.name, method: session.method, date: info.date,
      });
      if (after !== before) bests[session.course] = after && storage.saveBest(after, session.course, session.assist);
      if (recorded) {
        void replays.save(recorded).then((ok) => {
          if (ok) return;
          storage.notify('リプレイを端末に保存できませんでした。直前のフライトは、結果の画面から再生できます。');
          flushNotices();
        });
      }
      show(resultScreen(ctx, session, recorded, after !== before), true);
      if (after !== before) sound.play('best', { delay: SOUND.bestDelay });
      flushNotices();
    },
    showResult: (session, recorded, isNew) => show(resultScreen(ctx, session, recorded, isNew)),
    goReplays: () => show(replayListScreen(ctx)),
    goReplay: (recorded, back) => {
      replay = replayScreen(ctx, recorded, back === 'list' ? () => ctx.goReplays() : back);
      show(replay);
    },
    goSettings: () => show(settingsScreen(ctx)),
    goEditor: (design, kind) => {
      flight = null;
      last = null;
      if (ctx.editor?.design.id !== design.id) {
        const sample = SAMPLES.some((s) => s.id === design.id);
        if (kind === 'empty') fromScratch.add(design.id);
        const draft = kind === undefined && !sample ? drafts.find(design.id) : null;
        ctx.editor = draft ? editorFrom(draft) : new EditorState(sample ? copyDesign(design, newDesignId(), `${design.name}の改造`) : design, !sample && kind === undefined);
      }
      openEditor(ctx.editor!);
    },
    resumeDraft: (draft) => {
      flight = null;
      last = null;
      openEditor(editorFrom(draft));
    },
    goViewCheck: () => {
      if (!ctx.editor) return;
      check = viewCheckScreen(ctx, ctx.editor.design);
      show(check);
    },
    saveDesign: (design) => {
      const done = storage.putDesign(design);
      if (!done) return { ok: false, text: `保存できる機体は ${MAX_DESIGNS} 機までです。ホームから開いて、使わない機体を削除してください。` };
      ctx.designs = storage.loadDesigns();
      // 端末に残せなくても、開いている間は使える
      return { ok: true, text: done.stored ? `「${design.name}」を保存しました。` : '端末に保存できませんでした。ページを閉じるまでは使えます。' };
    },
    removeDesign: (id) => {
      if (ctx.editor?.design.id === id) ctx.editor = null;
      storage.removeDesign(id);
      drafts.remove(id);
      ctx.designs = storage.loadDesigns();
      if (ctx.design.id === id) ctx.design = SAMPLE_GLIDER;
    },
    isDerived: (id) => !fromScratch.has(id),
  };
  stage.setQuality(ctx.settings.quality);
  sound.setLevels(ctx.settings.bgm, ctx.settings.sfx);

  const fail = (e: unknown): void => {
    console.error(e);
    ctx.goHome();
    showToast('計算エラーが起きたため、飛行を止めました。');
  };
  installTestHook({
    screen: () => router.current?.name ?? '',
    state: () => last?.state ?? null,
    result: () => last?.sim.result ?? null,
    setTimeScale: (n) => { ctx.timeScale = n; },
    advance: (seconds) => { try { flight?.advance(seconds); } catch (e) { fail(e); } },
    setOptions: (o) => { ctx.testOptions = o; },
    pose: () => replay?.state().frame ?? check?.pose() ?? last?.state ?? null,
    gate: () => stage.gate(),
    countdown: () => flight?.session.remaining ?? null,
    operation: () => replay?.operation() ?? flight?.operation() ?? null,
    sound: () => sound.status(),
    replayState: () => {
      if (!replay) return null;
      const { frame, view } = replay.state();
      return { time: frame.time, position: frame.position, q: frame.q, broken: frame.broken, view };
    },
    readableInstruments: () => {
      if (replay) return replay.readable();
      if (!check) return flight?.readable() ?? [];
      const values = instrumentValues(check.pose());
      return readableInstruments(ctx.editor!.design, stage.aspect).map((p) => ({ partId: p.id, text: instrumentText(p.kind, values) }));
    },
    camera: () => {
      if (replay) return replay.view();
      if (check) return check.view();
      const s = last?.state;
      return pilotCamera(
        s ?? { position: vec(), q: { x: 0, y: 0, z: 0, w: 1 }, postureBlend: 1, bodyShift: { x: 0, z: 0 } },
        ctx.design.pilot.posture, stage.aspect,
      );
    },
  });

  window.addEventListener('pointerdown', (e) => { ctx.controls = e.pointerType === 'mouse' ? 'pc' : 'touch'; }, true);
  window.addEventListener('keydown', () => { ctx.controls = 'pc'; }, true);

  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) window.addEventListener(type, () => sound.unlock(), true);
  document.addEventListener('click', (e) => {
    const pressed = e.target instanceof Element ? e.target.closest('button') : null;
    if (pressed && !pressed.disabled) sound.play('button');
  }, true);

  let before = 0;
  const loop = (now: number): void => {
    requestAnimationFrame(loop);
    const elapsed = before === 0 ? 0 : (now - before) / 1000;
    before = now;
    stage.resize();
    try { router.current?.frame?.(elapsed, now); } catch (e) { fail(e); }
  };
  document.addEventListener('visibilitychange', () => {
    sound.setHidden(document.hidden);
    router.current?.pause?.();
    before = 0; // 隠れていた間の時間は進めない
  });
  window.addEventListener('blur', () => router.current?.pause?.());
  window.addEventListener('pagehide', () => sound.setHidden(true, true));
  window.addEventListener('pageshow', () => sound.setHidden(document.hidden));
  ctx.goHome();
  requestAnimationFrame(loop);
  // 最初の画面を描いた後で、最初の操作までに曲を用意する
  window.setTimeout(() => sound.prepare(), 300);
};

try {
  start();
} catch (e) {
  console.error(e);
  uiRoot.replaceChildren(el('p', { class: 'fatal' }, '3D 表示（WebGL）を始められませんでした。別のブラウザや端末でお試しください。'));
}
