import { describe, expect, test } from 'vitest';
import { SAMPLES, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { ControlPart, Design, WingPart, WirePart } from '../../src/core/design/types';
import { validateDesign } from '../../src/core/design/validate';
import { IDENTITY, quatFromAxisAngle, rotate, vec } from '../../src/core/math';
import { hipPosition, shoulderPosition } from '../../src/core/physics/pilot';
import type { FlightResult } from '../../src/core/physics/sim';
import { updateBest } from '../../src/core/records';
import { TUNING } from '../../src/core/tuning';
import { isInView, pilotCamera, projectPoint } from '../../src/core/view';
import { edit } from './helpers';

test('体の形の値は、受け取った側で書き換えても元に影響しない', () => {
  for (const left of [true, false]) for (const f of [hipPosition, (l: boolean) => shoulderPosition('prone', l)]) {
    const before = { ...f(left) };
    f(left).x += 1;
    expect(f(left)).toEqual(before);
  }
});

describe('検証', () => {
  test('サンプル機は正しい', () => {
    for (const d of SAMPLES) expect(validateDesign(d)).toEqual({ ok: true, design: d });
  });
  test.each<[string, (d: Design, part: <T>(id: string) => T) => void]>([
    ['数値でない寸法', (_, p) => { p<WingPart>('wing').span = Number.NaN; }],
    ['範囲外の寸法', (_, p) => { p<WingPart>('wing').span = 100; }],
    ['知らない材質', (_, p) => { (p<WingPart>('wing') as { material: string }).material = 'constructor'; }],
    ['ID の重複', (_, p) => { p<WingPart>('htail').id = 'wing'; }],
    ['動翼の付け先がない', (_, p) => { p<ControlPart>('rudder').hostId = 'none'; }],
    ['ワイヤーの先がない', (_, p) => { p<WirePart>('wire-rudder').targetId = 'wing'; }],
    ['取り付けの循環', (_, p) => { p<WingPart>('wing').attach = { kind: 'part', partId: 'boom' }; p<WingPart>('boom').attach = { kind: 'part', partId: 'wing' }; }],
    ['知らない形式', (d) => { (d as { schema: number }).schema = 2; }],
  ])('%sを拒む', (_, f) => {
    const d = edit(SAMPLE_GLIDER, (c) => { f(c, <T,>(id: string) => c.parts.find((p) => p.id === id) as T); });
    expect(validateDesign(d).ok).toBe(false);
  });
  test.each([null, 1, 'x', [], {}, { schema: 1 }, { schema: 1, parts: [null] }])('壊れた値 %j でも例外にならない', (v) => {
    expect(validateDesign(v).ok).toBe(false);
  });
});

describe('自己記録', () => {
  const result = (distance: number, outcome: FlightResult['outcome'] = 'landed'): FlightResult =>
    ({ outcome, distance, turned: false, time: 1, position: vec(), takeoffSpeed: 8, broken: [] });
  test('上回ったときだけ更新する', () => {
    const best = updateBest(null, result(10))!;
    expect(best.distance).toBe(10);
    expect(updateBest(best, result(9))).toBe(best);
    expect(updateBest(best, result(10))).toBe(best);
    expect(updateBest(best, result(11))!.distance).toBe(11);
  });
  test('リタイアは初期値では含めず、設定値で切り替えられる', () => {
    expect(updateBest(null, result(10, 'retired'))).toBeNull();
    expect(updateBest(null, result(10, 'retired'), { ...TUNING.rules, recordRetired: true })!.distance).toBe(10);
  });
});

describe('視点', () => {
  const at = (q = IDENTITY) => pilotCamera({ position: vec(0, 10, 0), q, postureBlend: 1, bodyShift: { x: 0, z: 0 } }, 'prone', 375 / 667);
  test('前面のパーツは映り、後ろのパーツは映らない', () => {
    const nose = vec(0, 10 - 0.15, -2.2);
    expect(isInView(nose, at())).toBe(true);
    expect(isInView(vec(0, 10.45, 5), at())).toBe(false);
    expect(projectPoint(vec(0.3, 9.85, -2.2), at()).x).toBeGreaterThan(projectPoint(nose, at()).x);
  });
  test('機首を上げると、水平線が画面の下へ動く', () => {
    const horizon = (deg: number) => projectPoint(vec(0, 10, -2000), at(quatFromAxisAngle(vec(1, 0, 0), (deg * Math.PI) / 180))).y;
    expect(horizon(10)).toBeLessThan(horizon(0));
  });
  test('座る姿勢では、視点が高い', () => {
    const c = pilotCamera({ position: vec(), q: IDENTITY, postureBlend: 1, bodyShift: { x: 0, z: 0 } }, SAMPLE_PROP.pilot.posture, 1.5);
    expect(c.position.y).toBeCloseTo(0.78, 9);
    expect(rotate(c.q, vec(0, 0, -1)).z).toBeCloseTo(-1, 9);
    expect(SAMPLE_BODY.parts).toHaveLength(0);
  });
});
