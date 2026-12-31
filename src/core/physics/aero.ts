// 空気力（docs/design.md 7 章）。
// 失速、旋回、宙返り、きりもみを名指しする処理は置かず、区間ごとの流れと全迎角の係数だけから力を求める。
import {
  DEG, type Mat3, type Vec3, addScaled, clamp, cross, dot, length, mat3MulVec, smoothstep, sub, vec, wrapAngle,
} from '../math';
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
  // 大きく切った舵の抵抗。これより小さいと、舵のモーメントが、回転の減衰と抗力の合計より大きな仕事をしてしまう
  cd = Math.max(cd, (cm * cm) / (4 * A.pitchDamping));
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
  /** 3/4 翼弦に当たる風（機体座標）。迎角を決める */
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

/** 位置 pos に働く力 f を、合計の力と、重心まわりのモーメントに加える */
const accumulate = (force: Vec3, moment: Vec3, pos: Vec3, cg: Vec3, f: Vec3): void => {
  const rx = pos.x - cg.x;
  const ry = pos.y - cg.y;
  const rz = pos.z - cg.z;
  force.x += f.x;
  force.y += f.y;
  force.z += f.z;
  moment.x += ry * f.z - rz * f.y;
  moment.y += rz * f.x - rx * f.z;
  moment.z += rx * f.y - ry * f.x;
};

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
  // 揚力の大きさは 3/4 翼弦の流れ w、力の向きは力を加える 1/4 翼弦の流れ w14 で決まる（薄翼理論）。
  // 向きにも w を使うと、縦に回る翼の揚力が機体に仕事をし、エネルギーが増え続ける
  const w: Vec3[] = new Array(n);
  const w14: Vec3[] = new Array(n);
  const dAlpha: number[] = new Array(n);
  const dCm: number[] = new Array(n);
  const ground: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = craft.sections[i]!;
    // 毎刻み、区間の数だけ通るため、途中のベクトルを作らずに書く（下の力の計算も同じ）
    const { omega } = flow;
    const rx = s.pos.x - cg.x;
    const ry = s.pos.y - cg.y;
    const rz = s.pos.z - cg.z;
    const bx = airVelocity.x - (omega.y * rz - omega.z * ry) - s.velocity.x;
    const by = airVelocity.y - (omega.z * rx - omega.x * rz) - s.velocity.y;
    const bz = airVelocity.z - (omega.x * ry - omega.y * rx) - s.velocity.z;
    const half = 0.5 * s.chord;
    w14[i] = { x: bx, y: by, z: bz };
    w[i] = {
      x: bx - (omega.y * s.a.z - omega.z * s.a.y) * half,
      y: by - (omega.z * s.a.x - omega.x * s.a.z) * half,
      z: bz - (omega.x * s.a.y - omega.y * s.a.x) * half,
    };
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
      : groundEffectFactor(flow.cgHeight + rx * up.x + ry * up.y + rz * up.z, wings[s.wing]!.span, t);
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
        w14[i] = addScaled(w14[i]!, prop.forward, -dv);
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
          const down = -length(base[i]!) * downwash * f;
          w[i] = addScaled(w[i]!, front.normal, down);
          w14[i] = addScaled(w14[i]!, front.normal, down);
        }
      }
    }
  }

  // 4. 力とモーメント
  const force = vec();
  const moment = vec();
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
    const speed = Math.sqrt(v2);
    const fn = dot(w14[i]!, s.n);
    const fa = dot(w14[i]!, s.a);
    const k = 0.5 * rho * speed * s.area;
    const { a, n: normal } = s;
    const ln = fa * k * c.cl;
    const la = -fn * k * c.cl;
    const dn = fn * k * c.cd;
    const da = fa * k * c.cd;
    const lift = { x: normal.x * ln + a.x * la, y: normal.y * ln + a.y * la, z: normal.z * ln + a.z * la };
    const drag = { x: normal.x * dn + a.x * da, y: normal.y * dn + a.y * da, z: normal.z * dn + a.z * da };
    const f = { x: lift.x + drag.x, y: lift.y + drag.y, z: lift.z + drag.z };
    // 縦の回転の減衰モーメント −(π/8)(c·q/V) を含む
    const na = cross(s.n, s.a);
    const km = k * s.chord * (c.cm * Math.hypot(fn, fa) - t.aero.pitchDamping * s.chord * dot(flow.omega, na));
    const m = { x: na.x * km, y: na.y * km, z: na.z * km };
    sections[i] = {
      partId: s.partId, unit: s.unit, pos: s.pos, alpha, cl: c.cl, cd: c.cd, cm: c.cm, wind: w[i]!,
      lift, drag, force: f, moment: m,
    };
    accumulate(force, moment, s.pos, cg, f);
    moment.x += m.x;
    moment.y += m.y;
    moment.z += m.z;
  }
  const wingForce = { ...force };

  // 5. 体、フレーム、ワイヤーなどの抵抗
  const drags: ElementForce[] = new Array(craft.drags.length);
  for (let i = 0; i < craft.drags.length; i++) {
    const d = craft.drags[i]!;
    const { omega } = flow;
    const rx = d.pos.x - cg.x;
    const ry = d.pos.y - cg.y;
    const rz = d.pos.z - cg.z;
    const v = {
      x: airVelocity.x - (omega.y * rz - omega.z * ry) - d.velocity.x,
      y: airVelocity.y - (omega.z * rx - omega.x * rz) - d.velocity.y,
      z: airVelocity.z - (omega.x * ry - omega.y * rx) - d.velocity.z,
    };
    const k = 0.5 * rho * length(v);
    const [e0, e1, e2] = d.axes;
    const f0 = k * dot(v, e0) * d.cda.x;
    const f1 = k * dot(v, e1) * d.cda.y;
    const f2 = k * dot(v, e2) * d.cda.z;
    const f = { x: e0.x * f0 + e1.x * f1 + e2.x * f2, y: e0.y * f0 + e1.y * f1 + e2.y * f2, z: e0.z * f0 + e1.z * f1 + e2.z * f2 };
    drags[i] = { index: i, force: f };
    accumulate(force, moment, d.pos, cg, f);
  }
  return { force, moment, wingForce, sections, drags, wingAlpha: alphaArea > 0 ? alphaSum / alphaArea : 0 };
}

/**
 * 運動が変わる速さの見積もり（1/s）。細分の回数を決める。
 * 空気の抵抗による減衰は、区間ごとの寄与を足した値（固有値の合計にあたり、最大の固有値を下回らない）とする
 */
export function motionRate(craft: PosedCraft, velocity: Vec3, omega: Vec3, linear: Vec3, inverseInertia: Mat3): number {
  const t = craft.model.tuning;
  const { cg } = craft.mass;
  const response = (axis: Vec3): number => dot(axis, mat3MulVec(inverseInertia, axis));
  const air = length(velocity);
  const spin = length(omega);
  let damping = 0;
  for (const s of craft.sections) {
    const wing = craft.wings[s.wing]!;
    const front = sub(s.pos, cg);
    const rear = addScaled(front, s.a, 0.5 * s.chord);
    // 速さは、向きを問わない上限で見積もる
    const speed = air + spin * length(rear) + length(s.velocity);
    const slope = Math.max(2 * t.aero.c90, (t.aero.liftSlope * wing.aspect) / (wing.aspect + 2));
    const k = 0.5 * t.env.rho * speed * s.area;
    const { n } = s;
    damping += k * slope * ((n.x * n.x) / linear.x + (n.y * n.y) / linear.y + (n.z * n.z) / linear.z
      + (response(cross(front, n)) + response(cross(rear, n))) / 2)
      + k * t.aero.pitchDamping * s.chord * s.chord * response(cross(n, s.a));
  }
  // 慣性の差による首振り
  const { inertia } = craft.mass;
  const wobble = length(mat3MulVec(inverseInertia, cross(omega, mat3MulVec(inertia, omega)))) / Math.max(1e-9, spin);
  return Math.max(damping, spin, wobble);
}
export const substepsFor = (rate: number, dt: number, tuning: Tuning): number =>
  clamp(Math.ceil((dt * rate) / tuning.sim.substepTarget), 1, tuning.sim.maxSubsteps);
