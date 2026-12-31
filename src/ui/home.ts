import { emptyDesign } from '../core/design/edit';
import { PART_NAMES } from '../core/design/names';
import { SAMPLES } from '../core/design/samples';
import type { Design } from '../core/design/types';
import type { Screen } from '../app/router';
import { type AppContext, methodName, newDesignId } from './context';
import { button, el, meters } from './dom';
import { Preview } from './preview';

const NOTES: Record<string, string> = {
  'sample-glider': '長い翼で滑るように飛ぶ。最初の 1 機に',
  'sample-prop': 'ペダルを漕いで飛び続ける。リズムが大切',
  'sample-arm': '腕に羽を付けた鳥人間。飛べるかは腕しだい',
  'sample-body': '体ひとつで飛び込む',
};

/** 保存した機体の説明。主な種類だけを並べる */
const describe = (d: Design): string => {
  const kinds = (['wing', 'propeller', 'wheel', 'float'] as const).filter((t) => d.parts.some((p) => p.type === t));
  return `自分で作った機体・${kinds.length > 0 ? kinds.map((t) => PART_NAMES[t]).join('、') : `パーツ ${d.parts.length} 個`}`;
};

export const homeScreen = (ctx: AppContext): Screen => {
  const preview = new Preview(ctx.stage, ctx.design, 'push');
  const cards = [...ctx.designs, ...SAMPLES].map((d: Design) => {
    const card = el('button', { type: 'button', class: 'card', testid: `craft-${d.id}`, onclick: () => select(d) },
      el('strong', {}, d.name), el('span', {}, NOTES[d.id] ?? describe(d)));
    return { d, card };
  });
  const select = (d: Design): void => {
    ctx.design = d;
    preview.set(d, 'push');
    for (const c of cards) c.card.setAttribute('aria-pressed', String(c.d.id === d.id));
    edit.textContent = SAMPLES.some((s) => s.id === d.id) ? '写して改造' : '設計を直す';
  };
  const edit = button('設計を直す', 'to-editor', () => ctx.goEditor(ctx.design));
  const best = ctx.best;
  const element = el('main', { class: 'screen with-panel' },
    el('header', { class: 'title' }, el('h1', {}, 'birdman'), el('p', {}, '琵琶湖で、どこまで飛べるか。'),
      button('設定', 'to-settings', () => ctx.goSettings(), 'corner')),
    el('section', { class: 'panel' },
      el('div', { class: 'best' },
        el('span', {}, '自己記録'),
        el('b', { testid: 'best' }, best ? meters(best.distance) : 'まだなし'),
        best && el('small', {}, `${best.designName}・${methodName(best.method)}`)),
      el('div', { class: 'list', role: 'group', 'aria-label': '機体' }, ...cards.map((c) => c.card)),
      el('div', { class: 'actions sub' }, edit, button('一から作る', 'new-design', () => ctx.goEditor(emptyDesign(newDesignId()), 'empty'))),
      el('div', { class: 'actions' },
        button('この機体で飛ぶ', 'to-launch', () => ctx.goLaunch(), 'primary'))),
  );
  select(ctx.design);
  queueMicrotask(() => cards.find((c) => c.d.id === ctx.design.id)?.card.scrollIntoView({ block: 'nearest' }));
  return { name: 'home', element, frame: (dt) => preview.render(dt) };
};
