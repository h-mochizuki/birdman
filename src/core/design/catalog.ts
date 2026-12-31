// 材質と翼型の諸元、パーツの寸法の範囲（docs/design.md 5.1、7.2、12 章）
import type { AirfoilId, MaterialId } from './types';

export interface Material {
  name: string;
  /** 翼の面積あたりの重量 kg/m² */
  wingDensity: number;
  /** 翼根の曲げの限界 N·m（桁 1、翼弦 1 m） */
  wingStrength: number;
  /** 翼の曲げ剛性の係数 N·m */
  wingStiffness: number;
  /** フレームの長さあたりの重量 kg/m（径 0.08 m） */
  frameDensity: number;
  /** フレームの曲げの限界 N·m（径 0.08 m） */
  frameStrength: number;
}
export const MATERIALS: Record<MaterialId, Material> = {
  foam: { name: '発泡材', wingDensity: 0.45, wingStrength: 1500, wingStiffness: 6000, frameDensity: 0.15, frameStrength: 300 },
  balsa: { name: 'バルサ', wingDensity: 0.55, wingStrength: 3000, wingStiffness: 10000, frameDensity: 0.25, frameStrength: 600 },
  carbon: { name: 'カーボン', wingDensity: 0.7, wingStrength: 6000, wingStiffness: 20000, frameDensity: 0.35, frameStrength: 1800 },
  wood: { name: '木材', wingDensity: 0.95, wingStrength: 7500, wingStiffness: 26000, frameDensity: 0.6, frameStrength: 2200 },
  aluminum: { name: 'アルミ', wingDensity: 1.3, wingStrength: 9500, wingStiffness: 32000, frameDensity: 0.9, frameStrength: 2800 },
};

export interface Airfoil {
  name: string;
  alpha0Deg: number;
  stallMaxDeg: number;
  stallMinDeg: number;
  cd0: number;
  cm0: number;
  /** 形状抵抗が最小になる迎角（rad、無揚力角から）。左右対称な断面は 0 にしないと、垂直尾翼の左右で抵抗が変わる */
  minDragAlpha: number;
}
export const AIRFOILS: Record<AirfoilId, Airfoil> = {
  symmetric: { name: '対称', alpha0Deg: 0, stallMaxDeg: 12, stallMinDeg: -12, cd0: 0.01, cm0: 0, minDragAlpha: 0 },
  cambered: { name: '標準', alpha0Deg: -3.5, stallMaxDeg: 13, stallMinDeg: -12, cd0: 0.012, cm0: -0.07, minDragAlpha: 0.07 },
  highLift: { name: '高揚力', alpha0Deg: -5.5, stallMaxDeg: 11, stallMinDeg: -11, cd0: 0.011, cm0: -0.12, minDragAlpha: 0.07 },
  reflex: { name: '反転', alpha0Deg: -1, stallMaxDeg: 12, stallMinDeg: -12, cd0: 0.013, cm0: 0.01, minDragAlpha: 0.07 },
  flat: { name: '平板', alpha0Deg: 0, stallMaxDeg: 8, stallMinDeg: -8, cd0: 0.02, cm0: 0, minDragAlpha: 0 },
};

export const LIMITS = {
  maxParts: 40,
  position: [-20, 20],
  rotationDeg: [-360, 360],
  span: [0.2, 40],
  chord: [0.1, 4],
  taper: [0.2, 1],
  dihedralDeg: [-45, 45],
  spar: [0.5, 2],
  fraction: [0, 1],
  chordRatio: [0.1, 1],
  maxDeg: [0, 45],
  frameDiameter: [0.02, 0.3],
  wireDiameter: [0.0003, 0.005],
  gain: [-1, 1],
  gearRatio: [0.5, 4],
  propDiameter: [0.3, 4],
  powerCoef: [0.04, 0.2],
  efficiency: [0.5, 0.92],
  wheelRadius: [0.03, 0.5],
  floatLength: [0.1, 6],
  floatDiameter: [0.05, 1],
  mobility: [0, 1],
  launchPitchDeg: [-20, 20],
} as const;
