import { SAMPLES } from '../core/design/samples';
import type { Design } from '../core/design/types';
import type { Screen } from '../app/router';
import { type AppContext, methodName } from './context';
import { button, el, meters } from './dom';
import { Preview } from './preview';

const NOTES: Record<string, string> = {
  'sample-glider': '長い翼で滑るように飛ぶ。最初の 1 機に',
  'sample-prop': 'ペダルを漕いで飛び続ける。リズムが大切',
  'sample-arm': '腕に羽を付けた鳥人間。飛べるかは腕しだい',
  'sample-body': '体ひとつで飛び込む',
};

export const homeScreen = (ctx: AppContext): Screen => {
  const preview = new Preview(ctx.stage, ctx.design, 'push');
  const cards = SAMPLES.map((d: Design) => {
    const card = el('button', { type: 'button', class: 'card', testid: `craft-${d.id}`, onclick: () => select(d) },
      el('strong', {}, d.name), el('span', {}, NOTES[d.id] ?? ''));
    return { d, card };
  });
  const select = (d: Design): void => {
    ctx.design = d;
    preview.set(d, 'push');
    for (const c of cards) c.card.setAttribute('aria-pressed', String(c.d === d));
  };
  const best = ctx.best;
  const element = el('main', { class: 'screen with-panel' },
    el('header', { class: 'title' }, el('h1', {}, 'birdman'), el('p', {}, '琵琶湖で、どこまで飛べるか。')),
    el('section', { class: 'panel' },
      el('div', { class: 'best' },
        el('span', {}, '自己記録'),
        el('b', { testid: 'best' }, best ? meters(best.distance) : 'まだなし'),
        best && el('small', {}, `${best.designName}・${methodName(best.method)}`)),
      el('div', { class: 'list', role: 'group', 'aria-label': '機体' }, ...cards.map((c) => c.card)),
      el('div', { class: 'actions' },
        button('設定', 'to-settings', () => ctx.goSettings()),
        button('この機体で飛ぶ', 'to-launch', () => ctx.goLaunch(), 'primary'))),
  );
  select(ctx.design);
  return { name: 'home', element, frame: (dt) => preview.render(dt) };
};
