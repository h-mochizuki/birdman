// 操縦の補助（docs/design.md 23 章）。人の操作の量だけを直し、機体に力は加えない。
import { analyzeBalance } from './design/advice';
import type { Design } from './design/types';
import { DEG, attitudeDeg, clamp } from './math';
import { effectiveControls } from './physics/control';
import { type Input, type SimState, createSimulation, levelStart } from './physics/sim';
import { ASSIST, TUNING } from './tuning';

type Config = typeof ASSIST;
/** 補助が効く向きと、失速する迎角（度） */
export interface AssistScope { pitch: boolean; turn: boolean; stallDeg: number }
/** 操作した側へ動いた角度（度）。逆なら負、舵がないか調べられなければ null */
interface Response { pitch: number | null; roll: number | null; stallDeg: number }

const NO_RESPONSE: Response = { pitch: null, roll: null, stallDeg: 0 };
const responses = new WeakMap<Design, Response>();

/** つり合って飛ぶ機体を、飛行と同じ計算で短く試し飛行させて、操作への応え方を見る */
const measure = (design: Design): Response => {
  const { craft, balance } = analyzeBalance(design);
  if (balance.kind !== 'ok') return NO_RESPONSE;
  const { speed, alpha } = balance.trim;
  const effective = effectiveControls(craft.model, new Set());
  const end = (input: Input, seconds: number): { pitch: number; roll: number } => {
    const sim = createSimulation(design, 'push', { start: levelStart(speed, 100, alpha / DEG), effects: { damage: false } });
    for (let i = Math.round(seconds / TUNING.sim.dt); i > 0 && !sim.result; i--) sim.step(input);
    return attitudeDeg(sim.state.q);
  };
  const half = (key: 'pitch' | 'turn', angle: 'pitch' | 'roll', seconds: number): number => {
    const at = (v: number): number => end({ pitch: 0, turn: 0, taps: 0, [key]: v }, seconds)[angle];
    return (at(1) - at(-1)) / 2;
  };
  return {
    pitch: effective.pitch ? half('pitch', 'pitch', ASSIST.pitchTrial) : null,
    roll: effective.turn ? half('turn', 'roll', ASSIST.rollTrial) : null, stallDeg: balance.stall / DEG,
  };
};

/** 補助が効く向き。つり合わない機体、舵のない向き、操作と逆か効きの弱すぎる向きには効かせない */
export function assistScope(design: Design, config: Config = ASSIST): AssistScope {
  let r = responses.get(design);
  if (!r) {
    try { r = measure(design); } catch { r = NO_RESPONSE; }
    responses.set(design, r);
  }
  return { pitch: r.pitch !== null && r.pitch >= config.minPitch, turn: r.roll !== null && r.roll >= config.minRoll, stallDeg: r.stallDeg };
}

const fade = (x: number, from: number, to: number): number => clamp((to - x) / (to - from), 0, 1);

/** 1 刻みごとに、その刻みの前の状態と人の操作から、機体へ渡す操作を返す。内部に状態を持たない */
export function createAssist(design: Design, config: Config = ASSIST): (state: SimState, input: Input) => Input {
  const scope = assistScope(design, config);
  const c = config;
  const drives = new Set(design.parts.filter((p) => p.type === 'transmission').map((p) => p.id));

  return (s, input) => {
    // 壊れた機体は、舵の効き方が試した時と変わる
    if (s.phase !== 'flight' || s.broken.some((b) => !drives.has(b.partId))) return input;
    const alpha = Math.atan2(-s.airVelocity.y, -s.airVelocity.z) / DEG;
    let { pitch, turn } = input;
    if (scope.turn) {
      const { roll } = attitudeDeg(s.q);
      let want = clamp(c.rollGain * (c.maxBank * turn - roll) + c.rateGain * s.omega.z, -1, 1);
      // わずかな操作が続くと、体力が回復しない
      if (turn === 0 && Math.abs(want) < c.dead) want = 0;
      const weight = fade(Math.abs(alpha), scope.stallDeg, scope.stallDeg + c.stallFade) * fade(Math.abs(roll), c.rollFrom, c.rollTo);
      turn += weight * (want - turn);
    }
    if (scope.pitch && pitch > 0) {
      const ahead = alpha + (c.lead * s.omega.x) / DEG;
      pitch = Math.min(pitch, clamp((scope.stallDeg - c.margin - ahead) / c.band, 0, 1));
    }
    return { ...input, pitch, turn };
  };
}
