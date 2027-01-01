// 音の開始と停止、音量、音の経路（docs/design.md 22.1、22.2）。
// 鳴らせない環境でも、ゲームには例外を伝えない。
import { type Level, type OneShot, SOUND, type SceneKind, limiterCurve } from '../core/sound/config';
import { type Air, type AmbienceValues, ambienceValues } from '../core/sound/cues';
import { MusicPlayer, renderMusic } from './music';
import { Ambience, Shot, noiseBuffer } from './voices';

/** delay は鳴らすまでの秒数、strength は大きさの倍率、time は飛行時間（記録に使う） */
export interface PlayOptions { delay?: number; strength?: number; time?: number }
export interface Sound {
  /** 操作のイベントから呼ぶ。最初の 1 回で鳴らせるようにし、後は止められた音を戻す */
  unlock(): void;
  /** 曲を先に作る。BGM が「なし」なら、選ばれるまで作らない */
  prepare(): void;
  setLevels(bgm: Level, sfx: Level): void;
  /** 画面が変わるたびに呼ぶ。keepTail なら、鳴っている効果音を鳴り終わらせる */
  scene(kind: SceneKind, keepTail?: boolean): void;
  play(name: OneShot, o?: PlayOptions): void;
  /** 飛行とリプレイの描画ごとに呼ぶ。null で消す */
  ambience(air: Air | null): void;
  /** 鳴っている飛行の音を止める */
  cut(): void;
  /** atOnce は、ページを離れるとき。音の処理をすぐに止める */
  setHidden(hidden: boolean, atOnce?: boolean): void;
}
export interface SoundLog { name: OneShot; at: number; time: number | null }
export interface SoundStatus {
  /** waiting は最初の操作の前、paused は隠れている間、off は鳴らせない環境 */
  state: 'off' | 'waiting' | 'running' | 'paused';
  scene: SceneKind; bgm: boolean; levels: { bgm: Level; sfx: Level };
  ambience: AmbienceValues | null;
  /** 鳴っている効果音の数 */
  active: number;
  /** 鳴らした効果音。at は performance.now() の時刻 */
  log: SoundLog[];
}

/** 音の経路。書き出しでも同じものを使う */
export class Mixer {
  readonly master: GainNode;
  readonly bgm: GainNode;
  readonly sfx: GainNode;
  /** ボタンの音。画面が変わっても切らない */
  readonly ui: GainNode;
  /** 飛行と結果の音。cut のたびに作り直す */
  shots: GainNode;
  constructor(private readonly ac: BaseAudioContext, bgm: Level, sfx: Level) {
    const shaper = ac.createWaveShaper();
    shaper.curve = limiterCurve();
    shaper.oversample = 'none';
    shaper.connect(ac.destination);
    const scale = this.gain(shaper, 1 / SOUND.limiter.input);
    this.master = this.gain(scale, 1);
    this.bgm = this.gain(this.master, SOUND.level[bgm]);
    this.sfx = this.gain(this.master, SOUND.level[sfx]);
    this.ui = this.gain(this.sfx, 1);
    this.shots = this.gain(this.sfx, 1);
  }
  private gain(to: AudioNode, value: number): GainNode {
    const node = this.ac.createGain();
    node.gain.value = value;
    node.connect(to);
    return node;
  }
  setLevels(bgm: Level, sfx: Level): void {
    const now = this.ac.currentTime;
    this.bgm.gain.setTargetAtTime(SOUND.level[bgm], now, SOUND.smooth.level);
    this.sfx.gain.setTargetAtTime(SOUND.level[sfx], now, SOUND.smooth.level);
  }
  /** 飛行と結果の音を消し、次の音のための群に替える。音源を止めてよい時刻を返す */
  cut(at = this.ac.currentTime): number {
    this.shots.gain.setTargetAtTime(0, at, SOUND.smooth.cut);
    this.shots = this.gain(this.sfx, 1);
    return at + SOUND.stopAfter.cut;
  }
}

/** ブラウザの機能。単体テストでは偽物を渡す */
export interface SoundEnv {
  createContext: () => AudioContext;
  Offline: typeof OfflineAudioContext | undefined;
  /** 操作の直後か。分からなければ真 */
  activated: () => boolean;
  now: () => number;
  later: (run: () => void, ms: number) => void;
}
export const browserEnv = (): SoundEnv => ({
  createContext: () => new AudioContext(),
  Offline: typeof OfflineAudioContext === 'undefined' ? undefined : OfflineAudioContext,
  activated: () => (navigator.userActivation as UserActivation | undefined)?.isActive ?? true,
  now: () => performance.now(),
  later: (run, ms) => { window.setTimeout(run, ms); },
});
interface Live { ac: AudioContext; mixer: Mixer; noise: AudioBuffer }
const LOG_MAX = 1000;
const isUi = (name: OneShot): boolean => name === 'button';

export class SoundEngine implements Sound {
  private off = false;
  private live: Live | null = null;
  private hidden = false;
  private levels: { bgm: Level; sfx: Level } = { bgm: 'small', sfx: 'medium' };
  private kind: SceneKind = 'menu';
  private air: Air | null = null;
  private ambient: Ambience | null = null;
  private music: MusicPlayer | null = null;
  private track: AudioBuffer | null = null;
  /** 曲を作り始めたか。失敗したら BGM だけをあきらめる */
  private making = false;
  private readonly shots = new Map<Shot, OneShot>();
  /** 鳴らせるようになるのを待つ効果音。at は鳴らす時刻 */
  private waiting: { name: OneShot; o: PlayOptions; at: number }[] = [];
  private log: SoundLog[] = [];

  constructor(private readonly env: SoundEnv) {}

  /** 音の失敗でゲームを止めない。一度失敗したら、以後は何もしない */
  private guard(run: () => void): void {
    if (this.off) return;
    try { run(); } catch { this.giveUp(); }
  }
  private giveUp(): void {
    this.off = true;
    const ac = this.live?.ac;
    this.live = null;
    this.music = null;
    this.ambient = null;
    this.shots.clear();
    this.waiting = [];
    try { ac?.close().catch(() => {}); } catch { /* 閉じられなくても続ける */ }
  }
  private get ready(): Live | null { return !this.hidden && this.live?.ac.state === 'running' ? this.live : null; }

  unlock(): void {
    if (this.off || this.hidden || this.ready || !this.env.activated()) return;
    this.guard(() => {
      if (!this.live) {
        const ac = this.env.createContext();
        this.live = { ac, mixer: new Mixer(ac, this.levels.bgm, this.levels.sfx), noise: noiseBuffer(ac) };
        ac.onstatechange = () => this.sync();
        this.prepare();
      }
      this.resume();
      this.sync();
    });
  }
  private resume(): void {
    const ac = this.live?.ac;
    if (ac && ac.state !== 'running') ac.resume().then(() => this.sync(), () => { /* 次の操作でもう一度試す */ });
  }
  /** 鳴らせるようになった時と、曲ができた時に、いまの画面に合う音を始める */
  private sync(): void {
    this.guard(() => {
      const live = this.ready;
      if (!live) return;
      if (!this.music && this.track && this.levels.bgm !== 'none') this.music = new MusicPlayer(live.ac, live.mixer.bgm, this.track, this.kind);
      this.applyAir();
      const waiting = this.waiting;
      this.waiting = [];
      const now = this.env.now();
      for (const { name, o, at } of waiting) {
        if (now - at <= SOUND.waitLimit * 1000) this.play(name, { ...o, delay: Math.max(0, at - now) / 1000 });
      }
    });
  }
  prepare(): void {
    const { Offline } = this.env;
    if (this.off || this.making || this.levels.bgm === 'none' || !Offline) return;
    this.making = true;
    renderMusic(Offline).then((track) => { this.track = track; this.sync(); }, () => { /* 効果音だけを鳴らす */ });
  }

  setLevels(bgm: Level, sfx: Level): void {
    this.guard(() => {
      this.levels = { bgm, sfx };
      if (!this.live) return;
      this.live.mixer.setLevels(bgm, sfx);
      if (bgm === 'none') {
        this.music?.stop();
        this.music = null;
      } else this.prepare();
      if (sfx === 'none') this.cut();
      this.sync();
      this.applyAir();
    });
  }
  scene(kind: SceneKind, keepTail = false): void {
    this.guard(() => {
      this.ambience(null);
      if (!keepTail) this.cut();
      if (kind === this.kind) return;
      this.kind = kind;
      this.music?.scene(kind);
    });
  }

  play(name: OneShot, o: PlayOptions = {}): void {
    this.guard(() => {
      if (!this.live || this.hidden || this.levels.sfx === 'none') return;
      const { delay = 0, strength = 1, time = null } = o;
      const now = this.env.now();
      const live = this.ready;
      if (!live) {
        this.waiting = [...this.waiting.filter((w) => now - w.at <= SOUND.waitLimit * 1000), { name, o, at: now + delay * 1000 }];
        return;
      }
      if (this.shots.size >= SOUND.maxActive) return;
      const { ac, mixer, noise } = live;
      const shot: Shot = new Shot(ac, isUi(name) ? mixer.ui : mixer.shots, noise, name, ac.currentTime + SOUND.lead + delay, strength,
        () => { this.shots.delete(shot); });
      this.shots.set(shot, name);
      this.log.push({ name, at: now + delay * 1000, time });
      if (this.log.length > LOG_MAX) this.log.shift();
    });
  }
  cut(): void {
    this.guard(() => {
      this.waiting = this.waiting.filter((w) => isUi(w.name));
      const now = this.env.now();
      // 予約だけで、まだ鳴っていない音は、鳴らなかったことになる
      this.log = this.log.filter((e) => isUi(e.name) || e.at <= now);
      const playing = [...this.shots].filter(([, name]) => !isUi(name));
      if (!this.live || playing.length === 0) return;
      const end = this.live.mixer.cut();
      for (const [shot] of playing) shot.stop(end);
    });
  }

  ambience(air: Air | null): void {
    this.air = air;
    this.guard(() => this.applyAir());
  }
  private applyAir(): void {
    const live = this.ready;
    if (!this.air || this.hidden || this.levels.sfx === 'none') {
      this.ambient?.stop();
      this.ambient = null;
    } else if (live) {
      const values = ambienceValues(this.air);
      if (this.ambient) this.ambient.set(values);
      else this.ambient = new Ambience(live.ac, live.mixer.sfx, live.noise, values);
    }
  }

  setHidden(hidden: boolean, atOnce = false): void {
    this.guard(() => {
      const changed = this.hidden !== hidden;
      this.hidden = hidden;
      const live = this.live;
      if (changed) this.waiting = [];
      if (!live) return;
      const gain = live.mixer.master.gain;
      const suspend = (): void => { live.ac.suspend().catch(() => { /* 音量は 0 になっている */ }); };
      if (hidden) {
        if (changed) {
          gain.setTargetAtTime(0, live.ac.currentTime, SOUND.smooth.hide);
          this.applyAir();
          this.cut();
        }
        if (atOnce) suspend();
        else if (changed) this.env.later(() => { if (this.hidden && !this.off) this.guard(suspend); }, SOUND.suspendAfter * 1000);
      } else if (changed) {
        gain.setTargetAtTime(1, live.ac.currentTime, SOUND.smooth.show);
        this.resume();
        this.sync();
      }
    });
  }

  status(): SoundStatus {
    return {
      state: this.off ? 'off' : !this.live ? 'waiting' : this.hidden ? 'paused' : this.ready ? 'running' : 'waiting',
      scene: this.kind, bgm: this.ready !== null && this.music !== null, levels: { ...this.levels },
      ambience: this.ready && this.ambient ? this.ambient.values : null,
      active: this.shots.size, log: this.log.map((e) => ({ ...e })),
    };
  }
}
