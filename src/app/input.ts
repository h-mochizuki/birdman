// 飛行中の操作（docs/design.md 16.1）。指とキーを、縦と左右の意図とタップに変える。
import { approach, clamp } from '../core/math';
import type { Input } from '../core/physics/sim';

export const DRAG_START = 12;
export const DRAG_FULL = 90;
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
  private swipe = { pitch: 0, turn: 0 };
  private held = new Set<string>();
  private keys = { pitch: 0, turn: 0 };
  /** 数える時刻（ミリ秒）を並べたもの */
  private taps: number[] = [];

  down(id: number, x: number, y: number, time: number): void {
    if (this.steering !== null) {
      this.taps.push(time + TAP_DELAY);
      return;
    }
    this.fingers.set(id, { x, y, time, moved: false });
  }
  move(id: number, x: number, y: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    const dx = x - f.x;
    const dy = y - f.y;
    if (!f.moved && Math.hypot(dx, dy) >= DRAG_START) {
      f.moved = true;
      if (this.steering === null) this.steering = id;
    }
    if (this.steering !== id) return;
    this.swipe = {
      turn: clamp(dx / DRAG_FULL, -1, 1),
      pitch: clamp(-dy / DRAG_FULL, -1, 1) * (this.invertPitch ? -1 : 1),
    };
  }
  up(id: number, time: number): void {
    const f = this.fingers.get(id);
    this.fingers.delete(id);
    if (this.steering === id) {
      this.steering = null;
      this.swipe = { pitch: 0, turn: 0 };
    } else if (f && !f.moved && time - f.time <= TAP_TIME) this.taps.push(f.time + TAP_DELAY);
  }
  cancel(id: number): void {
    this.fingers.delete(id);
    if (this.steering === id) {
      this.steering = null;
      this.swipe = { pitch: 0, turn: 0 };
    }
  }
  /** 使うキーなら true を返す */
  key(name: string, pressed: boolean, repeat: boolean, time: number): boolean {
    if (name === ' ' || name === 'Spacebar') {
      if (pressed && !repeat) this.taps.push(time);
      return true;
    }
    const k = KEYS[name];
    if (!k) return false;
    if (pressed) this.held.add(k); else this.held.delete(k);
    return true;
  }
  reset(): void {
    this.fingers.clear();
    this.steering = null;
    this.swipe = { pitch: 0, turn: 0 };
    this.held.clear();
    this.keys = { pitch: 0, turn: 0 };
    this.taps = [];
  }
  /** 1 刻み分の操作。wall までに数えるべきタップを取り出す */
  sample(wall: number, dt: number): Input {
    const axis = (plus: string, minus: string): number => Number(this.held.has(plus)) - Number(this.held.has(minus));
    this.keys = {
      pitch: approach(this.keys.pitch, axis('up', 'down'), dt / KEY_RAMP),
      turn: approach(this.keys.turn, axis('right', 'left'), dt / KEY_RAMP),
    };
    const due = this.taps.filter((t) => t <= wall).length;
    if (due > 0) this.taps = this.taps.filter((t) => t > wall);
    const c = this.steering !== null ? this.swipe : this.keys;
    return { pitch: c.pitch + 0, turn: c.turn + 0, taps: due }; // −0 を 0 にそろえる
  }
}
