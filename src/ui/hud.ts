import { pilotCamera, type ViewCamera } from '../core/view';
import { effectiveControls } from '../core/physics/control';
import { buildCraft } from '../core/design/build';
import { breakName } from '../core/design/names';
import { instrumentText, instrumentValues, readableInstruments } from '../core/instruments';
import { applyDamage } from '../core/physics/loads';
import { makeTuning } from '../core/tuning';
import type { Screen } from '../app/router';
import { FlightInput } from '../app/input';
import { FlightSession } from '../app/session';
import type { AppContext } from './context';
import { button, el } from './dom';

export interface FlightScreen extends Screen {
  readonly session: FlightSession; view(): ViewCamera; advance(seconds: number): void;
  /** 操縦者から読める計器と、その値 */
  readable(): { partId: string; text: string }[];
}
/** 壊れたことを知らせる時間（秒） */
const BREAK_NOTE = 3;

const helpText = (ctx: AppContext): string[] => {
  const model = buildCraft(ctx.design);
  const lines = ['スワイプ（矢印キー）で、機首の上げ下げと左右'];
  if (model.hasPedal) lines.push('タップ（スペースキー）で漕ぐ。1 秒に 1.5 回ほどの一定のリズムで');
  else if (model.canFlap) lines.push('タップ（スペースキー）で羽ばたく');
  const e = effectiveControls(model, new Set());
  if (!e.pitch && !e.turn) lines.push('舵のない機体。体をずらして向きを変える');
  return lines;
};

export const flightScreen = (ctx: AppContext): FlightScreen => {
  const input = new FlightInput();
  input.invertPitch = ctx.settings.invertPitch;
  const session = new FlightSession(ctx.design, ctx.method, { ...ctx.testOptions, wind: ctx.wind }, input);
  ctx.stage.show(ctx.design);

  const distance = el('b', { testid: 'hud-distance' });
  const stamina = el('b', { testid: 'hud-stamina' });
  const bar = el('i', {});
  const barBox = el('div', { class: 'bar' }, bar);
  const note = el('p', { class: 'note', role: 'status' });
  const area = el('div', { class: 'flight-view', testid: 'flight-view' });
  const lines = helpText(ctx);
  const help = ctx.helped.has(lines.join()) ? null : el('div', { class: 'help' }, ...lines.map((t) => el('p', {}, t)));
  ctx.helped.add(lines.join());
  const element = el('main', { class: 'screen flight' }, area,
    el('div', { class: 'hud left' }, el('span', {}, '距離'), distance),
    el('div', { class: 'hud right' }, el('span', {}, '体力'), stamina, barBox),
    // 操縦や漕ぐ指が触れやすい下側を避けて上に置き、指が画面に触れている間は受け付けない
    note, help, button('中断', 'abort', () => { if (!input.touching) ctx.goHome(); }, 'abort'));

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
  const setText = (node: HTMLElement, text: string): void => { if (node.textContent !== text) node.textContent = text; };
  const updateHud = (): void => {
    const s = session.state;
    setText(distance, `${s.distance.toFixed(1)} m`);
    setText(stamina, `${Math.ceil(s.stamina)}`);
    bar.style.width = `${s.stamina}%`;
    barBox.classList.toggle('low', s.stamina < 25);
    const last = s.broken.at(-1);
    const fresh = last && s.time - last.time < BREAK_NOTE ? s.broken.filter((b) => b.time === last.time) : [];
    setText(note, fresh.length > 0 ? `${fresh.slice(0, 2).map((b) => breakName(ctx.design, b)).join('、')}${fresh.length > 2 ? 'など' : ''}が壊れた！` : s.exhausted ? '体力が尽きた！' : s.struggling ? '体重移動で立て直し中' : '');
    if (help) help.classList.toggle('gone', s.time > 7);
  };
  let left = false;
  const finish = (): void => {
    if (left || !session.sim.result) return;
    ctx.goResult(session);
  };
  updateHud();
  return {
    name: 'flight', element, session, view,
    readable: () => {
      const s = session.state;
      const { lost } = applyDamage(buildCraft(ctx.design, makeTuning(session.options.tuning)), s.broken);
      return readableInstruments(ctx.design, ctx.stage.aspect, lost).map((p) => ({ partId: p.id, text: instrumentText(p.kind, instrumentValues(s)) }));
    },
    advance: (seconds) => { session.advanceBy(seconds); updateHud(); finish(); },
    frame: (elapsed, now) => {
      session.advanceReal(elapsed, now, ctx.timeScale);
      updateHud();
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
