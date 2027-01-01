// 飛行中の画面。サンプル飛行も同じ画面で見せ、操作だけを自動操縦に替える（docs/design.md 16.7）。
import { pilotCamera, type ViewCamera } from '../core/view';
import { type CourseRules, turnDistanceText } from '../core/course';
import { vec } from '../core/math';
import { effectiveControls } from '../core/physics/control';
import { buildCraft } from '../core/design/build';
import { instrumentText, instrumentValues, readableInstruments } from '../core/instruments';
import { applyDamage } from '../core/physics/loads';
import { airOf, schedule } from '../core/sound/cues';
import { makeTuning } from '../core/tuning';
import type { Screen } from '../app/router';
import { FlightInput } from '../app/input';
import { FlightSession } from '../app/session';
import { type AppContext, flightTuning } from './context';
import { avoidDials } from './dials';
import { button, el } from './dom';
import { flightInfo } from './flightInfo';
import { mouseGuide } from './mouseGuide';
import { type OperationShown, operationPanel } from './operationPanel';

export interface FlightScreen extends Screen {
  readonly session: FlightSession; view(): ViewCamera; advance(seconds: number): void;
  /** 操縦者から読める計器と、その値 */
  readable(): { partId: string; text: string }[];
  /** 操縦の表示の内容。サンプル飛行だけにある */
  operation(): OperationShown | null;
}
const helpText = (ctx: AppContext, rules: CourseRules): string[] => {
  const model = buildCraft(ctx.design);
  const pc = ctx.controls === 'pc';
  const tap = pc ? 'クリック（スペースキー）' : 'タップ';
  const lines = [pc ? 'マウスを円に合わせ、動かして操縦（矢印キー）' : 'スワイプで、機首の上げ下げと左右'];
  if (model.hasPedal) lines.push(`${tap}で漕ぐ。1 秒に 1.5 回ほどの一定のリズムで`, `${turnDistanceText(rules.turnDistance)} 先の赤い柱の左右 ${rules.turnHalfWidth} m 以内を通って戻ると、戻った距離も足される`);
  // 計器のない機体の画面には、距離と体力のほかの数字を出さない（AC-4-15）
  else if (model.sections.length > 0 && !model.canFlap) lines.push('遠くの赤い柱と旗が折り返し。左右の黄色い柱の間を通って戻ると、戻った距離も足される');
  if (!model.hasPedal && model.canFlap) lines.push(`${tap}で羽ばたく`);
  const e = effectiveControls(model, new Set());
  if (!e.pitch && !e.turn) lines.push('舵のない機体。体をずらして向きを変える');
  return lines;
};

export const flightScreen = (ctx: AppContext, sample = false): FlightScreen => {
  const input = new FlightInput();
  input.invertPitch = ctx.settings.invertPitch;
  const { countdown } = ctx;
  // サンプル飛行は、いつ見ても同じ手本になるよう、設定や前に選んだ発進方法を使わない
  const session = sample ? new FlightSession(ctx.design, 'push', { wind: vec() }, input, { countdown, sample })
    : new FlightSession(ctx.design, ctx.method, { ...ctx.testOptions, tuning: flightTuning(ctx), wind: ctx.wind }, input,
      { countdown, course: ctx.settings.turnDistance, assist: ctx.settings.assist });
  const tuning = makeTuning(session.options.tuning);
  ctx.stage.show(ctx.design);
  ctx.stage.setCourse(tuning.rules);

  const info = flightInfo(ctx.design);
  const area = el('div', { class: 'flight-view', testid: 'flight-view' });
  const lines = helpText(ctx, tuning.rules);
  const help = sample || ctx.helped.has(lines.join()) ? null : el('div', { class: 'help' }, ...lines.map((t) => el('p', {}, t)));
  if (!sample) ctx.helped.add(lines.join());
  const count = el('p', { class: 'countdown', testid: 'countdown', role: 'status' });
  // カウントと説明より手前に描く
  const guide = sample ? null : mouseGuide();
  const operation = sample ? operationPanel(ctx.design, ctx.settings.invertPitch) : null;
  const element = el('main', { class: `screen flight${sample ? ' sample' : ''}` }, area,
    ...info.elements, count, operation?.element,
    // 操縦や漕ぐ指が触れやすい下側を避けて上に置き、指が画面に触れている間は受け付けない
    help, guide?.element, sample ? button('やめる', 'abort', () => ctx.goHome(), 'abort') : button('中断', 'abort', () => { if (!input.touching) ctx.goHome(); }, 'abort'),
    sample && el('p', { class: 'sample-label', testid: 'sample-label' }, 'サンプル飛行'));

  area.addEventListener('contextmenu', (e) => e.preventDefault());
  const onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (input.key(e.key, e.type === 'keydown', e.repeat, e.timeStamp)) e.preventDefault();
  };
  const measure = (time: number): void => input.setView(area.clientWidth, area.clientHeight, time);
  // 「中断」の上でも位置が分かるように、window で受ける
  const onMouseMove = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;
    measure(e.timeStamp);
    input.mouseMove(e.clientX, e.clientY, e.timeStamp);
  };
  const onMouseLeave = (e: PointerEvent): void => { if (e.pointerType === 'mouse') input.mouseLeave(e.timeStamp); };
  // サンプル飛行では、操縦の操作を受け付けない
  if (!sample) {
    area.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') {
        if (e.button === 0) input.mouseDown(e.timeStamp);
        return;
      }
      // 合成したイベントなど、捕捉できない指でも操作は受け付ける
      try { area.setPointerCapture(e.pointerId); } catch { /* 続ける */ }
      input.down(e.pointerId, e.clientX, e.clientY, e.timeStamp);
    });
    area.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse') input.move(e.pointerId, e.clientX, e.clientY, e.timeStamp); });
    area.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') input.up(e.pointerId, e.timeStamp); });
    area.addEventListener('pointercancel', (e) => { if (e.pointerType !== 'mouse') input.cancel(e.pointerId, e.timeStamp); });
    window.addEventListener('pointermove', onMouseMove);
    document.documentElement.addEventListener('pointerleave', onMouseLeave);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
  }

  const view = (): ViewCamera => pilotCamera(session.frame(), ctx.design.pilot.posture, ctx.stage.aspect);
  const updateHud = (): void => {
    const s = session.state;
    info.update(s);
    if (help) help.classList.toggle('gone', s.time > 7);
    const n = String(session.counting ?? '');
    if (count.textContent !== n) count.textContent = n;
    count.hidden = n === '';
    guide?.update(input.mouse);
    operation?.update(session.operations!.at(s.time));
  };
  let left = false;
  const finish = (): void => {
    if (left || !session.sim.result) return;
    if (sample) ctx.goSampleEnd(session); else ctx.goResult(session);
  };
  let placed = 0;
  let counted: number | null = null;
  /** 進めた分の音を鳴らす。rate は、実時間 1 秒で進む飛行時間 */
  const makeSound = (rate: number): void => {
    const n = session.counting;
    if (n !== counted && n !== null) ctx.sound.play('count');
    counted = n;
    for (const { cue, delay } of schedule(session.takeCues(), rate)) ctx.sound.play(cue.name, { delay, strength: cue.strength, time: cue.time });
    ctx.sound.ambience(airOf(session.frame()));
  };
  updateHud();
  return {
    name: sample ? 'sample' : 'flight', element, session, view,
    readable: () => {
      const s = session.state;
      const { lost } = applyDamage(buildCraft(ctx.design, tuning), s.broken);
      return readableInstruments(ctx.design, ctx.stage.aspect, lost).map((p) => ({ partId: p.id, text: instrumentText(p.kind, instrumentValues(s)) }));
    },
    operation: () => operation?.shown() ?? null,
    advance: (seconds) => { session.advanceBy(seconds); makeSound(1); updateHud(); finish(); },
    frame: (elapsed, now) => {
      measure(now);
      session.advanceReal(elapsed, now, ctx.timeScale);
      makeSound(ctx.timeScale);
      updateHud();
      if (placed !== ctx.stage.aspect) {
        placed = ctx.stage.aspect;
        if (help) avoidDials(ctx.design, placed, help, 'low');
        if (operation) avoidDials(ctx.design, placed, operation.element, 'left');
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
      window.removeEventListener('pointermove', onMouseMove);
      document.documentElement.removeEventListener('pointerleave', onMouseLeave);
    },
  };
};
