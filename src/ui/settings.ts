import type { Screen } from '../app/router';
import type { Settings } from '../app/storage';
import type { AppContext } from './context';
import { button, el } from './dom';
import { Preview } from './preview';

export const settingsScreen = (ctx: AppContext): Screen => {
  const preview = new Preview(ctx.stage, ctx.design, 'push');
  const change = (patch: Partial<Settings>): void => {
    ctx.settings = { ...ctx.settings, ...patch };
    ctx.storage.saveSettings(ctx.settings);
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

  const element = el('main', { class: 'screen with-panel' },
    el('header', { class: 'title small' }, el('h1', {}, '設定')),
    el('section', { class: 'panel' },
      el('div', { class: 'list' },
        toggle('invertPitch', 'invert-pitch', '上下スワイプを反転', '下へのスワイプで機首を上げる。矢印キーは変わらない'),
        toggle('wind', 'wind-enabled', '風', '飛ぶたびに 0〜2 m/s の一定の風が吹く'),
        el('label', { class: 'setting' }, el('span', {}, el('strong', {}, '描画の品質'), el('small', {}, '自動では、遅い端末で粗くする')), quality)),
      el('div', { class: 'actions' }, button('ホーム', 'to-home', () => ctx.goHome(), 'primary'))),
  );
  return { name: 'settings', element, frame: (dt) => preview.render(dt) };
};
