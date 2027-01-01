// 音の波形を書き出して測る（docs/design.md 22.8）。?test=1 のときだけ読み込む。
import { type Level, type OneShot, SOUND } from '../core/sound/config';
import { type Air, ambienceValues } from '../core/sound/cues';
import { SCORE_LENGTH } from '../core/sound/score';
import { Mixer } from './engine';
import { MusicPlayer, renderMusic } from './music';
import { Ambience, Shot, noiseBuffer } from './voices';

export type RenderName = OneShot | 'bgm' | 'flightBgm' | 'wind' | 'water' | 'prop' | 'cruise' | 'worst' | 'cut';
export interface RenderOptions { bgm?: Level; sfx?: Level; air?: Air; wav?: boolean }
export interface RenderResult {
  seconds: number; peak: number; rms: number;
  /** 隣り合う標本の差の最大 */
  maxStep: number; first: number; last: number;
  /** BGM の終わりから始まりへ移る所の、隣り合う標本の差 */
  seam: number | null;
  /** 16 ビットの WAV を base64 にしたもの */
  wav?: string;
}
const RATE = 44100;
const LOOP = SCORE_LENGTH * SOUND.music.eighth;
/** ambience の 1 つだけを、大きさ 1 で鳴らす条件 */
const STILL: Air = { height: 1e9, airspeed: 0, propRpm: 0 };
const FULL = { wind: { ...STILL, airspeed: 20 }, water: { ...STILL, height: 0 }, prop: { ...STILL, propRpm: 200 } } as const;
const CRUISE: Air = { height: 8, airspeed: 9, propRpm: 180 };
const WORST: Air = { height: 0, airspeed: 25, propRpm: 300 };
const shotSeconds = (name: OneShot): number => Math.max(...SOUND.shots[name].notes.map((n) => n.at + n.length));

const wavOf = (data: Float32Array): string => {
  const view = new DataView(new ArrayBuffer(44 + data.length * 2));
  const text = (at: number, s: string): void => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + data.length * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, data.length * 2, true);
  data.forEach((v, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true));
  const bytes = new Uint8Array(view.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

let track: Promise<AudioBuffer> | null = null;
const isShot = (name: RenderName): name is OneShot => name in SOUND.shots;

export async function renderSound(name: RenderName, o: RenderOptions = {}): Promise<RenderResult> {
  const music = name === 'bgm' || name === 'flightBgm';
  const seconds = isShot(name) ? shotSeconds(name) : music ? LOOP + 1 : name === 'cut' ? shotSeconds('turn') : name === 'worst' ? 3 : 6;
  const ac = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE);
  const mixer = new Mixer(ac, o.bgm ?? 'large', o.sfx ?? 'large');
  const noise = noiseBuffer(ac);
  const shot = (n: OneShot): Shot => new Shot(ac, n === 'button' ? mixer.ui : mixer.shots, noise, n, 0);
  const ambience = (air: Air): void => { new Ambience(ac, mixer.sfx, noise, ambienceValues(air)); };
  const playMusic = async (kind: 'menu' | 'flight'): Promise<void> => {
    new MusicPlayer(ac, mixer.bgm, await (track ??= renderMusic(OfflineAudioContext)), kind);
  };
  if (isShot(name)) shot(name);
  else if (music) await playMusic(name === 'bgm' ? 'menu' : 'flight');
  else if (name === 'cut') {
    const playing = shot('turn');
    playing.stop(mixer.cut(0.2));
  } else if (name === 'cruise' || name === 'worst') {
    await playMusic('flight');
    ambience(o.air ?? (name === 'cruise' ? CRUISE : WORST));
    if (name === 'worst') for (const n of Object.keys(SOUND.shots) as OneShot[]) if (n !== 'best') shot(n);
  } else ambience(o.air ?? FULL[name]);

  const data = (await ac.startRendering()).getChannelData(0);
  let [peak, sum, maxStep] = [0, 0, 0];
  for (let i = 0; i < data.length; i++) {
    const v = data[i]!;
    peak = Math.max(peak, Math.abs(v));
    sum += v * v;
    if (i > 0) maxStep = Math.max(maxStep, Math.abs(v - data[i - 1]!));
  }
  let seam: number | null = null;
  if (music) {
    const at = Math.round(LOOP * RATE);
    // 標本化周波数の変換の分だけ、前後も見る
    seam = 0;
    for (let i = at - 4; i <= at + 4; i++) seam = Math.max(seam, Math.abs(data[i]! - data[i - 1]!));
  }
  return {
    seconds: data.length / RATE, peak, rms: Math.sqrt(sum / data.length), maxStep, first: Math.abs(data[0]!), last: Math.abs(data.at(-1)!), seam,
    ...(o.wav && { wav: wavOf(data) }),
  };
}
