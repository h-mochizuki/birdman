// 保存したリプレイの一覧。選ぶと再生し、1 件ずつ消せる。
import type { ReplaySummary } from '../app/replayStore';
import type { Screen } from '../app/router';
import { turnDistanceText } from '../core/course';
import { MAX_REPLAYS } from '../core/replay';
import { type AppContext, methodName } from './context';
import { askDialog } from './dialog';
import { commandBar } from './commandBar';
import { button, el, meters } from './dom';
import { Preview } from './preview';

const dateText = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export const replayListScreen = (ctx: AppContext): Screen => {
  const preview = new Preview(ctx, ctx.design, 'push');
  const list = el('div', { class: 'list', testid: 'replay-list' }, el('p', { class: 'muted' }, '読み込んでいます…'));
  const message = el('p', { class: 'muted', role: 'status', testid: 'replay-message' });
  const element = el('main', { class: 'screen with-panel' },
    el('header', { class: 'title small' }, el('h1', {}, 'リプレイ'), el('p', {}, `新しいフライトを ${MAX_REPLAYS} 件まで残します。`)),
    el('section', { class: 'panel' }, message, list),
    commandBar({ home: () => ctx.goHome() }),
  );
  let opening = false;
  const open = async (s: ReplaySummary): Promise<void> => {
    if (opening) return;
    opening = true;
    const replay = await ctx.replays.load(s.id);
    opening = false;
    if (left) return;
    if (replay) ctx.goReplay(replay, 'list');
    else { message.textContent = 'この記録は読めませんでした。'; void show(); }
  };
  const remove = (s: ReplaySummary): void => askDialog(element, 'このリプレイを消しますか', [`${s.designName}・${meters(s.distance)}・${dateText(s.date)}`], [
    { text: '残す', testid: 'keep-replay' },
    {
      text: '消す', testid: 'confirm-delete-replay', kind: 'danger',
      run: () => { void ctx.replays.remove(s.id).then((ok) => { message.textContent = ok ? '' : '消せませんでした。'; return show(); }); },
    },
  ]);
  const show = async (): Promise<void> => {
    const items = await ctx.replays.list();
    if (left) return;
    if (!items) { list.replaceChildren(el('p', { class: 'muted' }, 'この環境では、リプレイを保存できません。直前のフライトは、結果の画面から再生できます。')); return; }
    if (items.length === 0) { list.replaceChildren(el('p', { class: 'muted' }, 'まだありません。飛ぶと、自動で残ります。')); return; }
    list.replaceChildren(...items.map((s) => el('div', { class: 'replay-row' },
      el('button', { type: 'button', class: 'card', testid: `replay-${s.id}`, onclick: () => { void open(s); } },
        el('strong', {}, `${meters(s.distance)}　${s.designName}`),
        el('span', {}, `${dateText(s.date)}・${methodName(s.method)}・${s.time.toFixed(0)} 秒・折り返し ${turnDistanceText(s.turnDistance)}${s.assist ? '・補助あり' : ''}${s.retired ? '・リタイア' : ''}`)),
      button('消す', `delete-replay-${s.id}`, () => remove(s), 'danger'))));
  };
  let left = false;
  void show();
  return { name: 'replays', element, frame: (dt) => preview.render(dt), leave: () => { left = true; } };
};
