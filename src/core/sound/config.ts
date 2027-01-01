// 音の数値（docs/design.md 22 章）。時間は秒、周波数は Hz。大きさは、音量の設定に入る前の振幅。

export type Level = 'none' | 'small' | 'medium' | 'large';
export const LEVELS: readonly { id: Level; name: string }[] = [
  { id: 'none', name: 'なし' }, { id: 'small', name: '小' }, { id: 'medium', name: '中' }, { id: 'large', name: '大' },
];
export const isLevel = (v: unknown): v is Level => LEVELS.some((l) => l.id === v);

export type OneShot = 'count' | 'go' | 'pedal' | 'flap' | 'turn' | 'break' | 'splash' | 'best' | 'button';
/** menu は飛行とリプレイのほかの画面 */
export type SceneKind = 'menu' | 'flight';

/** 動く値。at は音の始めからの時間で、その時刻までに value へ指数で動かす */
type Move = readonly { at: number; value: number }[];
/** 1 つの音源。noise は雑音をフィルターに通す */
export type Layer =
  | { kind: 'sine' | 'triangle'; gain: number; freq: number; move?: Move }
  | { kind: 'noise'; gain: number; filter: BiquadType; q: number; freq: number; move?: Move; offset: number; length?: number };
type BiquadType = 'lowpass' | 'highpass' | 'bandpass';
/** 効果音の 1 つの音。attack 秒で最大にし、時定数 decay で減らし、length で必ず 0 にする */
export interface Note { at: number; attack: number; decay: number; length: number; layers: readonly Layer[] }
/** peak は最大値の目標。trim は、そのままの波形の最大値の逆数で、書き出して測った値（波形を変えたら測り直す） */
export interface ShotSpec { peak: number; trim: number; notes: readonly Note[] }

const bell = (freq: number): Layer[] => [{ kind: 'sine', gain: 1, freq }, { kind: 'triangle', gain: 0.3, freq }];
const chime = (at: number, freq: number, decay: number, length: number): Note => ({ at, attack: 0.005, decay, length, layers: bell(freq) });

const SHOTS: Record<OneShot, ShotSpec> = {
  count: { peak: 0.3, trim: 0.777, notes: [{ at: 0, attack: 0.004, decay: 0.05, length: 0.18, layers: bell(784) }] },
  go: {
    peak: 0.34, trim: 0.677,
    notes: [{ at: 0, attack: 0.004, decay: 0.16, length: 0.6, layers: [...bell(1046.5), { kind: 'sine', gain: 0.25, freq: 1568 }] }],
  },
  pedal: {
    peak: 0.24, trim: 0.848,
    notes: [{
      at: 0, attack: 0.002, decay: 0.025, length: 0.12, layers: [
        { kind: 'triangle', gain: 1, freq: 660, move: [{ at: 0.05, value: 330 }] },
        { kind: 'noise', gain: 0.25, filter: 'highpass', q: 0.7, freq: 2000, offset: 0.3, length: 0.012 },
      ],
    }],
  },
  flap: {
    peak: 0.22, trim: 2.81,
    notes: [{
      at: 0, attack: 0.12, decay: 0.07, length: 0.36,
      layers: [{ kind: 'noise', gain: 1, filter: 'bandpass', q: 0.9, freq: 300, move: [{ at: 0.17, value: 900 }, { at: 0.34, value: 300 }], offset: 0.6 }],
    }],
  },
  turn: { peak: 0.26, trim: 0.537, notes: [chime(0, 784, 0.16, 0.6), chime(0.12, 1174.7, 0.16, 0.6)] },
  break: {
    peak: 0.38, trim: 1.21,
    notes: [{
      at: 0, attack: 0.002, decay: 0.06, length: 0.35, layers: [
        { kind: 'noise', gain: 1, filter: 'bandpass', q: 0.7, freq: 1800, move: [{ at: 0.15, value: 400 }], offset: 1.1 },
        { kind: 'triangle', gain: 0.5, freq: 180, move: [{ at: 0.2, value: 70 }] },
      ],
    }],
  },
  splash: {
    peak: 0.42, trim: 0.846,
    notes: [{
      at: 0, attack: 0.01, decay: 0.22, length: 1.2, layers: [
        { kind: 'noise', gain: 1, filter: 'lowpass', q: 0.7, freq: 3000, move: [{ at: 0.9, value: 400 }], offset: 1.6 },
        { kind: 'sine', gain: 0.4, freq: 110, move: [{ at: 0.2, value: 50 }] },
      ],
    }],
  },
  best: {
    peak: 0.28, trim: 0.409,
    notes: [chime(0, 523.25, 0.2, 0.5), chime(0.11, 659.26, 0.2, 0.5), chime(0.22, 783.99, 0.2, 0.5), chime(0.33, 1046.5, 0.3, 0.9)],
  },
  button: {
    peak: 0.12, trim: 1.02,
    notes: [{ at: 0, attack: 0.002, decay: 0.012, length: 0.05, layers: [{ kind: 'sine', gain: 1, freq: 900, move: [{ at: 0.05, value: 700 }] }] }],
  },
};

export const SOUND = {
  /** 音量の段階の倍率。BGM と効果音で共通 */
  level: { none: 0, small: 0.32, medium: 0.56, large: 1 } satisfies Record<Level, number>,
  /** 値をなめらかに変える時定数。ambience は環境音、scene は BGM の場面の切り替え、cut は鳴っている音を切るとき */
  smooth: { level: 0.03, ambience: 0.06, scene: 0.25, musicStart: 0.1, cut: 0.01, hide: 0.006, show: 0.015 },
  /** 音を切ってから音源を止めるまで */
  stopAfter: { cut: 0.08, ambience: 0.4 },
  /** 隠れてから、音の処理全体を止めるまで */
  suspendAfter: 0.05,
  /** 鳴らせるようになるのを待つ音を、捨てるまで */
  waitLimit: 0.3,
  /** 予約の時刻が、音の処理に追い越されないようにする余裕 */
  lead: 0.01,
  /** 同時に鳴らす効果音の上限 */
  maxActive: 12,
  /** 最後にこの時間で 0 にする */
  fade: 0.02,
  limiter: { knee: 0.8, range: 0.18, input: 3, points: 6145 },
  /** 雑音の波形。再生の標本化周波数によらず同じ大きさになるように、作る周波数を決めておく */
  noise: { seconds: 4, rate: 44100, seed: 20270101 },
  shots: SHOTS,
  ambience: {
    wind: { peak: 0.16, trim: 1.34, q: 0.8, from: 2, range: 18, power: 1.2, baseHz: 250, perSpeed: 55, maxSpeed: 25, offset: 0 },
    water: { peak: 0.12, trim: 2.35, q: 0.7, hz: 500, fall: 8, swellHz: 0.23, swell: 0.25, offset: 1.3 },
    prop: { peak: 0.1, trim: 2.92, q: 1.2, hz: 420, fullRpm: 200, minRpm: 5, perRpm: 1 / 30, maxHz: 40, offset: 2.6 },
  },
  music: {
    /** 8 分音符の長さ（毎分 90 拍） */
    eighth: 1 / 3,
    /** 余韻の分として、1 周より長く作る秒数 */
    tail: 2,
    rates: [22050, 44100],
    peak: { base: 0.14, lead: 0.2 },
    scene: { menu: { base: 1, lead: 1 }, flight: { base: 0.8, lead: 0 } } satisfies Record<SceneKind, { base: number; lead: number }>,
  },
  /** 続けて起きた破損を 1 回にまとめる飛行時間 */
  breakGap: 0.12,
  /** 腕を振り下ろしたとみなす角度（度） */
  flapAngle: -3,
  splash: { maxHeight: 4, base: 0.55, range: 0.45, unknown: 0.7 },
  /** 1 回の描画で鳴らす出来事の範囲と、同じ音を 1 つにする間隔（どちらも実時間） */
  schedule: { window: 0.25, same: 0.08 },
  /** 自己記録の音を、着水の音と重ねないための遅れ */
  bestDelay: 0.9,
  /** 音量を変えたときに試しに鳴らす音の遅れ。新しい音量になってから鳴らす */
  previewDelay: 0.12,
} as const;

/** 音割れを防ぐ曲線。knee まではそのままで、その先はなめらかに抑え、0.98 を超えない */
export const softLimit = (x: number): number => {
  const { knee, range } = SOUND.limiter;
  const a = Math.abs(x);
  return a <= knee ? x : Math.sign(x) * (knee + range * Math.tanh((a - knee) / range));
};
/** WaveShaper に渡す表。入力は、手前で 1/3 倍する */
export const limiterCurve = (): Float32Array<ArrayBuffer> => {
  const { points, input } = SOUND.limiter;
  return Float32Array.from({ length: points }, (_, i) => softLimit(input * ((2 * i) / (points - 1) - 1)));
};
