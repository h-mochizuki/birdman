// Design から、計算に使う要素の一覧（CraftModel）を作る。
import {
  DEG, type Mat3, type Vec3, add, addScaled, cross, dot, inertiaFromAxes, length, lerpVec, normalize,
  perpendicularAxes, quatFromEulerDeg, rotate, scale, sub, vec,
} from '../math';
import type { Airfoil } from './catalog';
import { TUNING, type Tuning } from '../tuning';
import { massProperties, type MassElement } from '../physics/mass';
import { SEGMENTS, segmentKind, segmentShape } from '../physics/pilot';
import type {
  ControlPart, Design, FramePart, Part, PedalPart, Posture, PropellerPart, Segment, Side, TransmissionPart, WingPart,
  WirePart,
} from './types';

export type BreakUnit = 'whole' | 'left' | 'right' | 'front' | 'rear';

/** 壊れたパーツの記録。翼は left と right、フレームは根元の前後で分ける */
export interface BreakEvent { time: number; partId: string; unit: BreakUnit }

/** どのパーツの、どの部分で、どの部位に付くか */
export interface Owner { partId: string | null; unit: BreakUnit; segment: Segment | null }

export interface SectionControl { controlId: string; fraction: number; ratio: number }
export interface WingSection extends Owner {
  partId: string;
  wing: number;
  /** 1/4 翼弦の位置、後ろ向きの翼弦方向、法線 */
  pos: Vec3; a: Vec3; n: Vec3;
  chord: number; dy: number; area: number;
  /** 翼根から翼端への位置 0〜1 */
  eta: number;
  controls: SectionControl[];
  /** しなる翼の片側の番号（CraftModel.flexes）。しならない翼は −1 */
  flex: number;
}
/** しなる翼の片側。length は長さ、stiffness は翼端のたわみの比が 1 になる曲げモーメント N·m */
export interface FlexHalf {
  partId: string; side: 'left' | 'right'; span: Vec3; normal: Vec3; length: number; stiffness: number; kgm2: number;
  /** 補強ワイヤーがないときの stiffness */
  bareStiffness: number;
}
/** 翼に付いた補強ワイヤー。eta は取付点の翼幅の位置、sin はワイヤーと翼の角度の正弦 */
export interface BraceInfo { wireId: string; eta: number; sin: number; strength: number }
/** 曲げの負荷を受けて壊れる、翼の片側またはフレームの片側（11.2） */
export interface Support {
  kind: 'wing' | 'frame'; partId: string; unit: BreakUnit; segment: Segment | null;
  /** 曲げの根元と、翼の後ろ向きと法線（フレームでは使わない） */
  root: Vec3; aft: Vec3; normal: Vec3;
  /** 根元からの長さ */
  length: number;
  /** 補強がないときの限界 N·m */
  strength: number;
  braces: BraceInfo[];
  /** 負荷をかける要素の番号（CraftModel の sections、drags、masses）と、プロペラの ID */
  sections: number[]; drags: number[]; masses: number[]; props: string[];
}
export interface WingInfo {
  partId: string; type: WingPart['type']; segment: Segment | null;
  root: Vec3; normal: Vec3; spanAxis: Vec3;
  /** 翼幅方向の範囲（spanAxis 方向） */
  spanMin: number; spanMax: number;
  /** 地面効果と後流に使う翼幅 */
  span: number; chord: number; area: number; aspect: number;
  foil: Airfoil;
}
export interface DragElement extends Owner { pos: Vec3; axes: [Vec3, Vec3, Vec3]; cda: Vec3 }
export interface ContactPoint extends Owner { pos: Vec3; flex?: number; eta?: number }
export interface BodySegment {
  segment: Segment; mass: number; box: { w: number; t: number; l: number }; armOut: boolean;
  flight: { center: Vec3; axis: Vec3; cda: Vec3 };
  run: { center: Vec3; axis: Vec3; cda: Vec3 };
}
export interface ControlInfo {
  part: ControlPart; area: number;
  /** 舵の翼弦の平均 */
  chord: number;
  /** 動く角度が 0 度でなく、付ける翼の範囲に掛かっているか */
  movable: boolean;
  /** つながっているワイヤーと、その係数 */
  wires: { id: string; pitchGain: number; turnGain: number; strength: number }[];
}
export interface DriveInfo {
  pedal: PedalPart; transmission: TransmissionPart; prop: PropellerPart;
  /** ペダルから伝達部を経てプロペラまでの距離 */
  length: number; efficiency: number;
}
export interface CraftModel {
  design: Design; tuning: Tuning; posture: Posture;
  body: BodySegment[];
  masses: MassElement[];
  wings: WingInfo[];
  sections: WingSection[];
  flexes: FlexHalf[];
  supports: Support[];
  drags: DragElement[];
  contacts: ContactPoint[];
  controls: ControlInfo[];
  hasPedal: boolean;
  drive: DriveInfo | null;
  props: { partId: string; pos: Vec3; forward: Vec3; radius: number; segment: Segment | null }[];
  /** 腕を振れるか（9.4 の 2） */
  canFlap: boolean;
  /** 発進台の面の、基準点からの高さ（負の値） */
  deckY: number;
  /** 発進台に接する車輪 */
  deckWheels: string[];
  /** パーツだけの重量 */
  partsMass: number;
  /** 壊れるか外れるかして、働かなくなったパーツ */
  lost: ReadonlySet<string>;
  /** lost のうち、機体から離れたパーツ */
  gone: ReadonlySet<string>;
}

/** 翼の片側。描画とも共有する */
export interface WingHalf { unit: 'left' | 'right' | 'whole'; span: Vec3; normal: Vec3; aft: Vec3; length: number }
export const wingHalves = (w: WingPart): WingHalf[] => {
  const q = quatFromEulerDeg(w.rotationDeg);
  const aft = rotate(q, vec(0, 0, 1));
  if (w.type === 'vTail') {
    return [{ unit: 'whole', span: rotate(q, vec(0, 1, 0)), normal: rotate(q, vec(1, 0, 0)), aft, length: w.span }];
  }
  const c = Math.cos(w.dihedralDeg * DEG);
  const s = Math.sin(w.dihedralDeg * DEG);
  const len = w.side === 'both' ? w.span / 2 : w.span;
  const half = (sign: 1 | -1): WingHalf => ({
    unit: sign > 0 ? 'right' : 'left',
    span: rotate(q, vec(sign * c, s, 0)), normal: rotate(q, vec(-sign * s, c, 0)), aft, length: len,
  });
  return w.side === 'both' ? [half(-1), half(1)] : [half(w.side === 'left' ? -1 : 1)];
};
export const chordAt = (w: WingPart, eta: number): number => w.chord * (1 - (1 - w.taper) * eta);
export const wingArea = (w: WingPart): number => (w.span * w.chord * (1 + w.taper)) / 2;

/** 取り付け先をたどり、付いている人体の部位を返す。主構造なら null */
export const rootSegment = (part: Part, byId: Map<string, Part>): Segment | null => {
  let p: Part | undefined = part;
  for (let i = 0; p && i <= byId.size; i++) {
    if (p.attach.kind === 'segment') return p.attach.segment;
    if (p.attach.kind === 'harness') return null;
    p = byId.get(p.attach.partId);
  }
  return null;
};

const overlap = (a0: number, a1: number, b0: number, b1: number): number =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const controlCovers = (side: Side, unit: WingHalf['unit']): boolean =>
  side === 'both' || unit === 'whole' || side === unit;

/** 棒（フレーム、ワイヤー）の慣性 */
const rodInertia = (m: number, e: Vec3, len: number, d: number): Mat3 => {
  const [p, r] = perpendicularAxes(e);
  const t = (m * len * len) / 12 + (m * d * d) / 16;
  return inertiaFromAxes(e, p, r, (m * d * d) / 8, t, t);
};

export function buildCraft(design: Design, tuning: Tuning = TUNING): CraftModel {
  const byId = new Map(design.parts.map((p) => [p.id, p]));
  const T = tuning.parts;
  const masses: MassElement[] = [];
  const wings: WingInfo[] = [];
  const sections: WingSection[] = [];
  const flexes: FlexHalf[] = [];
  const supports: Support[] = [];
  const drags: DragElement[] = [];
  const contacts: ContactPoint[] = [];
  const props: CraftModel['props'] = [];
  const bodyAxes: [Vec3, Vec3, Vec3] = [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)];

  const controlsOf = (wingId: string): ControlPart[] =>
    design.parts.filter((p): p is ControlPart => p.type === 'control' && p.hostId === wingId);

  const addWing = (w: WingPart, segment: Segment | null): void => {
    const halves = wingHalves(w);
    const area = wingArea(w);
    const mat = tuning.materials[w.material];
    const kgm2 = mat.wingDensity * (0.5 + 0.5 * w.spar);
    const both = halves.length === 2;
    const span = both ? w.span : 2 * w.span;
    const q = quatFromEulerDeg(w.rotationDeg);
    const wingIndex = wings.length;
    wings.push({
      partId: w.id, type: w.type, segment, root: w.position,
      normal: both ? rotate(q, vec(0, 1, 0)) : halves[0]!.normal,
      spanAxis: both ? rotate(q, vec(1, 0, 0)) : halves[0]!.span,
      spanMin: both ? -w.span / 2 : 0, spanMax: both ? w.span / 2 : w.span,
      span, chord: area / w.span, area, aspect: (span * span) / (both ? area : 2 * area),
      foil: tuning.airfoils[w.airfoil],
    });
    const n = w.type === 'vTail' ? tuning.aero.finSections
      : w.type === 'hTail' ? tuning.aero.tailSections : tuning.aero.wingSections;
    const controls = controlsOf(w.id);
    for (const half of halves) {
      const owner = { partId: w.id, unit: half.unit, segment };
      const dy = half.length / n;
      let flex = -1;
      const braces = bracesOf(design, w, half, tuning);
      supports.push({
        kind: 'wing', partId: w.id, unit: half.unit, segment, root: w.position, aft: half.aft, normal: half.normal, length: half.length,
        strength: mat.wingStrength * w.spar * w.chord ** 2, braces, sections: [], drags: [], masses: [], props: [],
      });
      if (half.unit !== 'whole') {
        flex = flexes.length;
        const bareStiffness = mat.wingStiffness * w.spar * w.chord ** 2;
        flexes.push({
          bareStiffness, stiffness: bareStiffness * braceFactor(braces, tuning),
          partId: w.id, side: half.unit === 'left' ? 'left' : 'right', span: half.span, normal: half.normal, length: half.length, kgm2,
        });
      }
      for (let i = 0; i < n; i++) {
        const eta = (i + 0.5) / n;
        const chord = chordAt(w, eta);
        const dS = chord * dy;
        const pos = addScaled(w.position, half.span, eta * half.length);
        const cs: SectionControl[] = [];
        for (const c of controls) {
          if (!controlCovers(c.side, half.unit)) continue;
          const fraction = overlap(i / n, (i + 1) / n, c.from, c.to) * n;
          if (fraction > 1e-9) cs.push({ controlId: c.id, fraction, ratio: c.chordRatio });
        }
        sections.push({ ...owner, wing: wingIndex, pos, a: half.aft, n: half.normal, chord, dy, area: dS, eta, controls: cs, flex });
        const m = dS * kgm2;
        masses.push({
          ...owner, eta, mass: m, pos: addScaled(pos, half.aft, 0.15 * chord),
          inertia: inertiaFromAxes(half.span, half.aft, half.normal,
            (m * chord * chord) / 12, (m * dy * dy) / 12, (m * (chord * chord + dy * dy)) / 12),
        });
      }
      contacts.push({ ...owner, pos: addScaled(w.position, half.span, half.length), flex, eta: 1 });
      for (const c of controls) {
        if (!controlCovers(c.side, half.unit)) continue;
        const mid = (c.from + c.to) / 2;
        const chord = chordAt(w, mid);
        const cArea = (c.to - c.from) * half.length * chord * c.chordRatio;
        const share = c.side === 'both' && both ? 0.5 : 1;
        masses.push({
          partId: c.id, unit: half.unit, segment, eta: mid,
          mass: T.controlMass * share + cArea * mat.wingDensity * T.controlDensity,
          pos: addScaled(addScaled(w.position, half.span, mid * half.length), half.aft, (0.75 - c.chordRatio / 2) * chord),
          inertia: null,
        });
      }
    }
    contacts.push({ partId: w.id, unit: 'whole', segment, pos: w.position });
  };

  const addRod = (owner: Owner, a: Vec3, b: Vec3, d: number, mass: number, cn: number): void => {
    const len = length(sub(b, a));
    if (len < 1e-6) return;
    const e = normalize(sub(b, a));
    const [p, r] = perpendicularAxes(e);
    const pos = lerpVec(a, b, 0.5);
    masses.push({ ...owner, mass, pos, inertia: rodInertia(mass, e, len, d) });
    const side = cn * len * d;
    drags.push({ ...owner, pos, axes: [e, p, r], cda: vec((tuning.aero.axialCd * Math.PI * d * d) / 4, side, side) });
  };

  const addFrame = (f: FramePart, segment: Segment | null): void => {
    const len = length(sub(f.end, f.position));
    const perM = tuning.materials[f.material].frameDensity * (f.diameter / 0.08);
    const root = frameRoot(f);
    const [startUnit, endUnit] = frameUnits(f);
    const mid = lerpVec(f.position, f.end, root);
    addRod({ partId: f.id, unit: startUnit, segment }, f.position, mid, f.diameter, perM * len * root, tuning.aero.frameCn);
    addRod({ partId: f.id, unit: endUnit, segment }, mid, f.end, f.diameter, perM * len * (1 - root), tuning.aero.frameCn);
    const strength = tuning.materials[f.material].frameStrength * (f.diameter / 0.08) ** 2;
    for (const [unit, share] of [[startUnit, root], [endUnit, 1 - root]] as const) {
      if (share * len < 1e-6) continue;
      supports.push({
        kind: 'frame', partId: f.id, unit, segment, root: mid, aft: vec(), normal: vec(), length: share * len,
        strength, braces: [], sections: [], drags: [], masses: [], props: [],
      });
    }
    contacts.push({ partId: f.id, unit: startUnit, segment, pos: f.position }, { partId: f.id, unit: endUnit, segment, pos: f.end });
  };

  const drive = findDrive(design, byId, tuning);
  let deckY = -tuning.launch.deckBelow;
  const lowest = (y: number): void => { deckY = Math.min(deckY, y); };

  for (const p of design.parts) {
    const segment = rootSegment(p, byId);
    const owner: Owner = { partId: p.id, unit: 'whole', segment };
    const point = (mass: number, cda: Vec3): void => {
      masses.push({ ...owner, mass, pos: p.position, inertia: null });
      drags.push({ ...owner, pos: p.position, axes: bodyAxes, cda });
    };
    const cube = (v: number): Vec3 => vec(v, v, v);
    switch (p.type) {
      case 'wing': case 'hTail': case 'vTail':
        addWing(p, segment);
        lowest(p.position.y);
        for (const h of wingHalves(p)) lowest(p.position.y + h.span.y * h.length);
        break;
      case 'control': break; // 付ける翼と一緒に作る
      case 'frame':
        addFrame(p, segment);
        lowest(Math.min(p.position.y, p.end.y) - p.diameter / 2);
        break;
      case 'wire': {
        const len = length(sub(p.end, p.position));
        addRod(owner, p.position, p.end, p.diameter, (T.wireDensity * Math.PI * p.diameter ** 2 * len) / 4, tuning.aero.wireCn);
        break;
      }
      case 'pedal':
        point(T.pedalMass, cube(T.driveCdA));
        lowest(p.position.y);
        break;
      case 'transmission': {
        const spec = tuning.transmission[p.method];
        point(spec.mass + spec.massPerM * transmissionLength(p, byId), cube(T.driveCdA));
        lowest(p.position.y);
        break;
      }
      case 'propeller':
        masses.push({ ...owner, mass: T.propMass * p.diameter ** 2, pos: p.position, inertia: null });
        props.push({
          partId: p.id, pos: p.position, forward: rotate(quatFromEulerDeg(p.rotationDeg), vec(0, 0, -1)),
          radius: p.diameter / 2, segment,
        });
        break;
      case 'wheel':
        point(T.wheelMass + T.wheelMassPerR * p.radius, cube(0.4 * p.radius * 0.05));
        contacts.push({ ...owner, pos: add(p.position, vec(0, -p.radius, 0)) });
        lowest(p.position.y - p.radius);
        break;
      case 'float': {
        const s = (Math.PI * p.diameter ** 2) / 4;
        const side = 0.6 * p.length * p.diameter;
        const q = quatFromEulerDeg(p.rotationDeg);
        const axes: [Vec3, Vec3, Vec3] = [rotate(q, vec(1, 0, 0)), rotate(q, vec(0, 1, 0)), rotate(q, vec(0, 0, 1))];
        const m = T.floatDensity * s * p.length;
        const t = (m * (3 * (p.diameter / 2) ** 2 + p.length ** 2)) / 12;
        masses.push({ ...owner, mass: m, pos: p.position, inertia: inertiaFromAxes(...axes, t, t, (m * p.diameter ** 2) / 8) });
        drags.push({ ...owner, pos: p.position, axes, cda: vec(side, side, tuning.aero.axialCd * s) });
        contacts.push({ ...owner, pos: add(p.position, vec(0, -p.diameter / 2, 0)) });
        lowest(p.position.y - p.diameter / 2);
        break;
      }
      case 'instrument':
        point(T.instrumentMass[p.kind], cube(p.kind === 'yawString' ? T.yawStringCdA : T.instrumentCdA));
        break;
    }
  }

  const onSegment = (s: Segment): boolean => design.parts.some((p) => rootSegment(p, byId) === s);
  const body = SEGMENTS.map((segment): BodySegment => {
    const kind = segmentKind(segment);
    const armOut = kind === 'arm' && onSegment(segment);
    return {
      segment, mass: tuning.pilot.mass[kind], box: tuning.pilot.box[kind], armOut,
      flight: segmentShape(design.pilot.posture, segment, armOut, tuning),
      run: segmentShape('run', segment, armOut, tuning),
    };
  });

  const hasPedal = design.parts.some((p) => p.type === 'pedal');
  const wires = design.parts.filter((p): p is WirePart => p.type === 'wire' && p.use === 'control');
  return assignLoads({
    design, tuning, posture: design.pilot.posture, body, masses, wings, sections, flexes, supports, drags, contacts,
    controls: design.parts.filter((p): p is ControlPart => p.type === 'control').map((part) => {
      const mine = wires.filter((w) => w.targetId === part.id);
      const host = byId.get(part.hostId) as WingPart | undefined;
      const halves = host && host.type !== 'vTail' && host.side === 'both' && part.side === 'both' ? 2 : 1;
      const len = host ? (host.type !== 'vTail' && host.side === 'both' ? host.span / 2 : host.span) : 0;
      const chord = host ? chordAt(host, (part.from + part.to) / 2) * part.chordRatio : 0;
      return {
        part, chord, movable: part.maxDeg > 0 && sections.some((s) => s.controls.some((c) => c.controlId === part.id)), area: (part.to - part.from) * len * halves * chord,
        wires: mine.map((w) => ({ id: w.id, pitchGain: w.pitchGain, turnGain: w.turnGain, strength: wireStrength(w.diameter, tuning) })),
      };
    }),
    hasPedal, drive, props,
    canFlap: !hasPedal && !design.parts.some((p) => {
      const s = rootSegment(p, byId);
      return s === null || s === 'head' || s === 'torso';
    }),
    deckY,
    deckWheels: design.parts.flatMap((p) =>
      (p.type === 'wheel' && p.position.y - p.radius <= deckY + tuning.launch.wheelReach ? [p.id] : [])),
    partsMass: masses.reduce((s, m) => s + m.mass, 0),
    lost: new Set(),
    gone: new Set(),
  });
}

const wireStrength = (diameter: number, tuning: Tuning): number => (tuning.damage.wireStress * Math.PI * diameter ** 2) / 4;
const bracesOf = (design: Design, w: WingPart, half: WingHalf, tuning: Tuning): BraceInfo[] => design.parts.flatMap((p) => {
  if (p.type !== 'wire' || p.use !== 'brace' || p.targetId !== w.id) return [];
  const eta = dot(sub(p.end, w.position), half.span) / half.length;
  if (eta <= 0) return [];
  const cos = dot(normalize(sub(p.end, p.position)), half.span);
  return [{ wireId: p.id, eta: Math.min(1, eta), sin: Math.sqrt(Math.max(0, 1 - cos * cos)), strength: wireStrength(p.diameter, tuning) }];
});
/** 補強ワイヤーによる強度と剛性の倍率。片側に複数あれば、最も外側のものだけを使う */
export const braceFactor = (braces: readonly BraceInfo[], tuning: Tuning): number =>
  1 + tuning.braceGain * Math.max(0, ...braces.map((b) => b.eta));

/** フレームの position の側と end の側が、前後のどちらにあたるか */
export const frameUnits = (f: FramePart): ['front' | 'rear', 'front' | 'rear'] =>
  (f.position.z <= f.end.z ? ['front', 'rear'] : ['rear', 'front']);

/** 親のパーツのどちら側に付いているかと、根元からの距離（フレームは m、翼は翼幅の割合）。中央なら null */
export const sideOnParent = (child: Part, parent: Part): { unit: BreakUnit; reach: number } | null => {
  if (parent.type === 'frame') {
    const d = sub(parent.end, parent.position);
    const len = length(d);
    if (len < 1e-6) return null;
    const reach = dot(sub(child.position, parent.position), d) / len - frameRoot(parent) * len;
    if (Math.abs(reach) < 1e-6) return null;
    return { unit: frameUnits(parent)[reach < 0 ? 0 : 1], reach: Math.abs(reach) };
  }
  if (parent.type !== 'wing' && parent.type !== 'hTail' && parent.type !== 'vTail') return null;
  for (const h of wingHalves(parent)) {
    const eta = dot(sub(child.position, parent.position), h.span) / h.length;
    if (eta > 0.02) return { unit: h.unit, reach: eta };
  }
  return null;
};

/** 翼とフレームのそれぞれに、負荷をかける要素を割り当てる。付いたパーツの分は、親をたどって根元まで伝える */
export const assignLoads = (model: CraftModel): CraftModel => {
  const byId = new Map(model.design.parts.map((p) => [p.id, p]));
  const supports = model.supports.map((s): Support => ({ ...s, sections: [], drags: [], masses: [], props: [] }));
  const at = new Map(supports.map((s) => [`${s.partId}/${s.unit}`, s]));
  const carriers = (partId: string | null, unit: BreakUnit): Support[] => {
    const out: Support[] = [];
    let p = partId === null ? undefined : byId.get(partId);
    if (p?.type === 'control') p = byId.get(p.hostId);
    if (!p) return out;
    const own = at.get(`${p.id}/${unit}`);
    if (own) out.push(own);
    for (let i = 0; i <= byId.size && p.attach.kind === 'part'; i++) {
      const parent = byId.get(p.attach.partId);
      if (!parent) break;
      const side = sideOnParent(p, parent);
      const s = side && at.get(`${parent.id}/${side.unit}`);
      if (s) out.push(s);
      p = parent;
    }
    return out;
  };
  model.sections.forEach((e, i) => carriers(e.partId, e.unit).forEach((s) => s.sections.push(i)));
  model.drags.forEach((e, i) => carriers(e.partId, e.unit).forEach((s) => s.drags.push(i)));
  model.masses.forEach((e, i) => carriers(e.partId, e.unit).forEach((s) => s.masses.push(i)));
  model.props.forEach((e) => carriers(e.partId, 'whole').forEach((s) => s.props.push(e.partId)));
  return { ...model, supports };
};

/** フレーム上で、基準点に最も近い点の位置 0〜1 */
export const frameRoot = (f: FramePart): number => {
  const d = sub(f.end, f.position);
  const l2 = dot(d, d);
  return l2 < 1e-12 ? 0 : Math.min(1, Math.max(0, -dot(f.position, d) / l2));
};

const transmissionLength = (t: TransmissionPart, byId: Map<string, Part>): number => {
  const dist = (id: string | null): number => {
    const p = id === null ? undefined : byId.get(id);
    return p ? length(sub(p.position, t.position)) : 0;
  };
  return dist(t.pedalId) + dist(t.propId);
};

const findDrive = (design: Design, byId: Map<string, Part>, tuning: Tuning): DriveInfo | null => {
  for (const t of design.parts) {
    if (t.type !== 'transmission' || t.pedalId === null || t.propId === null) continue;
    const pedal = byId.get(t.pedalId);
    const prop = byId.get(t.propId);
    if (pedal?.type === 'pedal' && prop?.type === 'propeller') {
      return {
        pedal, prop, transmission: t, length: transmissionLength(t, byId),
        efficiency: tuning.transmission[t.method].efficiency,
      };
    }
  }
  return null;
};

/** 操縦者の体の質量要素。blend は 0 が走る姿勢、1 が飛行姿勢 */
export const bodyMassElement = (b: BodySegment, center: Vec3, axis: Vec3): MassElement => {
  const e = normalize(axis);
  // 左右方向に近い軸を幅、残りを厚みとする
  const ref = Math.abs(e.x) < 0.9 ? vec(1, 0, 0) : vec(0, 0, 1);
  const width = normalize(sub(ref, scale(e, dot(ref, e))));
  const thick = cross(e, width);
  const { w, t, l } = b.box;
  const k = b.mass / 12;
  return {
    partId: null, unit: 'whole', segment: b.segment, mass: b.mass, pos: center,
    inertia: inertiaFromAxes(width, thick, e, k * (t * t + l * l), k * (w * w + l * l), k * (w * w + t * t)),
  };
};

export interface DesignSummary { mass: number; cg: Vec3; wingArea: number }
/** エディタに表示する値。飛行と同じ CraftModel から求める */
export function designSummary(design: Design, tuning: Tuning = TUNING): DesignSummary {
  const model = buildCraft(design, tuning);
  const mp = massProperties(flightMassElements(model));
  return {
    mass: mp.mass, cg: mp.cg,
    wingArea: model.wings.reduce((s, w) => s + (w.type === 'wing' ? w.area : 0), 0),
  };
}
/** 飛行姿勢での、体とパーツのすべての質量要素 */
export const flightMassElements = (model: CraftModel): MassElement[] => [
  ...model.body.map((b) => bodyMassElement(b, b.flight.center, b.flight.axis)), ...model.masses,
];
