// リプレイの保存（docs/design.md 18 章）。IndexedDB を使い、使えない環境では例外を出さずに失敗を返す。
import { type Replay, overflow, parseReplay, replayBytes } from '../core/replay';

const DB = 'birdman';
const STORE = 'replays';
/** 一覧に出す内容。記録の本体は、再生するときに読む */
export interface ReplaySummary {
  id: string; date: string; designName: string; method: Replay['method']; distance: number; retired: boolean; time: number; turnDistance: number; assist: boolean;
}
export const summaryOf = (r: Replay): ReplaySummary => ({
  id: r.id, date: r.date, designName: r.design.name, method: r.method, distance: r.result.distance,
  retired: r.result.outcome === 'retired', time: r.endTime, turnDistance: r.turnDistance, assist: r.assist === true,
});

const wait = <T>(q: IDBRequest<T>): Promise<T> => new Promise((ok, ng) => {
  q.onsuccess = () => ok(q.result);
  q.onerror = () => ng(q.error);
});
const finished = (t: IDBTransaction): Promise<void> => {
  const p = new Promise<void>((ok, ng) => {
    t.oncomplete = () => ok();
    t.onabort = t.onerror = () => ng(t.error);
  });
  // 先に別の例外で抜けても、受け手のない失敗として扱われないようにする
  p.catch(() => {});
  return p;
};

export class ReplayStore {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((ok, ng) => {
      const q = window.indexedDB.open(DB, 1);
      q.onupgradeneeded = () => { q.result.createObjectStore(STORE, { keyPath: 'id' }); };
      q.onsuccess = () => {
        // 別のタブが新しい形へ変えるときに、妨げない
        q.result.onversionchange = () => { q.result.close(); this.db = null; };
        ok(q.result);
      };
      q.onerror = () => ng(q.error);
      q.onblocked = () => ng(new Error('ほかのタブが使用中です'));
    }).catch((e: unknown) => { this.db = null; throw e; });
    return this.db;
  }
  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    return (await this.open()).transaction(STORE, mode).objectStore(STORE);
  }
  /** 1 件ずつ読む。まとめて読むと、すべての記録が同時にメモリに載る */
  private each(store: IDBObjectStore, visit: (key: IDBValidKey, value: unknown) => void): Promise<void> {
    return new Promise((ok, ng) => {
      const q = store.openCursor();
      q.onerror = () => ng(q.error);
      q.onsuccess = () => {
        const c = q.result;
        if (!c) { ok(); return; }
        visit(c.key, c.value);
        c.continue();
      };
    });
  }

  /** 保存し、上限を超えた古い記録を消す。保存できたかを返す */
  async save(replay: Replay): Promise<boolean> {
    try {
      const store = await this.store('readwrite');
      const done = finished(store.transaction);
      store.put(replay);
      const items: { id: string; date: string; bytes: number }[] = [];
      const keys = new Map<string, IDBValidKey>();
      await this.each(store, (key, value) => {
        const r = parseReplay(value);
        const id = String(key);
        keys.set(id, key);
        items.push({ id, date: r?.date ?? '', bytes: r ? replayBytes(r) : 0 });
      });
      for (const id of overflow(items)) store.delete(keys.get(id)!);
      await done;
      return true;
    } catch { return false; }
  }
  /** 新しい順の一覧。読めない記録は除く。保存先が使えなければ null */
  async list(): Promise<ReplaySummary[] | null> {
    try {
      const out: ReplaySummary[] = [];
      await this.each(await this.store('readonly'), (_, value) => {
        const r = parseReplay(value);
        if (r) out.push(summaryOf(r));
      });
      return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    } catch { return null; }
  }
  async load(id: string): Promise<Replay | null> {
    try { return parseReplay(await wait((await this.store('readonly')).get(id))); } catch { return null; }
  }
  async remove(id: string): Promise<boolean> {
    try {
      const store = await this.store('readwrite');
      const done = finished(store.transaction);
      store.delete(id);
      await done;
      return true;
    } catch { return false; }
  }
}
