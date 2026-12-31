// 3 次元の計算。描画ライブラリに依存しない。

export interface Vec3 { x: number; y: number; z: number }
export interface Quat { x: number; y: number; z: number; w: number }
/** 行優先の 3x3 行列 */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const DEG = Math.PI / 180;

export const vec = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
/** a + b * s */
export const addScaled = (a: Vec3, b: Vec3, s: number): Vec3 =>
  ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const length = (a: Vec3): number => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
export const normalize = (a: Vec3): Vec3 => {
  const l = length(a);
  return l > 1e-12 ? scale(a, 1 / l) : vec();
};
export const lerpVec = (a: Vec3, b: Vec3, t: number): Vec3 => addScaled(a, sub(b, a), t);
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
/** value を target へ、最大 step だけ近づける */
export const approach = (value: number, target: number, step: number): number =>
  value < target ? Math.min(target, value + step) : Math.max(target, value - step);
export const wrapAngle = (a: number): number => {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t < 0 ? t + 2 * Math.PI : t) - Math.PI;
};
export const isFiniteVec = (a: Vec3): boolean =>
  Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z);

export const IDENTITY: Quat = Object.freeze({ x: 0, y: 0, z: 0, w: 1 });

export const quatFromAxisAngle = (axis: Vec3, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  return { x: axis.x * s, y: axis.y * s, z: axis.z * s, w: Math.cos(angle / 2) };
};
/** a ⊗ b（b を先に適用する） */
export const quatMul = (a: Quat, b: Quat): Quat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});
export const quatNormalize = (q: Quat): Quat => {
  const l = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
};
export const quatConj = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
/** 機体座標のベクトルを世界座標へ */
export const rotate = (q: Quat, v: Vec3): Vec3 => {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + q.y * tz - q.z * ty,
    y: v.y + q.w * ty + q.z * tx - q.x * tz,
    z: v.z + q.w * tz + q.x * ty - q.y * tx,
  };
};
/** 世界座標のベクトルを機体座標へ */
export const rotateInv = (q: Quat, v: Vec3): Vec3 => rotate(quatConj(q), v);
/** q̇ = ½ q ⊗ ω（ω は機体座標）を dt 進める */
export const integrateQuat = (base: Quat, q: Quat, w: Vec3, dt: number): Quat => {
  const d = quatMul(q, { x: w.x, y: w.y, z: w.z, w: 0 });
  const h = dt / 2;
  return quatNormalize({
    x: base.x + d.x * h, y: base.y + d.y * h, z: base.z + d.z * h, w: base.w + d.w * h,
  });
};
export const slerp = (a: Quat, b: Quat, t: number): Quat => {
  let c = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const s = c < 0 ? -1 : 1;
  c = Math.abs(c);
  let ka = 1 - t;
  let kb = t;
  if (c < 0.9995) {
    const th = Math.acos(c);
    ka = Math.sin((1 - t) * th) / Math.sin(th);
    kb = Math.sin(t * th) / Math.sin(th);
  }
  kb *= s;
  return quatNormalize({
    x: a.x * ka + b.x * kb, y: a.y * ka + b.y * kb, z: a.z * ka + b.z * kb, w: a.w * ka + b.w * kb,
  });
};
/** 度の回転を X、Y、Z の順に適用する */
export const quatFromEulerDeg = (r: Vec3): Quat =>
  quatMul(
    quatFromAxisAngle(vec(0, 0, 1), r.z * DEG),
    quatMul(quatFromAxisAngle(vec(0, 1, 0), r.y * DEG), quatFromAxisAngle(vec(1, 0, 0), r.x * DEG)),
  );
/** 表示用の角度（度）。pitch は機首上げ、roll は右翼が下がる向き、yaw は機首が左を正とする */
export const attitudeDeg = (q: Quat): { pitch: number; roll: number; yaw: number } => {
  const f = rotate(q, vec(0, 0, -1));
  const r = rotate(q, vec(1, 0, 0));
  const u = rotate(q, vec(0, 1, 0));
  return {
    pitch: Math.asin(clamp(f.y, -1, 1)) / DEG,
    roll: Math.atan2(-r.y, u.y) / DEG,
    yaw: Math.atan2(-f.x, -f.z) / DEG,
  };
};

export const mat3Zero = (): Mat3 => [0, 0, 0, 0, 0, 0, 0, 0, 0];
export const mat3MulVec = (m: Mat3, v: Vec3): Vec3 => ({
  x: m[0] * v.x + m[1] * v.y + m[2] * v.z,
  y: m[3] * v.x + m[4] * v.y + m[5] * v.z,
  z: m[6] * v.x + m[7] * v.y + m[8] * v.z,
});
export const mat3Inverse = (m: Mat3): Mat3 => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const k = 1 / (a * A + b * B + c * C);
  return [
    A * k, (c * h - b * i) * k, (b * f - c * e) * k,
    B * k, (a * i - c * g) * k, (c * d - a * f) * k,
    C * k, (b * g - a * h) * k, (a * e - b * d) * k,
  ];
};
/** 主軸まわりの慣性（ix, iy, iz）と主軸の向きから、機体座標の慣性テンソルを作る */
export const inertiaFromAxes = (
  ex: Vec3, ey: Vec3, ez: Vec3, ix: number, iy: number, iz: number,
): Mat3 => {
  const f = (a: keyof Vec3, b: keyof Vec3): number =>
    ix * ex[a] * ex[b] + iy * ey[a] * ey[b] + iz * ez[a] * ez[b];
  const xy = f('x', 'y');
  const xz = f('x', 'z');
  const yz = f('y', 'z');
  return [f('x', 'x'), xy, xz, xy, f('y', 'y'), yz, xz, yz, f('z', 'z')];
};
/** e に直交する 2 軸を返す */
export const perpendicularAxes = (e: Vec3): [Vec3, Vec3] => {
  const ref = Math.abs(e.y) < 0.9 ? vec(0, 1, 0) : vec(1, 0, 0);
  const p = normalize(cross(ref, e));
  return [p, cross(e, p)];
};
