// 1 回のフライトの進行（docs/design.md 6 章）
import {
  DEG, IDENTITY, type Quat, type Vec3, add, addScaled, clamp, cross, dot, integrateQuat, isFiniteVec, length,
  mat3Inverse, mat3MulVec, quatFromAxisAngle, rotate, rotateInv, scale, sub, vec,
} from '../math';
import { buildCraft } from '../design/build';
import type { Design, LaunchMethod } from '../design/types';
import { type DeepPartial, type Tuning, makeTuning } from '../tuning';
import { courseDistance } from '../course';
import { type AeroResult, computeAero, dampingRate, substepsFor } from './aero';
import { effectiveControls, stepBodyShift, stepControls } from './control';
import { launchForces } from './launch';
import { shoulderLoads } from './loads';
import { addedMass } from './mass';
import { type PosedCraft, poseCraft } from './pose';
import { type PedalState, initialPedal, stepPedal } from './propulsion';
import { type StaminaState, initialStamina, stepStamina } from './stamina';

/** pitch と turn は −1〜1（機首上げ、右が正）、taps は 1 刻み内のタップ数 */
export interface Input { pitch: number; turn: number; taps: number }
/** 初期値はすべて true。false は効果だけを消し、重量と抵抗は残す */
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
export type BodyLoadPart = 'neck' | 'spine' | 'shoulderL' | 'shoulderR' | 'hipL' | 'hipR';
export interface BodyLoad { part: BodyLoadPart; value: number; limit: number; unit: 'N' | 'N·m'; ratio: number }
export interface BreakEvent { time: number; partId: string; unit: 'whole' | 'left' | 'right' | 'front' | 'rear' }
export interface SimState {
  phase: 'launch' | 'flight' | 'ended';
  time: number;
  /** 基準点の位置と姿勢 */
  position: Vec3; q: Quat;
  /** 重心の速度（世界座標）、角速度（機体座標） */
  velocity: Vec3; omega: Vec3;
  /** 機体座標の重心 */
  cg: Vec3; mass: number;
  bodyShift: { x: number; z: number }; struggling: boolean; postureBlend: number; armAngle: number;
  controls: { partId: string; deg: number }[];
  stamina: number; exhausted: boolean;
  pedalRpm: number; propRpm: number; thrust: number; legPower: number; legTorque: number;
  /** 発進時に外から押す力と、走行抵抗 */
  externalForce: number; rollingResistance: number;
  loads: BodyLoad[]; broken: BreakEvent[]; wingFlex: { partId: string; side: 'left' | 'right'; tip: number }[];
  distance: number; turned: boolean; maxAlphaDeg: number;
}
export interface FlightResult {
  outcome: 'landed' | 'retired'; distance: number; turned: boolean; time: number;
  position: Vec3; takeoffSpeed: number;
  cause?: BodyLoad;
  impact?: { worst: BodyLoad; injury: 'none' | 'light' | 'heavy' };
  broken: BreakEvent[];
}
export interface Simulation {
  /** 必ず 1/120 秒進む */
  step(input: Input): void;
  readonly state: SimState;
  readonly result: FlightResult | null;
}

const NONE: ReadonlySet<string> = new Set();
const RPM = 60 / (2 * Math.PI);

interface Motion { p: Vec3; q: Quat; u: Vec3; w: Vec3 }

export function createSimulation(design: Design, method: LaunchMethod, options: SimOptions = {}): Simulation {
  return new FlightSimulation(design, method, options);
}

class FlightSimulation implements Simulation {
  result: FlightResult | null = null;
  private readonly t: Tuning;
  private readonly model;
  private readonly effects: Effects;
  private readonly wind: Vec3;
  private readonly method: LaunchMethod;
  /** 重心の世界位置、姿勢、機体座標の速度と角速度 */
  private m: Motion;
  private craft: PosedCraft;
  private phase: SimState['phase'];
  private time = 0;
  private blend: number;
  private shift = { x: 0, z: 0 };
  private struggling = false;
  private controlDeg: Record<string, number> = {};
  private flapTime = -1;
  private armAngle = 0;
  private pedal: PedalState = initialPedal();
  private stamina: StaminaState = initialStamina();
  private external = 0;
  private rolling = 0;
  private speed = 0;
  private takeoffSpeed = 0;
  private shoulders = { left: 0, right: 0 };
  private maxAlpha = 0;
  private distance = 0;

  constructor(design: Design, method: LaunchMethod, options: SimOptions) {
    this.t = makeTuning(options.tuning);
    this.model = buildCraft(design, this.t);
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
      this.distance = courseDistance(start.position);
      this.takeoffSpeed = length(start.velocity);
    } else {
      const q = quatFromAxisAngle(vec(1, 0, 0), design.launchPitchDeg * DEG);
      const base = vec(0, this.t.launch.height - this.model.deckY, this.t.launch.runway);
      this.m = { p: add(base, rotate(q, this.craft.mass.cg)), q, u: vec(), w: vec() };
    }
  }

  get state(): SimState {
    const { m, craft, pedal } = this;
    const limit = this.t.limits.shoulder;
    const armLoad = (part: BodyLoadPart, value: number): BodyLoad => ({ part, value, limit, unit: 'N·m', ratio: value / limit });
    return {
      phase: this.phase, time: this.time,
      position: this.basePosition(), q: { ...m.q },
      velocity: rotate(m.q, m.u), omega: { ...m.w },
      cg: { ...craft.mass.cg }, mass: craft.mass.mass,
      bodyShift: { ...this.shift }, struggling: this.struggling, postureBlend: this.blend, armAngle: this.armAngle,
      controls: this.model.controls.map((c) => ({ partId: c.part.id, deg: this.controlDeg[c.part.id] ?? 0 })),
      stamina: this.stamina.value, exhausted: this.stamina.exhausted,
      pedalRpm: pedal.pedal * RPM, propRpm: pedal.prop * RPM, thrust: pedal.thrust,
      legPower: pedal.legPower, legTorque: pedal.legTorque,
      externalForce: this.external, rollingResistance: this.rolling,
      loads: [armLoad('shoulderL', this.shoulders.left), armLoad('shoulderR', this.shoulders.right)],
      broken: [], wingFlex: [],
      distance: this.distance, turned: false, maxAlphaDeg: this.maxAlpha / DEG,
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
    if (this.phase === 'flight') this.checkEnd();
  }

  private basePosition(): Vec3 {
    return sub(this.m.p, rotate(this.m.q, this.craft.mass.cg));
  }
  private pose(armRate: number): PosedCraft {
    return poseCraft(this.model, { postureBlend: this.blend, bodyShift: this.shift, armAngle: this.armAngle, armRate });
  }

  /** 体力、漕ぎ、舵、体重移動、腕を更新し、要素の位置を求め直す */
  private updatePilot(intent: { pitch: number; turn: number }, taps: number, dt: number): void {
    const { model, t } = this;
    const flying = this.phase === 'flight';
    if (flying && this.blend < 1) this.blend = Math.min(1, this.blend + dt / t.launch.transitionTime);

    const effective = effectiveControls(model, NONE);
    this.controlDeg = stepControls(model, this.controlDeg, intent, NONE, dt);
    const shiftIntent = flying && model.design.pilot.mobility > 0
      ? { pitch: effective.pitch ? 0 : intent.pitch, turn: effective.turn ? 0 : intent.turn } : { pitch: 0, turn: 0 };
    this.shift = stepBodyShift(model, this.shift, shiftIntent, effective, dt);
    const shiftEffort = Math.max(Math.abs(shiftIntent.pitch), Math.abs(shiftIntent.turn));
    this.struggling = shiftEffort > 0;

    const canPush = this.blend >= 1 && !this.stamina.exhausted;
    const airspeed = Math.max(0, -(this.m.u.z - rotateInv(this.m.q, this.wind).z));
    this.pedal = stepPedal(model, model.drive, this.pedal, taps, canPush, airspeed, dt);

    let flaps = 0;
    if (flying && model.canFlap && taps > 0 && this.flapTime < 0 && !this.stamina.exhausted) {
      this.flapTime = 0;
      flaps = 1;
    }
    const before = this.armAngle;
    this.updateArms(dt);

    this.stamina = stepStamina(this.stamina, {
      legPower: this.pedal.legPower, irregularity: this.pedal.irregularity,
      controlEffort: Math.max(effective.pitch ? Math.abs(intent.pitch) : 0, effective.turn ? Math.abs(intent.turn) : 0),
      shiftEffort, steering: intent.pitch !== 0 || intent.turn !== 0,
      armLoad: Math.max(this.shoulders.left, this.shoulders.right) / t.limits.shoulder,
      flaps, sinceTap: this.flapTime >= 0 ? 0 : this.pedal.sinceTap,
    }, t, dt);
    this.craft = this.pose((this.armAngle - before) / dt);
  }

  private updateArms(dt: number): void {
    const a = this.t.arm;
    const holding = this.model.body.some((b) => b.armOut);
    if (this.stamina.exhausted && holding) {
      this.flapTime = -1;
      this.armAngle = Math.min(a.collapseDeg, this.armAngle + a.collapseRateDeg * dt);
      return;
    }
    if (this.flapTime < 0) return;
    this.flapTime += dt;
    if (this.flapTime >= a.flapTime) {
      this.flapTime = -1;
      this.armAngle = 0;
    } else {
      this.armAngle = -a.flapDeg * Math.sin((Math.PI * this.flapTime) / a.flapTime) ** 2;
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
    const f = launchForces(this.method, this.speed, mass, this.model.partsMass, -force.z, force.y, t.launch.mu, t);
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
      this.distance = courseDistance(base);
    }
  }

  private stepFlight(dt: number): void {
    const { t } = this;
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

    const speed = length(sub(this.m.u, rotateInv(this.m.q, this.wind)));
    const n = substepsFor(
      dampingRate(this.craft, speed, linear, vec(eff[0], eff[4], eff[8])), dt, t,
    );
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
    this.distance = courseDistance(this.basePosition());
  }

  private updateLoads(aero: AeroResult, felt: Vec3, dt: number): void {
    const now = shoulderLoads(this.craft, aero, felt, this.blend);
    const k = 1 - Math.exp(-dt / this.t.loadLag);
    this.shoulders = {
      left: this.shoulders.left + (now.left - this.shoulders.left) * k,
      right: this.shoulders.right + (now.right - this.shoulders.right) * k,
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
    const touching = this.craft.contacts.some((c) => m.p.y + dot(sub(c.pos, cg), up) <= 0);
    if (!touching && this.time < this.t.rules.maxFlightTime) return;
    this.phase = 'ended';
    this.result = {
      outcome: 'landed', distance: this.distance, turned: false, time: this.time,
      position: this.basePosition(), takeoffSpeed: this.takeoffSpeed, broken: [],
    };
  }
}

/** 水平に、前方へ速さ speed で飛ぶ開始状態 */
export const levelStart = (speed: number, height: number, pitchDeg = 0): StartState => ({
  position: vec(0, height, 0), velocity: vec(0, 0, -speed),
  q: pitchDeg === 0 ? IDENTITY : quatFromAxisAngle(vec(1, 0, 0), pitchDeg * DEG), omega: vec(),
});
