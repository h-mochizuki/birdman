// 端末内への保存（docs/design.md 5.2）。読めないデータは退避し、初期値で続ける。
import type { Design } from '../core/design/types';
import { validateDesign } from '../core/design/validate';
import type { BestRecord } from '../core/records';

export interface Settings { schema: 1; invertPitch: boolean; wind: boolean; quality: 'auto' | 'high' | 'low' }
export const DEFAULT_SETTINGS: Settings = { schema: 1, invertPitch: false, wind: true, quality: 'auto' };
const RECORDS = 'birdman.records';
const SETTINGS = 'birdman.settings';
const DESIGNS = 'birdman.designs';
export const MAX_DESIGNS = 50;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Obj = Record<string, unknown>;

export class AppStorage {
  /** 利用者に 1 回だけ知らせる文 */
  readonly notices: string[] = [];
  constructor(private readonly store: Store | null) {}

  private notify(text: string): void {
    if (!this.notices.includes(text)) this.notices.push(text);
  }
  private read<T>(key: string, initial: unknown, parse: (v: Obj) => T | undefined): T | undefined {
    let raw: string | null = null;
    try { raw = this.store?.getItem(key) ?? null; } catch { return undefined; }
    if (raw === null) return undefined;
    try {
      const v: unknown = JSON.parse(raw);
      const parsed = typeof v === 'object' && v !== null && (v as Obj).schema === 1 ? parse(v as Obj) : undefined;
      if (parsed !== undefined) return parsed;
    } catch { /* 下で退避する */ }
    this.notify('保存データの一部を読めなかったため、初期値で始めます。');
    try {
      this.store?.setItem(`${key}.broken`, raw);
      // 退避できたら初期値に置き換える。残すと、開くたびに同じ知らせが出る
      this.store?.setItem(key, JSON.stringify(initial));
    } catch { /* 退避できなくても続ける */ }
    return undefined;
  }
  private write(key: string, value: unknown): boolean {
    try {
      if (!this.store) throw new Error('保存先がありません');
      this.store.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      this.notify('端末に保存できませんでした。このまま遊べますが、記録は残りません。');
      return false;
    }
  }

  loadBest(): BestRecord | null {
    return this.read<{ best: BestRecord | null }>(RECORDS, { schema: 1, best: null }, (v) => {
      if (v.best === null) return { best: null };
      const b = v.best as Partial<BestRecord> | undefined;
      const ok = typeof b === 'object' && typeof b.distance === 'number' && Number.isFinite(b.distance) && b.distance >= 0
        && typeof b.designName === 'string' && typeof b.date === 'string' && ['run', 'push', 'catapult'].includes(b.method as string);
      return ok ? { best: b as BestRecord } : undefined;
    })?.best ?? null;
  }
  saveBest(best: BestRecord | null): void { this.write(RECORDS, { schema: 1, best }); }

  /** 保存した機体。壊れたものだけを除き、元の文字列は退避する */
  loadDesigns(): Design[] {
    let dropped = false;
    const items = this.read<Design[]>(DESIGNS, { schema: 1, items: [] }, (v) => {
      if (!Array.isArray(v.items)) return undefined;
      const ids = new Set<string>();
      return v.items.flatMap((item: unknown) => {
        const r = validateDesign(item);
        if (!r.ok || ids.has(r.design.id) || r.design.id.startsWith('sample-')) { dropped = true; return []; }
        ids.add(r.design.id);
        return [r.design];
      });
    }) ?? [];
    if (dropped) {
      this.notify('保存した機体の一部を読めなかったため、除きました。');
      try {
        const raw = this.store?.getItem(DESIGNS);
        if (raw) this.store?.setItem(`${DESIGNS}.broken`, raw);
        this.saveDesigns(items);
      } catch { /* 退避できなければ、元のデータを残す */ }
    }
    return items;
  }
  saveDesigns(items: readonly Design[]): boolean { return this.write(DESIGNS, { schema: 1, items }); }

  loadSettings(): Settings {
    return this.read<Settings>(SETTINGS, DEFAULT_SETTINGS, (v) =>
      (typeof v.invertPitch === 'boolean' && typeof v.wind === 'boolean' && ['auto', 'high', 'low'].includes(v.quality as string)
        ? { schema: 1, invertPitch: v.invertPitch, wind: v.wind, quality: v.quality as Settings['quality'] } : undefined))
      ?? { ...DEFAULT_SETTINGS };
  }
  saveSettings(s: Settings): void { this.write(SETTINGS, s); }
}

/** 保存が禁止された環境では null を返す */
export const browserStore = (): Store | null => {
  try { return window.localStorage; } catch { return null; }
};
