// リプレイの記録、符号化、補間（docs/design.md 18 章）。再生は記録だけを使い、物理の計算をしない。
import type { TurnCrossing } from './course';
import type { BreakEvent } from './design/build';
import type { Design, LaunchMethod } from './design/types';
import { validateDesign } from './design/validate';
import { type Quat, type Vec3, clamp, lerp, lerpVec, quatNormalize, slerp, vec } from './math';
import type { FlightResult, Input, SimState } from './physics/sim';
import { type OperationData, OperationLog, parseOperation } from './operation';
import type { CraftFrame } from './view';

export const REPLAY_RATE = 20;
/** 記録の間隔（物理の刻みの数） */
const EVERY = 6;
/** 1 件の記録のコマ数の上限。飛行時間の上限（折り返し 5 km の 2000 秒、40001 コマ）より長い */
const MAX_FRAMES = 45000;

export type ReplayEvent =
  | { time: number; kind: 'takeoff' | 'end' }
  | { time: number; kind: 'break'; data: BreakEvent }
  | { time: number; kind: 'turn'; data: TurnCrossing };
export interface Replay {
  schema: 1; id: string; date: string; design: Design; method: LaunchMethod;
  turnDistance: number; turnHalfWidth: number; result: FlightResult;
  rate: typeof REPLAY_RATE; frameCount: number; endTime: number;
  controlIds: string[]; flexIds: string[];
  events: ReplayEvent[];
  /** 1 コマずつ順に詰めた値。形は writeFrame と readFrame */
  frames: ArrayBuffer;
  /** 操縦の記録。段階 7 までの版で飛んだ記録にはない */
  operation?: OperationData;
  /** 操縦の補助を使って飛んだ記録だけにある */
  assist?: true;
}
/** 記録する 1 コマ */
interface Sample {
  position: Vec3; q: Quat; distance: number; stamina: number; struggling: boolean; exhausted: boolean;
  bodyShift: { x: number; z: number }; postureBlend: number; armAngle: number; propRpm: number; pedalRpm: number;
  airVelocity: Vec3; controls: number[]; flex: number[];
}
/** 再生中の 1 コマ。描画に使う値と、画面に出す値 */
export interface ReplayFrame extends CraftFrame { distance: number; stamina: number; exhausted: boolean }

const FIXED_BYTES = 39;
export const frameBytes = (controls: number, flexes: number): number => FIXED_BYTES + controls + 2 * flexes;

const int = (v: number, limit: number): number => clamp(Math.round(v), -limit, limit);
/** 値を順に詰める、または取り出す位置 */
class Cursor {
  constructor(readonly view: DataView, public at: number) {}
  f32(v: number): void { this.view.setFloat32(this.at, v, true); this.at += 4; }
  i16(v: number): void { this.view.setInt16(this.at, int(v, 32767), true); this.at += 2; }
  u16(v: number): void { this.view.setUint16(this.at, clamp(Math.round(v), 0, 65535), true); this.at += 2; }
  i8(v: number): void { this.view.setInt8(this.at, int(v, 127)); this.at += 1; }
  u8(v: number): void { this.view.setUint8(this.at, clamp(Math.round(v), 0, 255)); this.at += 1; }
  getF32(): number { this.at += 4; return this.view.getFloat32(this.at - 4, true); }
  getI16(): number { this.at += 2; return this.view.getInt16(this.at - 2, true); }
  getU16(): number { this.at += 2; return this.view.getUint16(this.at - 2, true); }
  getI8(): number { this.at += 1; return this.view.getInt8(this.at - 1); }
  getU8(): number { this.at += 1; return this.view.getUint8(this.at - 1); }
}
/** 各値の 1 目盛りの逆数。体重移動は 2 mm、舵は 0.5 度、たわみは 1 mm、風は 0.01 m/s */
const K = { q: 32767, stamina: 2.5, shift: 500, blend: 255, prop: 10, air: 100, control: 2, flex: 1000 } as const;

const writeFrame = (c: Cursor, s: Sample): void => {
  for (const v of [s.position.x, s.position.y, s.position.z]) c.f32(v);
  for (const v of [s.q.x, s.q.y, s.q.z, s.q.w]) c.i16(v * K.q);
  c.f32(s.distance);
  c.u8(s.stamina * K.stamina);
  c.u8((s.struggling ? 1 : 0) + (s.exhausted ? 2 : 0));
  c.i8(s.bodyShift.x * K.shift);
  c.i8(s.bodyShift.z * K.shift);
  c.u8(s.postureBlend * K.blend);
  c.i8(s.armAngle);
  c.u16(s.propRpm * K.prop);
  c.u8(s.pedalRpm);
  for (const v of [s.airVelocity.x, s.airVelocity.y, s.airVelocity.z]) c.i16(v * K.air);
  for (const v of s.controls) c.i8(v * K.control);
  for (const v of s.flex) c.i16(v * K.flex);
};
const readFrame = (c: Cursor, controls: number, flexes: number): Sample => {
  const position = vec(c.getF32(), c.getF32(), c.getF32());
  const q = quatNormalize({ x: c.getI16(), y: c.getI16(), z: c.getI16(), w: c.getI16() });
  const distance = c.getF32();
  const stamina = c.getU8() / K.stamina;
  const flags = c.getU8();
  const bodyShift = { x: c.getI8() / K.shift, z: c.getI8() / K.shift };
  const postureBlend = c.getU8() / K.blend;
  const armAngle = c.getI8();
  const propRpm = c.getU16() / K.prop;
  const pedalRpm = c.getU8();
  const airVelocity = vec(c.getI16() / K.air, c.getI16() / K.air, c.getI16() / K.air);
  return {
    position, q, distance, stamina, struggling: (flags & 1) !== 0, exhausted: (flags & 2) !== 0, bodyShift, postureBlend, armAngle,
    propRpm, pedalRpm, airVelocity,
    controls: Array.from({ length: controls }, () => c.getI8() / K.control), flex: Array.from({ length: flexes }, () => c.getI16() / K.flex),
  };
};

/** 飛行中の状態を 1 刻みごとに受け取り、記録を作る */
export class ReplayRecorder {
  private readonly bytes: number;
  private view = new DataView(new ArrayBuffer(16384));
  private count = 0;
  private steps = 0;
  private last: SimState;
  private readonly events: ReplayEvent[] = [];
  private operations: OperationLog | null = null;

  /** state は、助走を始める前の状態。invertPitch は、上下スワイプの反転の設定 */
  constructor(
    private readonly design: Design, private readonly method: LaunchMethod,
    private readonly rules: { turnDistance: number; turnHalfWidth: number }, state: SimState,
    private readonly invertPitch = false,
  ) {
    this.bytes = frameBytes(state.controls.length, state.wingFlex.length);
    this.last = state;
    this.push(state);
  }
  private push(s: SimState): void {
    const at = this.count * this.bytes;
    if (at + this.bytes > this.view.byteLength) {
      const next = new Uint8Array(this.view.byteLength * 2);
      next.set(new Uint8Array(this.view.buffer));
      this.view = new DataView(next.buffer);
    }
    writeFrame(new Cursor(this.view, at), { ...s, controls: s.controls.map((c) => c.deg), flex: s.wingFlex.map((f) => f.tip) });
    this.count++;
  }
  /** input は、その刻みの人の操作（操縦の補助が直す前の量）。tapDelays は OperationLog.add と同じ */
  step(s: SimState, input?: Input, tapDelays?: readonly number[]): void {
    const { time } = s;
    if (input) (this.operations ??= new OperationLog()).add(this.steps, input, tapDelays, s.canPedal);
    if (this.last.phase === 'launch' && s.phase !== 'launch') this.events.push({ time, kind: 'takeoff' });
    if (s.lastCrossing && s.lastCrossing.time !== this.last.lastCrossing?.time) this.events.push({ time, kind: 'turn', data: s.lastCrossing });
    for (const b of s.broken.slice(this.last.broken.length)) this.events.push({ time: b.time, kind: 'break', data: b });
    this.last = s;
    this.steps++;
    // 最後の状態は、finish で時刻と一緒に記録する
    if (s.phase !== 'ended' && this.steps % EVERY === 0) this.push(s);
  }
  finish(result: FlightResult, info: { id: string; date: string }): Replay {
    const endTime = this.last.time;
    this.push(this.last);
    return {
      schema: 1, ...info, design: JSON.parse(JSON.stringify(this.design)) as Design, method: this.method,
      turnDistance: this.rules.turnDistance, turnHalfWidth: this.rules.turnHalfWidth, result: JSON.parse(JSON.stringify(result)) as FlightResult,
      rate: REPLAY_RATE, frameCount: this.count, endTime,
      controlIds: this.last.controls.map((c) => c.partId), flexIds: this.last.wingFlex.map((f) => `${f.partId}/${f.side}`),
      events: [...this.events, { time: endTime, kind: 'end' }],
      frames: (this.view.buffer as ArrayBuffer).slice(0, this.count * this.bytes),
      ...(this.operations && { operation: this.operations.pack(this.invertPitch) }),
    };
  }
}

/** 記録から、好きな時刻のコマを作る */
export class ReplayPlayer {
  private readonly samples: Sample[] = [];
  /** コマごとの、ペダルとプロペラの回転角 rad。回転数を足し合わせて求める */
  private readonly angles: { pedal: number; prop: number }[] = [];
  private readonly breaks: BreakEvent[];
  private readonly turns: TurnCrossing[];

  constructor(readonly replay: Replay) {
    const [nc, nf] = [replay.controlIds.length, replay.flexIds.length];
    const c = new Cursor(new DataView(replay.frames), 0);
    let angle = { pedal: 0, prop: 0 };
    for (let i = 0; i < replay.frameCount; i++) {
      const s = readFrame(c, nc, nf);
      const before = this.samples[i - 1];
      if (before) {
        const turn = (this.timeOf(i) - this.timeOf(i - 1)) * (Math.PI / 60);
        angle = { pedal: angle.pedal + (s.pedalRpm + before.pedalRpm) * turn, prop: angle.prop + (s.propRpm + before.propRpm) * turn };
      }
      this.samples.push(s);
      this.angles.push(angle);
    }
    this.breaks = replay.events.flatMap((e) => (e.kind === 'break' ? [e.data] : []));
    this.turns = replay.events.flatMap((e) => (e.kind === 'turn' ? [e.data] : []));
  }
  get endTime(): number { return this.replay.endTime; }
  private timeOf(i: number): number { return i >= this.replay.frameCount - 1 ? this.replay.endTime : i / REPLAY_RATE; }

  at(time: number): ReplayFrame {
    const { replay, samples } = this;
    const t = clamp(time, 0, replay.endTime);
    const i = Math.min(Math.floor(t * REPLAY_RATE + 1e-9), Math.max(0, samples.length - 2));
    const j = Math.min(i + 1, samples.length - 1);
    const [a, b] = [samples[i]!, samples[j]!];
    const [t0, t1] = [this.timeOf(i), this.timeOf(j)];
    const k = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 1;
    const near = k < 1 ? a : b;
    return {
      position: lerpVec(a.position, b.position, k), q: slerp(a.q, b.q, k), time: t,
      bodyShift: { x: lerp(a.bodyShift.x, b.bodyShift.x, k), z: lerp(a.bodyShift.z, b.bodyShift.z, k) },
      postureBlend: lerp(a.postureBlend, b.postureBlend, k), armAngle: lerp(a.armAngle, b.armAngle, k), struggling: near.struggling,
      controls: replay.controlIds.map((partId, n) => ({ partId, deg: lerp(a.controls[n]!, b.controls[n]!, k) })),
      wingFlex: replay.flexIds.map((id, n) => {
        const cut = id.lastIndexOf('/');
        return { partId: id.slice(0, cut), side: id.slice(cut + 1) as 'left' | 'right', tip: lerp(a.flex[n]!, b.flex[n]!, k) };
      }),
      broken: this.breaks.filter((e) => e.time <= t + 1e-9), airVelocity: lerpVec(a.airVelocity, b.airVelocity, k),
      pedalAngle: lerp(this.angles[i]!.pedal, this.angles[j]!.pedal, k), propAngle: lerp(this.angles[i]!.prop, this.angles[j]!.prop, k),
      propRpm: near.propRpm, distance: lerp(a.distance, b.distance, k), stamina: lerp(a.stamina, b.stamina, k), exhausted: near.exhausted,
    };
  }
  /** その時刻までに、折り返しの線を最後に越えた記録 */
  crossingAt(time: number): TurnCrossing | null { return this.turns.filter((c) => c.time <= time + 1e-9).at(-1) ?? null; }
}

// ---- 保存した値の検査 ----

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isVec = (v: unknown): boolean => isObj(v) && isNum(v.x) && isNum(v.y) && isNum(v.z);
const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === 'string');
const isBreak = (v: unknown): boolean => isObj(v) && isNum(v.time) && typeof v.partId === 'string'
  && ['whole', 'left', 'right', 'front', 'rear'].includes(v.unit as string);
const isTurn = (v: unknown): boolean => isObj(v) && isNum(v.time) && isNum(v.x) && typeof v.passed === 'boolean';
const isEvent = (v: unknown): boolean => isObj(v) && isNum(v.time)
  && (v.kind === 'takeoff' || v.kind === 'end' || (v.kind === 'break' && isBreak(v.data)) || (v.kind === 'turn' && isTurn(v.data)));
const isResult = (v: unknown): boolean => isObj(v) && (v.outcome === 'landed' || v.outcome === 'retired') && isNum(v.distance) && isNum(v.time)
  && typeof v.turned === 'boolean' && isNum(v.takeoffSpeed) && isVec(v.position) && Array.isArray(v.broken) && v.broken.every(isBreak);

/** 保存した値を調べ、再生できるものだけを返す */
export function parseReplay(v: unknown): Replay | null {
  if (!isObj(v) || v.schema !== 1 || v.rate !== REPLAY_RATE) return null;
  if (typeof v.id !== 'string' || v.id === '' || typeof v.date !== 'string' || !['run', 'push', 'catapult'].includes(v.method as string)) return null;
  if (!isNum(v.turnDistance) || v.turnDistance <= 0 || !isNum(v.turnHalfWidth) || v.turnHalfWidth < 0 || !isResult(v.result)) return null;
  if (!isIds(v.controlIds) || !isIds(v.flexIds) || !v.flexIds.every((x) => /\/(left|right)$/.test(x))) return null;
  if (!Array.isArray(v.events) || !v.events.every(isEvent)) return null;
  const { frames, frameCount: n, endTime } = v;
  if (!isNum(n) || !Number.isInteger(n) || n < 2 || n > MAX_FRAMES || !isNum(endTime)) return null;
  // 最後のコマの時刻は、その前のコマから 1 コマ分以内
  if (endTime < (n - 2) / REPLAY_RATE - 1e-6 || endTime > (n - 1) / REPLAY_RATE + 1e-6) return null;
  const size = frameBytes(v.controlIds.length, v.flexIds.length);
  if (!(frames instanceof ArrayBuffer) || frames.byteLength !== n * size) return null;
  const view = new DataView(frames);
  for (let i = 0; i < n; i++) {
    for (const at of [0, 4, 8, 20]) if (!Number.isFinite(view.getFloat32(i * size + at, true))) return null;
    if ([12, 14, 16, 18].every((at) => view.getInt16(i * size + at, true) === 0)) return null; // 姿勢がない
  }
  const design = validateDesign(v.design);
  if (!design.ok) return null;
  const { operation, assist, ...rest } = v as unknown as Replay;
  const op = parseOperation(operation);
  // 操縦の記録だけが壊れているときは、それを除いて再生できるようにする
  return { ...rest, design: design.design, ...(op && { operation: op }), ...(assist === true && { assist }) };
}

// ---- 保存する件数 ----

export const MAX_REPLAYS = 20;
export const MAX_REPLAY_BYTES = 20 * 1024 * 1024;
/** 保存したときの大きさの目安。フレーム以外は文字として数える */
export const replayBytes = (r: Replay): number => {
  const { frames, operation, ...rest } = r;
  return frames.byteLength + (operation?.data.byteLength ?? 0) + JSON.stringify(rest).length * 2;
};
/** 上限を超えた分として消す id。date の新しい順に残し、読めない記録（date が空）から先に消す。最も新しいものは必ず残す */
export function overflow(items: readonly { id: string; date: string; bytes: number }[]): string[] {
  let bytes = 0;
  return [...items].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).flatMap((r, i) => {
    bytes += r.bytes;
    return i > 0 && (i >= MAX_REPLAYS || bytes > MAX_REPLAY_BYTES) ? [r.id] : [];
  });
}
