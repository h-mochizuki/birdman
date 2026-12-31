// 編集中の機体の下書き（docs/design.md 5.2）。変えるたびに端末へ残し、再読み込みや「戻る」の後に続きから直せるようにする。
import type { Design } from '../core/design/types';
import { validateDesign } from '../core/design/validate';
import type { Store } from './storage';

const KEY = 'birdman.drafts';
const MAX_DRAFTS = 5;
/** base は、最後に保存した内容か、編集を始めたときの内容。guided は、一から作る案内を出すか */
export interface Draft { design: Design; base: Design; guided: boolean }

export class DraftStore {
  constructor(private readonly store: Store | null) {}

  /** 新しい順。ほかのタブの下書きも含むため、使うたびに読み直す。読めないものは除く */
  list(): Draft[] {
    try {
      const v: unknown = JSON.parse(this.store?.getItem(KEY) ?? 'null');
      const items = (v as { schema?: unknown; items?: unknown } | null);
      if (items?.schema !== 1 || !Array.isArray(items.items)) return [];
      return items.items.flatMap((x: Partial<Draft> | null): Draft[] => {
        const [design, base] = [validateDesign(x?.design), validateDesign(x?.base)];
        return design.ok && base.ok && design.design.id === base.design.id
          ? [{ design: design.design, base: base.design, guided: x?.guided === true }] : [];
      });
    } catch { return []; }
  }
  find(id: string): Draft | null { return this.list().find((d) => d.design.id === id) ?? null; }
  /** 残せなくても、編集は続けられる */
  put(draft: Draft): void { this.write([draft, ...this.list().filter((d) => d.design.id !== draft.design.id)].slice(0, MAX_DRAFTS)); }
  remove(id: string): void {
    const items = this.list();
    if (items.some((d) => d.design.id === id)) this.write(items.filter((d) => d.design.id !== id));
  }
  /**
   * 1 つの編集画面が書いた下書きだけを扱う。同じ機体を別のタブで編集していても、変えていない側からは消さない。
   * 編集画面を作り直したときは、変更があれば自分の下書きとみなす
   */
  own(state: { readonly design: Design; readonly base: Design; readonly dirty: boolean }, guided: () => boolean): { keep(): void; drop(): void } {
    let mine = state.dirty;
    const drop = (): void => {
      if (mine) this.remove(state.design.id);
      mine = false;
    };
    return {
      /** 保存していない変更がある間だけ残す */
      keep: () => {
        if (!state.dirty) { drop(); return; }
        this.put({ design: state.design, base: state.base, guided: guided() });
        mine = true;
      },
      drop,
    };
  }
  private write(items: Draft[]): void {
    try { this.store?.setItem(KEY, JSON.stringify({ schema: 1, items })); } catch { /* 残せない端末では、下書きなしで続ける */ }
  }
}
