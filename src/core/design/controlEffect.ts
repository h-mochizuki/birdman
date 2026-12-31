// 舵を少し動かしたときに、機体がどちらへ回るか。飛行と同じ空気力の計算で調べる。
import { DEG, type Vec3, add, vec } from '../math';
import { type AeroResult, computeAero } from '../physics/aero';
import { analyzeBalance } from './advice';
import { wingHalves } from './build';
import type { ControlPart, Design, WingPart } from './types';

/** 舵の角度をプラス（後縁下げ）にしたときの向き。1 は機首上げと右、−1 は逆、0 は効かないか、主に効く向きではない */
export interface ControlEffect { pitch: -1 | 0 | 1; turn: -1 | 0 | 1 }

/** これより小さい力は、効かないとみなす（1 度あたり N·m） */
const SMALL = 0.2;
/** 付けた翼から見た本来の向きの力が、もう一方のこの割合より小さければ、もう一方を主に効く向きとする */
const MINOR = 0.1;

type Sample = (deg: number, dAlpha: number, id: string) => { lift: number; moment: Vec3 };
/** まっすぐ滑空する状態の空気力。編集欄が同じ機体で何度も使うため、覚えておく */
const samplers = new WeakMap<Design, Sample>();
const samplerOf = (design: Design): Sample => {
  const known = samplers.get(design);
  if (known) return known;
  const { craft, balance } = analyzeBalance(design);
  const { alpha, speed } = balance.kind === 'ok' ? balance.trim : { alpha: 0, speed: 10 };
  const sample: Sample = (deg, dAlpha, id) => {
    const a = alpha + dAlpha * DEG;
    const r: AeroResult = computeAero(craft, {
      velocity: vec(0, -speed * Math.sin(a), -speed * Math.cos(a)), omega: vec(), controls: { [id]: deg * DEG },
    });
    return { lift: r.force.y * Math.cos(alpha) - r.force.z * Math.sin(alpha), moment: r.moment };
  };
  samplers.set(design, sample);
  return sample;
};

export function controlEffect(design: Design, c: ControlPart): ControlEffect {
  const host = design.parts.find((p) => p.id === c.hostId) as WingPart | undefined;
  if (!host) return { pitch: 0, turn: 0 };
  const sample = samplerOf(design);
  const slope = (deg: number, dAlpha: number): { lift: number; moment: Vec3 } => {
    const [p, m] = [sample(deg, dAlpha, c.id), sample(-deg, -dAlpha, c.id)];
    return { lift: (p.lift - m.lift) / 2, moment: vec((p.moment.x - m.moment.x) / 2, (p.moment.y - m.moment.y) / 2, (p.moment.z - m.moment.z) / 2) };
  };
  const byControl = slope(1, 0);
  const byAlpha = slope(0, 1);
  // 主翼の舵は揚力も大きく変える。機体が浮き沈みして迎角が変わり、揚力が元に戻るまでに、尾翼などが機首を回す分を含める。
  // 機首の向きが自然に戻らない機体では、その前に向きが決まるため、含めない
  const settle = byAlpha.lift > 0 ? (Math.min(0, byAlpha.moment.x) * byControl.lift) / byAlpha.lift : 0;
  const pitch = byControl.moment.x - settle;
  // 左右は、機首を振る力と傾ける力のうち、大きい方で決める。傾いた機体は、その側へ曲がる
  const [yaw, roll] = [-byControl.moment.y, -byControl.moment.z];
  const turn = Math.abs(yaw) >= Math.abs(roll) ? yaw : roll;
  const signOf = (v: number): -1 | 0 | 1 => (Math.abs(v) < SMALL ? 0 : v > 0 ? 1 : -1);

  const forTurn = host.type === 'vTail' || (host.type === 'wing' && (host.side !== 'both' || c.side !== 'both'));
  const [main, other] = forTurn ? [turn, pitch] : [pitch, turn];
  const useTurn = forTurn !== (Math.abs(main) < MINOR * Math.abs(other));
  return useTurn ? { pitch: 0, turn: signOf(turn) } : { pitch: signOf(pitch), turn: 0 };
}

/** 舵の角度をプラスにしたとき、後ろの縁が動く向き。逆さや横向きに付けた翼では変わる */
export function edgeDirection(design: Design, c: ControlPart): '上' | '下' | '左' | '右' {
  const host = design.parts.find((p) => p.id === c.hostId) as WingPart | undefined;
  if (!host) return '下';
  const halves = wingHalves(host);
  const n = halves.filter((h) => c.side === 'both' || h.unit === 'whole' || h.unit === c.side).reduce((s, h) => add(s, h.normal), vec());
  return Math.abs(n.x) > Math.abs(n.y) ? (n.x > 0 ? '左' : '右') : n.y < 0 ? '上' : '下';
}
