// 計器が、手前の不透明なパーツに隠れるかを調べる（docs/design.md 15 章）。
// 形は描画（render/craftMesh.ts）と同じ寸法の、円柱と平らな翼で近似する。
import { buildCraft, chordAt, wingHalves } from './design/build';
import type { Design, InstrumentPart, Part } from './design/types';
import { type Vec3, add, addScaled, dot, length, lerpVec, normalize, perpendicularAxes, quatFromEulerDeg, rotate, scale, sub, vec } from './math';
import { ARM_RADIUS, elbowPosition, gripPosition, shoulderPosition } from './physics/pilot';

/** 計器の大きさ m */
export const DIAL_DIAMETER = 0.16;
export const YAW_STRING_LENGTH = 0.2;
/** この割合より多く隠れたら、読めないとみなす */
export const HIDDEN_SHARE = 0.5;
/** 目から見た線分（from から d だけ進む）が、形に当たるか */
type Occluder = (from: Vec3, d: Vec3) => boolean;

/** 中心、軸の向き、軸方向の半分の長さ、半径で決まる円柱 */
const cylinder = (center: Vec3, axis: Vec3, half: number, r: number): Occluder => (from, d) => {
  const o = sub(from, center);
  const [oa, da] = [dot(o, axis), dot(d, axis)];
  // 目が内側にある形は、描画でも裏側として透ける
  if (Math.abs(oa) <= half && dot(o, o) - oa * oa <= r * r) return false;
  let [t0, t1] = [0, 1];
  if (Math.abs(da) < 1e-9) { if (Math.abs(oa) > half) return false; } else {
    const [a, b] = [(-half - oa) / da, (half - oa) / da];
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  const op = addScaled(o, axis, -oa);
  const dp = addScaled(d, axis, -da);
  const [a, b, c] = [dot(dp, dp), dot(op, dp), dot(op, op) - r * r];
  if (a < 1e-12) return c <= 0 && t0 <= t1;
  const root = b * b - a * c;
  if (root < 0) return false;
  return Math.max(t0, (-b - Math.sqrt(root)) / a) <= Math.min(t1, (-b + Math.sqrt(root)) / a);
};
const rod = (a: Vec3, b: Vec3, r: number): Occluder[] => {
  const len = length(sub(b, a));
  return len < 1e-6 ? [] : [cylinder(lerpVec(a, b, 0.5), scale(sub(b, a), 1 / len), len / 2, r)];
};

const occludersOf = (p: Part, byId: ReadonlyMap<string, Part>): Occluder[] => {
  const q = quatFromEulerDeg(p.rotationDeg);
  const [x, z] = [rotate(q, vec(1, 0, 0)), rotate(q, vec(0, 0, 1))];
  switch (p.type) {
    case 'wing': case 'hTail': case 'vTail': return wingHalves(p).map((h): Occluder => (from, d) => {
      const down = dot(d, h.normal);
      if (Math.abs(down) < 1e-9) return false;
      const t = dot(sub(p.position, from), h.normal) / down;
      if (t < 0 || t > 1) return false;
      const r = sub(addScaled(from, d, t), p.position);
      const eta = dot(r, h.span) / h.length;
      const at = dot(r, h.aft) / chordAt(p, eta) + 0.25;
      return eta >= 0 && eta <= 1 && at >= 0 && at <= 1;
    });
    case 'frame': return rod(p.position, p.end, p.diameter / 2);
    case 'wire': return rod(p.position, p.end, Math.max(0.0025, p.diameter / 2));
    case 'pedal': return [cylinder(p.position, x, 0.12, 0.02)];
    case 'transmission': return [
      cylinder(p.position, x, 0.04, 0.055),
      ...[p.pedalId, p.propId].flatMap((id) => { const o = id ? byId.get(id) : undefined; return o ? rod(p.position, o.position, p.method === 'shaft' ? 0.018 : 0.008) : []; }),
    ];
    // 羽根は回っていて透けて見えるため、中心だけを数える
    case 'propeller': return [cylinder(addScaled(p.position, z, -0.1), z, 0.11, 0.06)];
    case 'wheel': return [cylinder(p.position, x, 0.025, p.radius)];
    case 'float': return [cylinder(p.position, z, p.length / 2, p.diameter / 2)];
    case 'instrument': return p.kind === 'yawString' ? [] : [cylinder(p.position, z, 0.02, DIAL_DIAMETER / 2)];
    case 'control': return []; // 付ける翼に含む
  }
};

/** まっすぐ飛ぶときの、操縦者の両腕。もがくときと羽ばたくときの動きは含めない */
const armsOf = (design: Design): Occluder[] => {
  const { posture } = design.pilot;
  const model = buildCraft(design);
  return [true, false].flatMap((left, i) => {
    const arm = model.body[i + 2]!;
    const shoulder = shoulderPosition(posture, left);
    const grip = gripPosition(posture, left);
    const hand = arm.armOut ? sub(scale(arm.flight.center, 2), shoulder) : add(grip, vec(0, model.canFlap ? 0.1 : 0, 0));
    const elbow = elbowPosition(shoulder, hand, left, arm.armOut ? 0 : 0.05);
    return [
      ...rod(shoulder, elbow, ARM_RADIUS.upper), ...rod(elbow, hand, ARM_RADIUS.fore),
      cylinder(hand, normalize(sub(hand, elbow)), ARM_RADIUS.hand * 0.8, ARM_RADIUS.hand),
    ];
  });
};

/** 計器の見える面を代表する点。盤は中心と 2 つの輪、糸はまっすぐ飛ぶときに流れる向きの 5 点 */
const samplePoints = (p: InstrumentPart): Vec3[] => {
  if (p.kind === 'yawString') return [0, 0.25, 0.5, 0.75, 1].map((t) => add(p.position, vec(0, 0, t * YAW_STRING_LENGTH)));
  const face = normalize(rotate(quatFromEulerDeg(p.rotationDeg), vec(0, 0, 1)));
  const [u, v] = perpendicularAxes(face);
  const center = addScaled(p.position, face, 0.0205);
  const ring = (n: number, r: number): Vec3[] => Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return addScaled(addScaled(center, u, r * Math.cos(a)), v, r * Math.sin(a));
  });
  return [center, ...ring(6, DIAL_DIAMETER * 0.2), ...ring(12, DIAL_DIAMETER * 0.4)];
};

/** 隠れる割合（0〜1）。parts はパーツだけ、all は操縦者の腕も含む */
export interface HiddenShare { parts: number; all: number }
const cache = new WeakMap<Design, Map<string, ReadonlyMap<string, HiddenShare>>>();
/** eye から見て、計器ごとに隠れる割合。機体と失ったパーツが同じ間は、前の結果を返す（eye は、飛行姿勢で決まる視点） */
export function hiddenShares(design: Design, eye: Vec3, lost: ReadonlySet<string> = new Set()): ReadonlyMap<string, HiddenShare> {
  let known = cache.get(design);
  if (!known) cache.set(design, known = new Map());
  const key = [...lost].sort().join('/');
  const before = known.get(key);
  if (before) return before;
  const byId = new Map(design.parts.map((p) => [p.id, p]));
  const shapes = design.parts.filter((p) => !lost.has(p.id)).map((p) => ({ id: p.id, hits: occludersOf(p, byId) }));
  const arms = armsOf(design);
  const out = new Map<string, HiddenShare>();
  for (const p of design.parts) {
    if (p.type !== 'instrument' || lost.has(p.id)) continue;
    const others = shapes.filter((s) => s.id !== p.id).flatMap((s) => s.hits);
    const points = samplePoints(p);
    const share = (by: Occluder[]): number => points.filter((to) => { const d = sub(to, eye); return by.some((hit) => hit(eye, d)); }).length / points.length;
    out.set(p.id, { parts: share(others), all: share([...others, ...arms]) });
  }
  known.set(key, out);
  return out;
}
