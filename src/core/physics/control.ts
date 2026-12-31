// 操縦者の意図から、舵角と体重移動を決める（docs/design.md 9.2、9.3）
import { approach, clamp } from '../math';
import type { CraftModel } from '../design/build';

export interface Intent { pitch: number; turn: number }

/** 壊れていないワイヤーだけの、係数の合計。動かせない舵では 0 */
const gains = (c: CraftModel['controls'][number], lost: ReadonlySet<string>): { pitch: number; turn: number } => {
  let pitch = 0;
  let turn = 0;
  if (c.movable && !lost.has(c.part.id)) for (const w of c.wires) if (!lost.has(w.id)) { pitch += w.pitchGain; turn += w.turnGain; }
  return { pitch, turn };
};

/** ワイヤーでつながり、壊れておらず、実際に動く舵があるか */
export const effectiveControls = (model: CraftModel, lost: ReadonlySet<string>): { pitch: boolean; turn: boolean } => {
  const live = model.controls.map((c) => gains(c, lost));
  return { pitch: live.some((g) => g.pitch !== 0), turn: live.some((g) => g.turn !== 0) };
};

export function stepControls(
  model: CraftModel, deg: Record<string, number>, intent: Intent, lost: ReadonlySet<string>, dt: number,
): Record<string, number> {
  const out: Record<string, number> = {};
  const step = model.tuning.control.rateDeg * dt;
  for (const c of model.controls) {
    const now = deg[c.part.id] ?? 0;
    const g = gains(c, lost);
    const target = c.part.maxDeg * clamp(intent.pitch * g.pitch + intent.turn * g.turn, -1, 1);
    out[c.part.id] = approach(now, target, step);
  }
  return out;
}

/** 効く舵のない向きについて、体を動かす。機首上げで後ろ（+Z）、右で右（+X） */
export function stepBodyShift(
  model: CraftModel, shift: { x: number; z: number }, intent: Intent, effective: { pitch: boolean; turn: boolean }, dt: number,
): { x: number; z: number } {
  const max = model.tuning.pilot.shiftMax[model.posture];
  const m = model.design.pilot.mobility;
  const step = model.tuning.pilot.shiftRate * dt;
  return {
    x: approach(shift.x, effective.turn ? 0 : intent.turn * max.x * m, step),
    z: approach(shift.z, effective.pitch ? 0 : intent.pitch * max.z * m, step),
  };
}
