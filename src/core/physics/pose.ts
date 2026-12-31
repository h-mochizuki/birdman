// 姿勢、体重移動、腕の角度に合わせて、要素の位置を変える。
import {
  DEG, type Vec3, add, addScaled, cross, lerpVec, quatFromAxisAngle, rotate, scale, smoothstep, sub, vec,
} from '../math';
import {
  type ContactPoint, type CraftModel, type DragElement, type WingInfo, type WingSection, bodyMassElement,
} from '../design/build';
import type { Segment } from '../design/types';
import { type MassElement, type MassProperties, massProperties } from './mass';
import { SEGMENTS, segmentKind, shoulderPosition } from './pilot';

export interface PoseState {
  /** 0 は走る姿勢、1 は飛行姿勢 */
  postureBlend: number;
  bodyShift: { x: number; z: number };
  /** 腕の角度（度、上が正）と、その速さ（度/秒） */
  armAngle: number;
  armRate: number;
  /** 翼端のたわみ m（CraftModel.flexes の順、法線の向きが正）。省くと、しならない */
  flex?: readonly number[];
}
export const FLIGHT_POSE: PoseState = { postureBlend: 1, bodyShift: { x: 0, z: 0 }, armAngle: 0, armRate: 0 };

export interface PosedSection extends WingSection { velocity: Vec3 }
export interface PosedDrag extends DragElement { velocity: Vec3 }
export interface PosedCraft {
  model: CraftModel;
  sections: PosedSection[];
  drags: PosedDrag[];
  contacts: ContactPoint[];
  /** contacts のうち、操縦者の体の分 */
  bodyContacts: ContactPoint[];
  masses: MassElement[];
  props: CraftModel['props'];
  wings: WingInfo[];
  mass: MassProperties;
  /** 曲げの根元（CraftModel.supports の順） */
  roots: { pos: Vec3; aft: Vec3; normal: Vec3 }[];
}
export interface SegmentTransform {
  point(p: Vec3): Vec3;
  direction(d: Vec3): Vec3;
  velocity(transformed: Vec3): Vec3;
}
const ZERO = vec();
const AXES: [Vec3, Vec3, Vec3] = [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)];

/** 飛行姿勢で書かれた位置を、いまの部位の位置へ移す変換 */
export function segmentTransforms(model: CraftModel, pose: PoseState): Record<Segment, SegmentTransform> {
  const blend = smoothstep(pose.postureBlend);
  const out = {} as Record<Segment, SegmentTransform>;
  SEGMENTS.forEach((segment, i) => {
    const b = model.body[i]!;
    const base = sub(lerpVec(b.run.center, b.flight.center, blend), b.flight.center);
    if (segmentKind(segment) !== 'arm') {
      const offset = add(base, vec(pose.bodyShift.x, 0, pose.bodyShift.z));
      out[segment] = { point: (p) => add(p, offset), direction: (d) => d, velocity: () => ZERO };
      return;
    }
    const left = segment === 'armL';
    const sign = left ? -1 : 1;
    const shoulder = lerpVec(shoulderPosition('run', left), shoulderPosition(model.posture, left), blend);
    const q = quatFromAxisAngle(AXES[2], sign * pose.armAngle * DEG);
    const w = vec(0, 0, sign * pose.armRate * DEG);
    out[segment] = {
      point: (p) => add(shoulder, rotate(q, sub(add(p, base), shoulder))),
      direction: (d) => rotate(q, d),
      velocity: (p) => (pose.armRate === 0 ? ZERO : cross(w, sub(p, shoulder))),
    };
  });
  return out;
}

/** 翼端のたわみ tip のとき、翼幅の位置 eta での移動量と傾き。根元から離れるほど大きく曲がる */
export const flexAt = (tip: number, eta: number, length: number): { offset: number; angle: number } =>
  ({ offset: tip * eta * eta, angle: Math.atan((2 * tip * eta) / length) });

/** 翼の区間と、パーツの接触点。しなりで動くのは、この 2 つだけ */
const poseFlexible = (
  model: CraftModel, pose: PoseState, tf: Record<Segment, SegmentTransform>,
): { sections: PosedSection[]; contacts: ContactPoint[] } => {
  const tipOf = (flex: number | undefined): number => (flex === undefined || flex < 0 ? 0 : pose.flex?.[flex] ?? 0);
  const contacts: ContactPoint[] = [];
  for (const c of model.contacts) {
    const tip = tipOf(c.flex);
    const pos = tip === 0 ? c.pos : addScaled(c.pos, model.flexes[c.flex!]!.normal, tip * (c.eta ?? 1) ** 2);
    contacts.push({ ...c, pos: c.segment ? tf[c.segment].point(pos) : pos });
  }
  const sections = model.sections.map((rigid): PosedSection => {
    let s = rigid;
    const tip = tipOf(s.flex);
    if (tip !== 0) {
      const h = model.flexes[s.flex]!;
      const { offset, angle } = flexAt(tip, s.eta, h.length);
      s = { ...s, pos: addScaled(s.pos, h.normal, offset), n: addScaled(scale(h.normal, Math.cos(angle)), h.span, -Math.sin(angle)) };
    }
    if (!s.segment) return { ...s, velocity: ZERO };
    const t = tf[s.segment];
    const pos = t.point(s.pos);
    return { ...s, pos, a: t.direction(s.a), n: t.direction(s.n), velocity: t.velocity(pos) };
  });
  return { sections, contacts };
};
/** 姿勢、体重移動、腕が craft のときと同じなら、しなりの分だけを求め直す */
export const updateFlex = (craft: PosedCraft, pose: PoseState): PosedCraft => {
  const { sections, contacts } = poseFlexible(craft.model, pose, segmentTransforms(craft.model, pose));
  return { ...craft, sections, contacts: [...craft.bodyContacts, ...contacts] };
};

export function poseCraft(model: CraftModel, pose: PoseState = FLIGHT_POSE): PosedCraft {
  const tf = segmentTransforms(model, pose);
  const blend = smoothstep(pose.postureBlend);
  const masses: MassElement[] = [];
  const drags: PosedDrag[] = [];
  const contacts: ContactPoint[] = [];

  for (const b of model.body) {
    const t = tf[b.segment];
    const center = t.point(b.flight.center);
    const axis = t.direction(lerpVec(b.run.axis, b.flight.axis, blend));
    masses.push(bodyMassElement(b, center, axis));
    drags.push({
      partId: null, unit: 'whole', segment: b.segment, pos: center, axes: AXES,
      cda: lerpVec(b.run.cda, b.flight.cda, blend), velocity: t.velocity(center),
    });
    const half = b.box.l / 2;
    for (const s of [-half, half]) {
      contacts.push({
        partId: null, unit: 'whole', segment: b.segment,
        pos: add(center, vec(axis.x * s, axis.y * s, axis.z * s)),
      });
    }
  }
  // 体重移動に伴って伸ばした手足の抵抗。動いた量に比例させる
  const max = model.tuning.pilot.shiftMax[model.posture];
  // 腕が空いている体では、開いた手足の面を傾ける。前からの風で、曲がる側が後ろと下へ押される。
  // 走る姿勢では体の長い軸が前へ傾いていて、後ろへ押すだけでは、軸のまわりに回って逆側へ傾く
  const { run, flight } = model.tuning.pilot.limbTiltDeg;
  const tilt = model.canFlap && !model.body.some((b) => b.armOut) ? (run + (flight - run) * blend) * DEG : 0;
  const sideAxes: [Vec3, Vec3, Vec3] = [AXES[0], vec(0, Math.cos(tilt), Math.sin(tilt)), vec(0, -Math.sin(tilt), Math.cos(tilt))];
  const limb = (share: number, pos: Vec3, vertical: boolean): void => {
    if (share <= 1e-6) return;
    const s = (vertical ? model.tuning.pilot.limbCdA : model.tuning.pilot.limbCdASide) * share;
    drags.push({
      partId: null, unit: 'whole', segment: null, pos, axes: vertical ? AXES : sideAxes, cda: vec(0, vertical ? s : 0, s), velocity: ZERO,
    });
  };
  const fz = pose.bodyShift.z / max.z;
  const fx = pose.bodyShift.x / max.x;
  limb(Math.abs(fz), fz > 0 ? vec(0, 0.4, -0.5) : vec(0, -0.4, 0.5), true);
  const reach = model.tuning.pilot.limbReach;
  limb(Math.abs(fx), vec(pose.bodyShift.x + (fx > 0 ? reach : -reach), 0, 0), false);

  for (const m of model.masses) masses.push(m.segment ? { ...m, pos: tf[m.segment].point(m.pos) } : m);
  for (const d of model.drags) {
    if (!d.segment) { drags.push({ ...d, velocity: ZERO }); continue; }
    const t = tf[d.segment];
    const pos = t.point(d.pos);
    drags.push({
      ...d, pos, axes: [t.direction(d.axes[0]), t.direction(d.axes[1]), t.direction(d.axes[2])], velocity: t.velocity(pos),
    });
  }
  const props = model.props.map((p) => (p.segment ? { ...p, pos: tf[p.segment].point(p.pos) } : p));
  const wings = model.wings.map((w): WingInfo => {
    if (!w.segment) return w;
    const t = tf[w.segment];
    return { ...w, root: t.point(w.root), normal: t.direction(w.normal), spanAxis: t.direction(w.spanAxis) };
  });
  const roots = model.supports.map((s) => {
    if (!s.segment) return { pos: s.root, aft: s.aft, normal: s.normal };
    const t = tf[s.segment];
    return { pos: t.point(s.root), aft: t.direction(s.aft), normal: t.direction(s.normal) };
  });
  const flexible = poseFlexible(model, pose, tf);
  return {
    model, sections: flexible.sections, drags, contacts: [...contacts, ...flexible.contacts], bodyContacts: contacts,
    masses, props, wings, roots, mass: massProperties(masses),
  };
}
