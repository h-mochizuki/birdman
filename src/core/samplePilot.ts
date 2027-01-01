// サンプル飛行の自動操縦（docs/design.md 16.7）。人がまねできる指の動きとタップだけを返し、機体を直接は動かさない。
import { buildCraft } from './design/build';
import type { Design } from './design/types';
import { attitudeDeg, clamp } from './math';
import type { Input, SimState } from './physics/sim';
import { DRAG_FULL, DRAG_START } from './swipe';
import { SAMPLE_PILOT, TUNING } from './tuning';

type Config = typeof SAMPLE_PILOT;
/** したい操作。tapEvery はタップの間隔（秒）で、null はタップしない */
interface Plan { pitch: number; turn: number; tapEvery: number | null }
const IDLE: Plan = { pitch: 0, turn: 0, tapEvery: null };

const glide = (s: SimState, { glide: c }: Config): Plan => {
  if (s.phase === 'launch') return IDLE;
  const speed = Math.hypot(s.airVelocity.x, s.airVelocity.y, s.airVelocity.z);
  const pitch = s.position.y < c.flareHeight ? c.flare
    : clamp(c.speedGain * (speed - c.speed) - c.sinkGain * (s.velocity.y + c.sink), -c.limit, c.limit);
  return { pitch, turn: 0, tapEvery: null };
};
/** 折り返しを通り、右へ回って発進地点の方へ戻る */
const roundTrip = (s: SimState, { prop: c }: Config): Plan => {
  const pedal = (rpm: number): number | null => (s.turned && -s.position.z < c.stopBefore ? null : 60 / rpm);
  if (s.phase === 'launch') return { ...IDLE, tapEvery: pedal(c.rpm) };
  const { roll, yaw } = attitudeDeg(s.q);
  const speed = Math.hypot(s.airVelocity.x, s.airVelocity.y, s.airVelocity.z);
  const pitch = clamp(c.heightGain * ((s.turned ? c.back : c.cruise) - s.position.y) - c.climbGain * s.velocity.y, -c.limit, speed < c.slow ? 0 : c.limit);
  // 発進地点の方向（+Z）から、機首が右へずれている角度
  const off = ((((yaw + 180) % 360) + 540) % 360) - 180;
  const turning = s.turned && Math.abs(off) > c.straight;
  const bank = turning ? c.turnBank
    : clamp(s.turned ? c.headingGain * off : -(c.offsetGain * s.position.x + c.driftGain * s.velocity.x), -c.bankLimit, c.bankLimit);
  return { pitch, turn: clamp(c.rollGain * (bank - roll) + c.rateGain * s.omega.z, -1, 1), tapEvery: pedal(turning ? c.turnRpm : c.rpm) };
};
const dive = (s: SimState, { dive: c }: Config, flown: number): Plan =>
  (s.phase === 'launch' ? IDLE : { pitch: c.pitch, turn: 0, tapEvery: flown < c.flapAfter ? null : c.flapEvery });

/** 1 刻みごとに 1 回、その刻みの前の状態を渡して呼ぶ */
export function createSamplePilot(design: Design, config: Config = SAMPLE_PILOT): (state: SimState) => Input {
  const model = buildCraft(design);
  const plan = model.drive ? roundTrip : model.canFlap || model.sections.length === 0 ? dive : glide;
  const steps = (seconds: number): number => Math.round(seconds / TUNING.sim.dt);
  const [period, moving] = [steps(config.period), steps(config.move)];
  /** 開始点からの指のずれ px（右と上が正）。down は、触れて 12 px 以上動かした後か */
  let from = { x: 0, y: 0 };
  let to = { x: 0, y: 0 };
  let touching = false;
  let down = false;
  let nextTap = 0;
  /** 発進台を離れた刻みと、最後に目標を決めた刻み。離れるまでは指を置かない */
  let takeoff: number | null = null;
  let decided = 0;
  /** 小さなずれは 0 にし、まねするときに要る動きだけを残す */
  const px = (v: number): number => {
    const p = clamp(Math.round((v * DRAG_FULL) / config.grid) * config.grid, -DRAG_FULL, DRAG_FULL);
    return Math.abs(p) < DRAG_START ? 0 : p;
  };

  return (state) => {
    const k = Math.round(state.time / TUNING.sim.dt);
    const first = takeoff === null && state.phase !== 'launch';
    if (first) takeoff = k;
    const want = plan(state, config, takeoff === null ? 0 : (k - takeoff) * TUNING.sim.dt);
    if (first || (takeoff !== null && k - decided === period)) {
      decided = k;
      from = touching ? to : { x: 0, y: 0 };
      to = { x: px(want.turn), y: px(want.pitch) };
      touching = to.x !== 0 || to.y !== 0;
      if (!touching) down = false;
    }
    const part = Math.min(1, (k - decided + 1) / moving);
    const at = (a: number, b: number): number => Math.round(a + (b - a) * part);
    const finger = touching ? { x: at(from.x, to.x), y: at(from.y, to.y) } : { x: 0, y: 0 };
    if (touching && Math.hypot(finger.x, finger.y) >= DRAG_START) down = true;
    let taps = 0;
    if (want.tapEvery === null) nextTap = k + 1;
    else if (k >= nextTap) {
      taps = 1;
      nextTap = k + steps(want.tapEvery);
    }
    return { pitch: down ? finger.y / DRAG_FULL + 0 : 0, turn: down ? finger.x / DRAG_FULL + 0 : 0, taps };
  };
}
