// 段階 4: 設計の操作、注意、計器、保存（docs/design.md 15、16 章）
import { describe, expect, test } from 'vitest';
import { AppStorage, MAX_DESIGNS } from '../../src/app/storage';
import { analyzeBalance, designAdvice } from '../../src/core/design/advice';
import { buildCraft, designSummary } from '../../src/core/design/build';
import { LIMITS } from '../../src/core/design/catalog';
import {
  addDrive, addPart, attachPoints, changePosture, connectControl, copyDesign, disconnectControl, emptyDesign, mirrorPart, partOf, placeAt, removePart, removedWith,
  updatePart, wiresTo,
} from '../../src/core/design/edit';
import { SAMPLES, SAMPLE_BODY, SAMPLE_GLIDER, SAMPLE_PROP } from '../../src/core/design/samples';
import type { ControlPart, Design, InstrumentKind, InstrumentPart, LaunchMethod, Part, Posture, TransmissionPart, WheelPart, WingPart } from '../../src/core/design/types';
import { validateDesign } from '../../src/core/design/validate';
import { instrumentText, instrumentValues, readableInstruments, yawStringDirection } from '../../src/core/instruments';
import { DEG, quatFromAxisAngle, vec } from '../../src/core/math';
import { type SimOptions, createSimulation, levelStart } from '../../src/core/physics/sim';
import { EditorState } from '../../src/ui/editor/state';
import { edit, flight, run } from './helpers';

const grow = (d: Design, type: Part['type'], host: string | null = null): Design => addPart(d, type, host)!.design;
const scratch = (posture: Posture): Design => {
  let d = changePosture(emptyDesign('mine'), posture);
  for (const t of ['wing', 'frame', 'hTail', 'vTail'] as const) d = grow(d, t);
  for (const t of d.parts.filter((p) => p.type === 'hTail' || p.type === 'vTail')) d = grow(d, 'control', t.id);
  return d;
};
const warnings = (d: Design): string[] => designAdvice(d).filter((a) => a.level === 'warn').map((a) => a.text);

describe('設計の操作', () => {
  test('一から順に付けた機体は、どの姿勢でも検証を通り、注意なく 100 m 以上飛ぶ', () => {
    for (const posture of ['prone', 'sit', 'legsDown'] as const) {
      const d = scratch(posture);
      expect(validateDesign(d).ok, posture).toBe(true);
      expect(warnings(d), posture).toEqual([]);
      expect(flight(d, 'push').result!.distance, posture).toBeGreaterThan(100);
    }
  });
  test('すべての種類を加えられ、重量が増え、検証を通る', () => {
    for (const type of ['wing', 'hTail', 'vTail', 'control', 'frame', 'wire', 'pedal', 'transmission', 'propeller', 'wheel', 'float', 'instrument'] as const) {
      const r = addPart(SAMPLE_GLIDER, type)!;
      expect(validateDesign(r.design).ok, type).toBe(true);
      expect(designSummary(r.design).mass, type).toBeGreaterThan(designSummary(SAMPLE_GLIDER).mass);
      expect(partOf(r.design, r.id)!.type).toBe(type);
    }
  });
  test('パーツの数の上限を超えて加えない', () => {
    let d: Design = SAMPLE_BODY;
    for (let i = 0; i < 100; i++) d = addPart(d, 'instrument')?.design ?? d;
    expect(d.parts).toHaveLength(LIMITS.maxParts);
    expect(addPart(d, 'wing')).toBeNull();
  });
  test('削除すると、舵とワイヤーと、それに付いたパーツも消え、検証を通る', () => {
    const also = removedWith(SAMPLE_GLIDER, 'boom').map((p) => p.id);
    for (const id of ['htail', 'vtail', 'elevator', 'rudder', 'wire-elevator', 'wire-rudder']) expect(also).toContain(id);
    for (const d of SAMPLES) for (const p of d.parts) expect(validateDesign(removePart(d, p.id)).ok, `${d.name} ${p.name}`).toBe(true);
  });
  test('翼を動かすと、付いた舵も動く。元の設計は変わらない', () => {
    const before = structuredClone(SAMPLE_GLIDER);
    const d = updatePart(SAMPLE_GLIDER, 'boom', { position: vec(0, 0.65, -1), end: vec(0, 0.65, 5) } as Partial<Part>);
    expect(partOf(d, 'htail')!.position.y).toBeGreaterThan(0.6);
    expect(SAMPLE_GLIDER).toEqual(before);
  });
  test('どの取付点に付けても検証を通り、付けた相手が合う', () => {
    const { design, id } = addPart(SAMPLE_GLIDER, 'wheel')!;
    const points = attachPoints(design, id);
    expect(points.length).toBeGreaterThan(6);
    expect(new Set(points.map((p) => p.attach.kind))).toEqual(new Set(['harness', 'segment', 'part']));
    for (const point of points) {
      const d = placeAt(design, id, point);
      expect(validateDesign(d).ok, point.name).toBe(true);
      expect(partOf(d, id)).toMatchObject({ attach: point.attach, position: point.position });
    }
  });
  test('計器の種類を変えると名前も変わり、自分で付けた名前は残る', () => {
    const { design, id } = addPart(addPart(SAMPLE_BODY, 'instrument')!.design, 'instrument')!;
    const changed = updatePart(design, id, { kind: 'attitude' } as Partial<Part>);
    expect(partOf(changed, id)!.name).toBe('姿勢指示器');
    expect(partOf(updatePart(changed, id, { kind: 'altimeter' } as Partial<Part>), id)!.name).toBe('高度計 2');
    const own = updatePart(design, id, { name: 'わたしの計器' });
    expect(partOf(updatePart(own, id, { kind: 'attitude' } as Partial<Part>), id)!.name).toBe('わたしの計器');
  });
  test('反対側へ複製すると、左右の位置が反転する', () => {
    const wheel = addPart(SAMPLE_GLIDER, 'wheel')!;
    const moved = updatePart(wheel.design, wheel.id, { position: vec(0.4, -0.3, 0) } as Partial<Part>);
    const r = mirrorPart(moved, wheel.id)!;
    expect(partOf(r.design, r.id)!.position.x).toBe(-0.4);
    expect(Math.abs(designSummary(r.design).cg.x)).toBeLessThan(1e-9);
  });
  test('舵のワイヤーを外すとつながらず、つなぐと元の向きに動く', () => {
    const off = disconnectControl(SAMPLE_GLIDER, 'elevator');
    expect(wiresTo(off, 'elevator')).toEqual([]);
    expect(designSummary(off).mass).toBeLessThan(designSummary(SAMPLE_GLIDER).mass);
    const on = connectControl(off, 'elevator');
    expect(Math.sign(wiresTo(on, 'elevator')[0]!.pitchGain)).toBe(-1);
  });
  test('漕ぐための 3 つをまとめて加えると、漕いで遠くまで飛ぶ', () => {
    const d = addDrive(scratch('sit'))!;
    expect(buildCraft(d).drive).not.toBeNull();
    expect(validateDesign(d).ok).toBe(true);
    expect(flight(d, 'push', { hz: 1.5 }).result!.distance).toBeGreaterThan(flight(d, 'push').result!.distance * 1.3);
  });
  test('元に戻すと前の設計になり、同じ欄の続けた変更は 1 回にまとまる', () => {
    const s = new EditorState(SAMPLE_GLIDER, false);
    const named = (name: string): Design => ({ ...s.design, name });
    s.change(named('あ'), 'name', 0);
    s.change(named('あい'), 'name', 500);
    s.change(named('う'), 'name', 5000);
    expect(s.dirty).toBe(true);
    s.undo();
    expect(s.design.name).toBe('あい');
    s.undo();
    expect(s.design).toBe(SAMPLE_GLIDER);
    expect([s.dirty, s.canUndo]).toEqual([false, false]);
  });
});

test('選んでいたパーツが消えると、選択も外れる', () => {
  const s = new EditorState(SAMPLE_GLIDER, false);
  s.selected = 'htail';
  s.change(removePart(s.design, 'boom'));
  expect(s.selected).toBeNull();
  s.selected = 'wing';
  s.undo();
  expect(s.selected).toBe('wing');
});

describe('つり合いの注意', () => {
  test('滑空機とプロペラ機には注意が出ず、見積もった速さは飛行と合う', () => {
    for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) {
      expect(warnings(d), d.name).toEqual([]);
      const { balance } = analyzeBalance(d);
      if (!('trim' in balance)) throw new Error('つり合わない');
      const sim = createSimulation(d, 'push', { start: levelStart(balance.trim.speed, 200) });
      let sum = 0;
      run(sim, 30, { each: (s) => { sum += Math.hypot(s.airVelocity.x, s.airVelocity.y, s.airVelocity.z); } });
      expect(Math.abs(sum / 3600 / balance.trim.speed - 1), d.name).toBeLessThan(0.05);
    }
  });
  test('尾翼がない、重心が後ろ、翼がない機体には注意が出る', () => {
    expect(warnings(removePart(SAMPLE_GLIDER, 'htail')).length).toBeGreaterThan(0);
    expect(warnings(edit(SAMPLE_GLIDER, (_, p) => { p('wing').position.z -= 0.8; })).length).toBeGreaterThan(0);
    expect(designAdvice(SAMPLE_BODY).length).toBeGreaterThan(0);
  });
  test('注意は設計を変えない', () => {
    const d = scratch('prone');
    const before = structuredClone(d);
    designAdvice(d);
    expect(d).toEqual(before);
  });
});

describe('重量、姿勢、材質', () => {
  test('表示する重量と重心は、飛行の計算と一致する', () => {
    for (const d of [...SAMPLES, scratch('legsDown')]) {
      const s = createSimulation(d, 'push', { start: levelStart(9, 50) }).state;
      expect(designSummary(d).mass).toBeCloseTo(s.mass, 9);
      expect(designSummary(d).cg.z).toBeCloseTo(s.cg.z, 9);
      expect(designSummary(d).cg.y).toBeCloseTo(s.cg.y, 9);
    }
  });
  test('大きいと重い。軽い材質は軽く、弱い', () => {
    const wing = (over: Partial<WingPart>) => {
      const d = edit(SAMPLE_GLIDER, (_, p) => { Object.assign(p('wing'), over); });
      const s = createSimulation(d, 'push', { start: levelStart(9, 50) });
      run(s, 0.1);
      return { mass: designSummary(d).mass, limit: s.state.partLoads.find((l) => l.partId === 'wing')!.limit };
    };
    const base = wing({});
    expect(wing({ span: 20 }).mass).toBeGreaterThan(base.mass);
    expect(wing({ chord: 1.3 }).mass).toBeGreaterThan(base.mass);
    const foam = wing({ material: 'foam' });
    expect(foam.mass).toBeLessThan(base.mass);
    expect(foam.limit).toBeLessThan(base.limit);
  });
  test('腕に付けたパーツは腕と、機体に付けたパーツは機体と動く', () => {
    const wheel = (segment: 'armR' | null): Design => ({ ...SAMPLE_BODY, parts: [{
      id: 'w', name: '車輪', type: 'wheel', attach: segment ? { kind: 'segment', segment } : { kind: 'harness' }, position: vec(0.3, 0, -0.6), rotationDeg: vec(), radius: 0.1,
    } satisfies WheelPart] });
    expect(buildCraft(wheel('armR')).masses.find((m) => m.partId === 'w')!.segment).toBe('armR');
    expect(buildCraft(wheel(null)).masses.find((m) => m.partId === 'w')!.segment).toBeNull();
  });
});

describe('車輪、伝達部、翼の影響', () => {
  const wheeled = (y: number) => edit(SAMPLE_GLIDER, (c) => {
    for (const x of [-0.3, 0.3]) c.parts.push({ id: `w${x}`, name: '車輪', type: 'wheel', attach: { kind: 'harness' }, position: vec(x, y, 0), rotationDeg: vec(), radius: 0.1 });
  });
  const start = (d: Design, m: LaunchMethod, options: SimOptions = {}) => {
    let drag = 0;
    const r = flight(d, m, { options, each: (s) => { if (s.phase === 'launch') drag = Math.max(drag, s.rollingResistance); } }).result!;
    return { drag, takeoff: r.takeoffSpeed };
  };
  test('台に接する車輪は、押し出しと自走で抵抗を減らし、離陸を速くする。カタパルトでは変わらない', () => {
    const low = wheeled(buildCraft(SAMPLE_GLIDER).deckY);
    const off: SimOptions = { effects: { wheelRolling: false } };
    for (const m of ['push', 'run'] as const) {
      const [on, without] = [start(low, m), start(low, m, off)];
      expect(on.drag, m).toBeLessThan(without.drag);
      expect(on.takeoff, m).toBeGreaterThan(without.takeoff);
    }
    expect(start(low, 'catapult')).toEqual(start(low, 'catapult', off));
    const high = wheeled(1);
    expect(start(high, 'push')).toEqual(start(high, 'push', off));
  });
  test('ギア比を上げると、プロペラは速く回り、ペダルは重く、体力は速く減る', () => {
    const pedal = (gearRatio: number) => {
      const d = edit(SAMPLE_PROP, (_, p) => { p<TransmissionPart>('drive').gearRatio = gearRatio; });
      const sim = createSimulation(d, 'push', { start: levelStart(8, 60) });
      let torque = 0;
      run(sim, 15, { hz: 1.5, each: (s) => { torque += s.legTorque; } });
      return { torque, ratio: sim.state.propRpm / sim.state.pedalRpm, stamina: sim.state.stamina };
    };
    const [low, high] = [pedal(1.3), pedal(2)];
    expect(high.ratio).toBeGreaterThan(low.ratio);
    expect(high.torque).toBeGreaterThan(low.torque);
    expect(high.stamina).toBeLessThan(low.stamina);
  });
  test('伝達方式は、重量と効率が互いに違う', () => {
    const of = (method: TransmissionPart['method']) => {
      const d = edit(SAMPLE_PROP, (_, p) => { p<TransmissionPart>('drive').method = method; });
      return [designSummary(d).mass, buildCraft(d).drive!.efficiency];
    };
    const all = [of('chain'), of('belt'), of('shaft')];
    for (const k of [0, 1]) expect(new Set(all.map((x) => x[k]!.toFixed(4))).size).toBe(3);
  });
});

describe('計器', () => {
  const dial = (kind: InstrumentKind, position = vec(0, 0.1, -1.4)): InstrumentPart =>
    ({ id: kind, name: kind, type: 'instrument', attach: { kind: 'harness' }, position, rotationDeg: vec(), kind });
  test('値は、高度、姿勢、対気速度、横滑りと一致する', () => {
    const v = instrumentValues({ position: vec(0, 7.26, 0), q: quatFromAxisAngle(vec(1, 0, 0), 10 * DEG), airVelocity: vec(1, 0, -9) });
    expect(v.pitch).toBeCloseTo(10, 6);
    expect(v.slip).toBeCloseTo(Math.atan(1 / 9) / DEG, 6);
    expect(instrumentText('altimeter', v)).toBe('7.3 m');
    expect(instrumentText('airspeed', v)).toBe('9.1 m/s');
    expect(instrumentText('attitude', v)).toBe('縦 +10° 傾き 0°');
    // 右へ滑ると、風は右から当たり、糸は左後ろへ流れる
    const s = yawStringDirection(vec(1, 0, -9));
    expect(s.x).toBeLessThan(0);
    expect(s.z).toBeGreaterThan(0);
  });
  test('対気速度計は、風の分だけ対地速度と違う', () => {
    const s = createSimulation(SAMPLE_GLIDER, 'push', { start: levelStart(9, 50), wind: vec(0, 0, 2) }).state;
    expect(instrumentValues(s).airspeed).toBeCloseTo(11, 6);
  });
  test('前の計器は読め、後ろ、横を向いた計器、失った計器は読めない', () => {
    const ids = (parts: InstrumentPart[], lost?: Set<string>) => readableInstruments({ ...SAMPLE_BODY, parts }, 667 / 375, lost).map((p) => p.id);
    expect(ids([dial('altimeter')])).toEqual(['altimeter']);
    expect(ids([dial('altimeter', vec(0, 0.1, 2))])).toEqual([]);
    expect(ids([{ ...dial('altimeter'), rotationDeg: vec(0, 90, 0) }])).toEqual([]);
    expect(ids([{ ...dial('yawString'), rotationDeg: vec(0, 90, 0) }])).toEqual(['yawString']);
    expect(ids([dial('altimeter')], new Set(['altimeter']))).toEqual([]);
  });
  test('サンプルのプロペラ機の計器は、縦でも横でも読める', () => {
    for (const aspect of [375 / 667, 667 / 375]) expect(readableInstruments(SAMPLE_PROP, aspect)).toHaveLength(2);
  });
  test('加えた計器は、どの姿勢でも縦横の両方で読める位置に付く', () => {
    for (const posture of ['prone', 'sit', 'legsDown'] as const) for (const aspect of [375 / 667, 667 / 375]) {
      expect(readableInstruments(grow(scratch(posture), 'instrument'), aspect), posture).toHaveLength(1);
    }
  });
  test('ヨーストリングの重量は、サンプル機の 0.1% 以下', () => {
    for (const d of [SAMPLE_GLIDER, SAMPLE_PROP]) {
      const mass = designSummary(d).mass;
      const added = designSummary({ ...d, parts: [...d.parts, dial('yawString')] }).mass - mass;
      expect(added).toBeGreaterThan(0);
      expect(added / mass).toBeLessThan(0.001);
    }
  });
});

describe('機体の保存', () => {
  const store = (initial: Record<string, string> = {}) => {
    const map = new Map(Object.entries(initial));
    return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  };
  const mine = (id: string) => copyDesign(SAMPLE_PROP, id, `機体 ${id}`);
  test('保存した機体は、同じ内容で読める', () => {
    const s = store();
    const items = [mine('a'), scratch('sit')];
    expect(new AppStorage(s).saveDesigns(items)).toBe(true);
    expect(new AppStorage(s).loadDesigns()).toEqual(items);
    expect(MAX_DESIGNS).toBe(50);
  });
  test('壊れた機体だけを除き、元の文字列を退避し、知らせる', () => {
    const raw = JSON.stringify({ schema: 1, items: [mine('a'), { id: 'x' }, mine('a'), mine('sample-glider'), mine('b')] });
    const s = store({ 'birdman.designs': raw });
    const first = new AppStorage(s);
    expect(first.loadDesigns().map((d) => d.id)).toEqual(['a', 'b']);
    expect(s.map.get('birdman.designs.broken')).toBe(raw);
    expect(first.notices).toHaveLength(1);
    const again = new AppStorage(s);
    expect(again.loadDesigns()).toHaveLength(2);
    expect(again.notices).toEqual([]);
  });
  test('保存できないときは、false を返して知らせる', () => {
    const s = new AppStorage({ getItem: () => null, setItem: () => { throw new Error('容量がない'); } });
    expect(s.saveDesigns([mine('a')])).toBe(false);
    expect(s.notices).toHaveLength(1);
  });
  test('写しは舵とワイヤーの参照を保ち、元の機体は変わらない', () => {
    const c = copyDesign(SAMPLE_GLIDER, 'c', '写し');
    expect(validateDesign(c).ok).toBe(true);
    expect((partOf(c, 'elevator') as ControlPart).hostId).toBe('htail');
    expect(SAMPLE_GLIDER.name).toBe('はじめの滑空機');
  });
});
