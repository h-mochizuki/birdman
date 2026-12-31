import type { Design, Part, WingPart } from '../../src/core/design/types';
import { attitudeDeg } from '../../src/core/math';
import { type SimOptions, type SimState, type Simulation, createSimulation } from '../../src/core/physics/sim';
import type { LaunchMethod } from '../../src/core/design/types';

export interface Pilot { (s: SimState): { pitch?: number; turn?: number } }
export const idle = { pitch: 0, turn: 0, taps: 0 };

export const edit = (d: Design, f: (d: Design, part: <T extends Part>(id: string) => T) => void): Design => {
  const c = structuredClone(d);
  f(c, <T extends Part>(id: string) => c.parts.find((p) => p.id === id) as T);
  return c;
};
export const speedOf = (s: SimState): number => Math.hypot(s.velocity.x, s.velocity.y, s.velocity.z);

/** seconds 秒、または着水まで進める。hz はタップの速さ */
export function run(sim: Simulation, seconds: number, o: { pilot?: Pilot; hz?: number; each?: (s: SimState) => void } = {}): SimState {
  const n = Math.round(seconds * 120);
  let next = 0;
  for (let i = 0; i < n && !sim.result; i++) {
    const c = o.pilot?.(sim.state) ?? {};
    let taps = 0;
    if (o.hz && i / 120 >= next) { taps = 1; next += 1 / o.hz; }
    sim.step({ pitch: c.pitch ?? 0, turn: c.turn ?? 0, taps });
    o.each?.(sim.state);
  }
  return sim.state;
}
export const flight = (d: Design, m: LaunchMethod, o: Parameters<typeof run>[2] & { options?: SimOptions } = {}): Simulation => {
  const sim = createSimulation(d, m, o.options);
  run(sim, 1000, o);
  return sim;
};
export const pitchOf = (s: SimState): number => attitudeDeg(s.q).pitch;
export const rollOf = (s: SimState): number => attitudeDeg(s.q).roll;
export const mainWing = (over: Partial<WingPart> = {}): WingPart => ({
  id: 'wing', name: '翼', type: 'wing', attach: { kind: 'harness' }, position: { x: 0, y: 0, z: 0 },
  rotationDeg: { x: 0, y: 0, z: 0 }, side: 'both', span: 10, chord: 1, taper: 1, airfoil: 'symmetric', dihedralDeg: 0,
  material: 'carbon', spar: 1, ...over,
});
export const designOf = (parts: Part[], posture: Design['pilot']['posture'] = 'prone'): Design => ({
  schema: 1, id: 'test', name: '試験機', pilot: { posture, mobility: 1 }, launchPitchDeg: 0, parts,
});
