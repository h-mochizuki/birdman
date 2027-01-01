// 音を鳴らす出来事の取り出しと、環境音の値（docs/design.md 22.3、22.5）。状態を読むだけで、物理には何も返さない。
import { buildCraft } from '../design/build';
import { type Vec3, clamp, length } from '../math';
import type { OperationLog } from '../operation';
import type { FlightResult, Input, SimState } from '../physics/sim';
import { type Replay, ReplayPlayer, REPLAY_RATE } from '../replay';
import { SOUND } from './config';

/** 高さ m、対気速度 m/s、プロペラの回転数 rpm */
export interface Air { height: number; airspeed: number; propRpm: number }
/** wind、water、prop は大きさ 0〜1、windHz は風の音の高さ、propHz はプロペラの音の刻み */
export interface AmbienceValues { wind: number; windHz: number; water: number; prop: number; propHz: number }

export const airOf = (s: { position: Vec3; airVelocity: Vec3; propRpm: number }): Air =>
  ({ height: s.position.y, airspeed: length(s.airVelocity), propRpm: s.propRpm });

export function ambienceValues(air: Air): AmbienceValues {
  const finite = (v: number): number => (Number.isFinite(v) ? v : 0);
  const { wind: w, water, prop: p } = SOUND.ambience;
  const [v, h, rpm] = [finite(air.airspeed), finite(air.height), finite(air.propRpm)];
  return {
    wind: clamp((v - w.from) / w.range, 0, 1) ** w.power, windHz: w.baseHz + w.perSpeed * clamp(v, 0, w.maxSpeed),
    water: Math.exp(-Math.max(0, h) / water.fall),
    prop: rpm < p.minRpm ? 0 : Math.min(1, rpm / p.fullRpm), propHz: Math.min(p.maxHz, Math.max(0, rpm) * p.perRpm),
  };
}

export type CueName = 'go' | 'pedal' | 'flap' | 'turn' | 'break' | 'splash';
/** time は飛行時間（秒） */
export interface Cue { name: CueName; time: number; strength?: number }

const isSplash = (r: FlightResult, height: number): boolean => r.outcome === 'landed' && height < SOUND.splash.maxHeight;
const splashStrength = (r: FlightResult): number => {
  const { base, range, unknown } = SOUND.splash;
  const ratio = r.impact?.worst.ratio;
  return ratio !== undefined && Number.isFinite(ratio) ? base + range * clamp(ratio, 0, 1) : unknown;
};
/** 続けて起きた破損をまとめる。鳴らす時刻だけを返す */
class BreakGroup {
  private last = -Infinity;
  starts(time: number): boolean {
    if (time - this.last <= SOUND.breakGap) return false;
    this.last = time;
    return true;
  }
}

/** 飛行中の出来事を、1 刻みごとに取り出す */
export class CueTracker {
  private cues: Cue[] = [];
  private armAngle = 0;
  private crossing = -1;
  private broken = 0;
  private ended = false;
  private readonly breaks = new BreakGroup();
  constructor(private readonly hasPedal: boolean) {}

  /** 発進前のカウントが終わった */
  start(): void { this.cues.push({ name: 'go', time: 0 }); }
  /** s は刻みの後の状態、input はその刻みで物理へ渡した操作 */
  step(s: SimState, input: Input, result: FlightResult | null): void {
    if (this.ended) return;
    const { time } = s;
    if (this.hasPedal && input.taps > 0) this.cues.push({ name: 'pedal', time });
    if (this.armAngle >= SOUND.flapAngle && s.armAngle < SOUND.flapAngle) this.cues.push({ name: 'flap', time });
    this.armAngle = s.armAngle;
    const c = s.lastCrossing;
    if (c && c.time !== this.crossing) {
      this.crossing = c.time;
      if (c.passed) this.cues.push({ name: 'turn', time: c.time });
    }
    for (const b of s.broken.slice(this.broken)) if (this.breaks.starts(b.time)) this.cues.push({ name: 'break', time: b.time });
    this.broken = s.broken.length;
    if (!result) return;
    this.ended = true;
    if (isSplash(result, s.position.y)) this.cues.push({ name: 'splash', time, strength: splashStrength(result) });
  }
  /** 前に取り出した後の出来事 */
  take(): Cue[] {
    const taken = this.cues;
    this.cues = [];
    return taken;
  }
}

/** リプレイの記録から、全部の出来事を時刻の順に取り出す。log は操縦の記録で、なければ漕ぎの音を出さない */
export function replayCues(replay: Replay, log: OperationLog | null, player = new ReplayPlayer(replay)): Cue[] {
  const cues: Cue[] = [];
  if (log && buildCraft(replay.design).hasPedal) for (const time of log.taps()) cues.push({ name: 'pedal', time });
  let [time, arm] = [0, player.at(0).armAngle];
  for (let i = 1; i < replay.frameCount; i++) {
    const now = Math.min(replay.endTime, i / REPLAY_RATE);
    const angle = player.at(now).armAngle;
    if (arm >= SOUND.flapAngle && angle < SOUND.flapAngle) {
      cues.push({ name: 'flap', time: time + ((now - time) * (arm - SOUND.flapAngle)) / (arm - angle) });
    }
    [time, arm] = [now, angle];
  }
  const breaks = new BreakGroup();
  for (const e of replay.events) {
    if (e.kind === 'turn' && e.data.passed) cues.push({ name: 'turn', time: e.data.time });
    if (e.kind === 'break' && breaks.starts(e.data.time)) cues.push({ name: 'break', time: e.data.time });
  }
  if (isSplash(replay.result, player.at(replay.endTime).position.y)) {
    cues.push({ name: 'splash', time: replay.endTime, strength: splashStrength(replay.result) });
  }
  return cues.sort((a, b) => a.time - b.time);
}
/** from 以上 to 未満の出来事。last なら終わりまで */
export const cuesBetween = (cues: readonly Cue[], from: number, to: number, last: boolean): Cue[] =>
  cues.filter((c) => c.time >= from && (last || c.time < to));

/** 1 回の描画で進めた分の出来事を、鳴らすまでの実時間（秒）に直す。rate は、実時間 1 秒で進む飛行時間 */
export function schedule(cues: readonly Cue[], rate: number): { cue: Cue; delay: number }[] {
  if (cues.length === 0 || !(rate > 0)) return [];
  const sorted = [...cues].sort((a, b) => a.time - b.time);
  const { window, same } = SOUND.schedule;
  const end = sorted.at(-1)!.time;
  const recent = sorted.filter((c) => c.time >= end - window * rate - 1e-9);
  const before = new Map<CueName, number>();
  return recent.flatMap((cue) => {
    const delay = (cue.time - recent[0]!.time) / rate;
    const last = before.get(cue.name);
    if (last !== undefined && delay - last <= same) return [];
    before.set(cue.name, delay);
    return [{ cue, delay }];
  });
}
