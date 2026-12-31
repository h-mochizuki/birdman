// 機体データの型。単位は m、kg、度。座標は docs/design.md 3 章を参照。
import type { Vec3 } from '../math';

export type { Vec3 } from '../math';
export type Segment = 'head' | 'torso' | 'armL' | 'armR' | 'legL' | 'legR';
export type Posture = 'prone' | 'sit' | 'legsDown';
export type LaunchMethod = 'run' | 'push' | 'catapult';
export type AirfoilId = 'symmetric' | 'cambered' | 'highLift' | 'reflex' | 'flat';
export type MaterialId = 'foam' | 'balsa' | 'carbon' | 'wood' | 'aluminum';
export type TransmissionMethod = 'chain' | 'belt' | 'shaft';
export type InstrumentKind = 'altimeter' | 'attitude' | 'yawString' | 'airspeed';
export type Side = 'both' | 'left' | 'right';

export type Attach =
  | { kind: 'harness' }
  | { kind: 'segment'; segment: Segment }
  | { kind: 'part'; partId: string };

export interface PartBase {
  id: string;
  name: string;
  attach: Attach;
  /** 機体座標。人体の部位に付けても、飛行姿勢での位置を書く */
  position: Vec3;
  /** X、Y、Z の順に適用する */
  rotationDeg: Vec3;
}
export interface WingPart extends PartBase {
  type: 'wing' | 'hTail' | 'vTail';
  /** vTail は無視し、上へ 1 枚 */
  side: Side;
  /** both は左右の合計、片側と vTail は 1 枚の長さ */
  span: number;
  chord: number;
  /** 翼端 / 翼根 */
  taper: number;
  airfoil: AirfoilId;
  dihedralDeg: number;
  material: MaterialId;
  /** 桁の太さ 0.5〜2 */
  spar: number;
}
export interface ControlPart extends PartBase {
  type: 'control';
  hostId: string;
  side: Side;
  /** 翼幅の範囲 0〜1（翼根から翼端） */
  from: number;
  to: number;
  /** 0.1〜1。1 は全可動 */
  chordRatio: number;
  maxDeg: number;
}
export interface FramePart extends PartBase {
  type: 'frame';
  end: Vec3;
  diameter: number;
  material: MaterialId;
}
export interface WirePart extends PartBase {
  type: 'wire';
  end: Vec3;
  diameter: number;
  targetId: string;
  use: 'control' | 'brace' | 'sight';
  pitchGain: number;
  turnGain: number;
}
export interface PedalPart extends PartBase { type: 'pedal' }
export interface TransmissionPart extends PartBase {
  type: 'transmission';
  method: TransmissionMethod;
  pedalId: string | null;
  propId: string | null;
  /** プロペラの回転数 / ペダルの回転数 */
  gearRatio: number;
}
export interface PropellerPart extends PartBase {
  type: 'propeller';
  diameter: number;
  powerCoef: number;
  efficiency: number;
}
export interface WheelPart extends PartBase { type: 'wheel'; radius: number }
export interface FloatPart extends PartBase { type: 'float'; length: number; diameter: number }
export interface InstrumentPart extends PartBase { type: 'instrument'; kind: InstrumentKind }

export type Part =
  | WingPart | ControlPart | FramePart | WirePart | PedalPart | TransmissionPart
  | PropellerPart | WheelPart | FloatPart | InstrumentPart;

export interface Design {
  schema: 1;
  id: string;
  name: string;
  /** mobility は 0（固定）〜1 */
  pilot: { posture: Posture; mobility: number };
  launchPitchDeg: number;
  parts: Part[];
}
