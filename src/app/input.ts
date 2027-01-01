// 飛行中の操作（docs/design.md 16.1）。指とキーを、縦と左右の意図とタップに変える。
import { approach, clamp } from '../core/math';
import type { Input } from '../core/physics/sim';
import { DRAG_FULL, DRAG_START } from '../core/swipe';

export const TAP_TIME = 300;
const KEY_RAMP = 0.15;
/** 指を置いた時刻から、この時間だけ遅らせて数える。指を離す時刻のばらつきが、漕ぐリズムに入らない */
const TAP_DELAY = 150;

interface Finger { x: number; y: number; time: number; moved: boolean }
const KEYS: Record<string, 'up' | 'down' | 'left' | 'right'> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
};

export class FlightInput {
  invertPitch = false;
  private fingers = new Map<number, Finger>();
  private steering: number | null = null;
  /** 操縦の指が示す操作。指がなければ null で、キーの操作を使う */
  private swipe: { pitch: number; turn: number } | null = null;
  /** まだ刻みに反映していない操作の変化。発生した時刻の順に並ぶ */
  private changes: { time: number; apply(): void }[] = [];
  private held = new Set<string>();
  private keys = { pitch: 0, turn: 0 };
  /** 押した時刻と、数える時刻（ミリ秒） */
  private taps: { pressed: number; due: number }[] = [];
  /** 飛行を始めた時刻。これ以前に押したタップは数えない */
  private since = -Infinity;
  /** 最後に操作を受けた時刻 */
  private latest = -Infinity;

  /** 画面に触れている指があるか */
  get touching(): boolean { return this.fingers.size > 0; }

  /**
   * 発進前のカウントが終わった時刻を知らせる。押し続けているキーと指は効き、それまでのタップは数えない。
   * wall を省くと、最後の操作を受けた時に終わったものとする
   */
  start(wall = this.latest): void {
    this.since = wall;
    this.taps = this.taps.filter((t) => t.pressed > wall);
    this.applyUntil(wall);
  }
  private applyUntil(wall: number): void {
    let n = 0;
    while (n < this.changes.length && this.changes[n]!.time <= wall) this.changes[n++]!.apply();
    if (n > 0) this.changes.splice(0, n);
  }
  private tap(pressed: number, due: number): void {
    if (pressed > this.since) this.taps.push({ pressed, due });
  }
  private saw(time: number): void { this.latest = Math.max(this.latest, time); }
  /** 操作の変化を、発生した時刻（ミリ秒）の刻みで反映するように積む */
  private at(time: number, apply: () => void): void { this.changes.push({ time, apply }); }

  down(id: number, x: number, y: number, time: number): void {
    this.saw(time);
    if (this.steering !== null) {
      this.tap(time, time + TAP_DELAY);
      return;
    }
    this.fingers.set(id, { x, y, time, moved: false });
  }
  move(id: number, x: number, y: number, time = -Infinity): void {
    this.saw(time);
    const f = this.fingers.get(id);
    if (!f) return;
    const dx = x - f.x;
    const dy = y - f.y;
    if (!f.moved && Math.hypot(dx, dy) >= DRAG_START) {
      f.moved = true;
      if (this.steering === null) this.steering = id;
    }
    if (this.steering !== id) return;
    const swipe = {
      turn: clamp(dx / DRAG_FULL, -1, 1),
      pitch: clamp(-dy / DRAG_FULL, -1, 1) * (this.invertPitch ? -1 : 1),
    };
    this.at(time, () => { this.swipe = swipe; });
  }
  up(id: number, time: number): void {
    this.saw(time);
    const f = this.fingers.get(id);
    this.fingers.delete(id);
    if (this.steering === id) {
      this.steering = null;
      this.at(time, () => { this.swipe = null; });
    } else if (f && !f.moved && time - f.time <= TAP_TIME) this.tap(f.time, f.time + TAP_DELAY);
  }
  cancel(id: number, time = -Infinity): void {
    this.saw(time);
    this.fingers.delete(id);
    if (this.steering === id) {
      this.steering = null;
      this.at(time, () => { this.swipe = null; });
    }
  }
  /** 使うキーなら true を返す */
  key(name: string, pressed: boolean, repeat: boolean, time: number): boolean {
    this.saw(time);
    if (name === ' ' || name === 'Spacebar') {
      if (pressed && !repeat) this.tap(time, time);
      return true;
    }
    const k = KEYS[name];
    if (!k) return false;
    this.at(time, () => { if (pressed) this.held.add(k); else this.held.delete(k); });
    return true;
  }
  reset(): void {
    this.fingers.clear();
    this.steering = null;
    this.swipe = null;
    this.changes = [];
    this.held.clear();
    this.keys = { pitch: 0, turn: 0 };
    this.taps = [];
  }
  /** 1 刻み分の操作。wall までに起きた操作の変化を反映し、数えるべきタップを取り出す */
  sample(wall: number, dt: number): Input {
    this.applyUntil(wall);
    const axis = (plus: string, minus: string): number => Number(this.held.has(plus)) - Number(this.held.has(minus));
    this.keys = {
      pitch: approach(this.keys.pitch, axis('up', 'down'), dt / KEY_RAMP),
      turn: approach(this.keys.turn, axis('right', 'left'), dt / KEY_RAMP),
    };
    const due = this.taps.filter((t) => t.due <= wall).length;
    if (due > 0) this.taps = this.taps.filter((t) => t.due > wall);
    const c = this.swipe ?? this.keys;
    return { pitch: c.pitch + 0, turn: c.turn + 0, taps: due }; // −0 を 0 にそろえる
  }
}
