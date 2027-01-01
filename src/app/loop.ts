// 固定の時間刻みで進める。描画の回数は結果に影響しない（docs/design.md 16.2）
import type { Input, Simulation } from '../core/physics/sim';

export const STEP = 1 / 120;
/** 1 回の描画で進める実時間の上限。超えた分は捨てる */
export const MAX_FRAME = 0.25;
export type Sampler = (time: number) => Input;

export class FixedRunner {
  private rest = 0;
  private steps = 0;
  constructor(private readonly sim: Pick<Simulation, 'step' | 'result'>, private readonly onStep: (input: Input) => void = () => {}) {}

  /** 経過秒だけ進め、進めた刻みの数を返す。sampler は、その刻みの開始時刻の操作を返す */
  advance(elapsed: number, sampler: Sampler): number {
    this.rest += Math.max(0, elapsed);
    let n = 0;
    // 1/60 や 1/30 の足し算の誤差で、刻みが 1 つずれないようにする
    while (this.rest >= STEP - 1e-9 && !this.sim.result) {
      this.rest -= STEP;
      const input = sampler(this.steps * STEP);
      this.sim.step(input);
      this.steps++;
      n++;
      this.onStep(input);
    }
    return n;
  }
  /** まだ進めていない時間（秒） */
  get remainder(): number { return this.rest; }
  /** 直前の 2 つの状態の間の、描画する位置 0〜1 */
  get fraction(): number { return Math.min(1, Math.max(0, this.rest / STEP)); }
}
