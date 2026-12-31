// 人体と機体の負荷、破損、翼のしなり（docs/design.md 11.1〜11.3）
import { type Vec3, add, addScaled, clamp, cross, dot, length, lerpVec, smoothstep, sub, vec } from '../math';
import { type BreakEvent, type BreakUnit, type CraftModel, assignLoads, braceFactor, sideOnParent } from '../design/build';
import type { Part, Segment } from '../design/types';
import type { Tuning } from '../tuning';
import type { AeroResult } from './aero';
import type { PosedCraft } from './pose';
import { hipPosition, shoulderPosition } from './pilot';

export type BodyLoadPart = 'neck' | 'spine' | 'shoulderL' | 'shoulderR' | 'hipL' | 'hipR';
export const BODY_LOAD_PARTS: readonly BodyLoadPart[] = ['neck', 'spine', 'shoulderL', 'shoulderR', 'hipL', 'hipR'];
export interface BodyLoad { part: BodyLoadPart; value: number; limit: number; unit: 'N' | 'N·m'; ratio: number }
export type BodyValues = Record<BodyLoadPart, number>;
/** 機体のパーツの負荷。翼とフレームは曲げモーメント N·m、ワイヤーは張力 N */
export interface PartLoad { partId: string; unit: BreakUnit; value: number; limit: number; ratio: number }

export const bodyLoad = (part: BodyLoadPart, value: number, t: Tuning): BodyLoad => {
  const L = t.limits;
  const limit = part === 'neck' ? L.neck : part === 'spine' ? L.spine : part === 'hipL' || part === 'hipR' ? L.hip : L.shoulder;
  return { part, value, limit, unit: part === 'neck' || part === 'spine' ? 'N' : 'N·m', ratio: value / limit };
};
/** 加速度の大きさ f が、首と背骨にかける力 */
export const axialLoads = (f: number, t: Tuning): { neck: number; spine: number } => {
  const m = t.pilot.mass;
  return { neck: m.head * f, spine: (m.head + m.torso + 2 * (m.arm + m.leg)) * f };
};
/** 腕または脚の付け根 */
export const jointPosition = (craft: PosedCraft, segment: Segment, postureBlend: number, shift: { x: number; z: number }): Vec3 => {
  const left = segment === 'armL' || segment === 'legL';
  if (segment === 'legL' || segment === 'legR') return add(hipPosition(left), vec(shift.x, 0, shift.z));
  return lerpVec(shoulderPosition('run', left), shoulderPosition(craft.model.posture, left), smoothstep(postureBlend));
};

/** 両腕の平均。up は腕を上へ押すモーメント N·m、damping は腕を 1 rad/s で動かしたときに増える抵抗 N·m·s */
export interface ArmLoads { up: number; damping: number }
export const NO_ARM_LOADS: ArmLoads = { up: 0, damping: 0 };

/** 人体の各部の負荷。肩と股関節は、付いたパーツがかけるモーメント。felt は重力を除いた加速度（機体座標） */
export function bodyLoads(
  craft: PosedCraft, aero: AeroResult, felt: Vec3, postureBlend: number, shift: { x: number; z: number }, thrust: number, propId: string | null,
): { values: BodyValues; arms: ArmLoads } {
  const t = craft.model.tuning;
  const arms = { up: 0, damping: 0 };
  const joint = (segment: Segment): number => {
    if (!craft.model.masses.some((m) => m.segment === segment)) return 0;
    const pivot = jointPosition(craft, segment, postureBlend, shift);
    const arm = segment === 'armL' || segment === 'armR';
    let m = vec();
    craft.sections.forEach((s, i) => {
      if (s.segment !== segment) return;
      const f = aero.sections[i]!;
      const lever = sub(s.pos, pivot);
      m = add(m, add(cross(lever, f.force), f.moment));
      if (arm) arms.damping += 0.25 * t.env.rho * length(f.wind) * t.aero.liftSlope * s.area * cross(lever, s.n).z ** 2;
    });
    craft.drags.forEach((d, i) => {
      if (d.segment === segment && d.partId !== null) m = add(m, cross(sub(d.pos, pivot), aero.drags[i]!.force));
    });
    for (const e of craft.masses) {
      if (e.segment === segment && e.partId !== null) m = addScaled(m, cross(sub(e.pos, pivot), felt), -e.mass);
    }
    for (const p of craft.props) {
      if (p.segment === segment && p.partId === propId) m = addScaled(m, cross(sub(p.pos, pivot), p.forward), thrust);
    }
    if (arm) arms.up += (segment === 'armL' ? -0.5 : 0.5) * m.z;
    return length(m);
  };
  const values = {
    ...axialLoads(length(felt), t),
    shoulderL: joint('armL'), shoulderR: joint('armR'), hipL: joint('legL'), hipR: joint('legR'),
  };
  return { values, arms };
}

/** 機体の各部の、いまの負荷と限界 */
export function partLoads(
  craft: PosedCraft, aero: AeroResult, felt: Vec3, thrust: number, propId: string | null, pressure: number,
  controlDeg: Readonly<Record<string, number>>,
): PartLoad[] {
  const { model } = craft;
  const { tuning: t, lost } = model;
  const out: PartLoad[] = [];
  const push = (partId: string, unit: BreakUnit, value: number, limit: number): void => { out.push({ partId, unit, value, limit, ratio: value / limit }); };
  // 体の分の要素が先に並ぶ
  const firstDrag = craft.drags.length - model.drags.length;
  const firstMass = craft.masses.length - model.masses.length;
  // 毎刻み通るため、途中のベクトルを作らずに書く
  let mx = 0;
  let my = 0;
  let mz = 0;
  const moment = (pos: Vec3, root: Vec3, f: Vec3, k: number): void => {
    const rx = pos.x - root.x;
    const ry = pos.y - root.y;
    const rz = pos.z - root.z;
    mx += (ry * f.z - rz * f.y) * k;
    my += (rz * f.x - rx * f.z) * k;
    mz += (rx * f.y - ry * f.x) * k;
  };
  for (let k = 0; k < model.supports.length; k++) {
    const s = model.supports[k]!;
    const root = craft.roots[k]!;
    mx = 0;
    my = 0;
    mz = 0;
    for (const i of s.sections) moment(aero.sections[i]!.pos, root.pos, aero.sections[i]!.force, 1);
    for (const i of s.drags) moment(craft.drags[firstDrag + i]!.pos, root.pos, aero.drags[firstDrag + i]!.force, 1);
    for (const i of s.masses) moment(craft.masses[firstMass + i]!.pos, root.pos, felt, -craft.masses[firstMass + i]!.mass);
    if (thrust !== 0) for (const p of craft.props) if (p.partId === propId && s.props.includes(p.partId)) moment(p.pos, root.pos, p.forward, thrust);
    const m = { x: mx, y: my, z: mz };
    if (s.kind === 'frame') { push(s.partId, s.unit, length(m), s.strength); continue; }
    // 翼は、上下と前後の曲げに分ける。ねじれは含めない
    const bending = Math.hypot(dot(m, root.aft), dot(m, root.normal) / t.damage.chordwiseStrength);
    const braces = lost.size === 0 ? s.braces : s.braces.filter((b) => !lost.has(b.wireId));
    push(s.partId, s.unit, bending, s.strength * braceFactor(braces, t));
    for (const b of braces) push(b.wireId, 'whole', (bending * t.damage.braceShare) / (b.eta * s.length * Math.max(0.05, b.sin)), b.strength);
  }
  for (const c of model.controls) {
    if (lost.has(c.part.id)) continue;
    const deflection = (Math.abs(controlDeg[c.part.id] ?? 0) * Math.PI) / 180;
    const pull = (pressure * c.area * c.chord * t.damage.hingeSlope * deflection) / t.damage.hornArm;
    const live = lost.size === 0 ? c.wires : c.wires.filter((w) => !lost.has(w.id));
    for (const w of live) push(w.id, 'whole', pull / live.length, w.strength);
  }
  return out;
}

/** 伝達部の負荷 N·m。方式ごとに、壊れやすくなる条件が違う（10.1） */
export function transmissionLoad(model: CraftModel, legTorque: number, irregularity: number): PartLoad | null {
  const d = model.drive;
  if (!d) return null;
  const { method, id } = d.transmission;
  const { damage, transmission } = model.tuning;
  const factor = method === 'chain' ? 1 + damage.chainRhythm * irregularity : method === 'shaft' ? 1 + damage.shaftLength * d.length : 1;
  const value = legTorque * factor;
  const { limit } = transmission[method];
  return { partId: id, unit: 'whole', value, limit, ratio: value / limit };
}

/**
 * 壊れた部分を取り除いた CraftModel を作る。base は壊れる前のもの、events はそれまでに壊れたすべて。
 * wings と flexes は、番号で参照されるため減らさない
 */
export function applyDamage(base: CraftModel, events: readonly BreakEvent[]): CraftModel {
  if (events.length === 0) return base;
  const { design, tuning: t } = base;
  const { wingKeep, frameKeep } = t.damage;
  const byId = new Map(design.parts.map((p) => [p.id, p]));
  const broken = new Set(events.map((e) => `${e.partId}/${e.unit}`));
  const lost = new Set<string>();
  /** 機体から離れたパーツ */
  const gone = new Set<string>();
  for (const e of events) {
    const type = byId.get(e.partId)?.type;
    if (type === 'wire' || type === 'transmission') lost.add(e.partId);
  }
  const falls = (p: Part): boolean => {
    if (p.type === 'control') return gone.has(p.hostId);
    if (p.attach.kind !== 'part') return false;
    if (gone.has(p.attach.partId)) return true;
    const parent = byId.get(p.attach.partId);
    const side = parent ? sideOnParent(p, parent) : null;
    return side !== null && broken.has(`${parent!.id}/${side.unit}`) && side.reach > (parent!.type === 'frame' ? frameKeep : wingKeep);
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const p of design.parts) if (!gone.has(p.id) && falls(p)) { gone.add(p.id); lost.add(p.id); changed = true; }
  }
  const halfBroken = (partId: string, side: 'both' | 'left' | 'right'): boolean => broken.has(`${partId}/whole`)
    || (side !== 'right' && broken.has(`${partId}/left`)) || (side !== 'left' && broken.has(`${partId}/right`));
  for (const p of design.parts) {
    if (p.type === 'control' && (p.from + p.to) / 2 > wingKeep && halfBroken(p.hostId, p.side)) lost.add(p.id);
  }
  for (const p of design.parts) if (p.type === 'wire' && p.use === 'control' && lost.has(p.targetId)) lost.add(p.id);
  for (const s of base.supports) {
    if (gone.has(s.partId)) s.braces.forEach((b) => lost.add(b.wireId));
    else if (broken.has(`${s.partId}/${s.unit}`)) for (const b of s.braces) if (b.eta > wingKeep) lost.add(b.wireId);
  }

  const alive = (e: { partId: string | null; unit: BreakUnit; eta?: number }): boolean => {
    if (e.partId === null) return true;
    if (gone.has(e.partId)) return false;
    const p = byId.get(e.partId)!;
    const cut = broken.has(`${p.type === 'control' ? p.hostId : p.id}/${e.unit}`);
    return !cut || (p.type !== 'frame' && (e.eta ?? 0) <= wingKeep);
  };
  const masses = base.masses.filter(alive);
  const working = (id: string): boolean => !lost.has(id);
  const drive = base.drive && [base.drive.pedal.id, base.drive.transmission.id, base.drive.prop.id].every(working) ? base.drive : null;
  return assignLoads({
    ...base, masses, lost, gone, drive,
    sections: base.sections.filter(alive),
    drags: base.drags.filter(alive),
    contacts: base.contacts.flatMap((c) => {
      if (alive(c)) return [c];
      if (c.eta === undefined || gone.has(c.partId!)) return [];
      // 折れた翼では、残った翼の端が触れる
      const s = base.supports.find((x) => x.partId === c.partId && x.unit === c.unit)!;
      return [{ ...c, eta: wingKeep, pos: lerpVec(s.root, c.pos, wingKeep) }];
    }),
    supports: base.supports.filter((s) => !gone.has(s.partId) && !broken.has(`${s.partId}/${s.unit}`)),
    flexes: base.flexes.map((h) => {
      const braces = base.supports.find((s) => s.partId === h.partId && s.unit === h.side)!.braces.filter((b) => working(b.wireId));
      return { ...h, stiffness: h.bareStiffness * braceFactor(braces, t) };
    }),
    wings: base.wings.map((w) => ({
      ...w,
      spanMin: broken.has(`${w.partId}/left`) ? w.spanMin * wingKeep : w.spanMin,
      spanMax: broken.has(`${w.partId}/right`) || broken.has(`${w.partId}/whole`) ? w.spanMax * wingKeep : w.spanMax,
    })),
    props: base.props.filter((p) => !gone.has(p.partId)),
    hasPedal: design.parts.some((p) => p.type === 'pedal' && !gone.has(p.id)),
    deckWheels: base.deckWheels.filter((id) => !gone.has(id)),
    partsMass: masses.reduce((s, m) => s + m.mass, 0),
  });
}

/** 翼端のたわみ m を dt 進める。空気力から翼の重さの分を引いた曲げモーメントで決まる */
export function stepFlex(craft: PosedCraft, aero: AeroResult, felt: Vec3, tips: readonly number[], dt: number): number[] {
  const { flexes, tuning } = craft.model;
  const moments = flexes.map(() => 0);
  craft.sections.forEach((s, i) => {
    if (s.flex < 0) return;
    const h = flexes[s.flex]!;
    moments[s.flex]! += (dot(aero.sections[i]!.force, s.n) - s.area * h.kgm2 * dot(felt, s.n)) * s.eta * h.length;
  });
  const k = 1 - Math.exp(-dt / tuning.flex.lag);
  return flexes.map((h, i) => {
    const goal = h.length * clamp(moments[i]! / h.stiffness, -tuning.flex.maxRatio, tuning.flex.maxRatio);
    const now = tips[i] ?? 0;
    return now + (goal - now) * k;
  });
}
