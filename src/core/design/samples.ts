// サンプル機（docs/design.md 13 章）
import type { Vec3 } from '../math';
import type { ControlPart, Design, FramePart, Part, WingPart, WirePart } from './types';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const HARNESS = { kind: 'harness' } as const;
const NO_ROTATION = v(0, 0, 0);
const on = (partId: string): { kind: 'part'; partId: string } => ({ kind: 'part', partId });

const wing = (p: Partial<WingPart> & Pick<WingPart, 'id' | 'name' | 'type' | 'position' | 'span' | 'chord' | 'airfoil'>): WingPart => ({
  attach: HARNESS, rotationDeg: NO_ROTATION, side: 'both', taper: 1, dihedralDeg: 0, material: 'carbon', spar: 1, ...p,
});
const frame = (id: string, name: string, position: Vec3, end: Vec3, diameter: number): FramePart => ({
  id, name, type: 'frame', attach: HARNESS, position, end, rotationDeg: NO_ROTATION, diameter, material: 'carbon',
});
const wire = (id: string, name: string, position: Vec3, end: Vec3, targetId: string, use: WirePart['use'], pitchGain = 0, turnGain = 0): WirePart => ({
  id, name, type: 'wire', attach: HARNESS, position, end, rotationDeg: NO_ROTATION, diameter: 0.001, targetId, use, pitchGain, turnGain,
});
const control = (id: string, name: string, hostId: string, position: Vec3, chordRatio: number, maxDeg: number): ControlPart => ({
  id, name, type: 'control', attach: on(hostId), hostId, position, rotationDeg: NO_ROTATION, side: 'both', from: 0, to: 1, chordRatio, maxDeg,
});

export const SAMPLE_GLIDER: Design = {
  schema: 1, id: 'sample-glider', name: 'はじめの滑空機',
  pilot: { posture: 'prone', mobility: 1 }, launchPitchDeg: 0,
  parts: [
    wing({ id: 'wing', name: '主翼', type: 'wing', position: v(0, 0.55, 0.04), span: 18, chord: 1.1, airfoil: 'cambered', dihedralDeg: 5, rotationDeg: v(5, 0, 0) }),
    frame('boom', '主フレーム', v(0, 0.45, -1), v(0, 0.45, 5), 0.1),
    frame('nose', '前フレーム', v(0, -0.25, -0.6), v(0, -0.15, -2.2), 0.05),
    wing({ id: 'htail', name: '水平尾翼', type: 'hTail', attach: on('boom'), position: v(0, 0.45, 5), span: 2.8, chord: 0.65, airfoil: 'symmetric', rotationDeg: v(2.4, 0, 0) }),
    wing({ id: 'vtail', name: '垂直尾翼', type: 'vTail', attach: on('boom'), position: v(0, 0.45, 5), span: 1.6, chord: 0.75, airfoil: 'symmetric' }),
    control('elevator', 'エレベーター', 'htail', v(0, 0.45, 5.3), 0.4, 10),
    control('rudder', 'ラダー', 'vtail', v(0, 1.25, 5.3), 0.5, 15),
    wire('wire-elevator', 'エレベーターのワイヤー', v(0, 0, -0.3), v(0, 0.45, 5.3), 'elevator', 'control', -1, 0),
    wire('wire-rudder', 'ラダーのワイヤー', v(0, 0, -0.3), v(0, 0.55, 5.3), 'rudder', 'control', 0, -1),
    { ...wire('brace-right', '右の補強ワイヤー', v(0, -0.15, -2.2), v(4, 0.9, 0.04), 'wing', 'brace'), attach: on('nose') },
    { ...wire('brace-left', '左の補強ワイヤー', v(0, -0.15, -2.2), v(-4, 0.9, 0.04), 'wing', 'brace'), attach: on('nose') },
  ],
};

export const SAMPLE_PROP: Design = {
  schema: 1, id: 'sample-prop', name: 'はじめのプロペラ機',
  pilot: { posture: 'sit', mobility: 1 }, launchPitchDeg: 0,
  parts: [
    wing({ id: 'wing', name: '主翼', type: 'wing', position: v(0, 1.05, -0.03), span: 24, chord: 1, airfoil: 'highLift', dihedralDeg: 6, rotationDeg: v(5, 0, 0) }),
    // 操縦者の目の前を通る部分は、視界を隠さないように細くする
    frame('nose', '前フレーム', v(0, 0.95, -2.2), v(0, 0.95, 0), 0.03),
    frame('boom', '主フレーム', v(0, 0.95, 0), v(0, 0.95, 5.4), 0.1),
    frame('post', '支柱', v(0, 0.95, 0.1), v(0, -0.2, -0.1), 0.04),
    frame('seat', '座席の下のフレーム', v(0, -0.25, -0.9), v(0, -0.25, 0.3), 0.06),
    wing({ id: 'htail', name: '水平尾翼', type: 'hTail', attach: on('boom'), position: v(0, 0.95, 5.4), span: 3.2, chord: 0.7, airfoil: 'symmetric', rotationDeg: v(3.2, 0, 0) }),
    wing({ id: 'vtail', name: '垂直尾翼', type: 'vTail', attach: on('boom'), position: v(0, 0.95, 5.4), span: 1.9, chord: 0.8, airfoil: 'symmetric' }),
    control('elevator', 'エレベーター', 'htail', v(0, 0.95, 5.7), 0.4, 10),
    control('rudder', 'ラダー', 'vtail', v(0, 1.9, 5.7), 0.5, 15),
    wire('wire-elevator', 'エレベーターのワイヤー', v(0, 0, -0.3), v(0, 0.95, 5.7), 'elevator', 'control', -1, 0),
    wire('wire-rudder', 'ラダーのワイヤー', v(0, 0, -0.3), v(0, 1.05, 5.7), 'rudder', 'control', 0, -1),
    // 径 1 mm では、カタパルトの発進だけで切れる
    { ...wire('brace-right', '右の補強ワイヤー', v(0, 0.95, -1.9), v(5, 1.57, -0.03), 'wing', 'brace'), attach: on('nose'), diameter: 0.0015 },
    { ...wire('brace-left', '左の補強ワイヤー', v(0, 0.95, -1.9), v(-5, 1.57, -0.03), 'wing', 'brace'), attach: on('nose'), diameter: 0.0015 },
    { id: 'pedal', name: 'ペダル', type: 'pedal', attach: HARNESS, position: v(0, -0.05, -0.85), rotationDeg: NO_ROTATION },
    { id: 'drive', name: '伝達部', type: 'transmission', attach: HARNESS, position: v(0, 0.45, -1.5), rotationDeg: NO_ROTATION, method: 'chain', pedalId: 'pedal', propId: 'prop', gearRatio: 1.68 },
    { id: 'prop', name: 'プロペラ', type: 'propeller', attach: on('nose'), position: v(0, 0.95, -2.2), rotationDeg: NO_ROTATION, diameter: 2.8, powerCoef: 0.12, efficiency: 0.88 },
    { id: 'altimeter', name: '高度計', type: 'instrument', attach: HARNESS, position: v(-0.2, 0.5, -0.9), rotationDeg: NO_ROTATION, kind: 'altimeter' },
    { id: 'airspeed', name: '対気速度計', type: 'instrument', attach: HARNESS, position: v(0.2, 0.5, -0.9), rotationDeg: NO_ROTATION, kind: 'airspeed' },
  ],
};

const feather = (side: 'left' | 'right'): Part => wing({
  id: `feather-${side}`, name: side === 'left' ? '左の羽' : '右の羽', type: 'wing', side,
  attach: { kind: 'segment', segment: side === 'left' ? 'armL' : 'armR' },
  position: v(side === 'left' ? -0.35 : 0.35, 0, -0.12), span: 1.8, chord: 0.6, airfoil: 'cambered', material: 'foam', rotationDeg: v(5, 0, 0),
});
export const SAMPLE_ARM: Design = {
  schema: 1, id: 'sample-arm', name: 'バードマン',
  pilot: { posture: 'prone', mobility: 1 }, launchPitchDeg: 0,
  parts: [
    feather('right'), feather('left'),
    wing({ id: 'tail', name: '尾羽', type: 'hTail', attach: { kind: 'segment', segment: 'legL' }, position: v(0, 0, 1), span: 1, chord: 0.4, airfoil: 'symmetric', material: 'foam' }),
  ],
};
export const SAMPLE_BODY: Design = {
  schema: 1, id: 'sample-body', name: 'なにも付けない',
  pilot: { posture: 'prone', mobility: 1 }, launchPitchDeg: 0, parts: [],
};
export const SAMPLES: readonly Design[] = [SAMPLE_GLIDER, SAMPLE_PROP, SAMPLE_ARM, SAMPLE_BODY];
