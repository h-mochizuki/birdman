// 編集欄の部品。値は design から読み、変えるたびに set を呼ぶ。
import { el } from '../dom';

export interface Field { element: HTMLElement; refresh(): void }
export interface NumberSpec {
  testid: string; label: string; help?: string; unit?: string;
  range: readonly [number, number]; step: number; digits: number;
  /** 画面の値 = 機体データの値 × scale */
  scale?: number;
  get(): number; set(v: number): void;
}
const row = (label: string, help: string | undefined, control: HTMLElement): HTMLElement =>
  el('div', { class: 'field' }, el('span', { class: 'field-name' }, el('strong', {}, label), help ? el('small', {}, help) : null), control);

export const numberField = (s: NumberSpec): Field => {
  const scale = s.scale ?? 1;
  const lo = s.range[0] * scale;
  const hi = s.range[1] * scale;
  const clean = (v: number): number => Number(Math.min(hi, Math.max(lo, v)).toFixed(6)) + 0;
  const show = (): string => String(Number((s.get() * scale).toFixed(s.digits)));
  const input = el('input', { type: 'number', step: 'any', min: lo, max: hi, testid: s.testid, 'aria-label': s.label, value: show() });
  input.addEventListener('input', () => {
    const v = input.valueAsNumber;
    if (Number.isFinite(v) && v >= lo && v <= hi) s.set(clean(v) / scale);
  });
  input.addEventListener('change', () => {
    if (Number.isFinite(input.valueAsNumber)) s.set(clean(input.valueAsNumber) / scale);
    input.value = show();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  const stepBy = (dir: number): void => {
    // 刻みの倍数にそろえる
    const at = (s.get() * scale) / s.step;
    const next = dir > 0 ? Math.floor(at + 1e-6) + 1 : Math.ceil(at - 1e-6) - 1;
    s.set(clean(next * s.step) / scale);
    input.value = show();
  };
  const stepper = (dir: 1 | -1): HTMLButtonElement => {
    const b = el('button', { type: 'button', class: 'step', testid: `${s.testid}-${dir > 0 ? 'inc' : 'dec'}`, 'aria-label': `${s.label}を${dir > 0 ? '増やす' : '減らす'}` }, dir > 0 ? '＋' : '−');
    let timer = 0;
    let held = false;
    const stop = (): void => { clearTimeout(timer); };
    b.addEventListener('pointerdown', () => {
      held = false;
      const repeat = (): void => {
        if (!b.isConnected) return;
        held = true;
        stepBy(dir);
        timer = window.setTimeout(repeat, 90);
      };
      timer = window.setTimeout(repeat, 450);
    });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel'] as const) b.addEventListener(type, stop);
    // 押し続けた後の click は、すでに数えている
    b.addEventListener('click', () => { if (!held) stepBy(dir); held = false; });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  };
  return {
    element: row(s.label, s.help, el('span', { class: 'number' }, stepper(-1), input, stepper(1), el('i', {}, s.unit ?? ''))),
    refresh: () => { if (document.activeElement !== input) input.value = show(); },
  };
};

export interface SelectSpec {
  testid: string; label: string; help?: string;
  /** note は、選んでいる間だけ下に出す説明 */
  options: readonly { value: string; text: string; note?: string }[];
  get(): string; set(v: string): void;
}
export const selectField = (s: SelectSpec): Field => {
  const input = el('select', { testid: s.testid, 'aria-label': s.label }, ...s.options.map((o) => el('option', { value: o.value }, o.text)));
  const note = el('small', {});
  const refresh = (): void => {
    input.value = s.get();
    note.textContent = s.options.find((o) => o.value === input.value)?.note ?? '';
  };
  input.addEventListener('change', () => { s.set(input.value); refresh(); });
  refresh();
  const element = row(s.label, s.help, input);
  element.querySelector('.field-name')!.append(note);
  return { element, refresh };
};
export const textField = (testid: string, label: string, get: () => string, set: (v: string) => void): Field => {
  const input = el('input', { type: 'text', maxlength: 40, testid, 'aria-label': label, value: get(), autocomplete: 'off' });
  input.addEventListener('input', () => { if (input.value.trim() !== '') set(input.value.trim()); });
  input.addEventListener('change', () => { input.value = get(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) input.blur(); });
  return { element: row(label, undefined, input), refresh: () => { if (document.activeElement !== input) input.value = get(); } };
};
export const heading = (text: string, help?: string): HTMLElement => el('h2', {}, text, help ? el('small', {}, help) : null);
