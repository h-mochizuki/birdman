// 空気力（docs/design.md 7 章）。
// 失速、旋回、宙返り、きりもみを名指しする処理は置かず、区間ごとの流れと全迎角の係数だけから力を求める。
import { DEG, type Vec3, add, addScaled, clamp, cross, dot, length, smoothstep, sub, vec, wrapAngle } from '../math';
import type { Airfoil } from '../design/catalog';
import type { AirfoilId } from '../design/types';
import { TUNING, type Tuning } from '../tuning';
import type { PosedCraft } from './pose';

export interface Coefficients { cl: number; cd: number; cm: number }

/** 舵の効きを含む迎角 ae での係数。dCm は舵によるモーメント係数の増分 */
const sectionCoefficients = (
  foil: Airfoil, ae: number, dCm: number, aspect: number, ground: number, t: Tuning,
): Coefficients => {
  const A = t.aero;
  const hi = foil.stallMaxDeg * DEG;
  const lo = foil.stallMinDeg * DEG;
  const over = ae > hi ? ae - hi : ae < lo ? lo - ae : 0;
  const attached = 1 - smoothstep(over / (A.stallWidthDeg * DEG));
  const sin = Math.sin(ae);
  const cos = Math.cos(ae);
  let cl = A.c90 * sin * cos;
  let cd = foil.cd0 + A.c90 * sin * sin;
  let cm = -0.25 * (1 - cos) * A.c90 * sin;
  if (attached > 0) {
    const slope = (A.liftSlope * aspect) / (aspect + 2);
    const a0 = foil.alpha0Deg * DEG;
    const cl1 = slope * (ae - a0);
    const cd1 = foil.cd0 * (1 + 5 * (ae - a0 - foil.minDragAlpha) ** 2) + (ground * cl1 * cl1) / (Math.PI * A.oswald * aspect);
    cl = attached * cl1 + (1 - attached) * cl;
    cd = attached * cd1 + (1 - attached) * cd;
    cm = attached * (foil.cm0 + dCm) + (1 - attached) * cm;
  }
  return { cl, cd, cm };
};

/**
 * 全迎角の揚力、抗力、モーメント係数。角度は rad。
 * delta は舵の角度（後縁下げが正）、chordRatio は舵の翼弦比、groundFactor は誘導抗力の倍率（地面から遠いと 1）
 */
export function airfoilCoefficients(
  foil: AirfoilId, alpha: number, delta = 0, aspect = 6, groundFactor = 1, chordRatio = 1, tuning: Tuning = TUNING,
): Coefficients {
  return sectionCoefficients(
    tuning.airfoils[foil], wrapAngle(alpha + Math.sqrt(chordRatio) * delta), -0.6 * (1 - chordRatio) * delta,
    aspect, groundFactor, tuning,
  );
}

/** 水面からの高さと翼幅から、誘導抗力の倍率を返す */
export const groundEffectFactor = (height: number, span: number, tuning: Tuning = TUNING): number => {
  const k = ((16 * Math.max(height, tuning.aero.groundMinHeight * span)) / span) ** 2;
  return k / (1 + k);
};

export interface Flow {
  /** 重心の速度、角速度、風。すべて機体座標 */
  velocity: Vec3;
  omega: Vec3;
  wind?: Vec3;
  /** 世界の上向きを機体座標で表したもの */
  up?: Vec3;
  /** 重心の水面からの高さ。省くと地面効果なし */
  cgHeight?: number;
  /** 舵角（rad）。動翼の ID ごと */
  controls?: Record<string, number>;
  /** プロペラの推力 N と、効いているプロペラの ID */
  thrust?: number;
  propId?: string | null;
  groundEffect?: boolean;
  wakeInterference?: boolean;
  propWash?: boolean;
}
export interface SectionForce {
  partId: string; unit: 'whole' | 'left' | 'right' | 'front' | 'rear';
  /** 力を加える位置（機体座標） */
  pos: Vec3;
  alpha: number; cl: number; cd: number; cm: number;
  /** 区間に当たる風（機体座標） */
  wind: Vec3;
  lift: Vec3; drag: Vec3; force: Vec3;
  /** 1/4 翼弦まわり */
  moment: Vec3;
}
export interface ElementForce { index: number; force: Vec3 }
export interface AeroResult {
  force: Vec3;
  /** 重心まわり */
  moment: Vec3;
  /** 翼の区間だけの合計 */
  wingForce: Vec3;
  sections: SectionForce[];
  drags: ElementForce[];
  /** 主翼の平均の迎角（rad）。主翼がなければ 0 */
  wingAlpha: number;
}

export function computeAero(craft: PosedCraft, flow: Flow): AeroResult {
  const t = craft.model.tuning;
  const rho = t.env.rho;
  const cg = craft.mass.cg;
  const { wings } = craft;
  const n = craft.sections.length;
  const wind = flow.wind ?? vec();
  const up = flow.up ?? vec(0, 1, 0);
  const airVelocity = sub(wind, flow.velocity);

  // 1. 干渉なしの流れ
  const w: Vec3[] = new Array(n);
  const dAlpha: number[] = new Array(n);
  const dCm: number[] = new Array(n);
  const ground: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = craft.sections[i]!;
    // 縦の回転の減衰を得るため、3/4 翼弦の速度を使う
    const r = sub(addScaled(s.pos, s.a, 0.5 * s.chord), cg);
    w[i] = sub(sub(airVelocity, cross(flow.omega, r)), s.velocity);
    let da = 0;
    let dm = 0;
    for (const c of s.controls) {
      const d = (flow.controls?.[c.controlId] ?? 0) * c.fraction;
      da += Math.sqrt(c.ratio) * d;
      dm -= 0.6 * (1 - c.ratio) * d;
    }
    dAlpha[i] = da;
    dCm[i] = dm;
    ground[i] = flow.cgHeight === undefined || flow.groundEffect === false ? 1
      : groundEffectFactor(flow.cgHeight + dot(sub(s.pos, cg), up), wings[s.wing]!.span, t);
  }

  // 2. プロペラの後流
  const thrust = flow.thrust ?? 0;
  const prop = thrust > 0 && flow.propWash !== false ? craft.props.find((p) => p.partId === flow.propId) : undefined;
  if (prop) {
    const v = Math.max(0, -dot(airVelocity, prop.forward));
    const dv = Math.sqrt(v * v + (2 * thrust) / (rho * Math.PI * prop.radius ** 2)) - v;
    for (let i = 0; i < n; i++) {
      const d = sub(craft.sections[i]!.pos, prop.pos);
      const behind = -dot(d, prop.forward);
      if (behind > 0 && length(addScaled(d, prop.forward, behind)) <= prop.radius) {
        w[i] = addScaled(w[i]!, prop.forward, -dv);
      }
    }
  }

  const angleOf = (i: number, flowAt: Vec3): number => {
    const s = craft.sections[i]!;
    return Math.atan2(dot(flowAt, s.n), dot(flowAt, s.a));
  };

  // 3. 前の翼の吹き下ろし
  if (flow.wakeInterference !== false && wings.length > 1) {
    const clSum = new Array<number>(wings.length).fill(0);
    for (let i = 0; i < n; i++) {
      const s = craft.sections[i]!;
      const wing = wings[s.wing]!;
      const c = sectionCoefficients(wing.foil, wrapAngle(angleOf(i, w[i]!) + dAlpha[i]!), 0, wing.aspect, 1, t);
      clSum[s.wing]! += (c.cl * s.area) / wing.area;
    }
    const speed = length(airVelocity);
    if (speed > 1e-3) {
      const e = vec(airVelocity.x / speed, airVelocity.y / speed, airVelocity.z / speed);
      const base = w.slice();
      for (let k = 0; k < wings.length; k++) {
        const front = wings[k]!;
        const downwash = (2 * clSum[k]!) / (Math.PI * front.aspect);
        for (let i = 0; i < n; i++) {
          const s = craft.sections[i]!;
          if (s.wing === k) continue;
          const d = sub(s.pos, front.root);
          const dx = dot(d, e);
          if (dx <= 0) continue;
          const lateral = dot(d, front.spanAxis);
          if (lateral < front.spanMin || lateral > front.spanMax) continue;
          const dy = dot(d, front.normal) - dx * dot(e, front.normal);
          const f = Math.min(1, dx / front.chord) / (1 + (dy / (0.2 * front.span)) ** 2);
          w[i] = addScaled(w[i]!, front.normal, -length(base[i]!) * downwash * f);
        }
      }
    }
  }

  // 4. 力とモーメント
  let force = vec();
  let moment = vec();
  let alphaSum = 0;
  let alphaArea = 0;
  const sections: SectionForce[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = craft.sections[i]!;
    const wing = wings[s.wing]!;
    const wn = dot(w[i]!, s.n);
    const wa = dot(w[i]!, s.a);
    const v2 = wn * wn + wa * wa;
    const alpha = Math.atan2(wn, wa);
    if (wing.type === 'wing') {
      alphaSum += alpha * s.area;
      alphaArea += s.area;
    }
    if (v2 < 1e-6) {
      sections[i] = {
        partId: s.partId, unit: s.unit, pos: s.pos, alpha: 0, cl: 0, cd: 0, cm: 0, wind: w[i]!,
        lift: vec(), drag: vec(), force: vec(), moment: vec(),
      };
      continue;
    }
    const c = sectionCoefficients(wing.foil, wrapAngle(alpha + dAlpha[i]!), dCm[i]!, wing.aspect, ground[i]!, t);
    const k = (0.5 * rho * v2 * s.area) / Math.sqrt(v2);
    const lift = addScaled(vec(s.n.x * wa * k * c.cl, s.n.y * wa * k * c.cl, s.n.z * wa * k * c.cl), s.a, -wn * k * c.cl);
    const drag = addScaled(vec(s.n.x * wn * k * c.cd, s.n.y * wn * k * c.cd, s.n.z * wn * k * c.cd), s.a, wa * k * c.cd);
    const f = add(lift, drag);
    const na = cross(s.n, s.a);
    const km = 0.5 * rho * v2 * s.area * s.chord * c.cm;
    const m = vec(na.x * km, na.y * km, na.z * km);
    sections[i] = {
      partId: s.partId, unit: s.unit, pos: s.pos, alpha, cl: c.cl, cd: c.cd, cm: c.cm, wind: w[i]!,
      lift, drag, force: f, moment: m,
    };
    force = add(force, f);
    moment = add(moment, add(cross(sub(s.pos, cg), f), m));
  }
  const wingForce = force;

  // 5. 体、フレーム、ワイヤーなどの抵抗
  const drags: ElementForce[] = new Array(craft.drags.length);
  for (let i = 0; i < craft.drags.length; i++) {
    const d = craft.drags[i]!;
    const r = sub(d.pos, cg);
    const v = sub(sub(airVelocity, cross(flow.omega, r)), d.velocity);
    const k = 0.5 * rho * length(v);
    let f = vec();
    f = addScaled(f, d.axes[0], k * dot(v, d.axes[0]) * d.cda.x);
    f = addScaled(f, d.axes[1], k * dot(v, d.axes[1]) * d.cda.y);
    f = addScaled(f, d.axes[2], k * dot(v, d.axes[2]) * d.cda.z);
    drags[i] = { index: i, force: f };
    force = add(force, f);
    moment = add(moment, cross(r, f));
  }
  return { force, moment, wingForce, sections, drags, wingAlpha: alphaArea > 0 ? alphaSum / alphaArea : 0 };
}

/** 回転と上下動の減衰の速さの見積もり（1/s）。細分の回数を決める */
export function dampingRate(
  craft: PosedCraft, speed: number, linear: Vec3, angular: Vec3,
): number {
  const t = craft.model.tuning;
  let fy = 0;
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (const s of craft.sections) {
    const wing = craft.wings[s.wing]!;
    const k = 0.5 * t.env.rho * speed * ((t.aero.liftSlope * wing.aspect) / (wing.aspect + 2)) * s.area;
    const m = cross(sub(s.pos, craft.mass.cg), s.n);
    fy += k * s.n.y * s.n.y;
    mx += k * m.x * m.x;
    my += k * m.y * m.y;
    mz += k * m.z * m.z;
  }
  return Math.max(fy / linear.y, mx / angular.x, my / angular.y, mz / angular.z);
}
export const substepsFor = (rate: number, dt: number, tuning: Tuning): number =>
  clamp(Math.ceil((dt * rate) / tuning.sim.substepTarget), 1, tuning.sim.maxSubsteps);
