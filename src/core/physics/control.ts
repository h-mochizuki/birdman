// 操縦者の意図から、舵角と体重移動を決める（docs/design.md 9.2、9.3）
import { approach, clamp } from '../math';
import type { CraftModel } from '../design/build';

export interface Intent { pitch: number; turn: number }

/** ワイヤーでつながり、壊れていない舵があるか */
export const effectiveControls = (model: CraftModel, lost: ReadonlySet<string>): { pitch: boolean; turn: boolean } => {
  const live = model.controls.filter((c) => !lost.has(c.part.id) && c.wireIds.some((id) => !lost.has(id)));
  return { pitch: live.some((c) => c.pitchGain !== 0), turn: live.some((c) => c.turnGain !== 0) };
};

export function stepControls(
  model: CraftModel, deg: Record<string, number>, intent: Intent, lost: ReadonlySet<string>, dt: number,
): Record<string, number> {
  const out: Record<string, number> = {};
  const step = model.tuning.control.rateDeg * dt;
  for (const c of model.controls) {
    const now = deg[c.part.id] ?? 0;
    const connected = c.wireIds.length > 0 && !lost.has(c.part.id) && c.wireIds.some((id) => !lost.has(id));
    const target = connected
      ? c.part.maxDeg * clamp(intent.pitch * c.pitchGain + intent.turn * c.turnGain, -1, 1) : 0;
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
