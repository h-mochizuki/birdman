import '../ui/style.css';
import { SAMPLE_GLIDER } from '../core/design/samples';
import { vec } from '../core/math';
import { pilotCamera } from '../core/view';
import { Stage } from '../render/scene';
import type { AppContext } from '../ui/context';
import { el } from '../ui/dom';
import { homeScreen } from '../ui/home';
import { type FlightScreen, flightScreen } from '../ui/hud';
import { launchScreen } from '../ui/launchScreen';
import { resultScreen } from '../ui/result';
import { settingsScreen } from '../ui/settings';
import { Router } from './router';
import type { FlightSession } from './session';
import { AppStorage, browserStore } from './storage';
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
  let flight: FlightScreen | null = null;
  let last: FlightSession | null = null;

  const flushNotices = (): void => {
    for (const text of storage.notices.filter((t) => !shown.has(t))) {
      shown.add(text);
      showToast(text);
    }
  };
  const shown = new Set<string>();

  const ctx: AppContext = {
    stage, storage, settings: storage.loadSettings(), best: storage.loadBest(),
    design: SAMPLE_GLIDER, method: 'push', wind: vec(), testOptions: {}, timeScale: 1, helped: new Set(),
    goHome: () => { flight = null; last = null; router.show(homeScreen(ctx)); flushNotices(); },
    goLaunch: () => { flight = null; last = null; router.show(launchScreen(ctx)); },
    goFlight: () => { flight = flightScreen(ctx); last = flight.session; router.show(flight); },
    goResult: (session) => { flight = null; router.show(resultScreen(ctx, session)); flushNotices(); },
    goSettings: () => router.show(settingsScreen(ctx)),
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
    camera: () => {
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
