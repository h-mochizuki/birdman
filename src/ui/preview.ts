// ホームや発進の画面で、発進台に置いた機体を外から見せる。
import { type Quat, quatFromAxisAngle, vec, DEG } from '../core/math';
import { buildCraft } from '../core/design/build';
import type { Design, LaunchMethod } from '../core/design/types';
import { TUNING } from '../core/tuning';
import type { CraftFrame } from '../core/view';
import { type AppContext, flightRules } from './context';

/** 操作欄に隠れないよう、画面の中心をずらす量。縦の画面は下、横の画面は右に操作欄がある */
export const panelShift = (aspect: number): { x: number; y: number } => (aspect < 1 ? { x: 0, y: 0.29 } : { x: 0.2, y: 0 });

export class Preview {
  private angle = 0.75;
  private time = 0;
  private frameData: CraftFrame;
  private readonly stage: AppContext['stage'];
  constructor(ctx: AppContext, design: Design, method: LaunchMethod) {
    this.stage = ctx.stage;
    this.frameData = this.standing(design, method);
    this.stage.show(design);
    this.stage.setCourse(flightRules(ctx));
  }
  set(design: Design, method: LaunchMethod): void {
    this.frameData = this.standing(design, method);
    this.stage.show(design);
  }
  private standing(design: Design, method: LaunchMethod): CraftFrame {
    const q: Quat = quatFromAxisAngle(vec(1, 0, 0), design.launchPitchDeg * DEG);
    return {
      position: vec(0, TUNING.launch.height - buildCraft(design).deckY, TUNING.launch.runway * 0.35), q,
      bodyShift: { x: 0, z: 0 }, postureBlend: method === 'run' ? 0 : 1, armAngle: 0, struggling: false,
      controls: [], wingFlex: [], broken: [], airVelocity: vec(), pedalAngle: 0.6, propAngle: 0.5, propRpm: 0, time: 0,
    };
  }
  render(elapsed: number): void {
    this.time += elapsed;
    this.angle += elapsed * 0.06;
    // 前から見る範囲をゆっくり往復する
    const yaw = Math.PI + Math.sin(this.angle) * 0.95;
    this.stage.renderOutside({ ...this.frameData, time: 0 }, yaw, 0.2, panelShift(this.stage.aspect));
  }
}
