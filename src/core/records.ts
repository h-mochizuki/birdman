// 自己記録の判定（docs/design.md 14 章）
import type { LaunchMethod } from './design/types';
import type { FlightResult } from './physics/sim';
import { TUNING, type Tuning } from './tuning';

export interface BestRecord { distance: number; designName: string; method: LaunchMethod; date: string }

export const isRecordable = (result: FlightResult, rules: Tuning['rules'] = TUNING.rules): boolean =>
  result.outcome === 'landed' || rules.recordRetired;

/** 上回ったときだけ新しい記録を返す。それ以外は best をそのまま返す */
export function updateBest(
  best: BestRecord | null, result: FlightResult, rules: Tuning['rules'] = TUNING.rules,
  info: { designName: string; method: LaunchMethod; date: string } = { designName: '', method: 'push', date: '' },
): BestRecord | null {
  if (!isRecordable(result, rules)) return best;
  if (best && result.distance <= best.distance) return best;
  return { distance: result.distance, ...info };
}
