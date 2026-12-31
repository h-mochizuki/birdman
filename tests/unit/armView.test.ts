// 腕の羽の見え方（AC-4-06）
import { describe, expect, test } from 'vitest';
import { buildCraft, chordAt, wingHalves } from '../../src/core/design/build';
import { attachPoints, changePosture } from '../../src/core/design/edit';
import { SAMPLE_ARM } from '../../src/core/design/samples';
import type { Design, Posture, WingPart } from '../../src/core/design/types';
import { validateDesign } from '../../src/core/design/validate';
import { IDENTITY, addScaled, length, sub, vec } from '../../src/core/math';
import { armMount, shoulderPosition } from '../../src/core/physics/pilot';
import { poseCraft } from '../../src/core/physics/pose';
import { isInView, pilotCamera } from '../../src/core/view';
import { flight } from './helpers';

const POSTURES: Posture[] = ['prone', 'sit', 'legsDown'];
/** 羽の面を細かく分けた点のうち、視界に入る割合 */
const seen = (d: Design, aspect: number): number => {
  const camera = pilotCamera({ position: vec(), q: IDENTITY, postureBlend: 1, bodyShift: { x: 0, z: 0 } }, d.pilot.posture, aspect);
  let [all, visible] = [0, 0];
  for (const id of ['feather-left', 'feather-right']) {
    const w = d.parts.find((p) => p.id === id) as WingPart;
    const h = wingHalves(w)[0]!;
    for (let e = 0; e <= 1; e += 0.02) for (let c = -0.25; c <= 0.75; c += 0.05) {
      all++;
      if (isInView(addScaled(addScaled(w.position, h.span, e * h.length), h.aft, c * chordAt(w, e)), camera)) visible++;
    }
  }
  return visible / all;
};

describe('腕の羽と姿勢', () => {
  test('座る姿勢と足を下ろす姿勢では、縦でも横でも羽の一部が見える。うつ伏せでは見えない', () => {
    for (const aspect of [375 / 667, 667 / 375]) {
      expect(seen(SAMPLE_ARM, aspect)).toBe(0);
      for (const p of ['sit', 'legsDown'] as const) {
        const share = seen(changePosture(SAMPLE_ARM, p), aspect);
        expect(share, `${p} ${aspect}`).toBeGreaterThan(0.01);
        expect(share, `${p} ${aspect}`).toBeLessThan(0.6);
      }
    }
  });
  test('見える位置は、空気力の計算に使う位置と同じ', () => {
    for (const p of POSTURES) {
      const d = changePosture(SAMPLE_ARM, p);
      expect(validateDesign(d).ok).toBe(true);
      const right = d.parts.find((x) => x.id === 'feather-right')!.position;
      expect(right).toEqual(armMount(p, false));
      const { sections } = poseCraft(buildCraft(d));
      const root = sections.filter((s) => s.partId === 'feather-right').reduce((a, b) => (a.eta < b.eta ? a : b));
      expect(root.pos.z).toBeCloseTo(right.z, 6);
      expect(attachPoints(d).find((x) => x.id === 'armR')!.position).toEqual(right);
    }
  });
  test('腕の長さは、どの姿勢でも 0.6 m 前後', () => {
    for (const p of POSTURES) {
      const arm = buildCraft(changePosture(SAMPLE_ARM, p)).body.find((b) => b.segment === 'armR')!;
      expect(arm.armOut).toBe(true);
      expect(2 * length(sub(arm.flight.center, shoulderPosition(p, false)))).toBeCloseTo(0.6, 1);
    }
  });
  test('姿勢を変えて戻すと、元の位置に戻る。どの姿勢でも着水まで飛べる', () => {
    for (const p of POSTURES) {
      const d = changePosture(SAMPLE_ARM, p);
      expect(changePosture(d, 'prone').parts).toEqual(SAMPLE_ARM.parts);
      for (const m of ['run', 'push', 'catapult'] as const) expect(flight(d, m).result!.outcome, `${p} ${m}`).toBe('landed');
    }
  });
});
