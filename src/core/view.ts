// 視点、画角、投影（docs/design.md 15 章）。描画、視界の確認、テストが同じ計算を使う。
import { DEG, type Quat, type Vec3, add, clamp, quatFromAxisAngle, quatMul, rotate, rotateInv, smoothstep, sub, vec } from './math';
import type { BreakEvent } from './design/build';
import type { Posture } from './design/types';
import { eyePosition } from './physics/pilot';

export const NEAR = 0.05;
export const FAR = 3000;
const LOOK_DOWN_DEG = { prone: 5, sit: 0, legsDown: 0 } as const;

export interface ViewCamera { position: Vec3; q: Quat; fovDeg: number; aspect: number }
export interface ViewState {
  position: Vec3; q: Quat; postureBlend: number; bodyShift: { x: number; z: number };
}
/** 描画に使う 1 コマ。飛行中の状態と、リプレイの記録のどちらからも作れる */
export interface CraftFrame {
  position: Vec3; q: Quat;
  bodyShift: { x: number; z: number }; postureBlend: number; armAngle: number; struggling: boolean;
  controls: { partId: string; deg: number }[];
  /** 翼端のたわみ m */
  wingFlex: { partId: string; side: 'left' | 'right'; tip: number }[];
  broken: BreakEvent[];
  /** 重心の、空気に対する速度（機体座標） */
  airVelocity: Vec3;
  /** ペダルとプロペラの回転角 rad、時刻 s */
  pedalAngle: number; propAngle: number; propRpm: number; time: number;
}

export const fovFor = (aspect: number): number => (aspect >= 1 ? 70 : 80);

/** 機体座標での、操縦者の視点と向き */
export function pilotEye(posture: Posture, blend: number, shift: { x: number; z: number }): { position: Vec3; q: Quat } {
  const s = smoothstep(clamp(blend, 0, 1));
  return {
    position: add(eyePosition(posture, s), vec(shift.x, 0, shift.z)),
    q: quatFromAxisAngle(vec(1, 0, 0), -LOOK_DOWN_DEG[posture] * s * DEG),
  };
}
/** 世界座標での操縦者のカメラ */
export function pilotCamera(state: ViewState, posture: Posture, aspect: number): ViewCamera {
  const eye = pilotEye(posture, state.postureBlend, state.bodyShift);
  return {
    position: add(state.position, rotate(state.q, eye.position)), q: quatMul(state.q, eye.q), fovDeg: fovFor(aspect), aspect,
  };
}
/** 画面上の位置。x と y は −1〜1（右と上が正）。visible は画面の内側にあるか */
export function projectPoint(point: Vec3, camera: ViewCamera): { x: number; y: number; visible: boolean } {
  const p = rotateInv(camera.q, sub(point, camera.position));
  const depth = -p.z;
  const t = Math.tan((camera.fovDeg * DEG) / 2);
  const x = p.x / (depth * t * camera.aspect);
  const y = p.y / (depth * t);
  return { x, y, visible: depth > NEAR && depth < FAR && Math.abs(x) <= 1 && Math.abs(y) <= 1 };
}
export const isInView = (point: Vec3, camera: ViewCamera): boolean => projectPoint(point, camera).visible;
