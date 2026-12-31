import { button, el } from './dom';

export interface Choice { text: string; testid: string; kind?: string; run?: () => void }
/** 画面の中央に、選ぶまで残る確認を出す */
export const askDialog = (parent: HTMLElement, title: string, lines: string[], choices: Choice[]): void => {
  const close = (): void => { box.remove(); before?.focus?.(); };
  const before = document.activeElement as HTMLElement | null;
  const buttons = choices.map((c) => button(c.text, c.testid, () => { close(); c.run?.(); }, c.kind));
  const box = el('div', { class: 'dialog-back' },
    el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('strong', {}, title), ...lines.map((t) => el('p', {}, t)), el('div', { class: 'dialog-actions' }, ...buttons)));
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  parent.append(box);
  buttons.at(-1)?.focus();
};
