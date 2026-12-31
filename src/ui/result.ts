import type { Screen } from '../app/router';
import type { FlightSession } from '../app/session';
import { isRecordable, updateBest } from '../core/records';
import { makeTuning } from '../core/tuning';
import { type AppContext, methodName } from './context';
import { button, el, meters } from './dom';
import { panelShift } from './preview';

export const resultScreen = (ctx: AppContext, session: FlightSession): Screen => {
  const result = session.sim.result!;
  const { rules } = makeTuning(ctx.testOptions.tuning);
  const before = ctx.best;
  const after = updateBest(before, result, rules, {
    designName: session.design.name, method: session.method, date: new Date().toISOString(),
  });
  const isNew = after !== before;
  if (isNew) {
    ctx.best = after;
    ctx.storage.saveBest(after);
  }
  const row = (name: string, value: string, testid?: string): HTMLElement =>
    el('div', { class: 'row' }, el('dt', {}, name), el('dd', { testid }, value));
  const element = el('main', { class: 'screen with-panel' },
    el('section', { class: 'panel result' },
      el('p', { class: 'outcome' }, '着水', isNew && el('em', {}, '自己記録を更新')),
      el('p', { class: 'distance', testid: 'result-distance' }, meters(result.distance)),
      !isRecordable(result, rules) && el('p', { class: 'muted' }, '記録対象外'),
      el('dl', {},
        row('自己記録', ctx.best ? meters(ctx.best.distance) : 'なし', 'result-best'),
        row('機体', session.design.name),
        row('発進', `${methodName(session.method)}・離陸 ${result.takeoffSpeed.toFixed(1)} m/s`),
        row('飛行時間', `${result.time.toFixed(1)} 秒`)),
      el('div', { class: 'actions' },
        button('ホーム', 'to-home', () => ctx.goHome()),
        button('再挑戦', 'retry', () => ctx.goLaunch(), 'primary'))),
  );
  const frame = session.frame();
  frame.position = { ...frame.position, y: Math.max(0.15, frame.position.y) };
  let yaw = 0.7;
  return {
    name: 'result', element,
    frame: (dt) => {
      yaw += dt * 0.08;
      ctx.stage.renderOutside(frame, yaw, 0.3, panelShift(ctx.stage.aspect));
    },
  };
};
