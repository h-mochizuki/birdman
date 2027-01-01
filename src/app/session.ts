// 1 回のフライトを、実時間と操作につなぐ。画面には依存しない。
import { createAssist } from '../core/assist';
import { lerp, lerpVec, slerp } from '../core/math';
import type { TurnDistance } from '../core/course';
import type { Design, LaunchMethod } from '../core/design/types';
import { OperationLog } from '../core/operation';
import { type Input, type SimOptions, type SimState, type Simulation, createSimulation } from '../core/physics/sim';
import { type Replay, ReplayRecorder } from '../core/replay';
import { createSamplePilot } from '../core/samplePilot';
import { type Cue, CueTracker } from '../core/sound/cues';
import { makeTuning } from '../core/tuning';
import type { CraftFrame } from '../core/view';
import type { FlightInput } from './input';
import { FixedRunner, MAX_FRAME, STEP } from './loop';

interface Snapshot { state: SimState; pedalAngle: number; propAngle: number }

/** countdown は発進前に数える秒数、course は折り返しの距離、sample はサンプル飛行（自動操縦で飛び、記録しない）、assist は操縦の補助（サンプル飛行では使わない） */
export interface SessionExtra { countdown?: number; course?: TurnDistance; sample?: boolean; assist?: boolean }

export class FlightSession {
  readonly sim: Simulation;
  /** 発進したときの折り返しの距離。飛んだ後に設定を変えても、この距離の記録と比べる */
  readonly course: TurnDistance;
  readonly sample: boolean;
  /** 発進したときの、操縦の補助の有無 */
  readonly assist: boolean;
  /** サンプル飛行の、これまでの操作 */
  readonly operations: OperationLog | null;
  private readonly runner: FixedRunner;
  private readonly recorder: ReplayRecorder | null;
  private readonly cues: CueTracker;
  private readonly pilot: ((s: SimState) => Input) | null;
  /** 人の操作を、機体へ渡す操作に直す。補助なしでは使わない */
  private readonly correct: ((s: SimState, input: Input) => Input) | null;
  /** 直前の刻みの、補助が直す前の操作。操縦の記録に残す */
  private raw: Input = { pitch: 0, turn: 0, taps: 0 };
  /** 発進までの残り（秒） */
  private wait: number;
  private before: Snapshot;
  private now: Snapshot;

  constructor(
    readonly design: Design, readonly method: LaunchMethod, readonly options: SimOptions, private readonly input: FlightInput,
    extra: SessionExtra = {},
  ) {
    this.sim = createSimulation(design, method, options);
    this.course = extra.course ?? 500;
    this.sample = extra.sample === true;
    this.assist = extra.assist === true && !this.sample;
    this.correct = this.assist ? createAssist(design) : null;
    this.wait = extra.countdown ?? 0;
    this.now = { state: this.sim.state, pedalAngle: 0, propAngle: 0 };
    this.before = this.now;
    this.pilot = this.sample ? createSamplePilot(design) : null;
    this.operations = this.sample ? new OperationLog() : null;
    this.recorder = this.sample ? null : new ReplayRecorder(design, method, makeTuning(options.tuning).rules, this.now.state, input.invertPitch);
    this.cues = new CueTracker();
    let steps = 0;
    this.runner = new FixedRunner(this.sim, (done) => {
      const { state } = this.sim;
      const turn = (rpm: number): number => ((rpm * 2 * Math.PI) / 60) * STEP;
      this.recorder?.step(state, this.raw, this.input.tapDelays);
      this.operations?.add(steps++, done, [], state.canPedal);
      this.cues.step(state, done, this.sim.result);
      this.before = this.now;
      this.now = {
        state, pedalAngle: this.now.pedalAngle + turn(state.pedalRpm), propAngle: this.now.propAngle + turn(state.propRpm),
      };
    });
  }
  get state(): SimState { return this.now.state; }
  /** 発進までの残り（秒）。カウント中でなければ null */
  get remaining(): number | null { return this.wait > 0 ? this.wait : null; }
  /** カウント中に表示する数 */
  get counting(): number | null { return this.wait > 0 ? Math.ceil(this.wait - 1e-6) : null; }
  /** 前に呼んだ後に起きた、音を鳴らす出来事 */
  takeCues(): Cue[] { return this.cues.take(); }
  private recorded: Replay | null = null;
  /** 終わったフライトの記録。最初に求めたときの id と日時を使い続ける。サンプル飛行にはない */
  replay(info: { id: string; date: string }): Replay | null {
    if (this.sim.result && this.recorder) this.recorded ??= { ...this.recorder.finish(this.sim.result, info), ...(this.assist && { assist: true as const }) };
    return this.recorded;
  }
  private control(wall: number): Input {
    this.raw = this.pilot ? this.pilot(this.now.state) : this.input.sample(wall, STEP);
    return this.correct ? this.correct(this.now.state, this.raw) : this.raw;
  }

  /** 実時間 elapsed 秒の分を進める。wall は現在時刻（ミリ秒）、scale は時間の倍率 */
  advanceReal(elapsed: number, wall: number, scale: number): void {
    if (scale <= 0) return;
    let time = Math.min(MAX_FRAME, elapsed) * scale;
    if (this.wait > 0) {
      const used = Math.min(this.wait, time);
      this.wait -= used;
      time -= used;
      if (this.wait > 1e-9) return;
      this.wait = 0;
      this.cues.start();
      this.input.start(wall - (time / scale) * 1000);
    }
    // 前の描画から持ち越した分だけ、刻みの時刻は早い
    const start = wall - ((time + this.runner.remainder) / scale) * 1000;
    let k = 0;
    this.runner.advance(time, () => this.control(start + (++k * STEP * 1000) / scale));
  }
  /** 描画を待たずに進める。カウント中なら、残りを飛ばして発進する。待っているタップは最初の刻みで数える */
  advanceBy(seconds: number): void {
    if (this.wait > 0) {
      this.wait = 0;
      this.cues.start();
      this.input.start();
    }
    this.runner.advance(seconds, () => this.control(Infinity));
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
