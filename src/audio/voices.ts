// 効果音と環境音の波形（docs/design.md 22.3）。再生と、テスト用の書き出しが同じものを使う。
import { type Layer, type Note, type OneShot, SOUND } from '../core/sound/config';
import type { AmbienceValues } from '../core/sound/cues';

/** −1〜1 の一様な乱数の波形。毎回同じになる */
export const noiseBuffer = (ac: BaseAudioContext): AudioBuffer => {
  const { seconds, rate, seed } = SOUND.noise;
  const buffer = ac.createBuffer(1, seconds * rate, rate);
  const data = buffer.getChannelData(0);
  let x = seed;
  for (let i = 0; i < data.length; i++) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5; // xorshift32
    data[i] = x / 2 ** 31;
  }
  return buffer;
};
const gainOf = (ac: BaseAudioContext, value: number, to: AudioNode): GainNode => {
  const node = ac.createGain();
  node.gain.value = value;
  node.connect(to);
  return node;
};
const move = (param: AudioParam, from: number, steps: Layer['move'], at: number): void => {
  param.setValueAtTime(from, at);
  for (const s of steps ?? []) param.exponentialRampToValueAtTime(s.value, at + s.at);
};

/** 1 つの効果音。stop で鳴り終わる前に止め、ended は鳴り終わった時に 1 回呼ばれる */
export class Shot {
  private readonly sources: AudioScheduledSourceNode[] = [];
  constructor(ac: BaseAudioContext, out: AudioNode, noise: AudioBuffer, name: OneShot, at: number, strength = 1, ended: () => void = () => {}) {
    const spec = SOUND.shots[name];
    const mix = gainOf(ac, spec.peak * spec.trim * strength, out);
    for (const note of spec.notes) this.note(ac, mix, noise, note, at + note.at);
    let rest = this.sources.length;
    for (const s of this.sources) {
      s.onended = () => {
        s.disconnect();
        if (--rest > 0) return;
        mix.disconnect();
        ended();
      };
    }
  }
  private note(ac: BaseAudioContext, out: AudioNode, noise: AudioBuffer, note: Note, at: number): void {
    const end = at + note.length;
    const fade = gainOf(ac, 1, out);
    fade.gain.setValueAtTime(1, end - SOUND.fade);
    fade.gain.linearRampToValueAtTime(0, end);
    const envelope = gainOf(ac, 0, fade);
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(1, at + note.attack);
    envelope.gain.setTargetAtTime(0, at + note.attack, note.decay);
    for (const layer of note.layers) {
      const level = gainOf(ac, layer.gain, envelope);
      if (layer.kind === 'noise') {
        const filter = ac.createBiquadFilter();
        filter.type = layer.filter;
        filter.Q.value = layer.q;
        move(filter.frequency, layer.freq, layer.move, at);
        filter.connect(level);
        const source = ac.createBufferSource();
        source.buffer = noise;
        source.connect(filter);
        source.start(at, layer.offset);
        if (layer.length !== undefined) {
          level.gain.setValueAtTime(layer.gain, at);
          level.gain.linearRampToValueAtTime(0, at + layer.length);
        }
        source.stop(end + 0.01);
        this.sources.push(source);
      } else {
        const source = ac.createOscillator();
        source.type = layer.kind;
        move(source.frequency, layer.freq, layer.move, at);
        source.connect(level);
        source.start(at);
        source.stop(end + 0.01);
        this.sources.push(source);
      }
    }
  }
  stop(at: number): void { for (const s of this.sources) s.stop(at); }
}

/** 風、水面、プロペラ。鳴らし続けて、値だけを変える */
export class Ambience {
  private readonly params: Record<keyof AmbienceValues, AudioParam>;
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly outs: GainNode[] = [];
  private given: AmbienceValues;

  constructor(private readonly ac: BaseAudioContext, out: AudioNode, noise: AudioBuffer, readonly first: AmbienceValues) {
    const { wind, water, prop } = SOUND.ambience;
    const level = (c: { peak: number; trim: number }): GainNode => {
      const node = gainOf(ac, 0, gainOf(ac, c.peak * c.trim, out));
      this.outs.push(node);
      return node;
    };
    const filtered = (type: BiquadFilterType, hz: number, c: { q: number; offset: number }, to: AudioNode): BiquadFilterNode => {
      const filter = ac.createBiquadFilter();
      filter.type = type;
      filter.Q.value = c.q;
      filter.frequency.value = hz;
      filter.connect(to);
      const source = ac.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      source.connect(filter);
      source.start(ac.currentTime, c.offset);
      this.sources.push(source);
      return filter;
    };
    /** 音量を base ± depth に揺らす部品 */
    const sway = (base: number, depth: number, hz: number, to: AudioNode): { node: GainNode; hz: AudioParam } => {
      const node = gainOf(ac, base, to);
      const lfo = ac.createOscillator();
      lfo.frequency.value = hz;
      const amount = ac.createGain();
      amount.gain.value = depth;
      lfo.connect(amount);
      amount.connect(node.gain);
      lfo.start();
      this.sources.push(lfo);
      return { node, hz: lfo.frequency };
    };
    const windOut = level(wind);
    const waterOut = level(water);
    const propOut = level(prop);
    const windFilter = filtered('bandpass', first.windHz, wind, windOut);
    filtered('lowpass', water.hz, water, sway(1 - water.swell, water.swell, water.swellHz, waterOut).node);
    const chop = sway(0.5, 0.5, first.propHz, propOut);
    filtered('bandpass', prop.hz, prop, chop.node);
    this.params = { wind: windOut.gain, windHz: windFilter.frequency, water: waterOut.gain, prop: propOut.gain, propHz: chop.hz };
    this.given = { ...first, wind: 0, water: 0, prop: 0 };
    this.set(first);
  }
  /** 前に渡した値から変わったものだけを、なめらかに変える */
  set(next: AmbienceValues): void {
    const { wind, prop } = SOUND.ambience;
    const max = { wind: 1, water: 1, prop: 1, windHz: wind.baseHz + wind.perSpeed * wind.maxSpeed, propHz: prop.maxHz };
    for (const key of Object.keys(max) as (keyof AmbienceValues)[]) {
      const [now, goal] = [this.given[key], next[key]];
      // 0 にするときは、差が小さくても必ず消す
      if (Math.abs(goal - now) <= 0.01 * max[key] && !(goal === 0 && now !== 0)) continue;
      this.given[key] = goal;
      this.params[key].setTargetAtTime(goal, this.ac.currentTime, SOUND.smooth.ambience);
    }
  }
  get values(): AmbienceValues { return { ...this.given }; }
  stop(): void {
    const now = this.ac.currentTime;
    for (const key of ['wind', 'water', 'prop'] as const) this.params[key].setTargetAtTime(0, now, SOUND.smooth.ambience);
    for (const s of this.sources) s.stop(now + SOUND.stopAfter.ambience);
    this.sources[0]!.onended = () => { for (const o of this.outs) o.disconnect(); };
  }
}
