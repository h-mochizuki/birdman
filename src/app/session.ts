// 1 回のフライトを、実時間と操作につなぐ。画面には依存しない。
import { lerp, lerpVec, slerp } from '../core/math';
import type { Design, LaunchMethod } from '../core/design/types';
import { type SimOptions, type SimState, type Simulation, createSimulation } from '../core/physics/sim';
import { type Replay, ReplayRecorder } from '../core/replay';
import { makeTuning } from '../core/tuning';
import type { CraftFrame } from '../core/view';
import type { FlightInput } from './input';
import { FixedRunner, MAX_FRAME, STEP } from './loop';

interface Snapshot { state: SimState; pedalAngle: number; propAngle: number }

export class FlightSession {
  readonly sim: Simulation;
  private readonly runner: FixedRunner;
  private readonly recorder: ReplayRecorder;
  private before: Snapshot;
  private now: Snapshot;

  constructor(
    readonly design: Design, readonly method: LaunchMethod, readonly options: SimOptions, private readonly input: FlightInput,
  ) {
    this.sim = createSimulation(design, method, options);
    this.now = { state: this.sim.state, pedalAngle: 0, propAngle: 0 };
    this.before = this.now;
    this.recorder = new ReplayRecorder(design, method, makeTuning(options.tuning).rules, this.now.state);
    this.runner = new FixedRunner(this.sim, () => {
      const { state } = this.sim;
      const turn = (rpm: number): number => ((rpm * 2 * Math.PI) / 60) * STEP;
      this.recorder.step(state);
      this.before = this.now;
      this.now = {
        state, pedalAngle: this.now.pedalAngle + turn(state.pedalRpm), propAngle: this.now.propAngle + turn(state.propRpm),
      };
    });
  }
  get state(): SimState { return this.now.state; }
  private recorded: Replay | null = null;
  /** 終わったフライトの記録。最初に求めたときの id と日時を使い続ける */
  replay(info: { id: string; date: string }): Replay | null {
    if (this.sim.result) this.recorded ??= this.recorder.finish(this.sim.result, info);
    return this.recorded;
  }

  /** 実時間 elapsed 秒の分を進める。wall は現在時刻（ミリ秒）、scale は時間の倍率 */
  advanceReal(elapsed: number, wall: number, scale: number): void {
    if (scale <= 0) return;
    const real = Math.min(MAX_FRAME, elapsed);
    // 前の描画から持ち越した分だけ、刻みの時刻は早い
    const start = wall - (real + this.runner.remainder / scale) * 1000;
    let k = 0;
    this.runner.advance(real * scale, () => this.input.sample(start + (++k * STEP * 1000) / scale, STEP));
  }
  /** 描画を待たずに進める。待っているタップは最初の刻みで数える */
  advanceBy(seconds: number): void {
    this.runner.advance(seconds, () => this.input.sample(Infinity, STEP));
  }

  /** 直前の 2 つの状態の間を補った、描画用の 1 コマ */
  frame(): CraftFrame {
    const a = this.before;
    const b = this.now;
    const t = this.sim.result ? 1 : this.runner.fraction;
    const [s, e] = [a.state, b.state];
    return {
      position: lerpVec(s.position, e.position, t), q: slerp(s.q, e.q, t),
      bodyShift: { x: lerp(s.bodyShift.x, e.bodyShift.x, t), z: lerp(s.bodyShift.z, e.bodyShift.z, t) },
      postureBlend: lerp(s.postureBlend, e.postureBlend, t), armAngle: lerp(s.armAngle, e.armAngle, t),
      struggling: e.struggling, controls: e.controls, wingFlex: e.wingFlex, broken: e.broken,
      airVelocity: lerpVec(s.airVelocity, e.airVelocity, t),
      pedalAngle: lerp(a.pedalAngle, b.pedalAngle, t), propAngle: lerp(a.propAngle, b.propAngle, t),
      propRpm: e.propRpm, time: lerp(s.time, e.time, t),
    };
  }
}
