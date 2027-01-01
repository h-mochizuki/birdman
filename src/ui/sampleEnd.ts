// サンプル飛行の終わり（docs/design.md 16.7）。見せるだけで、自己記録にもリプレイにも残さない。
import { turnDistanceText } from '../core/course';
import type { Screen } from '../app/router';
import type { FlightSession } from '../app/session';
import { commandBar } from './commandBar';
import type { AppContext } from './context';
import { button, el, meters } from './dom';
import { panelShift } from './preview';

export const sampleEndScreen = (ctx: AppContext, session: FlightSession): Screen => {
  const result = session.sim.result!;
  ctx.stage.show(session.design);
  const element = el('main', { class: 'screen with-panel' },
    el('section', { class: 'panel result' },
      el('p', { class: 'outcome' }, result.outcome === 'retired' ? 'サンプル飛行の終わり（リタイア）' : 'サンプル飛行の終わり'),
      el('p', { class: 'distance', testid: 'sample-distance' }, meters(result.distance)),
      el('p', { class: 'muted' }, `${session.design.name}・押し出し・無風・折り返し ${turnDistanceText(session.course)}`),
      el('p', { class: 'muted' }, '自動操縦の手本のため、自己記録とリプレイには残りません。')),
    commandBar({
      home: () => ctx.goHome(), center: [button('もう一度見る', 'sample-again', () => ctx.goSample())],
      primary: button('この機体で飛ぶ', 'to-launch', () => ctx.goLaunch(), 'primary'),
    }));
  const frame = session.frame();
  frame.position = { ...frame.position, y: Math.max(0.15, frame.position.y) };
  let yaw = 0.7;
  return {
    name: 'sampleEnd', element,
    frame: (dt) => {
      yaw += dt * 0.08;
      ctx.stage.renderOutside(frame, yaw, 0.3, panelShift(ctx.stage.aspect));
    },
  };
};
