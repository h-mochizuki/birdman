// 計器の値と、読めるかどうか（docs/design.md 15 章）。飛行、視界の確認、リプレイが同じ計算を使う。
import type { Design, InstrumentKind, InstrumentPart } from './design/types';
import { DEG, IDENTITY, type Quat, type Vec3, attitudeDeg, dot, length, normalize, quatFromEulerDeg, rotate, sub, vec } from './math';
import { HIDDEN_SHARE, hiddenShares } from './occlusion';
import { isInView, pilotCamera } from './view';

export { DIAL_DIAMETER, YAW_STRING_LENGTH } from './occlusion';
const READ_NEAR = 0.2;
const READ_FAR = 2.5;
/** 盤をこれより斜めから見ると読めない（盤の正面と視線の角度の余弦） */
const READ_FACING = 0.2;

export interface InstrumentSource {
  position: Vec3; q: Quat;
  /** 重心の、空気に対する速度（機体座標） */
  airVelocity: Vec3;
}
export interface InstrumentValues { altitude: number; pitch: number; roll: number; airspeed: number; slip: number }

/** altitude は m、角度は度。roll は右への傾き、slip は風が右から当たる向きを正とする */
export function instrumentValues(s: InstrumentSource): InstrumentValues {
  const { pitch, roll } = attitudeDeg(s.q);
  const v = s.airVelocity;
  return {
    altitude: Math.max(0, s.position.y), pitch, roll, airspeed: length(v),
    slip: length(v) < 0.1 ? 0 : Math.atan2(v.x, Math.hypot(v.y, v.z)) / DEG,
  };
}
const signed = (v: number): string => { const n = Math.round(v); return `${n > 0 ? '+' : ''}${n === 0 ? 0 : n}`; };
export const instrumentText = (kind: InstrumentKind, v: InstrumentValues): string => {
  if (kind === 'altimeter') return `${v.altitude.toFixed(1)} m`;
  if (kind === 'airspeed') return `${v.airspeed.toFixed(1)} m/s`;
  if (kind === 'attitude') return `縦 ${signed(v.pitch)}° 傾き ${signed(v.roll)}°`;
  return `横滑り ${signed(v.slip)}°`;
};
/** 糸が流れる向き（機体座標）。風と同じ向き。止まっているときは下へ垂れる */
export const yawStringDirection = (airVelocity: Vec3): Vec3 =>
  (length(airVelocity) < 0.1 ? vec(0, -1, 0) : normalize(vec(-airVelocity.x, -airVelocity.y, -airVelocity.z)));

/** 読めるか、視界の外（または遠すぎ、近すぎ、盤が横向き）か、手前のパーツに隠れるか。
 * behindArms は、まっすぐ飛ぶ間だけ操縦者の腕の陰になるもの。腕は動くため、読める計器に含める */
export type Legibility = 'readable' | 'behindArms' | 'outOfView' | 'hidden';
/** 計器ごとの見え方。lost は壊れて失ったパーツで、結果には含めない */
export function instrumentLegibility(design: Design, aspect: number, lost: ReadonlySet<string> = new Set()): { part: InstrumentPart; state: Legibility }[] {
  const parts = design.parts.filter((p): p is InstrumentPart => p.type === 'instrument' && !lost.has(p.id));
  if (parts.length === 0) return [];
  const camera = pilotCamera({ position: vec(), q: IDENTITY, postureBlend: 1, bodyShift: { x: 0, z: 0 } }, design.pilot.posture, aspect);
  const hidden = hiddenShares(design, camera.position, lost);
  return parts.map((part) => {
    const toEye = sub(camera.position, part.position);
    const d = length(toEye);
    const inView = d >= READ_NEAR && d <= READ_FAR && isInView(part.position, camera)
      && (part.kind === 'yawString' || dot(rotate(quatFromEulerDeg(part.rotationDeg), vec(0, 0, 1)), toEye) / d >= READ_FACING);
    return { part, state: !inView ? 'outOfView' : hidden.get(part.id)!.parts > HIDDEN_SHARE ? 'hidden' : hidden.get(part.id)!.all > HIDDEN_SHARE ? 'behindArms' : 'readable' };
  });
}
export const isReadable = (state: Legibility): boolean => state === 'readable' || state === 'behindArms';
/** 操縦者から読める計器 */
export const readableInstruments = (design: Design, aspect: number, lost?: ReadonlySet<string>): InstrumentPart[] =>
  instrumentLegibility(design, aspect, lost).filter((x) => isReadable(x.state)).map((x) => x.part);
