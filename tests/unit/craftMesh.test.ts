// 機体の見た目の形。描画の環境がなくても作れる範囲を確かめる。
import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { SAMPLE_ARM, SAMPLE_GLIDER } from '../../src/core/design/samples';
import { IDENTITY, vec } from '../../src/core/math';
import type { CraftFrame } from '../../src/core/view';
import { CraftMesh } from '../../src/render/craftMesh';

/** 閉じた面の体積。面の表が外を向くと正になる */
const volume = (g: THREE.BufferGeometry): number => {
  const p = g.getAttribute('position');
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let v = 0;
  for (let i = 0; i < p.count; i += 3) v += a.fromBufferAttribute(p, i).dot(b.fromBufferAttribute(p, i + 1).cross(c.fromBufferAttribute(p, i + 2))) / 6;
  return v;
};
const frame = (time: number, broken: CraftFrame['broken']): CraftFrame => ({
  position: vec(0, 20, 0), q: IDENTITY, bodyShift: { x: 0, z: 0 }, postureBlend: 1, armAngle: 0, struggling: false, controls: [], wingFlex: [],
  broken, airVelocity: vec(0, 0, -8), pedalAngle: 0, propAngle: 0, propRpm: 0, time,
});

test('翼と舵の面は、左右の翼と垂直尾翼のどれでも、表が外を向く', () => {
  for (const d of [SAMPLE_GLIDER, SAMPLE_ARM]) {
    const seen = new Set<string>();
    new CraftMesh(d).group.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o.userData.tag?.eta === undefined) return;
      seen.add(`${o.userData.tag.owner}/${o.userData.tag.unit}`);
      expect(volume(o.geometry), JSON.stringify(o.userData.tag)).toBeGreaterThan(0);
    });
    expect(seen.size).toBeGreaterThan(2);
  }
});

describe('壊れたパーツの表示', () => {
  const left = { time: 2, partId: 'wing', unit: 'left' as const };
  const tail = { time: 4, partId: 'boom', unit: 'rear' as const };
  const hidden = (m: CraftMesh): string[] => {
    const out = new Set<string>();
    m.group.traverse((o) => { if (o.userData.hidden) out.add(`${o.userData.tag.owner}/${o.userData.tag.unit}`); });
    return [...out];
  };
  test('時刻を戻すと元の形に戻り、落ちた部品も消える', () => {
    const m = new CraftMesh(SAMPLE_GLIDER);
    m.update(frame(2.05, [left]), false, 1);
    expect(hidden(m)).toContain('wing/left');
    expect(m.debris.children.length).toBeGreaterThan(0);
    m.update(frame(4.05, [left, tail]), false, 1);
    expect(hidden(m)).toContain('boom/rear');
    m.update(frame(3, [left]), false, 1);
    expect(hidden(m)).toContain('wing/left');
    expect(hidden(m)).not.toContain('boom/rear');
    m.update(frame(1, []), false, 1);
    expect(hidden(m)).toEqual([]);
    expect(m.debris.children).toHaveLength(0);
  });
  test('壊れた後の時刻へ飛ぶと、壊れた形になり、落ちる部品は出ない', () => {
    const m = new CraftMesh(SAMPLE_GLIDER);
    m.update(frame(9, [left]), false, 1);
    expect(hidden(m)).toContain('wing/left');
    expect(m.debris.children).toHaveLength(0);
    // 別のフライトで、同じ数の別のパーツが壊れた場合
    m.update(frame(4.05, [tail]), false, 1);
    expect(hidden(m)).not.toContain('wing/left');
    expect(hidden(m)).toContain('boom/rear');
  });
});
