// BGM の波形と再生（docs/design.md 22.4）。1 周分を先に書き出し、継ぎ目なく繰り返す。
import { SOUND, type SceneKind } from '../core/sound/config';
import { SCORE_LENGTH, type ScoreNote, midiHz, scoreNotes } from '../core/sound/score';

/** attack 秒で最大にし、時定数 decay（なければ保つ）で減らし、離した後 release 秒で 0 にする。partials は [波形, 倍率] */
interface Timbre { gain: number; attack: number; decay?: number; release: number; partials: readonly (readonly [OscillatorType, number])[] }
const TIMBRES: Record<ScoreNote['voice'], Timbre> = {
  chord: { gain: 0.12, attack: 0.25, release: 0.35, partials: [['triangle', 1]] },
  bass: { gain: 0.35, attack: 0.02, decay: 0.8, release: 0.06, partials: [['triangle', 1]] },
  melody: { gain: 0.5, attack: 0.015, decay: 0.45, release: 0.08, partials: [['sine', 1], ['triangle', 0.3]] },
  arpeggio: { gain: 0.14, attack: 0.005, decay: 0.18, release: 0.05, partials: [['triangle', 1]] },
};
const CHORD_CUT = 900;

/** 1 周の終わりより後の余韻を先頭に足し込み、最大値を peak にそろえた 1 周分を返す */
export const wrapLoop = (data: Float32Array, loop: number, peak: number): Float32Array<ArrayBuffer> => {
  const out = new Float32Array(data.subarray(0, loop));
  for (let i = loop; i < data.length; i++) out[i % loop]! += data[i]!;
  const max = out.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  const k = max > 0 ? peak / max : 0;
  return out.map((v) => v * k);
};

/** 声部ごとに、鳴り終わった音源を次の音に使い回す。音ごとに音源を作ると、書き出しに何倍も時間がかかる */
const playVoice = (ac: BaseAudioContext, out: AudioNode, voice: ScoreNote['voice']): void => {
  const t = TIMBRES[voice];
  const lanes: { free: number; envelope: AudioParam; fade: AudioParam; pitch: AudioParam[] }[] = [];
  const addLane = (): (typeof lanes)[number] => {
    const fade = ac.createGain();
    fade.connect(out);
    const envelope = ac.createGain();
    envelope.gain.value = 0;
    envelope.connect(fade);
    const pitch = t.partials.map(([type, gain]) => {
      const level = ac.createGain();
      level.gain.value = gain;
      level.connect(envelope);
      const source = ac.createOscillator();
      source.type = type;
      source.frequency.automationRate = 'k-rate';
      source.connect(level);
      source.start(0);
      return source.frequency;
    });
    const lane = { free: 0, envelope: envelope.gain, fade: fade.gain, pitch };
    lanes.push(lane);
    return lane;
  };
  for (const n of scoreNotes().filter((x) => x.voice === voice).sort((a, b) => a.start - b.start)) {
    const at = n.start * SOUND.music.eighth;
    const release = at + n.length * SOUND.music.eighth;
    const lane = lanes.find((l) => l.free <= at) ?? addLane();
    // 前の音が消えてから、次の音が始まるまでに高さを変える
    for (const p of lane.pitch) p.setValueAtTime(midiHz(n.midi), lane.free);
    lane.free = release + t.release;
    lane.envelope.setValueAtTime(0, at);
    lane.envelope.linearRampToValueAtTime(t.gain, at + t.attack);
    if (t.decay !== undefined) lane.envelope.setTargetAtTime(0, at + t.attack, t.decay);
    lane.fade.setValueAtTime(1, at);
    lane.fade.setValueAtTime(1, release);
    lane.fade.linearRampToValueAtTime(0, lane.free);
  }
};

const SECONDS = SCORE_LENGTH * SOUND.music.eighth;
/** 低い標本化周波数を作れないブラウザでは、次の値を使う */
const offline = (Offline: typeof OfflineAudioContext): OfflineAudioContext => {
  const { tail, rates } = SOUND.music;
  for (const rate of rates) {
    try { return new Offline(1, Math.round((SECONDS + tail) * rate), rate); } catch { /* 次を試す */ }
  }
  throw new Error('曲を書き出せません');
};
const renderStem = async (Offline: typeof OfflineAudioContext, stem: 'base' | 'lead'): Promise<Float32Array<ArrayBuffer>> => {
  const ac = offline(Offline);
  if (stem === 'base') {
    const chords = ac.createBiquadFilter();
    chords.type = 'lowpass';
    chords.frequency.value = CHORD_CUT;
    chords.connect(ac.destination);
    playVoice(ac, chords, 'chord');
    playVoice(ac, ac.destination, 'bass');
  } else {
    playVoice(ac, ac.destination, 'melody');
    playVoice(ac, ac.destination, 'arpeggio');
  }
  const done = await ac.startRendering();
  return wrapLoop(done.getChannelData(0), Math.round(SECONDS * done.sampleRate), SOUND.music.peak[stem]);
};

/** 1 周分を書き出す。左が base（和音と低音）、右が lead（旋律と分散和音）。早く終わるように、組ごとに並行して計算する */
export async function renderMusic(Offline: typeof OfflineAudioContext): Promise<AudioBuffer> {
  const stems = await Promise.all([renderStem(Offline, 'base'), renderStem(Offline, 'lead')]);
  const buffer = offline(Offline).createBuffer(2, stems[0].length, Math.round(stems[0].length / SECONDS));
  stems.forEach((data, c) => buffer.copyToChannel(data, c));
  return buffer;
}

/** 書き出した曲を繰り返し鳴らす。場面に合わせて、組ごとの音量だけを変える */
export class MusicPlayer {
  private readonly source: AudioBufferSourceNode;
  private readonly start: GainNode;
  private readonly stems: Record<'base' | 'lead', GainNode>;
  constructor(private readonly ac: BaseAudioContext, out: AudioNode, buffer: AudioBuffer, scene: SceneKind) {
    const now = ac.currentTime;
    this.start = ac.createGain();
    this.start.gain.value = 0;
    this.start.gain.setTargetAtTime(1, now, SOUND.smooth.musicStart);
    this.start.connect(out);
    const splitter = ac.createChannelSplitter(2);
    const stem = (name: 'base' | 'lead', channel: number): GainNode => {
      const node = ac.createGain();
      node.gain.value = SOUND.music.scene[scene][name];
      splitter.connect(node, channel);
      node.connect(this.start);
      return node;
    };
    this.stems = { base: stem('base', 0), lead: stem('lead', 1) };
    this.source = ac.createBufferSource();
    this.source.buffer = buffer;
    this.source.loop = true;
    this.source.connect(splitter);
    this.source.start(now);
  }
  scene(kind: SceneKind): void {
    for (const name of ['base', 'lead'] as const) {
      this.stems[name].gain.setTargetAtTime(SOUND.music.scene[kind][name], this.ac.currentTime, SOUND.smooth.scene);
    }
  }
  stop(): void {
    const now = this.ac.currentTime;
    this.start.gain.setTargetAtTime(0, now, SOUND.smooth.level);
    this.source.onended = () => { this.source.disconnect(); this.start.disconnect(); };
    this.source.stop(now + SOUND.stopAfter.ambience);
  }
}
