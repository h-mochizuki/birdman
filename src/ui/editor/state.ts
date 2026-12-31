// 編集中の機体。元に戻すための履歴と、保存した内容からの変更の有無を持つ。画面には依存しない。
import type { Design } from '../../core/design/types';

export type TabId = 'parts' | 'pilot' | 'wiring' | 'check';
const HISTORY = 100;
/** 同じ項目を続けて変えたときに、1 回の操作としてまとめる時間（ミリ秒） */
const JOIN = 1000;

export class EditorState {
  selected: string | null = null;
  tab: TabId = 'parts';
  private readonly history: Design[] = [];
  private last = { key: '', time: -Infinity };
  /** 下書きから続きを始めたか。画面で 1 回知らせたら戻す */
  resumed = false;
  private baseline: string;
  /** 変更の有無を比べる元。最後に保存した内容か、編集を始めたときの内容 */
  base: Design;
  constructor(public design: Design, public saved: boolean) {
    this.base = design;
    this.baseline = JSON.stringify(design);
  }

  /** key が同じ変更が続く間は、履歴を 1 つにまとめる */
  change(next: Design, key = '', now = 0): void {
    if (next === this.design) return;
    const joined = key !== '' && key === this.last.key && now - this.last.time < JOIN;
    if (!joined) {
      this.history.push(this.design);
      if (this.history.length > HISTORY) this.history.shift();
    }
    this.last = { key, time: now };
    this.design = next;
    if (!next.parts.some((p) => p.id === this.selected)) this.selected = null;
  }
  get canUndo(): boolean { return this.history.length > 0; }
  undo(): void {
    const before = this.history.pop();
    if (!before) return;
    this.design = before;
    this.last = { key: '', time: -Infinity };
    if (!before.parts.some((p) => p.id === this.selected)) this.selected = null;
  }
  /** 保存していない変更があるか */
  get dirty(): boolean { return JSON.stringify(this.design) !== this.baseline; }
  markSaved(): void {
    this.saved = true;
    this.base = this.design;
    this.baseline = JSON.stringify(this.design);
  }
}
