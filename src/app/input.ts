// 飛行中の操作（docs/design.md 16.1）。指、キー、マウスを、縦と左右の意図とタップに変える。
import { approach, clamp } from '../core/math';
import type { Input } from '../core/physics/sim';
import { DRAG_FULL, DRAG_START, MOUSE_DEAD, MOUSE_WAKE, mouseFull, mouseSteer } from '../core/swipe';

export const TAP_TIME = 300;
const KEY_RAMP = 0.15;
/** 指を置いた時刻から、この時間だけ遅らせて数える。指を離す時刻のばらつきが、漕ぐリズムに入らない */
const TAP_DELAY = 150;

/** step は、触れた（押した）時刻を最初に含む刻み。まだ刻みが来ていなければ null */
interface Press { time: number; step: number | null }
interface Finger { x: number; y: number; press: Press; moved: boolean }
const KEYS: Record<string, 'up' | 'down' | 'left' | 'right'> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
};

/**
 * マウスの操縦の状態。off は使っていない、waiting は中央の円に合わせる前、active はカーソルの位置が効く、
 * outside は合わせた後に画面の外へ出ている
 */
export type MousePhase = 'off' | 'waiting' | 'active' | 'outside';
/** x と y は反転の設定を入れる前の操作の量（右と上が正）、angle は中央から見たカーソルの方向（度。右が 0、下が 90） */
export interface MouseState { phase: MousePhase; x: number; y: number; angle: number }
interface Point { x: number; y: number }

export class FlightInput {
  invertPitch = false;
  private fingers = new Map<number, Finger>();
  private steering: number | null = null;
  /** 操縦の指が示す操作。指がなければ null で、キーの操作を使う */
  private swipe: { pitch: number; turn: number } | null = null;
  /** マウスが示す操作。マウスの操縦が効いていなければ null */
  private steer: { pitch: number; turn: number } | null = null;
  private phase: MousePhase = 'off';
  /** 3D の領域の大きさ。まだ分からなければ null */
  private view: { width: number; height: number } | null = null;
  /** 最後に知ったカーソルの位置と、off の間に動いた距離を測る元の位置 */
  private cursor: Point | null = null;
  private anchor: Point | null = null;
  /** いま押している矢印キー。held と違い、通知が届いた時に変わる */
  private arrows = new Set<string>();
  /** まだ刻みに反映していない操作の変化。発生した時刻の順に並ぶ */
  private changes: { time: number; apply(): void }[] = [];
  private held = new Set<string>();
  private keys = { pitch: 0, turn: 0 };
  /** 押した時と、数える時刻（ミリ秒） */
  private taps: { press: Press; due: number }[] = [];
  private steps = 0;
  /** 直前の刻みで数えたタップごとの、触れてから数えるまでの刻みの数。操縦の記録に使う */
  tapDelays: readonly number[] = [];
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
    this.taps = this.taps.filter((t) => t.press.time > wall);
    this.applyUntil(wall);
  }
  private applyUntil(wall: number): void {
    let n = 0;
    while (n < this.changes.length && this.changes[n]!.time <= wall) this.changes[n++]!.apply();
    if (n > 0) this.changes.splice(0, n);
  }
  private tap(press: Press, delay: number): void {
    if (press.time > this.since) this.taps.push({ press, due: press.time + delay });
  }
  private saw(time: number): void { this.latest = Math.max(this.latest, time); }
  /** 操作の変化を、発生した時刻（ミリ秒）の刻みで反映するように積む */
  private at(time: number, apply: () => void): void { this.changes.push({ time, apply }); }

  down(id: number, x: number, y: number, time: number): void {
    this.saw(time);
    if (this.steering !== null) {
      this.tap({ time, step: null }, TAP_DELAY);
      return;
    }
    this.fingers.set(id, { x, y, press: { time, step: null }, moved: false });
  }
  move(id: number, x: number, y: number, time = -Infinity): void {
    this.saw(time);
    const f = this.fingers.get(id);
    if (!f) return;
    const dx = x - f.x;
    const dy = y - f.y;
    if (!f.moved && Math.hypot(dx, dy) >= DRAG_START) {
      f.moved = true;
      if (this.steering === null) {
        this.steering = id;
        this.stopMouse(time);
      }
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
    } else if (f && !f.moved && time - f.press.time <= TAP_TIME) this.tap(f.press, TAP_DELAY);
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
      if (pressed && !repeat) this.tap({ time, step: null }, 0);
      return true;
    }
    const k = KEYS[name];
    if (!k) return false;
    if (!pressed) this.arrows.delete(k);
    else if (!this.arrows.has(k)) {
      this.arrows.add(k);
      this.stopMouse(time);
    }
    this.at(time, () => { if (pressed) this.held.add(k); else this.held.delete(k); });
    return true;
  }

  /** 3D の領域の大きさを知らせる。変わったら、次に動かすまで正しい位置が分からないため、中央に合わせ直してもらう */
  setView(width: number, height: number, time: number): void {
    const v = this.view;
    if (v?.width === width && v.height === height) return;
    this.saw(time);
    this.view = { width, height };
    if (!v) return;
    this.cursor = null;
    this.anchor = null;
    if (this.phase === 'active' || this.phase === 'outside') this.setPhase('waiting', time);
  }
  /** カーソルが動いた。座標は 3D の領域の左上から */
  mouseMove(x: number, y: number, time: number): void {
    this.saw(time);
    const v = this.view;
    if (!v) return;
    if (!(x >= 0 && x < v.width && y >= 0 && y < v.height)) {
      this.mouseLeave(time);
      return;
    }
    // 画面が切り替わったときなどに届く、動いていないカーソルの通知は使わない
    if (this.cursor?.x === x && this.cursor.y === y) return;
    this.cursor = { x, y };
    this.anchor ??= this.cursor;
    if (Math.hypot(x - v.width / 2, y - v.height / 2) <= MOUSE_DEAD) {
      if (this.arrows.size === 0 && this.steering === null) this.phase = 'active';
    } else if (this.phase === 'outside') this.phase = 'active';
    else if (this.phase === 'off' && Math.hypot(x - this.anchor.x, y - this.anchor.y) >= MOUSE_WAKE) this.phase = 'waiting';
    if (this.phase !== 'active') return;
    const s = this.mouse;
    const steer = { turn: s.x, pitch: s.y * (this.invertPitch ? -1 : 1) };
    this.at(time, () => { this.steer = steer; });
  }
  /** カーソルが画面の外へ出た */
  mouseLeave(time: number): void {
    this.saw(time);
    this.cursor = null;
    if (this.phase === 'active') this.setPhase('outside', time);
  }
  /** 左ボタンを押した。指と違い、すぐに数える */
  mouseDown(time: number): void {
    this.saw(time);
    this.tap({ time, step: null }, 0);
  }
  /** 目印に使う、マウスの操縦の状態 */
  get mouse(): MouseState {
    const { view: v, cursor: c, phase } = this;
    if (!v || !c) return { phase, x: 0, y: 0, angle: 0 };
    const [dx, dy] = [c.x - v.width / 2, c.y - v.height / 2];
    return { phase, ...mouseSteer(dx, dy, mouseFull(v.width, v.height)), angle: (Math.atan2(dy, dx) * 180) / Math.PI };
  }
  /** 操縦をキーか指に譲る。もう一度中央の円に入るまで、カーソルの位置は効かない */
  private stopMouse(time: number): void {
    this.anchor = this.cursor;
    if (this.phase !== 'off') this.setPhase('off', time);
  }
  private setPhase(phase: 'off' | 'waiting' | 'outside', time: number): void {
    this.phase = phase;
    const steer = phase === 'outside' ? { pitch: 0, turn: 0 } : null;
    this.at(time, () => { this.steer = steer; });
  }

  reset(): void {
    this.fingers.clear();
    this.steering = null;
    this.swipe = null;
    this.changes = [];
    this.held.clear();
    this.arrows.clear();
    this.steer = null;
    this.phase = 'off';
    this.cursor = null;
    this.anchor = null;
    this.keys = { pitch: 0, turn: 0 };
    this.taps = [];
    this.tapDelays = [];
  }
  /** 1 刻み分の操作。wall までに起きた操作の変化を反映し、数えるべきタップを取り出す */
  sample(wall: number, dt: number): Input {
    this.applyUntil(wall);
    const axis = (plus: string, minus: string): number => Number(this.held.has(plus)) - Number(this.held.has(minus));
    this.keys = {
      pitch: approach(this.keys.pitch, axis('up', 'down'), dt / KEY_RAMP),
      turn: approach(this.keys.turn, axis('right', 'left'), dt / KEY_RAMP),
    };
    const step = this.steps++;
    for (const { press } of [...this.fingers.values(), ...this.taps]) if (press.time <= wall) press.step ??= step;
    const due = this.taps.filter((t) => t.due <= wall);
    if (due.length > 0) this.taps = this.taps.filter((t) => t.due > wall);
    this.tapDelays = due.map((t) => step - (t.press.step ?? step));
    const c = this.swipe ?? this.steer ?? this.keys;
    return { pitch: c.pitch + 0, turn: c.turn + 0, taps: due.length }; // −0 を 0 にそろえる
  }
}
