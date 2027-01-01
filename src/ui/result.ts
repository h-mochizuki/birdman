import type { Screen } from '../app/router';
import type { FlightSession } from '../app/session';
import { BODY_NAMES, breakName } from '../core/design/names';
import type { BodyLoad } from '../core/physics/loads';
import { crossingText } from '../core/course';
import { isRecordable } from '../core/records';
import type { Replay } from '../core/replay';
import { makeTuning } from '../core/tuning';
import { type AppContext, bestTitle, methodName } from './context';
import { commandBar } from './commandBar';
import { button, el, meters } from './dom';
import { panelShift } from './preview';

const INJURY = { none: 'なし', light: '軽い', heavy: '重い' } as const;
const loadText = (l: BodyLoad): string => `${BODY_NAMES[l.part]} ${l.value.toFixed(0)} ${l.unit}（限界 ${l.limit} ${l.unit}）`;

export const resultScreen = (ctx: AppContext, session: FlightSession, replay: Replay | null, isNew: boolean): Screen => {
  const result = session.sim.result!;
  const { rules } = makeTuning(session.options.tuning);
  ctx.stage.show(session.design);
  ctx.stage.setCourse(rules);
  const crossing = session.state.lastCrossing;
  const row = (name: string, value: string, testid?: string): HTMLElement =>
    el('div', { class: 'row' }, el('dt', {}, name), el('dd', { testid }, value));
  const retired = result.outcome === 'retired';
  const broken = [...new Set(result.broken.map((b) => breakName(session.design, b)))];
  const { impact, cause } = result;
  const best = ctx.bests[session.assist ? 'assist' : 'plain'][session.course];
  const element = el('main', { class: 'screen with-panel' },
    el('section', { class: 'panel result' },
      el('p', { class: 'outcome' }, retired ? '操縦者がけがをしてリタイア' : '着水', isNew && el('em', {}, '自己記録を更新')),
      el('p', { class: 'distance', testid: 'result-distance' }, meters(result.distance)),
      !isRecordable(result, rules) && el('p', { class: 'muted' }, 'リタイアは記録対象外'),
      el('dl', {},
        ...(cause ? [row('けがの原因', loadText(cause), 'result-cause')] : []),
        ...(impact ? [row('着水のけが', INJURY[impact.injury], 'result-injury'), row('着水の衝撃', loadText(impact.worst), 'result-impact')] : []),
        ...(broken.length > 0 ? [row('壊れた所', broken.join('、'), 'result-broken')] : []),
        ...(crossing ? [row('折り返し', crossing.passed ? '通過' : crossingText(crossing).split('）')[0]! + '）', 'result-turn')] : []),
        row(bestTitle(session.course, session.assist), best ? meters(best.distance) : 'なし', 'result-best'),
        ...(session.assist ? [row('操縦の補助', 'あり', 'result-assist')] : []),
        row('機体', session.design.name),
        row('発進', `${methodName(session.method)}・離陸 ${result.takeoffSpeed.toFixed(1)} m/s`),
        row('飛行時間', `${result.time.toFixed(1)} 秒`))),
    commandBar({
      home: () => ctx.goHome(),
      center: [
        replay && button('リプレイ', 'to-replay', () => ctx.goReplay(replay, () => ctx.showResult(session, replay, isNew))),
        button('設計を直す', 'to-editor', () => ctx.goEditor(session.design)),
      ],
      primary: button('再挑戦', 'retry', () => ctx.goLaunch(), 'primary'),
    }),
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
