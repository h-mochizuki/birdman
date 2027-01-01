// 自動テストの口（docs/design.md 19 章）。URL に ?test=1 を付けたときだけ作る。
// 状態を書き換えて結果を作る関数は置かない。
import type { Quat, Vec3 } from '../core/math';
import { add, rotate } from '../core/math';
import type { BreakEvent, FlightResult, SimOptions, SimState } from '../core/physics/sim';
import { type ViewCamera, projectPoint } from '../core/view';
import type { SoundStatus } from '../audio/engine';
import type { RenderName, RenderOptions, RenderResult } from '../audio/render';

export interface TestSource {
  screen(): string;
  state(): SimState | null;
  result(): FlightResult | null;
  setTimeScale(n: number): void;
  advance(seconds: number): void;
  setOptions(o: Pick<SimOptions, 'wind' | 'tuning' | 'effects'>): void;
  camera(): ViewCamera;
  /** 表示中の機体の位置と姿勢 */
  pose(): { position: Vec3; q: Quat } | null;
  readableInstruments(): { partId: string; text: string }[];
  /** 描いている折り返しの柱の、水面での位置 */
  gate(): { name: 'center' | 'left' | 'right'; position: Vec3 }[];
  /** 発進前のカウントの残り（秒）。カウント中でなければ null */
  countdown(): number | null;
  /** 操縦の表示の内容。表示がないか、記録がなければ null */
  operation(): { finger: { x: number; y: number } | null; text: string; tapCount: number; tapAges: number[] } | null;
  replayState(): { time: number; position: Vec3; q: Quat; broken: BreakEvent[]; view: 'pilot' | 'outside' } | null;
  /** 音の状態と、鳴らした音の記録 */
  sound(): SoundStatus;
}
export interface TestApi extends Omit<TestSource, 'gate'> {
  /** 機体座標の点を画面へ。x と y は −1〜1（右と上が正） */
  project(point: Vec3): { x: number; y: number; visible: boolean };
  /** 折り返しの柱の世界座標と、画面での位置 */
  turnGate(): { name: 'center' | 'left' | 'right'; position: Vec3; x: number; y: number; visible: boolean }[];
  /** 実際の再生と同じ経路で音を書き出し、波形を測る */
  renderSound(name: RenderName, o?: RenderOptions): Promise<RenderResult>;
}
const COUNTDOWN = 3;
declare global {
  interface Window { __birdman?: TestApi }
}
/** ?test=1 のときだけ、発進前のカウントの秒数を URL の countdown（0〜3）で変えられる */
export const countdownSeconds = (search: string): number => {
  const q = new URLSearchParams(search);
  const n = q.get('test') === '1' ? Number.parseFloat(q.get('countdown') ?? '') : NaN;
  return Number.isFinite(n) ? Math.min(COUNTDOWN, Math.max(0, n)) : COUNTDOWN;
};
const copy = <T>(v: T): T => structuredClone(v);

export const installTestHook = (source: TestSource): void => {
  if (new URLSearchParams(window.location.search).get('test') !== '1') return;
  window.__birdman = {
    screen: () => source.screen(),
    state: () => copy(source.state()),
    result: () => copy(source.result()),
    setTimeScale: (n) => source.setTimeScale(Math.min(20, Math.max(0, n))),
    advance: (s) => source.advance(s),
    setOptions: (o) => source.setOptions(copy(o)),
    camera: () => copy(source.camera()),
    project: (point) => {
      const s = source.pose();
      return projectPoint(s ? add(s.position, rotate(s.q, point)) : point, source.camera());
    },
    pose: () => copy(source.pose()),
    readableInstruments: () => source.readableInstruments(),
    countdown: () => source.countdown(),
    operation: () => copy(source.operation()),
    replayState: () => copy(source.replayState()),
    sound: () => source.sound(),
    renderSound: async (name, o) => (await import('../audio/render')).renderSound(name, o),
    turnGate: () => source.gate().map((g) => ({ ...g, ...projectPoint(g.position, source.camera()) })),
  };
};
