import type { LaunchMethod } from '../core/design/types';
import type { Screen } from '../app/router';
import { type AppContext, METHODS, randomWind, windAngle, windText } from './context';
import { button, el } from './dom';
import { Preview } from './preview';

export const launchScreen = (ctx: AppContext): Screen => {
  ctx.wind = ctx.testOptions.wind ?? randomWind(ctx.settings.wind);
  const preview = new Preview(ctx.stage, ctx.design, ctx.method);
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
      el('div', { class: 'list', role: 'group', 'aria-label': '発進方法' }, ...cards.map((c) => c.card)),
      el('div', { class: 'actions' },
        button('戻る', 'to-home', () => ctx.goHome()),
        button('発進', 'launch', () => ctx.goFlight(), 'primary'))),
  );
  select(ctx.method);
  return { name: 'launch', element, frame: (dt) => preview.render(dt) };
};
