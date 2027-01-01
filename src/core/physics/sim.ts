// 1 回のフライトの進行（docs/design.md 6 章）
import {
  DEG, IDENTITY, type Quat, type Vec3, add, addScaled, clamp, cross, dot, integrateQuat, isFiniteVec, length,
  mat3Inverse, mat3MulVec, quatFromAxisAngle, rotate, rotateInv, scale, sub, vec,
} from '../math';
import { type BreakEvent, type CraftModel, buildCraft } from '../design/build';
import type { Design, LaunchMethod } from '../design/types';
import { type DeepPartial, type Tuning, makeTuning } from '../tuning';
import { type CourseState, type TurnCrossing, advanceCourse, courseDistance } from '../course';
import { type AeroResult, computeAero, motionRate, substepsFor } from './aero';
import { effectiveControls, stepBodyShift, stepControls } from './control';
import { launchForces } from './launch';
import { type Impact, waterImpact } from './impact';
import {
  type ArmLoads, BODY_LOAD_PARTS, type BodyLoad, type BodyValues, NO_ARM_LOADS, type PartLoad, applyDamage, bodyLoad, bodyLoads, partLoads,
  stepFlex, transmissionLoad,
} from './loads';
import { addedMass } from './mass';
import { type PosedCraft, type PoseState, poseCraft, updateFlex } from './pose';
import { type PedalState, initialPedal, stepPedal } from './propulsion';
import { type StaminaState, initialStamina, stepStamina } from './stamina';

export type { TurnCrossing } from '../course';
export type { BreakEvent } from '../design/build';
export type { BodyLoad, BodyLoadPart, PartLoad } from './loads';

/** pitch と turn は −1〜1（機首上げ、右が正）、taps は 1 刻み内のタップ数 */
export interface Input { pitch: number; turn: number; taps: number }
/** 初期値はすべて true。false は効果だけを消し、重量と抵抗は残す。damage は、機体の破損と人体の損傷によるリタイアの両方 */
export interface Effects {
  wheelRolling: boolean; floatCushion: boolean; groundEffect: boolean;
  wakeInterference: boolean; propWash: boolean; wingFlex: boolean; damage: boolean;
}
export const ALL_EFFECTS: Effects = Object.freeze({
  wheelRolling: true, floatCushion: true, groundEffect: true, wakeInterference: true, propWash: true, wingFlex: true, damage: true,
});
export interface StartState { position: Vec3; velocity: Vec3; q: Quat; omega: Vec3 }
export interface SimOptions {
  /** 空気が動く速度（世界座標）。大きさは 3 m/s に制限する */
  wind?: Vec3;
  tuning?: DeepPartial<Tuning>;
  effects?: Partial<Effects>;
  /** 発進を省いて空中から始める */
  start?: StartState;
}
export interface SimState {
  phase: 'launch' | 'flight' | 'ended';
  time: number;
  /** 基準点の位置と姿勢 */
  position: Vec3; q: Quat;
  /** 重心の速度（世界座標）、角速度（機体座標） */
  velocity: Vec3; omega: Vec3;
  /** 重心の、空気に対する速度（機体座標） */
  airVelocity: Vec3;
  /** 機体座標の重心 */
  cg: Vec3; mass: number;
  bodyShift: { x: number; z: number }; struggling: boolean; postureBlend: number; armAngle: number;
  controls: { partId: string; deg: number }[];
  stamina: number; exhausted: boolean;
  pedalRpm: number; propRpm: number; thrust: number; legPower: number; legTorque: number;
  /** 発進時に外から押す力と、走行抵抗 */
  externalForce: number; rollingResistance: number;
  /** 直前の刻みで、タップを漕ぎと数えられたか。ペダルがあり、姿勢の移行が終わり、体力が残っていた */
  canPedal: boolean;
  loads: BodyLoad[]; partLoads: PartLoad[]; broken: BreakEvent[]; wingFlex: { partId: string; side: 'left' | 'right'; tip: number }[];
  /** lastCrossing は、折り返しの線を発進地点の側から越えた、最後の記録 */
  distance: number; turned: boolean; lastCrossing: TurnCrossing | null; maxAlphaDeg: number;
}
export interface FlightResult {
  outcome: 'landed' | 'retired'; distance: number; turned: boolean; time: number;
  position: Vec3; takeoffSpeed: number;
  cause?: BodyLoad;
  impact?: Impact;
  broken: BreakEvent[];
}
export interface Simulation {
  /** 必ず 1/120 秒進む */
  step(input: Input): void;
  readonly state: SimState;
  readonly result: FlightResult | null;
}

const RPM = 60 / (2 * Math.PI);

interface Motion { p: Vec3; q: Quat; u: Vec3; w: Vec3 }

export function createSimulation(design: Design, method: LaunchMethod, options: SimOptions = {}): Simulation {
  return new FlightSimulation(design, method, options);
}

class FlightSimulation implements Simulation {
  result: FlightResult | null = null;
  private readonly t: Tuning;
  /** 壊れる前の機体と、壊れた分を除いた機体 */
  private readonly intact: CraftModel;
  private model: CraftModel;
  private readonly effects: Effects;
  private readonly wind: Vec3;
  private readonly method: LaunchMethod;
  /** 重心の世界位置、姿勢、機体座標の速度と角速度 */
  private m: Motion;
  private craft: PosedCraft;
  private lastPose: PoseState | null = null;
  private phase: SimState['phase'];
  private time = 0;
  private blend: number;
  private shift = { x: 0, z: 0 };
  private struggling = false;
  private controlDeg: Record<string, number> = {};
  private flapTime = -1;
  private armAngle = 0;
  /** 腕の角度の速さ（度/秒、上が正）と、直前の刻みの腕の負荷 */
  private armRate = 0;
  private arms: ArmLoads = NO_ARM_LOADS;
  private pedal: PedalState = initialPedal();
  private canPedal = false;
  private stamina: StaminaState = initialStamina();
  private external = 0;
  private rolling = 0;
  private speed = 0;
  private takeoffSpeed = 0;
  /** 0.1 秒の遅れをかけた、人体と機体の負荷 */
  private body: BodyValues = { neck: 0, spine: 0, shoulderL: 0, shoulderR: 0, hipL: 0, hipR: 0 };
  private parts: PartLoad[] = [];
  private broken: BreakEvent[] = [];
  /** 翼端のたわみ m（CraftModel.flexes の順） */
  private flex: number[] = [];
  private maxAlpha = 0;
  private distance = 0;
  private course: CourseState = { turned: false, lastCrossing: null };

  constructor(design: Design, method: LaunchMethod, options: SimOptions) {
    this.t = makeTuning(options.tuning);
    this.intact = buildCraft(design, this.t);
    this.model = this.intact;
    this.effects = { ...ALL_EFFECTS, ...options.effects };
    this.method = method;
    const wind = options.wind ?? vec();
    const strength = length(wind);
    this.wind = strength > this.t.env.maxWind ? scale(wind, this.t.env.maxWind / strength) : { ...wind };
    const { start } = options;
    this.blend = start || method !== 'run' ? 1 : 0;
    this.phase = start ? 'flight' : 'launch';
    this.craft = this.pose(0);
    if (start) {
      this.m = {
        p: add(start.position, rotate(start.q, this.craft.mass.cg)), q: start.q,
        u: rotateInv(start.q, start.velocity), w: { ...start.omega },
      };
      this.distance = courseDistance(start.position, false, this.t.rules);
      this.takeoffSpeed = length(start.velocity);
    } else {
      const q = quatFromAxisAngle(vec(1, 0, 0), design.launchPitchDeg * DEG);
      const base = vec(0, this.t.launch.height - this.model.deckY, this.t.launch.runway);
      this.m = { p: add(base, rotate(q, this.craft.mass.cg)), q, u: vec(), w: vec() };
    }
  }

  get state(): SimState {
    const { m, craft, pedal } = this;
    return {
      phase: this.phase, time: this.time,
      position: this.basePosition(), q: { ...m.q },
      velocity: rotate(m.q, m.u), omega: { ...m.w }, airVelocity: this.airVelocity(),
      cg: { ...craft.mass.cg }, mass: craft.mass.mass,
      bodyShift: { ...this.shift }, struggling: this.struggling, postureBlend: this.blend, armAngle: this.armAngle,
      controls: this.model.controls.map((c) => ({ partId: c.part.id, deg: this.controlDeg[c.part.id] ?? 0 })),
      stamina: this.stamina.value, exhausted: this.stamina.exhausted,
      pedalRpm: pedal.pedal * RPM, propRpm: pedal.prop * RPM, thrust: pedal.thrust,
      legPower: pedal.legPower, legTorque: pedal.legTorque,
      externalForce: this.external, rollingResistance: this.rolling, canPedal: this.canPedal,
      loads: BODY_LOAD_PARTS.map((p) => bodyLoad(p, this.body[p], this.t)), partLoads: this.parts.map((p) => ({ ...p })),
      broken: this.broken.map((b) => ({ ...b })), wingFlex: this.model.flexes.map((h, i) => ({ partId: h.partId, side: h.side, tip: this.flex[i] ?? 0 })),
      distance: this.distance, turned: this.course.turned,
      lastCrossing: this.course.lastCrossing && { ...this.course.lastCrossing }, maxAlphaDeg: this.maxAlpha / DEG,
    };
  }

  step(input: Input): void {
    if (this.phase === 'ended') return;
    const { dt } = this.t.sim;
    const intent = { pitch: clamp(input.pitch, -1, 1), turn: clamp(input.turn, -1, 1) };
    this.time += dt;

    this.updatePilot(intent, input.taps, dt);
    if (this.phase === 'launch') this.stepLaunch(dt);
    else this.stepFlight(dt);
    this.checkFinite();
    if (this.effects.damage) this.checkDamage();
    if (this.phase === 'flight') this.checkEnd();
  }

  private airVelocity(): Vec3 {
    return sub(this.m.u, rotateInv(this.m.q, this.wind));
  }

  private basePosition(): Vec3 {
    return sub(this.m.p, rotate(this.m.q, this.craft.mass.cg));
  }
  private pose(armRate: number): PosedCraft {
    const next: PoseState = {
      postureBlend: this.blend, bodyShift: this.shift, armAngle: this.armAngle, armRate, flex: this.flex,
    };
    const p = this.lastPose;
    const still = p !== null && p.postureBlend === next.postureBlend && p.armAngle === next.armAngle && p.armRate === next.armRate
      && p.bodyShift.x === next.bodyShift.x && p.bodyShift.z === next.bodyShift.z;
    this.lastPose = next;
    return still ? updateFlex(this.craft, next) : poseCraft(this.model, next);
  }

  /** 体力、漕ぎ、舵、体重移動、腕を更新し、要素の位置を求め直す */
  private updatePilot(intent: { pitch: number; turn: number }, taps: number, dt: number): void {
    const { model, t } = this;
    const flying = this.phase === 'flight';
    if (flying && this.blend < 1) this.blend = Math.min(1, this.blend + dt / t.launch.transitionTime);

    const effective = effectiveControls(model, model.lost);
    this.controlDeg = stepControls(model, this.controlDeg, intent, model.lost, dt);
    const shiftIntent = flying && model.design.pilot.mobility > 0
      ? { pitch: effective.pitch ? 0 : intent.pitch, turn: effective.turn ? 0 : intent.turn } : { pitch: 0, turn: 0 };
    this.shift = stepBodyShift(model, this.shift, shiftIntent, effective, dt);
    const shiftEffort = Math.max(Math.abs(shiftIntent.pitch), Math.abs(shiftIntent.turn));
    this.struggling = shiftEffort > 0;

    const canPush = this.blend >= 1 && !this.stamina.exhausted;
    // 体力とペダルは、この後の計算で失われることがある。数えた時の値を残す
    this.canPedal = model.hasPedal && canPush;
    const airspeed = Math.max(0, -this.airVelocity().z);
    this.pedal = stepPedal(model, model.drive, this.pedal, taps, canPush, airspeed, dt);

    let flaps = 0;
    if (flying && model.canFlap && taps > 0 && this.flapTime < 0 && !this.stamina.exhausted) {
      this.flapTime = 0;
      flaps = 1;
    }
    this.updateArms(dt);

    this.stamina = stepStamina(this.stamina, {
      legPower: this.pedal.legPower, irregularity: this.pedal.irregularity,
      controlEffort: Math.max(effective.pitch ? Math.abs(intent.pitch) : 0, effective.turn ? Math.abs(intent.turn) : 0),
      shiftEffort, steering: intent.pitch !== 0 || intent.turn !== 0,
      armLoad: Math.max(this.body.shoulderL, this.body.shoulderR) / t.limits.shoulder,
      flaps, sinceTap: this.flapTime >= 0 ? 0 : this.pedal.sinceTap,
    }, t, dt);
    this.craft = this.pose(this.armRate);
  }

  /**
   * 腕の角度を進める。動く速さは、翼に働く力に逆らって腕が出せる力で決まる。
   * 決めた速さで必ず動かすと、大きな翼を付けた腕が、出せるはずのない仕事をする
   */
  private updateArms(dt: number): void {
    const a = this.t.arm;
    const holding = this.model.body.some((b) => b.armOut);
    const before = this.armAngle;
    let target = 0;
    let strength = this.t.limits.shoulder;
    if (this.stamina.exhausted && holding) {
      // 支える力がなくなり、翼に押されて上へ折れる
      this.flapTime = -1;
      target = Math.min(a.collapseDeg, before + a.collapseRateDeg * dt);
      strength = 0;
    } else if (this.flapTime >= 0) {
      this.flapTime += dt;
      if (this.flapTime < a.flapTime) target = -a.flapDeg * Math.sin((Math.PI * this.flapTime) / a.flapTime) ** 2;
      else if (before === 0) this.flapTime = -1;
    }
    let rate = (target - before) / dt;
    if (this.arms.damping > 0) {
      const at = (moment: number): number => this.armRate + (this.arms.up - moment) / this.arms.damping / DEG;
      rate = strength === 0 ? Math.min(rate, Math.max(0, at(0))) : clamp(rate, Math.min(0, at(strength)), Math.max(0, at(-strength)));
    }
    this.armRate = rate;
    this.armAngle = before + rate * dt;
    if (this.flapTime >= a.flapTime && Math.abs(this.armAngle) < 1e-9) {
      this.flapTime = -1;
      this.armAngle = 0;
    }
  }

  private aeroAt(m: Motion): AeroResult {
    const controls: Record<string, number> = {};
    for (const id in this.controlDeg) controls[id] = this.controlDeg[id]! * DEG;
    return computeAero(this.craft, {
      velocity: m.u, omega: m.w, wind: rotateInv(m.q, this.wind), up: rotateInv(m.q, vec(0, 1, 0)), cgHeight: m.p.y,
      controls, thrust: this.pedal.thrust, propId: this.model.drive?.prop.id ?? null,
      groundEffect: this.effects.groundEffect, wakeInterference: this.effects.wakeInterference, propWash: this.effects.propWash,
    });
  }
  /** プロペラの推力と、重心まわりのモーメント */
  private propForce(): { force: Vec3; moment: Vec3 } {
    const drive = this.model.drive;
    const prop = drive && this.craft.props.find((p) => p.partId === drive.prop.id);
    if (!prop || this.pedal.thrust === 0) return { force: vec(), moment: vec() };
    const force = scale(prop.forward, this.pedal.thrust);
    return { force, moment: cross(sub(prop.pos, this.craft.mass.cg), force) };
  }

  private stepLaunch(dt: number): void {
    const { m, t } = this;
    const { mass, cg } = this.craft.mass;
    m.u = rotateInv(m.q, vec(0, 0, -this.speed));
    const aero = this.aeroAt(m);
    const force = rotate(m.q, add(aero.force, this.propForce().force));
    const mu = this.effects.wheelRolling && this.model.deckWheels.length > 0 ? t.launch.muWheel : t.launch.mu;
    const f = launchForces(this.method, this.speed, mass, this.model.partsMass, -force.z, force.y, mu, t);
    this.external = f.external;
    this.rolling = f.rolling;
    this.updateLoads(aero, rotateInv(m.q, vec(0, t.env.g, -f.accel)), dt);

    const base = this.basePosition();
    const cap = this.method === 'catapult' ? t.launch.catapult.maxSpeed : Infinity;
    const next = Math.min(Math.max(0, this.speed + f.accel * dt), Math.max(cap, this.speed));
    base.z -= ((this.speed + next) / 2) * dt;
    this.speed = next;
    m.u = rotateInv(m.q, vec(0, 0, -this.speed));
    m.p = add(base, rotate(m.q, cg));
    if (base.z <= 0) {
      this.phase = 'flight';
      this.takeoffSpeed = this.speed;
      this.external = 0;
      this.rolling = 0;
      this.distance = courseDistance(base, false, this.t.rules);
    }
  }

  private stepFlight(dt: number): void {
    const { t } = this;
    const from = this.basePosition();
    const { mass, cg, inertia } = this.craft.mass;
    const extra = addedMass(this.craft.sections, cg, t.env.rho);
    const linear = vec(mass + extra.linear.x, mass + extra.linear.y, mass + extra.linear.z);
    const eff = inertia.slice() as typeof inertia;
    eff[0] += extra.angular.x;
    eff[4] += extra.angular.y;
    eff[8] += extra.angular.z;
    const inverse = mat3Inverse(eff);
    const prop = this.propForce();

    const rate = (s: Motion, aero: AeroResult): { du: Vec3; dw: Vec3 } => {
      const gravity = rotateInv(s.q, vec(0, -mass * t.env.g, 0));
      const F = sub(add(add(aero.force, prop.force), gravity), scale(cross(s.w, s.u), mass));
      const T = sub(add(aero.moment, prop.moment), cross(s.w, mat3MulVec(inertia, s.w)));
      return { du: vec(F.x / linear.x, F.y / linear.y, F.z / linear.z), dw: mat3MulVec(inverse, T) };
    };

    const air = this.airVelocity();
    const n = substepsFor(motionRate(this.craft, air, this.m.w, linear, inverse), dt, t);
    const h = dt / n;
    let last: AeroResult | null = null;
    for (let i = 0; i < n; i++) {
      const s = this.m;
      const k1 = rate(s, this.aeroAt(s));
      const mid: Motion = {
        p: addScaled(s.p, rotate(s.q, s.u), h / 2),
        q: integrateQuat(s.q, s.q, s.w, h / 2),
        u: addScaled(s.u, k1.du, h / 2),
        w: addScaled(s.w, k1.dw, h / 2),
      };
      last = this.aeroAt(mid);
      const k2 = rate(mid, last);
      this.m = {
        p: addScaled(s.p, rotate(mid.q, mid.u), h),
        q: integrateQuat(s.q, mid.q, mid.w, h),
        u: addScaled(s.u, k2.du, h),
        w: addScaled(s.w, k2.dw, h),
      };
    }
    if (last) {
      this.updateLoads(last, scale(add(last.force, prop.force), 1 / mass), dt);
      this.maxAlpha = Math.max(this.maxAlpha, last.wingAlpha);
    }
    const to = this.basePosition();
    this.course = advanceCourse(this.course, from, to, this.time, t.rules);
    this.distance = courseDistance(to, this.course.turned, t.rules);
  }

  private updateLoads(aero: AeroResult, felt: Vec3, dt: number): void {
    const { model, craft, pedal } = this;
    const propId = model.drive?.prop.id ?? null;
    const now = bodyLoads(craft, aero, felt, this.blend, this.shift, pedal.thrust, propId);
    this.arms = now.arms;
    if (this.effects.wingFlex) this.flex = stepFlex(craft, aero, felt, this.flex, dt);
    const k = 1 - Math.exp(-dt / this.t.loadLag);
    for (const p of BODY_LOAD_PARTS) this.body[p] += (now.values[p] - this.body[p]) * k;
    const pressure = 0.5 * this.t.env.rho * length(this.airVelocity()) ** 2;
    const before = this.parts;
    this.parts = partLoads(craft, aero, felt, pedal.thrust, propId, pressure, this.controlDeg);
    this.parts.forEach((p, i) => {
      const old = before[i]?.partId === p.partId && before[i]?.unit === p.unit
        ? before[i] : before.find((b) => b.partId === p.partId && b.unit === p.unit);
      p.value = (old?.value ?? 0) + (p.value - (old?.value ?? 0)) * k;
      p.ratio = p.value / p.limit;
    });
    // 伝達部は遅れをかけず、脚の力そのもので判定する
    const drive = transmissionLoad(model, pedal.legTorque, pedal.irregularity);
    if (drive) this.parts.push(drive);
  }

  /** 限界を超えたパーツを壊し、人体の限界を超えていれば飛行を終える */
  private checkDamage(): void {
    const over = this.parts.filter((p) => p.ratio > 1);
    if (over.length > 0) {
      this.broken = [...this.broken, ...over.map((p) => ({ time: this.time, partId: p.partId, unit: p.unit }))];
      this.model = applyDamage(this.intact, this.broken);
      this.parts = this.parts.filter((p) => p.ratio <= 1 && !this.model.lost.has(p.partId));
      // 重心は飛ぶが、機体そのものの位置と動きは変えない
      const base = this.basePosition();
      const before = this.craft.mass.cg;
      this.lastPose = null;
      this.craft = this.pose(this.armRate);
      const { cg } = this.craft.mass;
      this.m = { ...this.m, p: add(base, rotate(this.m.q, cg)), u: add(this.m.u, cross(this.m.w, sub(cg, before))) };
    }
    const worst = BODY_LOAD_PARTS.map((p) => bodyLoad(p, this.body[p], this.t)).reduce((a, b) => (b.ratio > a.ratio ? b : a));
    if (worst.ratio > 1) this.finish({ outcome: 'retired', cause: worst });
  }
  private finish(how: Pick<FlightResult, 'outcome' | 'cause' | 'impact'>): void {
    this.phase = 'ended';
    this.result = {
      ...how, distance: this.distance, turned: this.course.turned, time: this.time,
      position: this.basePosition(), takeoffSpeed: this.takeoffSpeed, broken: this.broken.map((b) => ({ ...b })),
    };
  }

  private checkFinite(): void {
    const { m } = this;
    if (isFiniteVec(m.p) && isFiniteVec(m.u) && isFiniteVec(m.w) && Number.isFinite(m.q.w)) return;
    throw new Error('飛行の計算で有限でない値が生じました');
  }

  private checkEnd(): void {
    const { m } = this;
    const cg = this.craft.mass.cg;
    const up = rotateInv(m.q, vec(0, 1, 0));
    const base = dot(cg, up);
    const touching = this.craft.contacts.some((c) => m.p.y - base + dot(c.pos, up) <= 0);
    if (!touching && this.time < this.t.rules.maxFlightTime) return;
    this.finish({
      outcome: 'landed',
      impact: waterImpact(this.craft, m.q, m.p, rotate(m.q, m.u), this.blend, this.shift, this.effects.floatCushion),
    });
  }
}

/** 水平に、前方へ速さ speed で飛ぶ開始状態 */
export const levelStart = (speed: number, height: number, pitchDeg = 0): StartState => ({
  position: vec(0, height, 0), velocity: vec(0, 0, -speed),
  q: pitchDeg === 0 ? IDENTITY : quatFromAxisAngle(vec(1, 0, 0), pitchDeg * DEG), omega: vec(),
});
