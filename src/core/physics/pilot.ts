// 操縦者の体の形（docs/design.md 9.1）。右を正とし、左は x を反転する。
import { type Vec3, lerpVec, normalize, sub, vec } from '../math';
import type { Posture, Segment } from '../design/types';
import type { Tuning } from '../tuning';

export type BodyShape = Posture | 'run';
export const SEGMENTS: readonly Segment[] = ['head', 'torso', 'armL', 'armR', 'legL', 'legR'];

interface ShapeData {
  head: Vec3; torso: Vec3; arm: Vec3; leg: Vec3; shoulder: Vec3; eye: Vec3;
  /** 腕にパーツを付けたときの腕の中心と、パーツを付ける標準の位置 */
  armOut: Vec3; mount: Vec3;
}
const SHAPES: Record<BodyShape, ShapeData> = {
  prone: {
    head: vec(0, 0.05, -0.72), torso: vec(0, 0, -0.3), arm: vec(0.25, -0.05, -0.35), leg: vec(0.1, 0, 0.45),
    shoulder: vec(0.2, 0, -0.35), eye: vec(0, 0.1, -0.85), armOut: vec(0.5, 0, -0.35), mount: vec(0.35, 0, -0.12),
  },
  sit: {
    head: vec(0, 0.72, 0.12), torso: vec(0, 0.28, 0.1), arm: vec(0.25, 0.2, -0.1), leg: vec(0.12, -0.05, -0.42),
    shoulder: vec(0.2, 0.45, 0.08), eye: vec(0, 0.78, -0.02),
    // 腕を前へ出して羽を持つ。羽の前縁が目より前に出て、縦の画面でも内側の端が見える
    armOut: vec(0.28, 0.5, -0.195), mount: vec(0.15, 0.55, -0.45),
  },
  legsDown: {
    head: vec(0, 0.36, -0.62), torso: vec(0, 0.12, -0.26), arm: vec(0.25, 0.1, -0.35), leg: vec(0.1, -0.42, 0.08),
    shoulder: vec(0.2, 0.25, -0.42), eye: vec(0, 0.44, -0.72),
    armOut: vec(0.25, 0.285, -0.71), mount: vec(0.12, 0.34, -1),
  },
  run: {
    head: vec(0, 0.72, -0.25), torso: vec(0, 0.28, -0.12), arm: vec(0.25, 0.22, -0.15), leg: vec(0.1, -0.45, 0),
    shoulder: vec(0.2, 0.5, -0.2), eye: vec(0, 0.8, -0.35), armOut: vec(0.5, 0.5, -0.2), mount: vec(0.35, 0.5, 0.03),
  },
};
const HIP = vec(0.1, 0, 0);

const isLeft = (s: Segment): boolean => s === 'armL' || s === 'legL';
export const segmentKind = (s: Segment): 'head' | 'torso' | 'arm' | 'leg' =>
  s === 'armL' || s === 'armR' ? 'arm' : s === 'legL' || s === 'legR' ? 'leg' : s;
/** 必ず新しい値を返す。元の値を返すと、呼び出し側の書き換えで体の形が変わってしまう */
const mirror = (p: Vec3, left: boolean): Vec3 => vec(left ? -p.x : p.x, p.y, p.z);

export const shoulderPosition = (shape: BodyShape, left: boolean): Vec3 => mirror(SHAPES[shape].shoulder, left);
/** 腕にパーツを付ける標準の位置（機体座標） */
export const armMount = (posture: Posture, left: boolean): Vec3 => mirror(SHAPES[posture].mount, left);
export const hipPosition = (left: boolean): Vec3 => mirror(HIP, left);
export const eyePosition = (posture: Posture, blend: number): Vec3 =>
  lerpVec(SHAPES.run.eye, SHAPES[posture].eye, blend);

/** 機体を握っている手の位置（右手） */
const GRIP: Record<Posture, Vec3> = {
  prone: vec(0.17, -0.24, -1.42), sit: vec(0.2, 0.3, -0.42), legsDown: vec(0.24, 0.14, -1.05),
};
export const gripPosition = (posture: Posture, left: boolean): Vec3 => mirror(GRIP[posture], left);
/** 見える腕の太さ（半径 m） */
export const ARM_RADIUS = { upper: 0.045, fore: 0.038, hand: 0.05 } as const;
/** 肩と手から決まる肘の位置 */
export const elbowPosition = (shoulder: Vec3, hand: Vec3, left: boolean, drop: number): Vec3 => {
  const m = lerpVec(shoulder, hand, 0.5);
  return vec(m.x + (left ? -0.04 : 0.04), m.y - drop, m.z);
};

/** 1 つの姿勢での部位の中心、長手方向、抵抗面積。armOut は、腕にパーツを付けて構えた状態 */
export const segmentShape = (
  shape: BodyShape, segment: Segment, armOut: boolean, tuning: Tuning,
): { center: Vec3; axis: Vec3; cda: Vec3 } => {
  const data = SHAPES[shape];
  const kind = segmentKind(segment);
  const left = isLeft(segment);
  const cda = tuning.pilot.cda[shape][kind];
  if (kind === 'arm' && armOut) {
    const center = mirror(data.armOut, left);
    return { center, axis: normalize(sub(center, shoulderPosition(shape, left))), cda };
  }
  const center = mirror(data[kind], left);
  const root = kind === 'arm' ? shoulderPosition(shape, left) : kind === 'leg' ? hipPosition(left) : vec();
  const axis = kind === 'head' ? vec(0, 1, 0) : normalize(sub(center, root));
  return { center, axis, cda };
};
