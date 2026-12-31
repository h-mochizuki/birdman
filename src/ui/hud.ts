import { IDENTITY, vec } from '../core/math';
import { pilotCamera, projectPoint, type ViewCamera } from '../core/view';
import type { CourseRules } from '../core/course';
import { effectiveControls } from '../core/physics/control';
import { buildCraft } from '../core/design/build';
import { DIAL_DIAMETER, instrumentText, instrumentValues, readableInstruments } from '../core/instruments';
import { applyDamage } from '../core/physics/loads';
import { makeTuning } from '../core/tuning';
import type { Screen } from '../app/router';
import { FlightInput } from '../app/input';
import { FlightSession } from '../app/session';
import type { AppContext } from './context';
import { button, el } from './dom';
import { flightInfo } from './flightInfo';

export interface FlightScreen extends Screen {
  readonly session: FlightSession; view(): ViewCamera; advance(seconds: number): void;
  /** 操縦者から読める計器と、その値 */
  readable(): { partId: string; text: string }[];
}
const helpText = (ctx: AppContext, rules: CourseRules): string[] => {
  const model = buildCraft(ctx.design);
  const lines = ['スワイプ（矢印キー）で、機首の上げ下げと左右'];
  if (model.hasPedal) lines.push('タップ（スペースキー）で漕ぐ。1 秒に 1.5 回ほどの一定のリズムで', `${rules.turnDistance} m 先の赤い柱の左右 ${rules.turnHalfWidth} m 以内を通って戻ると、戻った距離も足される`);
  // 計器のない機体の画面には、距離と体力のほかの数字を出さない（AC-4-15）
  else if (model.sections.length > 0 && !model.canFlap) lines.push('遠くの赤い柱と旗が折り返し。左右の黄色い柱の間を通って戻ると、戻った距離も足される');
  if (!model.hasPedal && model.canFlap) lines.push('タップ（スペースキー）で羽ばたく');
  const e = effectiveControls(model, new Set());
  if (!e.pitch && !e.turn) lines.push('舵のない機体。体をずらして向きを変える');
  return lines;
};

/** 説明を、読める計器と重ならない側（上か下）に置く。どちらも重なるときは、重なりの少ない側にする */
const placeHelp = (ctx: AppContext, help: HTMLElement): void => {
  const { aspect } = ctx.stage;
  const camera = pilotCamera({ position: vec(), q: IDENTITY, postureBlend: 1, bodyShift: { x: 0, z: 0 } }, ctx.design.pilot.posture, aspect);
  const { innerWidth: w, innerHeight: h } = window;
  const dials = readableInstruments(ctx.design, aspect).map((p) => {
    const at = projectPoint(p.position, camera);
    const depth = Math.max(0.2, camera.position.z - p.position.z);
    const r = ((DIAL_DIAMETER / 2) * h) / (2 * depth * Math.tan((camera.fovDeg * Math.PI) / 360));
    return { x: ((at.x + 1) / 2) * w, y: ((1 - at.y) / 2) * h, r };
  });
  const covered = (low: boolean): number => {
    help.classList.toggle('low', low);
    const b = help.getBoundingClientRect();
    return dials.filter((d) => d.x + d.r > b.left && d.x - d.r < b.right && d.y + d.r > b.top && d.y - d.r < b.bottom).length;
  };
  const top = covered(false);
  if (top > 0 && covered(true) >= top) help.classList.remove('low');
};

export const flightScreen = (ctx: AppContext): FlightScreen => {
  const input = new FlightInput();
  input.invertPitch = ctx.settings.invertPitch;
  const session = new FlightSession(ctx.design, ctx.method, { ...ctx.testOptions, wind: ctx.wind }, input);
  const tuning = makeTuning(session.options.tuning);
  ctx.stage.show(ctx.design);
  ctx.stage.setCourse(tuning.rules);

  const info = flightInfo(ctx.design);
  const area = el('div', { class: 'flight-view', testid: 'flight-view' });
  const lines = helpText(ctx, tuning.rules);
  const help = ctx.helped.has(lines.join()) ? null : el('div', { class: 'help' }, ...lines.map((t) => el('p', {}, t)));
  ctx.helped.add(lines.join());
  const element = el('main', { class: 'screen flight' }, area,
    ...info.elements,
    // 操縦や漕ぐ指が触れやすい下側を避けて上に置き、指が画面に触れている間は受け付けない
    help, button('中断', 'abort', () => { if (!input.touching) ctx.goHome(); }, 'abort'));

  area.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // 合成したイベントなど、捕捉できない指でも操作は受け付ける
    try { area.setPointerCapture(e.pointerId); } catch { /* 続ける */ }
    input.down(e.pointerId, e.clientX, e.clientY, e.timeStamp);
  });
  area.addEventListener('pointermove', (e) => input.move(e.pointerId, e.clientX, e.clientY, e.timeStamp));
  area.addEventListener('pointerup', (e) => input.up(e.pointerId, e.timeStamp));
  area.addEventListener('pointercancel', (e) => input.cancel(e.pointerId, e.timeStamp));
  area.addEventListener('contextmenu', (e) => e.preventDefault());
  const onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (input.key(e.key, e.type === 'keydown', e.repeat, e.timeStamp)) e.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);

  const view = (): ViewCamera => pilotCamera(session.frame(), ctx.design.pilot.posture, ctx.stage.aspect);
  const updateHud = (): void => {
    const s = session.state;
    info.update(s);
    if (help) help.classList.toggle('gone', s.time > 7);
  };
  let left = false;
  const finish = (): void => {
    if (left || !session.sim.result) return;
    ctx.goResult(session);
  };
  let placed = 0;
  updateHud();
  return {
    name: 'flight', element, session, view,
    readable: () => {
      const s = session.state;
      const { lost } = applyDamage(buildCraft(ctx.design, tuning), s.broken);
      return readableInstruments(ctx.design, ctx.stage.aspect, lost).map((p) => ({ partId: p.id, text: instrumentText(p.kind, instrumentValues(s)) }));
    },
    advance: (seconds) => { session.advanceBy(seconds); updateHud(); finish(); },
    frame: (elapsed, now) => {
      session.advanceReal(elapsed, now, ctx.timeScale);
      updateHud();
      if (help && placed !== ctx.stage.aspect) {
        placed = ctx.stage.aspect;
        placeHelp(ctx, help);
      }
      // 画素の数を変えると描いた絵が消えるため、描く前に調整する
      ctx.stage.measure(now);
      ctx.stage.renderPilot(session.frame(), view());
      finish();
    },
    pause: () => input.reset(),
    leave: () => {
      left = true;
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    },
  };
};
