// 調整する数値を 1 か所に集める。計算には引数で渡し、このオブジェクト自体は変えない。
import { AIRFOILS, MATERIALS } from './design/catalog';
import type { Vec3 } from './math';

export type DeepPartial<T> = T extends (...a: never[]) => unknown
  ? T
  : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;

const xy = (x: number, z: number): { x: number; z: number } => ({ x, z });
const cda = (front: number, vertical: number, side: number): Vec3 => ({ x: side, y: vertical, z: front });

const VALUES = {
  env: { rho: 1.2, g: 9.8, maxWind: 3 },
  sim: { dt: 1 / 120, substepTarget: 0.5, maxSubsteps: 64 },
  rules: {
    /** 折り返しまでの距離と、目印から左右のどこまでを通過とみなすか m */
    turnDistance: 500,
    turnHalfWidth: 50,
    /** リタイアしたフライトの距離を自己記録に含めるか */
    recordRetired: false,
    maxFlightTime: 900,
  },
  aero: {
    /** 揚力傾斜 a = liftSlope·AR/(AR+2) */
    liftSlope: 5.9,
    oswald: 0.9,
    c90: 1.6,
    stallWidthDeg: 6,
    wingSections: 8,
    tailSections: 3,
    finSections: 4,
    frameCn: 0.6,
    wireCn: 1.1,
    axialCd: 0.2,
    groundMinHeight: 0.02,
    /** 縦の回転を弱めるモーメント係数の傾き（薄翼理論の π/8）。cm = −pitchDamping·c·q/V */
    pitchDamping: Math.PI / 8,
  },
  launch: {
    height: 10,
    runway: 10,
    mu: 0.1,
    muWheel: 0.02,
    /** 車輪の下端が、台の面からこの高さまでにあれば接しているとみなす */
    wheelReach: 0.1,
    run: { force: 450, maxSpeed: 9 },
    push: { force: 700, maxSpeed: 12 },
    catapult: { accel: 15, maxSpeed: 11 },
    /** 台の面の、基準点からの高さ */
    deckBelow: 0.95,
    transitionTime: 1.5,
  },
  pilot: {
    mass: { head: 4.8, torso: 30, arm: 3, leg: 9.6 },
    /** 箱の寸法（左右、厚み、長手方向） */
    box: {
      head: { w: 0.2, t: 0.2, l: 0.2 },
      torso: { w: 0.35, t: 0.25, l: 0.6 },
      arm: { w: 0.1, t: 0.1, l: 0.6 },
      leg: { w: 0.14, t: 0.14, l: 0.85 },
    },
    shiftMax: { prone: xy(0.12, 0.15), sit: xy(0.08, 0.08), legsDown: xy(0.15, 0.18) },
    shiftRate: 0.15,
    /** 上下の体重移動に伴う手足の抵抗面積 */
    limbCdA: 0.04,
    /** 左右では、曲がる側の腕と脚を横へいっぱいに開く。腕 0.6×0.1、脚 0.85×0.14 m²（box）に抵抗係数 1.1 を掛けた値 */
    limbCdASide: 0.2,
    /** 開いた手足の中心の、体の中心からの左右の距離 */
    limbReach: 0.5,
    /** 腕で機体や羽を支えていない体が、開いた手足の面を傾ける角度（度）。0 は面が真正面を向く。走る姿勢と飛行姿勢 */
    limbTiltDeg: { run: 55, flight: 20 },
    cda: {
      prone: { head: cda(0.03, 0.04, 0.04), torso: cda(0.05, 0.45, 0.25), arm: cda(0.015, 0.06, 0.05), leg: cda(0.02, 0.16, 0.14) },
      sit: { head: cda(0.03, 0.04, 0.04), torso: cda(0.1, 0.15, 0.2), arm: cda(0.02, 0.04, 0.05), leg: cda(0.02, 0.12, 0.12) },
      legsDown: { head: cda(0.03, 0.04, 0.04), torso: cda(0.05, 0.45, 0.25), arm: cda(0.015, 0.06, 0.05), leg: cda(0.1, 0.03, 0.14) },
      run: { head: cda(0.04, 0.03, 0.04), torso: cda(0.35, 0.06, 0.2), arm: cda(0.05, 0.02, 0.05), leg: cda(0.12, 0.02, 0.12) },
    },
  },
  control: { rateDeg: 40 },
  arm: { flapTime: 0.5, flapDeg: 50, collapseRateDeg: 90, collapseDeg: 80 },
  pedal: {
    maxHz: 2.5,
    firstInterval: 1,
    stopAfter: 1.2,
    /** これより長く休んだ後の 1 回目は、漕ぎ始めとみなす */
    restartAfter: 2.4,
    lag: 0.3,
    torqueGain: 100,
    maxTorque: 90,
    rhythmGain: 0.3,
  },
  prop: { inertia: 1 },
  transmission: {
    chain: { name: 'チェーン', efficiency: 0.95, mass: 0.5, massPerM: 0.35, limit: 200 },
    belt: { name: 'ベルト', efficiency: 0.9, mass: 0.3, massPerM: 0.15, limit: 75 },
    shaft: { name: 'シャフトとギア', efficiency: 0.93, mass: 1.2, massPerM: 0.6, limit: 120 },
  },
  stamina: {
    pedal: 0.55, pedalRefPower: 360, pedalExponent: 2.5, rhythm: 2,
    control: 0.25, shift: 0.8, armSupport: 2, flap: 0.8,
    recover: 0.4, recoverDelay: 1, recoverMax: 15,
  },
  limits: { neck: 470, spine: 4700, shoulder: 220, hip: 300 },
  loadLag: 0.1,
  /** 翼のしなり。maxRatio は、たわみの上限（片側の長さに対する比） */
  flex: { lag: 0.15, maxRatio: 0.35 },
  /** 補強ワイヤーを翼端に付けたときに増える剛性の割合 */
  braceGain: 0.8,
  /** 機体の破損（docs/design.md 11.2） */
  damage: {
    /** 前後方向の曲げは、上下より強い */
    chordwiseStrength: 1.5,
    /** 補強ワイヤーが受け持つ、翼根のモーメントの割合 */
    braceShare: 0.5,
    /** ワイヤーの引っ張り強さ Pa */
    wireStress: 1.2e9,
    /** 舵のワイヤーを引く腕の長さ m と、舵のモーメント係数の傾き */
    hornArm: 0.05, hingeSlope: 0.6,
    /** 折れた翼に残る翼幅の割合と、折れたフレームの根元に残るパーツの範囲 m */
    wingKeep: 0.4, frameKeep: 0.5,
    /** 伝達部が壊れやすくなる度合い。チェーンはリズムの乱れ、シャフトは長さ（1 m あたり） */
    chainRhythm: 1.5, shaftLength: 0.25,
  },
  /** 着水の衝撃（docs/design.md 11.4）。止まるまでの距離 m を足し合わせる */
  impact: {
    horizontal: 0.35, distance: 0.5, bodyAligned: 0.7, float: 0.6, floatVolume: 0.1, floatReach: 0.1,
    /** 怪我が「重い」になる、限界に対する割合 */
    heavy: 2,
  },
  parts: {
    pedalMass: 2, propMass: 0.18, wheelMass: 0.3, wheelMassPerR: 2, floatDensity: 30,
    controlMass: 0.1, controlDensity: 0.3, wireDensity: 7800,
    driveCdA: 0.01, instrumentCdA: 0.002, yawStringCdA: 0.0002,
    instrumentMass: { altimeter: 0.15, attitude: 0.25, airspeed: 0.15, yawString: 0.005 },
  },
  materials: MATERIALS,
  airfoils: AIRFOILS,
};

export type Tuning = typeof VALUES;

/** サンプル飛行の自動操縦（docs/design.md 16.7）。飛行の計算には使わない */
export const SAMPLE_PILOT = {
  /** 目標の指の位置を決め直す間隔と、指を動かす時間（秒） */
  period: 1.2, move: 0.15,
  /** 目標の指の位置を丸める単位 px */
  grid: 5,
  glide: { speed: 8.9, speedGain: 0.15, sink: 0.4, sinkGain: 0.3, limit: 0.3, flareHeight: 1.5, flare: 0.3 },
  prop: {
    cruise: 10, back: 8, heightGain: 0.1, climbGain: 0.5, limit: 0.4, slow: 7,
    offsetGain: 0.1, driftGain: 1.4, bankLimit: 5, turnBank: 6, headingGain: 0.3, straight: 20, rollGain: 0.25, rateGain: 2,
    /** 漕ぐ速さ（毎分）と、発進地点まで残り何 m で漕ぐのをやめるか */
    rpm: 90, turnRpm: 96, stopBefore: 260,
  },
  /** 体を反らし、発進台を離れて flapAfter 秒たってから腕を振る。すぐに振ると、落ちる速さが増えて距離が縮む */
  dive: { pitch: 1, flapAfter: 0.6, flapEvery: 0.6 },
};

/** 操縦の補助（docs/design.md 23 章）。飛行の計算には使わない */
export const ASSIST = {
  /** 左右いっぱいの操作で目標にする傾き（度） */
  maxBank: 10,
  /** 傾きのずれ 1 度と、傾く速さ 1 rad/秒に対する操作の量 */
  rollGain: 0.15, rateGain: 2,
  /** 離しているときに、これより小さい操作は 0 にする */
  dead: 0.05,
  /** 失速する迎角を超えてから、左右の補助がなくなるまでの幅（度） */
  stallFade: 4,
  /** 左右の補助が弱まり始める傾きと、なくなる傾き（度） */
  rollFrom: 45, rollTo: 60,
  /** 機首上げを、失速する迎角の margin 度手前で 0 にする。その手前の band 度で弱める。lead は迎角の先読み（秒） */
  margin: 3, band: 4, lead: 0.6,
  /** 効く向きを調べる試し飛行の時間（秒）と、補助を効かせる最小の応え（度） */
  rollTrial: 2, pitchTrial: 1, minRoll: 0.3, minPitch: 0.3,
};

const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    Object.values(o).forEach(deepFreeze);
  }
  return o;
};
export const TUNING: Tuning = deepFreeze(VALUES);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const merge = (base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const b = base[k];
    out[k] = isObject(b) && isObject(v) ? merge(b, v) : v;
  }
  return out;
};
/** 一部の値だけを差し替えた調整値を作る */
export const makeTuning = (patch?: DeepPartial<Tuning>): Tuning =>
  patch ? (merge(TUNING as unknown as Record<string, unknown>, patch as Record<string, unknown>) as unknown as Tuning) : TUNING;
