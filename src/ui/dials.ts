// 画面に重ねる表示を、操縦者から読める計器と重ならない場所に置く。
import type { Design } from '../core/design/types';
import { DIAL_DIAMETER, readableInstruments } from '../core/instruments';
import { IDENTITY, vec } from '../core/math';
import { pilotCamera, projectPoint } from '../core/view';

/** 標準の場所と、class を付けたときの場所を比べ、計器との重なりが少ない方にする。同じなら標準の場所に置く */
export const avoidDials = (design: Design, aspect: number, node: HTMLElement, other: string): void => {
  const camera = pilotCamera({ position: vec(), q: IDENTITY, postureBlend: 1, bodyShift: { x: 0, z: 0 } }, design.pilot.posture, aspect);
  const { innerWidth: w, innerHeight: h } = window;
  const dials = readableInstruments(design, aspect).map((p) => {
    const at = projectPoint(p.position, camera);
    const depth = Math.max(0.2, camera.position.z - p.position.z);
    const r = ((DIAL_DIAMETER / 2) * h) / (2 * depth * Math.tan((camera.fovDeg * Math.PI) / 360));
    return { x: ((at.x + 1) / 2) * w, y: ((1 - at.y) / 2) * h, r };
  });
  const covered = (on: boolean): number => {
    node.classList.toggle(other, on);
    const b = node.getBoundingClientRect();
    return dials.filter((d) => d.x + d.r > b.left && d.x - d.r < b.right && d.y + d.r > b.top && d.y - d.r < b.bottom).length;
  };
  const normal = covered(false);
  if (normal > 0 && covered(true) >= normal) node.classList.remove(other);
};
