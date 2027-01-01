import type { Screen } from '../app/router';
import { TURN_DISTANCES, type TurnDistance, turnDistanceText } from '../core/course';
import type { Settings } from '../app/storage';
import { type AppContext, flightRules } from './context';
import { commandBar } from './commandBar';
import { el } from './dom';
import { Preview } from './preview';

export const settingsScreen = (ctx: AppContext): Screen => {
  const preview = new Preview(ctx, ctx.design, 'push');
  const change = (patch: Partial<Settings>): void => {
    ctx.settings = ctx.storage.changeSettings(patch);
    ctx.stage.setQuality(ctx.settings.quality);
  };
  const toggle = (key: 'invertPitch' | 'wind', testid: string, title: string, note: string): HTMLElement => {
    const box = el('input', { type: 'checkbox', testid });
    box.checked = ctx.settings[key];
    box.addEventListener('change', () => change({ [key]: box.checked }));
    return el('label', { class: 'setting' }, el('span', {}, el('strong', {}, title), el('small', {}, note)), box);
  };
  const quality = el('select', { testid: 'quality' },
    ...([['auto', '自動'], ['high', '高い'], ['low', '低い']] as const).map(([value, text]) => el('option', { value }, text)));
  quality.value = ctx.settings.quality;
  quality.addEventListener('change', () => change({ quality: quality.value as Settings['quality'] }));

  const distance = el('select', { testid: 'turn-distance' }, ...TURN_DISTANCES.map((d) => el('option', { value: d }, turnDistanceText(d))));
  distance.value = String(ctx.settings.turnDistance);
  distance.addEventListener('change', () => {
    change({ turnDistance: Number(distance.value) as TurnDistance });
    ctx.stage.setCourse(flightRules(ctx));
  });

  const element = el('main', { class: 'screen with-panel' },
    el('header', { class: 'title small' }, el('h1', {}, '設定')),
    el('section', { class: 'panel' },
      el('div', { class: 'list' },
        el('label', { class: 'setting' }, el('span', {}, el('strong', {}, '折り返しの距離'), el('small', {}, 'この距離の目印を回って戻ると、戻った分も足される')), distance),
        toggle('invertPitch', 'invert-pitch', '上下の操作を反転', '下へのスワイプやマウスの移動で機首を上げる。矢印キーは変わらない'),
        toggle('wind', 'wind-enabled', '風', '飛ぶたびに 0〜2 m/s の一定の風が吹く'),
        el('label', { class: 'setting' }, el('span', {}, el('strong', {}, '描画の品質'), el('small', {}, '自動では、遅い端末で粗くする')), quality))),
    commandBar({ home: () => ctx.goHome() }),
  );
  return { name: 'settings', element, frame: (dt) => preview.render(dt) };
};
