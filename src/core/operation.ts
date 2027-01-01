// 操縦の記録と、画面に出す内容（docs/design.md 18.1）。リプレイとサンプル飛行が同じものを使う。
import { TUNING } from './tuning';
import type { Input } from './physics/sim';
import { DRAG_FULL } from './swipe';

/**
 * 保存する形。1 件は、刻みの番号（Uint32）、縦と左右の操作（Int8、1/90 単位）、タップ（Uint8）の 7 バイト。
 * タップは下位 7 ビットが回数で、最上位のビットは、どれも漕ぎと数えなかった印。印のない古い記録では、すべて数えたものとして読む
 */
export interface OperationData { invertPitch: boolean; count: number; data: ArrayBuffer }
export interface OperationAt {
  pitch: number; turn: number;
  /** 直前 3 秒のタップからの経過秒。新しい順 */
  tapAges: number[];
  /** その時刻までのタップの合計 */
  tapCount: number;
}
const BYTES = 7;
const NOT_PEDALED = 0x80;
const MAX_TAPS = 0x7f;
export const TAP_HISTORY = 3;
/** 「漕ぐ」と示し続ける時間と、タップの丸を光らせる時間（秒） */
const TAP_TEXT = 0.8;
const TAP_LIGHT = 0.2;
/** もう一方の向きに操作しているとき、この量に満たない向きは言葉にしない */
const WORD_MIN = 0.1;

/** pedaled は、タップのうち 1 回でも漕ぎと数えたか */
interface Entry { step: number; pitch: number; turn: number; taps: number; total: number; pedaled: boolean }

export class OperationLog {
  private readonly entries: Entry[] = [];

  /**
   * 刻み step の操作を足す。値が変わったか、タップのあった刻みだけを残す。
   * tapDelays は、この刻みで数えたタップごとの、触れてから数えるまでの刻みの数。タップは触れた刻みに残す。省くと 0。
   * pedaled は、この刻みのタップを物理が漕ぎと数えたか（SimState の canPedal）
   */
  add(step: number, input: Input, tapDelays: readonly number[] = [], pedaled = true): void {
    const pitch = Math.round(input.pitch * DRAG_FULL) + 0;
    const turn = Math.round(input.turn * DRAG_FULL) + 0;
    const last = this.entries.at(-1);
    if (!last || last.pitch !== pitch || last.turn !== turn) this.push(step, pitch, turn, 0, false);
    for (let n = 0; n < input.taps; n++) this.addTap(Math.max(0, step - (tapDelays[n] ?? 0)), pedaled);
  }
  /** 刻み step にタップを 1 回足す。後の刻みの記録があれば、その前に入れる */
  private addTap(step: number, pedaled: boolean): void {
    let i = this.entries.length;
    while (i > 0 && this.entries[i - 1]!.step > step) this.entries[--i]!.total++;
    const e = this.entries[i - 1];
    if (e?.step === step) {
      e.taps++;
      e.total++;
      e.pedaled ||= pedaled;
    } else this.entries.splice(i, 0, { step, pitch: e?.pitch ?? 0, turn: e?.turn ?? 0, taps: 1, total: (e?.total ?? 0) + 1, pedaled });
  }
  private push(step: number, pitch: number, turn: number, taps: number, pedaled: boolean): void {
    this.entries.push({ step, pitch, turn, taps, total: (this.entries.at(-1)?.total ?? 0) + taps, pedaled });
  }
  /** その時刻の操作。刻み k の操作は、時刻 k/120 秒のものとする */
  at(time: number): OperationAt {
    const now = time + 1e-6;
    const timeOf = (e: Entry): number => e.step * TUNING.sim.dt;
    let [low, high] = [0, this.entries.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (timeOf(this.entries[mid]!) <= now) low = mid + 1; else high = mid;
    }
    const e = this.entries[low - 1];
    if (!e) return { pitch: 0, turn: 0, tapAges: [], tapCount: 0 };
    const tapAges: number[] = [];
    for (let i = low - 1; i >= 0 && now - timeOf(this.entries[i]!) <= TAP_HISTORY; i--) {
      for (let n = 0; n < this.entries[i]!.taps; n++) tapAges.push(Math.max(0, time - timeOf(this.entries[i]!)));
    }
    return { pitch: e.pitch / DRAG_FULL, turn: e.turn / DRAG_FULL, tapAges, tapCount: e.total };
  }
  /** タップのあった時刻（秒）。同じ刻みの 2 回以上は 1 つにする */
  taps(): number[] { return this.entries.filter((e) => e.taps > 0).map((e) => e.step * TUNING.sim.dt); }
  /** taps のうち、漕ぎと数えたタップのあった時刻（秒） */
  pedals(): number[] { return this.entries.filter((e) => e.taps > 0 && e.pedaled).map((e) => e.step * TUNING.sim.dt); }
  pack(invertPitch: boolean): OperationData {
    const data = new ArrayBuffer(this.entries.length * BYTES);
    const view = new DataView(data);
    this.entries.forEach((e, i) => {
      view.setUint32(i * BYTES, e.step, true);
      view.setInt8(i * BYTES + 4, e.pitch);
      view.setInt8(i * BYTES + 5, e.turn);
      view.setUint8(i * BYTES + 6, Math.min(MAX_TAPS, e.taps) | (e.taps > 0 && !e.pedaled ? NOT_PEDALED : 0));
    });
    return { invertPitch, count: this.entries.length, data };
  }
  /** 詰めた記録を読む。形や値がおかしければ null */
  static unpack(data: ArrayBuffer, count: number): OperationLog | null {
    if (!Number.isInteger(count) || count < 0 || data.byteLength !== count * BYTES) return null;
    const view = new DataView(data);
    const log = new OperationLog();
    let before = -1;
    for (let i = 0; i < count; i++) {
      const [step, pitch, turn] = [view.getUint32(i * BYTES, true), view.getInt8(i * BYTES + 4), view.getInt8(i * BYTES + 5)];
      if (step <= before || Math.abs(pitch) > DRAG_FULL || Math.abs(turn) > DRAG_FULL) return null;
      before = step;
      const taps = view.getUint8(i * BYTES + 6);
      log.push(step, pitch, turn, taps & MAX_TAPS, (taps & NOT_PEDALED) === 0);
    }
    return log;
  }
}

/** 保存した値を調べる。使えなければ null */
export const parseOperation = (v: unknown): OperationData | null => {
  if (typeof v !== 'object' || v === null) return null;
  const { invertPitch, count, data } = v as Partial<OperationData>;
  if (typeof invertPitch !== 'boolean' || typeof count !== 'number' || !(data instanceof ArrayBuffer)) return null;
  return OperationLog.unpack(data, count) ? { invertPitch, count, data } : null;
};

export type TapKind = 'pedal' | 'flap' | 'none';
const TAP_WORDS: Record<TapKind, string> = { pedal: '漕ぐ', flap: '腕を振る', none: 'タップ' };
export interface OperationView {
  /** 開始点からの指のずれ −1〜1（右と上が正）。触れていなければ null */
  finger: { x: number; y: number } | null;
  /** いまの操作の意味 */
  words: string[];
  /** タップした直後か */
  tapping: boolean;
  tapAges: number[];
}
/** 操作を、同じ操作になるスワイプの動きと言葉に直す。キーボードの操作も同じ形になる */
export const operationView = (op: OperationAt, invertPitch: boolean, tap: TapKind): OperationView => {
  // 指の小さなずれは言葉にしない。どちらも小さければ、大きい方だけを示す
  const [pitch, turn] = [Math.abs(op.pitch), Math.abs(op.turn)];
  const [showPitch, showTurn] = [pitch >= WORD_MIN || pitch >= turn, turn >= WORD_MIN || turn > pitch];
  const words = [
    !showPitch || op.pitch === 0 ? '' : op.pitch > 0 ? '機首上げ' : '機首下げ', !showTurn || op.turn === 0 ? '' : op.turn > 0 ? '右へ' : '左へ',
    op.tapAges.length > 0 && op.tapAges[0]! <= TAP_TEXT ? TAP_WORDS[tap] : '',
  ].filter((w) => w !== '');
  return {
    finger: op.pitch === 0 && op.turn === 0 ? null : { x: op.turn, y: (invertPitch ? -op.pitch : op.pitch) + 0 },
    words, tapping: op.tapAges.length > 0 && op.tapAges[0]! <= TAP_LIGHT, tapAges: op.tapAges,
  };
};
