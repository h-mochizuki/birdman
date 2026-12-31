// 自動テストの口（docs/design.md 19 章）。URL に ?test=1 を付けたときだけ作る。
// 状態を書き換えて結果を作る関数は置かない。
import type { Vec3 } from '../core/math';
import { add, rotate } from '../core/math';
import type { FlightResult, SimOptions, SimState } from '../core/physics/sim';
import { type ViewCamera, projectPoint } from '../core/view';

export interface TestSource {
  screen(): string;
  state(): SimState | null;
  result(): FlightResult | null;
  setTimeScale(n: number): void;
  advance(seconds: number): void;
  setOptions(o: Pick<SimOptions, 'wind' | 'tuning' | 'effects'>): void;
  camera(): ViewCamera;
}
export interface TestApi extends TestSource {
  /** 機体座標の点を画面へ。x と y は −1〜1（右と上が正） */
  project(point: Vec3): { x: number; y: number; visible: boolean };
  readableInstruments(): { partId: string; text: string }[];
  replayState(): null;
}
declare global {
  interface Window { __birdman?: TestApi }
}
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
      const s = source.state();
      return projectPoint(s ? add(s.position, rotate(s.q, point)) : point, source.camera());
    },
    readableInstruments: () => [], // 段階 4 で計器を加える
    replayState: () => null, // 段階 6 でリプレイを加える
  };
};
