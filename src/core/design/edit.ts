// 機体の編集（docs/design.md 16.4）。どの関数も元の Design を変えず、新しい Design を返す。
import { type Vec3, add, addScaled, dot, length, lerpVec, sub, vec } from '../math';
import { readableInstruments } from '../instruments';
import { hiddenShares } from '../occlusion';
import { armMount, eyePosition, segmentShape } from '../physics/pilot';
import { TUNING } from '../tuning';
import { type WingHalf, buildCraft, chordAt, designSummary, wingHalves } from './build';
import { LIMITS } from './catalog';
import { controlEffect } from './controlEffect';
import { INSTRUMENT_NAMES, PART_NAMES } from './names';
import type {
  Attach, ControlPart, Design, FramePart, InstrumentPart, Part, Posture, Segment, Side, WingPart, WirePart,
} from './types';

const HARNESS: Attach = { kind: 'harness' };
const round = (v: number): number => Math.round(v * 1e4) / 1e4 + 0;
const roundVec = (v: Vec3): Vec3 => vec(round(v.x), round(v.y), round(v.z));
const clampTo = ([lo, hi]: readonly [number, number], v: number): number => Math.min(hi, Math.max(lo, v));
const clampVec = (v: Vec3): Vec3 => vec(clampTo(LIMITS.position, v.x), clampTo(LIMITS.position, v.y), clampTo(LIMITS.position, v.z));
export const isWing = (p: Part | undefined): p is WingPart => p?.type === 'wing' || p?.type === 'hTail' || p?.type === 'vTail';
export const partOf = (d: Design, id: string | null): Part | undefined => d.parts.find((p) => p.id === id);
const newId = (d: Design, type: string): string => {
  for (let n = 1; ; n++) if (!d.parts.some((p) => p.id === `${type}-${n}`)) return `${type}-${n}`;
};
const newName = (d: Design, base: string): string => {
  if (!d.parts.some((p) => p.name === base)) return base;
  for (let n = 2; ; n++) if (!d.parts.some((p) => p.name === `${base} ${n}`)) return `${base} ${n}`;
};

// ---- 位置 ----

/** 舵を描く位置。計算では、付ける翼の位置を使う */
const controlPosition = (host: WingPart, c: ControlPart): Vec3 => {
  const halves = wingHalves(host);
  const mid = (c.from + c.to) / 2;
  const h = halves.find((x) => x.unit === c.side) ?? halves[0]!;
  const eta = c.side === 'both' && h.unit !== 'whole' ? 0 : mid;
  return roundVec(addScaled(addScaled(host.position, h.span, eta * h.length), h.aft, (0.75 - c.chordRatio) * chordAt(host, eta)));
};
/** 親の形が before から after に変わったとき、親に付いた点が移る先 */
const follow = (before: Part, after: Part, p: Vec3): Vec3 => {
  if (before.type === 'frame' && after.type === 'frame') {
    const d = sub(before.end, before.position);
    const l2 = dot(d, d);
    const t = l2 < 1e-9 ? 0 : dot(sub(p, before.position), d) / l2;
    return add(p, sub(lerpVec(after.position, after.end, t), lerpVec(before.position, before.end, t)));
  }
  if (isWing(before) && isWing(after)) {
    const r = sub(p, before.position);
    const reach = (h: WingHalf): number => dot(r, h.span);
    const h = wingHalves(before).reduce((a, b) => (reach(b) > reach(a) ? b : a));
    const n = wingHalves(after).find((x) => x.unit === h.unit) ?? wingHalves(after)[0]!;
    const eta = reach(h) / h.length;
    return addScaled(addScaled(addScaled(after.position, n.span, eta * n.length), n.aft, (dot(r, h.aft) * after.chord) / before.chord),
      n.normal, dot(r, h.normal));
  }
  return add(p, sub(after.position, before.position));
};

/** 1 つのパーツを差し替える。付いているパーツ、舵、つないだワイヤーの端は、一緒に動かす */
const replace = (design: Design, next: Part, depth = 0): Design => {
  const before = partOf(design, next.id);
  if (!before) return design;
  let d: Design = { ...design, parts: design.parts.map((p) => (p.id === next.id ? next : p)) };
  if (depth > LIMITS.maxParts) return d;
  for (const p of design.parts) {
    if (p.id === next.id) continue;
    const child = partOf(d, p.id)!;
    let moved: Part | null = null;
    if (child.type === 'control') {
      if (child.hostId === next.id && isWing(next)) moved = { ...child, position: controlPosition(next, child) };
    } else if (child.attach.kind === 'part' && child.attach.partId === next.id) {
      const position = clampVec(roundVec(follow(before, next, child.position)));
      moved = 'end' in child ? { ...child, position, end: clampVec(roundVec(follow(before, next, child.end))) } : { ...child, position };
    }
    if (child.type === 'wire' && child.targetId === next.id && child.use !== 'sight') {
      moved = { ...(moved ?? child) as WirePart, end: clampVec(roundVec(follow(before, next, child.end))) };
    }
    if (moved && JSON.stringify(moved) !== JSON.stringify(child)) d = replace(d, moved, depth + 1);
  }
  return d;
};
export function updatePart(design: Design, id: string, patch: Partial<Part>): Design {
  const before = partOf(design, id);
  if (!before) return design;
  if (before.type === 'instrument' && 'kind' in patch && patch.kind && !('name' in patch) && new RegExp(`^${INSTRUMENT_NAMES[before.kind]}( \\d+)?$`).test(before.name)) {
    // 自分で付けた名前でなければ、種類に合わせて名前も変える
    const others = { ...design, parts: design.parts.filter((p) => p.id !== id) };
    patch = { ...patch, name: newName(others, INSTRUMENT_NAMES[patch.kind]) };
  }
  let next = { ...before, ...patch } as Part;
  if (next.type === 'control') {
    const host = partOf(design, next.hostId);
    next = { ...next, attach: { kind: 'part', partId: next.hostId }, position: isWing(host) ? controlPosition(host, next) : next.position };
  }
  return replace(design, next);
}

export interface AttachPoint { id: string; name: string; attach: Attach; position: Vec3; side?: Side }
/** 取付点。except のパーツと、それに付いたパーツの上の点は、循環するため除く */
export function attachPoints(design: Design, except: string | null = null): AttachPoint[] {
  const { posture } = design.pilot;
  const shape = (s: Segment): Vec3 => segmentShape(posture, s, false, TUNING).center;
  const leg = shape('legR');
  const seg = (segment: Segment): Attach => ({ kind: 'segment', segment });
  // 足先は、脚の付け根から中心までの 2 倍の位置
  const foot = vec(0, 2 * leg.y, 2 * leg.z);
  const points: AttachPoint[] = [
    { id: 'harness', name: '機体の中心（操縦者の上）', attach: HARNESS, position: vec(0, DEFAULTS[posture].wingY, DEFAULTS[posture].wingZ) },
    { id: 'torso', name: '胴', attach: seg('torso'), position: shape('torso') },
    { id: 'armR', name: '右腕', attach: seg('armR'), position: armMount(posture, false), side: 'right' },
    { id: 'armL', name: '左腕', attach: seg('armL'), position: armMount(posture, true), side: 'left' },
    { id: 'legR', name: '右脚の足先', attach: seg('legR'), position: foot },
    { id: 'legL', name: '左脚の足先', attach: seg('legL'), position: foot },
  ];
  const skip = except === null ? new Set<string>() : new Set([except, ...descendants(design, except)]);
  for (const p of design.parts) {
    if (skip.has(p.id)) continue;
    const attach: Attach = { kind: 'part', partId: p.id };
    const at = (key: string, name: string, position: Vec3): void => { points.push({ id: `${p.id}/${key}`, name: `${p.name}の${name}`, attach, position }); };
    if (p.type === 'frame') {
      const [front, rear] = p.position.z <= p.end.z ? [p.position, p.end] : [p.end, p.position];
      at('front', '前端', front);
      at('middle', '中央', lerpVec(front, rear, 0.5));
      at('rear', '後端', rear);
    } else if (isWing(p)) {
      at('root', '付け根', p.position);
      for (const h of wingHalves(p)) {
        at(`tip-${h.unit}`, h.unit === 'left' ? '左の端' : h.unit === 'right' ? '右の端' : '上の端', addScaled(p.position, h.span, h.length));
      }
    }
  }
  return points.map((p) => ({ ...p, position: clampVec(roundVec(p.position)) }));
}
/** 取付点へ移す。フレームとワイヤーは、長さと向きを保って全体を動かす */
export function placeAt(design: Design, id: string, point: AttachPoint): Design {
  const p = partOf(design, id);
  if (!p || p.type === 'control') return design;
  const delta = sub(point.position, p.position);
  const patch: Record<string, unknown> = { attach: point.attach, position: point.position };
  if (p.type === 'frame') patch.end = clampVec(roundVec(add(p.end, delta)));
  if (isWing(p) && p.type !== 'vTail' && point.side) {
    patch.side = point.side;
    // 両側の翼を片腕に付けるときは、1 枚分の長さにする
    if (p.side === 'both') patch.span = Math.max(LIMITS.span[0], round(p.span / 2));
  }
  return updatePart(design, id, patch as Partial<Part>);
}
/** そのパーツに直接または間接に付いているパーツ */
export function descendants(design: Design, id: string): string[] {
  const out = new Set<string>();
  const visit = (parent: string): void => {
    for (const p of design.parts) {
      if (out.has(p.id) || p.id === id) continue;
      const on = p.type === 'control' ? p.hostId === parent : p.attach.kind === 'part' && p.attach.partId === parent;
      if (on) { out.add(p.id); visit(p.id); }
    }
  };
  visit(id);
  return [...out];
}

/** 姿勢を変える。人体に付いたパーツは、その部位と一緒に動かす */
export function changePosture(design: Design, posture: Posture): Design {
  const before = design.pilot.posture;
  let d: Design = { ...design, pilot: { ...design.pilot, posture } };
  for (const p of design.parts) {
    if (p.attach.kind !== 'segment') continue;
    const s = p.attach.segment;
    const at = (shape: Posture): Vec3 => (s === 'armL' || s === 'armR' ? armMount(shape, s === 'armL') : segmentShape(shape, s, false, TUNING).center);
    const delta = sub(at(posture), at(before));
    const now = partOf(d, p.id)!;
    const patch: Record<string, unknown> = { position: clampVec(roundVec(add(now.position, delta))) };
    if ('end' in now) patch.end = clampVec(roundVec(add(now.end, delta)));
    d = updatePart(d, p.id, patch as Partial<Part>);
  }
  return d;
}

// ---- 追加、複製、削除 ----

/** 姿勢ごとの、翼と胴体フレームの標準の位置 */
const DEFAULTS: Record<Posture, { wingY: number; wingZ: number; boomY: number; pedal: Vec3 }> = {
  prone: { wingY: 0.55, wingZ: 0.04, boomY: 0.45, pedal: vec(0, -0.05, 0.9) },
  sit: { wingY: 1.05, wingZ: -0.03, boomY: 0.95, pedal: vec(0, -0.05, -0.85) },
  legsDown: { wingY: 0.75, wingZ: -0.04, boomY: 0.65, pedal: vec(0, -0.85, 0.16) },
};
const frames = (d: Design): FramePart[] => d.parts.filter((p): p is FramePart => p.type === 'frame');
/** いちばん前（dir = −1）または後ろ（1）にあるフレームの端 */
const frameEnd = (d: Design, dir: 1 | -1): { attach: Attach; position: Vec3 } | null => {
  let best: { attach: Attach; position: Vec3 } | null = null;
  for (const f of frames(d)) for (const position of [f.position, f.end]) {
    if (!best || position.z * dir > best.position.z * dir) best = { attach: { kind: 'part', partId: f.id }, position };
  }
  return best;
};

/** 舵を動かす係数の標準値（9.2）。空気力で決め、効かない舵だけは位置から決める */
export function suggestGains(design: Design, c: ControlPart): { pitchGain: number; turnGain: number } {
  const e = controlEffect(design, c);
  if (e.pitch !== 0 || e.turn !== 0) return { pitchGain: e.pitch, turnGain: e.turn };
  const host = partOf(design, c.hostId);
  const sign = c.position.z >= designSummary(design).cg.z ? -1 : 1;
  if (host?.type === 'vTail') return { pitchGain: 0, turnGain: sign };
  const half = isWing(host) && host.side !== 'both' ? host.side : c.side;
  if (host?.type === 'wing' && half !== 'both') return { pitchGain: 0, turnGain: half === 'right' ? -1 : 1 };
  return { pitchGain: sign, turnGain: 0 };
}
export const wiresTo = (design: Design, controlId: string): WirePart[] =>
  design.parts.filter((p): p is WirePart => p.type === 'wire' && p.use === 'control' && p.targetId === controlId);
export const canAdd = (design: Design, count = 1): boolean => design.parts.length + count <= LIMITS.maxParts;
const withPart = (d: Design, p: Part): Design => ({ ...d, parts: [...d.parts, p] });

/** 舵と操縦者を、標準の係数のワイヤーでつなぐ */
export function connectControl(design: Design, controlId: string): Design {
  const c = partOf(design, controlId);
  if (c?.type !== 'control' || wiresTo(design, controlId).length > 0 || !canAdd(design)) return design;
  const hand = { prone: vec(0, 0, -0.3), sit: vec(0, 0, -0.3), legsDown: vec(0, 0, -0.3) }[design.pilot.posture];
  return withPart(design, {
    id: newId(design, 'wire'), name: newName(design, `${c.name}のワイヤー`), type: 'wire', attach: HARNESS, position: hand, end: c.position,
    rotationDeg: vec(), diameter: 0.001, targetId: controlId, use: 'control', ...suggestGains(design, c),
  });
}
export const disconnectControl = (design: Design, controlId: string): Design =>
  ({ ...design, parts: design.parts.filter((p) => !(p.type === 'wire' && p.use === 'control' && p.targetId === controlId)) });

/** 種類ごとの標準の寸法と位置で、パーツを加える。舵にはワイヤーも付け、主翼の舵と補強ワイヤーは左右の 1 組で加える */
export function addPart(design: Design, type: Part['type'], hostId: string | null = null): { design: Design; id: string } | null {
  if (!canAdd(design)) return null;
  const { posture } = design.pilot;
  const D = DEFAULTS[posture];
  const id = newId(design, type);
  const base = { id, name: newName(design, PART_NAMES[type]), attach: HARNESS, rotationDeg: vec() };
  const rear = frameEnd(design, 1) ?? { attach: HARNESS, position: vec(0, D.boomY, 5) };
  const front = frameEnd(design, -1);
  const wingBase = { ...base, side: 'both' as const, taper: 1, dihedralDeg: 0, material: 'carbon' as const, spar: 1 };
  const done = (p: Part): { design: Design; id: string } => ({ design: withPart(design, p), id });
  switch (type) {
    case 'wing':
      return done({ ...wingBase, type, position: vec(0, D.wingY, D.wingZ), rotationDeg: vec(5, 0, 0), span: 18, chord: 1.1, airfoil: 'cambered', dihedralDeg: 5 });
    case 'hTail':
      return done({ ...wingBase, type, ...rear, rotationDeg: vec(2.4, 0, 0), span: 2.8, chord: 0.65, airfoil: 'symmetric' });
    case 'vTail':
      return done({ ...wingBase, type, ...rear, span: 1.6, chord: 0.75, airfoil: 'symmetric' });
    case 'control': {
      const wings = design.parts.filter(isWing);
      const free = wings.filter((w) => !design.parts.some((p) => p.type === 'control' && p.hostId === w.id));
      const chosen = partOf(design, hostId);
      const host = (isWing(chosen) ? chosen : null) ?? free.find((w) => w.type === 'hTail') ?? free.find((w) => w.type === 'vTail') ?? wings[0];
      if (!host) return null;
      const kind = host.type === 'hTail' ? { name: 'エレベーター', side: 'both' as const, from: 0, chordRatio: 0.4, maxDeg: 10 }
        : host.type === 'vTail' ? { name: 'ラダー', side: 'both' as const, from: 0, chordRatio: 0.5, maxDeg: 15 }
          : { name: host.side === 'left' ? '左のエルロン' : '右のエルロン', side: host.side === 'left' ? 'left' as const : 'right' as const, from: 0.6, chordRatio: 0.25, maxDeg: 12 };
      const c: ControlPart = { ...base, type, ...kind, name: newName(design, kind.name), attach: { kind: 'part', partId: host.id }, hostId: host.id, to: 1, position: vec() };
      const connected = connectControl(withPart(design, { ...c, position: controlPosition(host, c) }), id);
      // 主翼の舵は左右で 1 組。片側だけでは、つり合いが崩れる
      return { design: (host.type === 'wing' && host.side === 'both' && mirrorPart(connected, id)?.design) || connected, id };
    }
    case 'frame': {
      const f = { ...base, type, material: 'carbon' as const };
      if (!front) return done({ ...f, name: newName(design, '主フレーム'), position: vec(0, D.boomY, -1), end: vec(0, D.boomY, 5), diameter: 0.1 });
      return done({ ...f, name: newName(design, '前フレーム'), position: vec(0, -0.25, -0.6), end: vec(0, -0.15, -2.2), diameter: 0.05 });
    }
    case 'wire': {
      const w = design.parts.find((p): p is WingPart => p.type === 'wing') ?? design.parts.find(isWing);
      const position = front?.position ?? vec(0, -0.1, -0.5);
      const wire = { ...base, type, position, diameter: 0.0015, pitchGain: 0, turnGain: 0 };
      if (!w) return done({ ...wire, name: newName(design, '目印のワイヤー'), use: 'sight', targetId: '', end: add(position, vec(0, 0.5, -0.5)) });
      const h = wingHalves(w).at(-1)!;
      const side = h.unit === 'left' ? '左の' : h.unit === 'right' ? '右の' : '';
      const one = withPart(design, { ...wire, name: newName(design, `${side}補強ワイヤー`), use: 'brace', targetId: w.id, end: roundVec(addScaled(w.position, h.span, 0.45 * h.length)) });
      return { design: (isWing(w) && w.type !== 'vTail' && w.side === 'both' && mirrorPart(one, id)?.design) || one, id };
    }
    case 'pedal': {
      const added = withPart(design, { ...base, type, position: D.pedal });
      return { design: linkDrive(added), id };
    }
    case 'propeller': {
      const at = front ?? { attach: HARNESS, position: vec(0, D.boomY, -2.2) };
      return { design: linkDrive(withPart(design, { ...base, type, ...at, diameter: 2.8, powerCoef: 0.12, efficiency: 0.88 })), id };
    }
    case 'transmission': {
      const added = withPart(design, { ...base, type, position: vec(0, 0, -0.6), method: 'chain', pedalId: null, propId: null, gearRatio: 1.68 });
      const d = linkDrive(added);
      const t = partOf(d, id)!;
      const [a, b] = t.type === 'transmission' ? [partOf(d, t.pedalId), partOf(d, t.propId)] : [];
      return { design: a && b ? updatePart(d, id, { position: roundVec(lerpVec(a.position, b.position, 0.5)) }) : d, id };
    }
    case 'wheel':
      return done({ ...base, type, position: vec(0, round(buildCraft(design).deckY + 0.15), 0), radius: 0.15 });
    case 'float':
      return done({ ...base, type, position: vec(0, posture === 'legsDown' ? -0.85 : -0.35, 0), length: 1.5, diameter: 0.3 });
    case 'instrument': {
      const used = design.parts.filter((p) => p.type === 'instrument');
      const kind = (['altimeter', 'airspeed', 'attitude', 'yawString'] as const).find((k) => !used.some((p) => p.type === 'instrument' && p.kind === k)) ?? 'altimeter';
      const part: InstrumentPart = { ...base, type, kind, name: newName(design, INSTRUMENT_NAMES[kind]), position: vec() };
      return done({ ...part, position: instrumentPosition(design, part) });
    }
  }
}
/** 目の前の、ほかの計器と重ならず、縦と横の両方の画面で読める位置。すでに読める計器も隠さない。その中で、最も隠れない所を選ぶ */
const instrumentPosition = (design: Design, part: InstrumentPart): Vec3 => {
  const eye = eyePosition(design.pilot.posture, 1);
  const spots = [
    [-0.2, -0.28], [0.2, -0.28], [0, -0.28], [0, -0.48], [-0.2, -0.48], [0.2, -0.48],
    [-0.2, -0.08], [0.2, -0.08], [-0.38, -0.28], [0.38, -0.28], [-0.38, -0.08], [0.38, -0.08], [-0.2, 0.12], [0.2, 0.12],
  ] as const;
  const free = spots.map(([x, y]): Vec3 => roundVec(add(eye, vec(x, y, -0.88))))
    .filter((s) => !design.parts.some((p) => p.type === 'instrument' && length(sub(p.position, s)) < 0.18));
  const aspects = [375 / 667, 667 / 375];
  const before = aspects.map((a) => readableInstruments(design, a).length);
  let best: Vec3 | null = null;
  let least = Infinity;
  for (const position of free) {
    const next = withPart(design, { ...part, position });
    const fits = aspects.every((a, i) => {
      const seen = readableInstruments(next, a);
      return seen.length === before[i]! + 1 && seen.some((p) => p.id === part.id);
    });
    // ワイヤーが 1 本よぎる程度（1 割まで）は、隠れていないとみなす
    const share = Math.max(0.1, hiddenShares(next, eye).get(part.id)!.all);
    if (fits && share < least) [best, least] = [position, share];
  }
  return best ?? free[0] ?? roundVec(add(eye, vec(-0.2, -0.28, -0.88)));
};
/** つながっていない伝達部を、余っているペダルとプロペラにつなぐ */
const linkDrive = (design: Design): Design => {
  const pedal = design.parts.find((p) => p.type === 'pedal');
  const prop = design.parts.find((p) => p.type === 'propeller');
  return { ...design, parts: design.parts.map((p) => (p.type === 'transmission'
    ? { ...p, pedalId: p.pedalId ?? pedal?.id ?? null, propId: p.propId ?? prop?.id ?? null } : p)) };
};
/** ペダル、プロペラ、伝達部のうち、足りないものをまとめて加える */
export function addDrive(design: Design): Design | null {
  let d = design;
  for (const type of ['pedal', 'propeller', 'transmission'] as const) {
    if (d.parts.some((p) => p.type === type)) continue;
    const r = addPart(d, type);
    if (!r) return null;
    d = r.design;
  }
  return linkDrive(d);
}

const flipSide = (s: Side): Side => (s === 'left' ? 'right' : s === 'right' ? 'left' : 'both');
const flipName = (d: Design, name: string): string =>
  newName(d, name.includes('右') ? name.replace('右', '左') : name.includes('左') ? name.replace('左', '右') : `${name}（反対側）`);
/** 左右の反対側に置けるか。中央にある左右対称のパーツは、重なるだけなので対象にしない */
export const canMirror = (p: Part): boolean => {
  if ('side' in p && p.type !== 'vTail' && p.side !== 'both') return true;
  return p.type !== 'control' && (Math.abs(p.position.x) > 1e-6 || ('end' in p && Math.abs(p.end.x) > 1e-6));
};
/** 左右対称の位置に複製する。舵は、つないだワイヤーも一緒に複製する */
export function mirrorPart(design: Design, id: string): { design: Design; id: string } | null {
  const p = partOf(design, id);
  if (!p || !canMirror(p)) return null;
  const wires = p.type === 'control' ? wiresTo(design, id) : [];
  if (!canAdd(design, 1 + wires.length)) return null;
  const flip = (v: Vec3): Vec3 => vec(-v.x + 0, v.y, v.z);
  const one = (d: Design, q: Part): Part => {
    const c = { ...q, id: newId(d, q.type), name: flipName(d, q.name), position: flip(q.position), rotationDeg: vec(q.rotationDeg.x, -q.rotationDeg.y + 0, -q.rotationDeg.z + 0) } as Part;
    if ('end' in c) c.end = flip(c.end);
    if ('side' in c) c.side = flipSide(c.side);
    if (c.attach.kind === 'segment') {
      const s = c.attach.segment;
      const pair: Partial<Record<Segment, Segment>> = { armL: 'armR', armR: 'armL', legL: 'legR', legR: 'legL' };
      c.attach = { kind: 'segment', segment: pair[s] ?? s };
    }
    return c;
  };
  const copy = one(design, p);
  let d = withPart(design, copy);
  for (const w of wires) d = withPart(d, { ...one(d, w) as WirePart, targetId: copy.id, turnGain: -w.turnGain + 0 });
  return { design: d, id: copy.id };
}

/** 削除で一緒に消えるパーツ */
export function removedWith(design: Design, id: string): Part[] {
  const gone = new Set([id, ...descendants(design, id)]);
  for (const p of design.parts) if (p.type === 'wire' && p.use !== 'sight' && gone.has(p.targetId)) gone.add(p.id);
  gone.delete(id);
  return design.parts.filter((p) => gone.has(p.id));
}
export function removePart(design: Design, id: string): Design {
  const gone = new Set([id, ...removedWith(design, id).map((p) => p.id)]);
  return {
    ...design,
    parts: design.parts.filter((p) => !gone.has(p.id)).map((p) => (p.type === 'transmission' ? {
      ...p, pedalId: p.pedalId !== null && gone.has(p.pedalId) ? null : p.pedalId, propId: p.propId !== null && gone.has(p.propId) ? null : p.propId,
    } : p)),
  };
}

export const emptyDesign = (id: string): Design => ({
  schema: 1, id, name: '新しい機体', pilot: { posture: 'prone', mobility: 1 }, launchPitchDeg: 0, parts: [],
});
export const copyDesign = (d: Design, id: string, name: string): Design =>
  ({ ...(JSON.parse(JSON.stringify(d)) as Design), id, name: name.slice(0, 100) });
