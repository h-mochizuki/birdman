// 画面どうしが共有する状態と、画面の移動。
import { courseSettings, turnDistanceText } from '../core/course';
import type { SimOptions } from '../core/physics/sim';
import type { Design, LaunchMethod } from '../core/design/types';
import { type Vec3, vec } from '../core/math';
import type { FlightSession } from '../app/session';
import type { ReplayStore } from '../app/replayStore';
import type { Draft, DraftStore } from '../app/drafts';
import type { AppStorage, Bests, Settings } from '../app/storage';
import type { Sound } from '../audio/engine';
import type { Replay } from '../core/replay';
import { type Tuning, makeTuning } from '../core/tuning';
import type { Stage } from '../render/scene';
import type { EditorState } from './editor/state';

export interface AppContext {
  readonly stage: Stage;
  readonly storage: AppStorage;
  readonly replays: ReplayStore;
  readonly drafts: DraftStore;
  readonly sound: Sound;
  settings: Settings;
  /** 操縦の補助の有無と、折り返しの距離ごとの自己記録 */
  bests: { plain: Bests; assist: Bests };
  design: Design;
  /** 保存した機体。新しい順 */
  designs: Design[];
  /** 編集中の機体。飛んでから戻ったときや、視界の確認から戻ったときに続きを出す */
  editor: EditorState | null;
  method: LaunchMethod;
  wind: Vec3;
  /** 自動テストが次の発進に使う指定 */
  testOptions: Pick<SimOptions, 'wind' | 'tuning' | 'effects'>;
  timeScale: number;
  /** いま使っている入力。操作の説明の文を選ぶ */
  controls: 'pc' | 'touch';
  /** 発進前に数える秒数 */
  readonly countdown: number;
  /** すでに出した操作の説明。操作の方法が違う機体では、改めて出す */
  helped: Set<string>;
  goHome(): void;
  goLaunch(): void;
  goFlight(): void;
  goResult(session: FlightSession): void;
  /** 結果の画面を開き直す。リプレイから戻るときに使う */
  showResult(session: FlightSession, replay: Replay | null, isNewBest: boolean): void;
  /** 選んでいるサンプル機の、自動操縦の飛行を見せる */
  goSample(): void;
  goSampleEnd(session: FlightSession): void;
  goReplays(): void;
  /** back が list なら一覧へ、そうでなければその処理で戻る */
  goReplay(replay: Replay, back: 'list' | (() => void)): void;
  goSettings(): void;
  /** サンプル機は写しを編集する。new は、まだ保存していない新しい機体 */
  goEditor(design: Design, kind?: 'new' | 'empty'): void;
  /** 下書きの続きから編集する */
  resumeDraft(draft: Draft): void;
  goViewCheck(): void;
  /** ok は、この画面で使い続けられるか。端末に残せなかったときも ok で、text にその旨を入れる */
  saveDesign(design: Design): { ok: boolean; text: string };
  removeDesign(id: string): void;
  /** ほかの機体を元にしたか、保存した機体か（一から作る案内を出さない） */
  isDerived(id: string): boolean;
}
/** 次の発進に使う調整値。設定の折り返しの距離に、自動テストの指定を重ねる */
export const flightTuning = (ctx: Pick<AppContext, 'settings' | 'testOptions'>): NonNullable<SimOptions['tuning']> => {
  const { tuning } = ctx.testOptions;
  return { ...tuning, rules: { ...courseSettings(ctx.settings.turnDistance), ...tuning?.rules } };
};
export const flightRules = (ctx: Pick<AppContext, 'settings' | 'testOptions'>): Tuning['rules'] => makeTuning(flightTuning(ctx)).rules;

export const newDesignId = (): string => `design-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export const METHODS: readonly { id: LaunchMethod; name: string; note: string }[] = [
  { id: 'run', name: '自走', note: '自分の脚で走って飛び立つ。離陸はゆっくり' },
  { id: 'push', name: '押し出し', note: '補助者が機体を押して送り出す' },
  { id: 'catapult', name: 'カタパルト', note: '装置で一気に射出する。負荷が大きい' },
];
export const methodName = (id: LaunchMethod): string => METHODS.find((m) => m.id === id)!.name;

/** 自己記録の見出し。どの組の記録かを添える */
export const bestTitle = (distance: number, assist: boolean): string => `自己記録（折り返し ${turnDistanceText(distance)}${assist ? '・補助あり' : ''}）`;

/** 0〜2 m/s の弱い風を、向きも含めて選ぶ */
export const randomWind = (enabled: boolean): Vec3 => {
  if (!enabled) return vec();
  const angle = Math.random() * Math.PI * 2;
  const speed = Math.random() * 2;
  return vec(Math.sin(angle) * speed, 0, Math.cos(angle) * speed);
};
/** 前方（−Z）へ進む機体から見た風 */
export const windText = (w: Vec3): string => {
  const speed = Math.hypot(w.x, w.z);
  if (speed < 0.05) return '無風';
  const along = Math.abs(w.z) > speed * 0.38 ? (w.z > 0 ? '向かい風' : '追い風') : '';
  const across = Math.abs(w.x) > speed * 0.38 ? (w.x > 0 ? '左から' : '右から') : '';
  return `${across && along ? `${across}の${along}` : along || `${across}の横風`} ${speed.toFixed(1)} m/s`;
};
/** 風が吹いていく向きを、画面上（上が前方）の角度にする */
export const windAngle = (w: Vec3): number => (Math.atan2(w.x, -w.z) * 180) / Math.PI;
