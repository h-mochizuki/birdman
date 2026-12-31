// 機体データの検証（docs/design.md 5.1）。保存データや外から来た値を、信用せずに調べる。
import { AIRFOILS, LIMITS, MATERIALS } from './catalog';
import type { Design, Part } from './types';

export type ValidationResult = { ok: true; design: Design } | { ok: false; errors: string[] };
type Obj = Record<string, unknown>;
type Range = readonly [number, number];

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o: object, k: unknown): boolean => typeof k === 'string' && Object.hasOwn(o, k);

const SEGMENT_IDS = ['head', 'torso', 'armL', 'armR', 'legL', 'legR'];
const SIDES = ['both', 'left', 'right'];

export function validateDesign(value: unknown): ValidationResult {
  const errors: string[] = [];
  const err = (where: string, message: string): void => { errors.push(`${where}: ${message}`); };
  const num = (o: Obj, key: string, range: Range, where: string): void => {
    const v = o[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) err(where, `${key} が数値ではありません`);
    else if (v < range[0] || v > range[1]) err(where, `${key} は ${range[0]}〜${range[1]} の範囲にしてください`);
  };
  const vec3 = (o: Obj, key: string, range: Range, where: string): void => {
    const v = o[key];
    if (!isObj(v)) { err(where, `${key} がありません`); return; }
    for (const axis of ['x', 'y', 'z']) num(v, axis, range, `${where}.${key}`);
  };
  const text = (o: Obj, key: string, where: string): void => {
    const v = o[key];
    if (typeof v !== 'string' || v.length === 0 || v.length > 100) err(where, `${key} が正しい文字列ではありません`);
  };
  const oneOf = (o: Obj, key: string, options: readonly string[], where: string): void => {
    if (!options.includes(o[key] as string)) err(where, `${key} の値が正しくありません`);
  };

  if (!isObj(value)) return { ok: false, errors: ['機体データではありません'] };
  if (value.schema !== 1) return { ok: false, errors: ['知らない形式の機体データです'] };
  text(value, 'id', '機体');
  text(value, 'name', '機体');
  num(value, 'launchPitchDeg', LIMITS.launchPitchDeg, '機体');
  if (isObj(value.pilot)) {
    oneOf(value.pilot, 'posture', ['prone', 'sit', 'legsDown'], '操縦者');
    num(value.pilot, 'mobility', LIMITS.mobility, '操縦者');
  } else err('操縦者', '設定がありません');
  if (!Array.isArray(value.parts)) return { ok: false, errors: [...errors, '機体: parts がありません'] };
  if (value.parts.length > LIMITS.maxParts) return { ok: false, errors: [...errors, `機体: パーツは ${LIMITS.maxParts} 個までです`] };

  const parts = new Map<string, Obj>();
  value.parts.forEach((p: unknown, i) => {
    const where = `パーツ ${i + 1}`;
    if (!isObj(p)) { err(where, 'データが壊れています'); return; }
    text(p, 'id', where);
    text(p, 'name', where);
    if (typeof p.id === 'string') {
      if (parts.has(p.id)) err(where, `ID ${p.id} が重複しています`);
      parts.set(p.id, p);
    }
    vec3(p, 'position', LIMITS.position, where);
    vec3(p, 'rotationDeg', LIMITS.rotationDeg, where);
    const a = p.attach;
    if (!isObj(a)) err(where, 'attach がありません');
    else if (a.kind === 'segment') oneOf(a, 'segment', SEGMENT_IDS, where);
    else if (a.kind === 'part') text(a, 'partId', where);
    else if (a.kind !== 'harness') err(where, 'attach の種類が正しくありません');
    switch (p.type) {
      case 'wing': case 'hTail': case 'vTail':
        oneOf(p, 'side', SIDES, where);
        num(p, 'span', LIMITS.span, where);
        num(p, 'chord', LIMITS.chord, where);
        num(p, 'taper', LIMITS.taper, where);
        num(p, 'dihedralDeg', LIMITS.dihedralDeg, where);
        num(p, 'spar', LIMITS.spar, where);
        if (!has(AIRFOILS, p.airfoil)) err(where, 'airfoil の値が正しくありません');
        if (!has(MATERIALS, p.material)) err(where, 'material の値が正しくありません');
        break;
      case 'control':
        text(p, 'hostId', where);
        oneOf(p, 'side', SIDES, where);
        num(p, 'from', LIMITS.fraction, where);
        num(p, 'to', LIMITS.fraction, where);
        if ((p.from as number) >= (p.to as number)) err(where, 'from は to より小さくしてください');
        num(p, 'chordRatio', LIMITS.chordRatio, where);
        num(p, 'maxDeg', LIMITS.maxDeg, where);
        break;
      case 'frame':
        vec3(p, 'end', LIMITS.position, where);
        num(p, 'diameter', LIMITS.frameDiameter, where);
        if (!has(MATERIALS, p.material)) err(where, 'material の値が正しくありません');
        break;
      case 'wire':
        vec3(p, 'end', LIMITS.position, where);
        num(p, 'diameter', LIMITS.wireDiameter, where);
        oneOf(p, 'use', ['control', 'brace', 'sight'], where);
        if (typeof p.targetId !== 'string') err(where, 'targetId がありません');
        num(p, 'pitchGain', LIMITS.gain, where);
        num(p, 'turnGain', LIMITS.gain, where);
        break;
      case 'pedal': break;
      case 'transmission':
        oneOf(p, 'method', ['chain', 'belt', 'shaft'], where);
        num(p, 'gearRatio', LIMITS.gearRatio, where);
        for (const key of ['pedalId', 'propId']) {
          if (p[key] !== null && typeof p[key] !== 'string') err(where, `${key} が正しくありません`);
        }
        break;
      case 'propeller':
        num(p, 'diameter', LIMITS.propDiameter, where);
        num(p, 'powerCoef', LIMITS.powerCoef, where);
        num(p, 'efficiency', LIMITS.efficiency, where);
        break;
      case 'wheel': num(p, 'radius', LIMITS.wheelRadius, where); break;
      case 'float':
        num(p, 'length', LIMITS.floatLength, where);
        num(p, 'diameter', LIMITS.floatDiameter, where);
        break;
      case 'instrument': oneOf(p, 'kind', ['altimeter', 'attitude', 'yawString', 'airspeed'], where); break;
      default: err(where, '知らない種類のパーツです');
    }
  });
  if (errors.length > 0) return { ok: false, errors };

  // 参照先と、取り付けの循環
  const design = value as unknown as Design;
  const byId = new Map(design.parts.map((p) => [p.id, p]));
  const isType = (id: string, types: readonly Part['type'][]): boolean => {
    const p = byId.get(id);
    return p !== undefined && types.includes(p.type);
  };
  for (const p of design.parts) {
    if (p.type === 'control' && !isType(p.hostId, ['wing', 'hTail', 'vTail'])) err(p.name, '付ける翼がありません');
    if (p.type === 'wire' && p.use === 'control' && !isType(p.targetId, ['control'])) err(p.name, 'つなぐ動翼がありません');
    if (p.type === 'wire' && p.use === 'brace' && !isType(p.targetId, ['wing', 'hTail', 'vTail'])) err(p.name, '補強する翼がありません');
    if (p.type === 'transmission') {
      if (p.pedalId !== null && !isType(p.pedalId, ['pedal'])) err(p.name, 'つなぐペダルがありません');
      if (p.propId !== null && !isType(p.propId, ['propeller'])) err(p.name, 'つなぐプロペラがありません');
    }
    let at: Part | undefined = p;
    for (let i = 0; at; i++) {
      if (i > design.parts.length) { err(p.name, '取り付け先が循環しています'); break; }
      if (at.attach.kind !== 'part') break;
      const next: Part | undefined = byId.get(at.attach.partId);
      if (!next) { err(p.name, '取り付け先がありません'); break; }
      at = next;
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, design: structuredCloneDesign(design) };
}

/** 読み込んだ値と切り離した写しを作る */
const structuredCloneDesign = (d: Design): Design => JSON.parse(JSON.stringify(d)) as Design;
