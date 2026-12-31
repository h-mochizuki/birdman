import '../ui/style.css';
import { instrumentText, instrumentValues, readableInstruments } from '../core/instruments';
import { SAMPLES, SAMPLE_GLIDER } from '../core/design/samples';
import { copyDesign } from '../core/design/edit';
import { vec } from '../core/math';
import { updateBest } from '../core/records';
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
import { resultScreen } from '../ui/result';
import { settingsScreen } from '../ui/settings';
import { type ViewCheckScreen, viewCheckScreen } from '../ui/viewCheck';
import { ReplayStore } from './replayStore';
import { type Screen, Router } from './router';
import type { FlightSession } from './session';
import { AppStorage, MAX_DESIGNS, browserStore } from './storage';
import { installTestHook } from './testHook';

const uiRoot = document.getElementById('ui')!;

const showToast = (text: string, action = '閉じる', onclose: () => void = () => {}): void => {
  const close = el('button', { type: 'button', onclick: () => { toast.remove(); onclose(); } }, action);
  const toast = el('div', { class: 'toast', role: 'alert' }, el('span', {}, text), close);
  document.body.append(toast);
};

const start = (): void => {
  const stage = new Stage(document.getElementById('stage') as HTMLCanvasElement);
  const storage = new AppStorage(browserStore());
  const router = new Router(uiRoot);
  const replays = new ReplayStore();
  let replay: ReplayScreen | null = null;
  const show = (screen: Screen): void => {
    if (screen !== replay) replay = null;
    if (screen !== check) check = null;
    router.show(screen);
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

  const ctx: AppContext = {
    stage, storage, replays, settings: storage.loadSettings(), best: storage.loadBest(),
    design: SAMPLE_GLIDER, designs: storage.loadDesigns(), editor: null, method: 'push', wind: vec(), testOptions: {}, timeScale: 1, helped: new Set(),
    goHome: () => { flight = null; last = null; show(homeScreen(ctx)); flushNotices(); },
    goLaunch: () => { flight = null; last = null; show(launchScreen(ctx)); },
    goFlight: () => { flight = flightScreen(ctx); last = flight.session; show(flight); },
    goResult: (session) => {
      flight = null;
      const info = { id: `replay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, date: new Date().toISOString() };
      const recorded = session.replay(info);
      const before = ctx.best;
      const after = updateBest(before, session.sim.result!, makeTuning(ctx.testOptions.tuning).rules, {
        designName: session.design.name, method: session.method, date: info.date,
      });
      if (after !== before) {
        ctx.best = after;
        storage.saveBest(after);
      }
      if (recorded) {
        void replays.save(recorded).then((ok) => {
          if (ok) return;
          storage.notify('リプレイを端末に保存できませんでした。直前のフライトは、結果の画面から再生できます。');
          flushNotices();
        });
      }
      ctx.showResult(session, recorded, after !== before);
      flushNotices();
    },
    showResult: (session, recorded, isNew) => show(resultScreen(ctx, session, recorded, isNew)),
    goReplays: () => show(replayListScreen(ctx)),
    goReplay: (recorded, back) => {
      replay = replayScreen(ctx, recorded, back === 'list' ? { text: '一覧', run: () => ctx.goReplays() } : { text: '結果', run: back });
      show(replay);
    },
    goSettings: () => show(settingsScreen(ctx)),
    goEditor: (design, kind) => {
      flight = null;
      last = null;
      if (ctx.editor?.design.id !== design.id) {
        const sample = SAMPLES.some((s) => s.id === design.id);
        if (kind === 'empty') fromScratch.add(design.id);
        ctx.editor = new EditorState(sample ? copyDesign(design, newDesignId(), `${design.name}の改造`) : design, !sample && kind === undefined);
      }
      show(editorScreen(ctx, ctx.editor!));
    },
    goViewCheck: () => {
      if (!ctx.editor) return;
      check = viewCheckScreen(ctx, ctx.editor.design);
      show(check);
    },
    saveDesign: (design) => {
      const rest = ctx.designs.filter((d) => d.id !== design.id);
      if (rest.length >= MAX_DESIGNS) return { ok: false, text: `保存できる機体は ${MAX_DESIGNS} 機までです。ホームから開いて、使わない機体を削除してください。` };
      ctx.designs = [design, ...rest];
      // 端末に残せなくても、開いている間は使える
      const stored = storage.saveDesigns(ctx.designs);
      return { ok: true, text: stored ? `「${design.name}」を保存しました。` : '端末に保存できませんでした。ページを閉じるまでは使えます。' };
    },
    removeDesign: (id) => {
      ctx.designs = ctx.designs.filter((d) => d.id !== id);
      if (ctx.editor?.design.id === id) ctx.editor = null;
      storage.saveDesigns(ctx.designs);
      if (ctx.design.id === id) ctx.design = SAMPLE_GLIDER;
    },
    isDerived: (id) => !fromScratch.has(id),
  };
  stage.setQuality(ctx.settings.quality);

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

  let before = 0;
  const loop = (now: number): void => {
    requestAnimationFrame(loop);
    const elapsed = before === 0 ? 0 : (now - before) / 1000;
    before = now;
    stage.resize();
    try { router.current?.frame?.(elapsed, now); } catch (e) { fail(e); }
  };
  document.addEventListener('visibilitychange', () => {
    router.current?.pause?.();
    before = 0; // 隠れていた間の時間は進めない
  });
  window.addEventListener('blur', () => router.current?.pause?.());
  ctx.goHome();
  requestAnimationFrame(loop);
};

try {
  start();
} catch (e) {
  console.error(e);
  uiRoot.replaceChildren(el('p', { class: 'fatal' }, '3D 表示（WebGL）を始められませんでした。別のブラウザや端末でお試しください。'));
}
