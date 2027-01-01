import { assistScope } from '../core/assist';
import type { LaunchMethod } from '../core/design/types';
import type { Screen } from '../app/router';
import { type AppContext, METHODS, randomWind, windAngle, windText } from './context';
import { commandBar } from './commandBar';
import { button, el } from './dom';
import { Preview } from './preview';

/** 補助が効く向き。両方に効くときは何も添えない */
const assistText = (ctx: AppContext): string => {
  const { pitch, turn } = assistScope(ctx.design);
  const note = pitch && turn ? '' : pitch ? '（この機体では上下だけに効く）' : turn ? '（この機体では左右だけに効く）' : '（この機体には効かない）';
  return `操縦の補助あり${note}`;
};

export const launchScreen = (ctx: AppContext): Screen => {
  ctx.wind = ctx.testOptions.wind ?? randomWind(ctx.settings.wind);
  const preview = new Preview(ctx, ctx.design, ctx.method);
  const cards = METHODS.map((m) => ({
    m, card: el('button', { type: 'button', class: 'card', testid: `method-${m.id}`, onclick: () => select(m.id) },
      el('strong', {}, m.name), el('span', {}, m.note)),
  }));
  const select = (id: LaunchMethod): void => {
    ctx.method = id;
    preview.set(ctx.design, id);
    for (const c of cards) c.card.setAttribute('aria-pressed', String(c.m.id === id));
  };
  const calm = Math.hypot(ctx.wind.x, ctx.wind.z) < 0.05;
  const element = el('main', { class: 'screen with-panel' },
    el('header', { class: 'title small' }, el('h1', {}, ctx.design.name)),
    el('section', { class: 'panel' },
      el('div', { class: 'wind' },
        el('span', { class: 'arrow', 'aria-hidden': 'true', style: `transform: rotate(${windAngle(ctx.wind)}deg)` }, calm ? '・' : '↑'),
        el('span', { testid: 'wind' }, windText(ctx.wind))),
      ctx.settings.assist && el('p', { class: 'assist-note', testid: 'launch-assist' }, assistText(ctx)),
      el('div', { class: 'list', role: 'group', 'aria-label': '発進方法' }, ...cards.map((c) => c.card))),
    commandBar({ home: () => ctx.goHome(), primary: button('発進', 'launch', () => ctx.goFlight(), 'primary') }),
  );
  select(ctx.method);
  return { name: 'launch', element, frame: (dt) => preview.render(dt) };
};
