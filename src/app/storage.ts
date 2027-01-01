// 端末内への保存（docs/design.md 5.2）。読めないデータは退避し、初期値で続ける。
import type { Design } from '../core/design/types';
import { validateDesign } from '../core/design/validate';
import { TURN_DISTANCES, type TurnDistance, isTurnDistance } from '../core/course';
import type { BestRecord } from '../core/records';
import { type Level, isLevel } from '../core/sound/config';

/** bgm と sfx は音量。sfx には環境音を含む。assist は操縦の補助 */
export interface Settings {
  schema: 1; invertPitch: boolean; wind: boolean; quality: 'auto' | 'high' | 'low'; turnDistance: TurnDistance; bgm: Level; sfx: Level;
  assist: boolean;
}
export const DEFAULT_SETTINGS: Settings = { schema: 1, invertPitch: false, wind: true, quality: 'auto', turnDistance: 500, bgm: 'small', sfx: 'medium', assist: false };
export type Bests = Record<TurnDistance, BestRecord | null>;
/** 折り返しの距離ごとの自己記録。500 m は、距離を選べるようになる前からのキーをそのまま使う。補助ありの記録は別のキーに置く */
const recordsKey = (d: TurnDistance, assist: boolean): string => `birdman.records${d === 500 ? '' : `.${d}`}${assist ? '.assist' : ''}`;
const SETTINGS = 'birdman.settings';
const DESIGNS = 'birdman.designs';
export const MAX_DESIGNS = 50;

export type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Obj = Record<string, unknown>;

export class AppStorage {
  /** 利用者に 1 回だけ知らせる文 */
  readonly notices: string[] = [];
  /** 端末に残せなかった機体と設定。ページを閉じるまで使う */
  private readonly unstored = new Map<string, Design>();
  private unstoredSettings: Settings | null = null;
  constructor(private readonly store: Store | null) {}

  notify(text: string): void {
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

  loadBest(d: TurnDistance = 500, assist = false): BestRecord | null {
    return this.read<{ best: BestRecord | null }>(recordsKey(d, assist), { schema: 1, best: null }, (v) => {
      if (v.best === null) return { best: null };
      const b = v.best as Partial<BestRecord> | undefined;
      const ok = typeof b === 'object' && typeof b.distance === 'number' && Number.isFinite(b.distance) && b.distance >= 0
        && typeof b.designName === 'string' && typeof b.date === 'string' && ['run', 'push', 'catapult'].includes(b.method as string);
      return ok ? { best: b as BestRecord } : undefined;
    })?.best ?? null;
  }
  loadBests(assist = false): Bests {
    return Object.fromEntries(TURN_DISTANCES.map((d) => [d, this.loadBest(d, assist)])) as Bests;
  }
  /** ほかのタブの記録と比べて高い方を残し、その記録を返す */
  saveBest(best: BestRecord, d: TurnDistance = 500, assist = false): BestRecord {
    const now = this.loadBest(d, assist);
    if (now && now.distance >= best.distance) return now;
    this.write(recordsKey(d, assist), { schema: 1, best });
    return best;
  }

  /** 使える機体。端末に保存した最新の内容に、残せなかった機体を足す */
  loadDesigns(): Design[] {
    const stored = this.storedDesigns().filter((d) => !this.unstored.has(d.id));
    return [...this.unstored.values(), ...stored];
  }
  /** 1 機だけを足すか差し替える。ほかのタブが保存した機体は残す。数の上限を超えるときは何もせず null */
  putDesign(design: Design): { stored: boolean } | null {
    const rest = this.loadDesigns().filter((d) => d.id !== design.id);
    if (rest.length >= MAX_DESIGNS) return null;
    return { stored: this.replaceDesigns([design, ...rest], design) };
  }
  removeDesign(id: string): void {
    this.unstored.delete(id);
    this.replaceDesigns(this.loadDesigns().filter((d) => d.id !== id));
  }
  private replaceDesigns(items: readonly Design[], added?: Design): boolean {
    const stored = this.write(DESIGNS, { schema: 1, items });
    if (stored) this.unstored.clear();
    else if (added) this.unstored.set(added.id, added);
    return stored;
  }

  /** 端末に保存した機体。壊れたものだけを除き、元の文字列は退避する */
  private storedDesigns(): Design[] {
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
        this.write(DESIGNS, { schema: 1, items });
      } catch { /* 退避できなければ、元のデータを残す */ }
    }
    return items;
  }

  loadSettings(): Settings {
    return this.unstoredSettings ?? this.read<Settings>(SETTINGS, DEFAULT_SETTINGS, (v) =>
      (typeof v.invertPitch === 'boolean' && typeof v.wind === 'boolean' && ['auto', 'high', 'low'].includes(v.quality as string)
        ? {
          schema: 1, invertPitch: v.invertPitch, wind: v.wind, quality: v.quality as Settings['quality'],
          // 前の版の設定にはない項目。ほかの設定を失わないよう、その項目だけを初期値にする
          turnDistance: isTurnDistance(v.turnDistance) ? v.turnDistance : DEFAULT_SETTINGS.turnDistance,
          bgm: isLevel(v.bgm) ? v.bgm : DEFAULT_SETTINGS.bgm, sfx: isLevel(v.sfx) ? v.sfx : DEFAULT_SETTINGS.sfx,
          assist: typeof v.assist === 'boolean' ? v.assist : DEFAULT_SETTINGS.assist,
        } : undefined))
      ?? { ...DEFAULT_SETTINGS };
  }
  saveSettings(s: Settings): void { this.unstoredSettings = this.write(SETTINGS, s) ? null : s; }
  /** 変えた項目だけを最新の設定に合わせて保存し、合わせた設定を返す */
  changeSettings(patch: Partial<Settings>): Settings {
    const next = { ...this.loadSettings(), ...patch };
    this.saveSettings(next);
    return next;
  }
}

/** 保存が禁止された環境では null を返す */
export const browserStore = (): Store | null => {
  try { return window.localStorage; } catch { return null; }
};
