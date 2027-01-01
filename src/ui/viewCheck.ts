// 視界の確認（docs/design.md 16.5）。飛行と同じカメラと、計器を読めるかの判定を使う。
import { type Design } from '../core/design/types';
import { instrumentText, instrumentLegibility, instrumentValues } from '../core/instruments';
import { DEG, quatFromAxisAngle, quatMul, vec } from '../core/math';
import { type CraftFrame, type ViewCamera, pilotCamera } from '../core/view';
import type { Screen } from '../app/router';
import type { AppContext } from './context';
import { commandBar } from './commandBar';
import { button, el } from './dom';

export interface ViewCheckScreen extends Screen { view(): ViewCamera; pose(): CraftFrame }

export const viewCheckScreen = (ctx: AppContext, design: Design): ViewCheckScreen => {
  const tilt = { pitch: 0, roll: 0 };
  ctx.stage.show(design);
  const pose = (): CraftFrame => ({
    // 右への傾きを正とする
    position: vec(0, 8, -40), q: quatMul(quatFromAxisAngle(vec(1, 0, 0), tilt.pitch * DEG), quatFromAxisAngle(vec(0, 0, 1), -tilt.roll * DEG)),
    bodyShift: { x: 0, z: 0 }, postureBlend: 1, armAngle: 0, struggling: false, controls: [], wingFlex: [], broken: [],
    airVelocity: vec(0, 0, -8), pedalAngle: 0.6, propAngle: 0.5, propRpm: 0, time: 0,
  });
  const view = (): ViewCamera => pilotCamera(pose(), design.pilot.posture, ctx.stage.aspect);
  const slider = (key: 'pitch' | 'roll', name: string, max: number): HTMLElement => {
    const text = el('b', {});
    const input = el('input', { type: 'range', min: -max, max, step: 1, value: 0, testid: `tilt-${key}`, 'aria-label': name });
    const sync = (): void => {
      tilt[key] = input.valueAsNumber;
      const v = tilt[key];
      text.textContent = v === 0 ? '0 度' : `${key === 'pitch' ? (v > 0 ? '上' : '下') : v > 0 ? '右' : '左'} ${Math.abs(v)} 度`;
      update();
    };
    input.addEventListener('input', sync);
    queueMicrotask(sync);
    return el('label', { class: 'tilt' }, el('span', {}, name, text), input);
  };
  const instruments = design.parts.filter((p) => p.type === 'instrument');
  const rows = instruments.map((p) => ({ p, node: el('b', { testid: `instrument-${p.id}` }) }));
  let shown = '';
  const update = (): void => {
    const states = new Map(instrumentLegibility(design, ctx.stage.aspect).map((x) => [x.part.id, x.state]));
    const values = instrumentValues(pose());
    const texts = rows.map(({ p }) => {
      const state = states.get(p.id);
      const text = instrumentText(p.kind, values);
      if (state === 'behindArms') return `見えにくい（腕の陰、${text}）`;
      return state === 'readable' ? `読める（${text}）` : state === 'hidden' ? '読めない（パーツの陰）' : '読めない（視界の外）';
    });
    if (texts.join() === shown) return;
    shown = texts.join();
    rows.forEach((r, i) => {
      r.node.textContent = texts[i]!;
      r.node.classList.toggle('bad', states.get(r.p.id) !== 'readable');
    });
  };
  const panel = el('section', { class: 'check-panel' },
    el('div', { class: 'tilts' }, slider('pitch', '機首の上下', 45), slider('roll', '左右の傾き', 60)),
    instruments.length > 0
      ? el('dl', {}, ...rows.map((r) => el('div', { class: 'row' }, el('dt', {}, r.p.name), el('dd', {}, r.node))))
      : el('p', { class: 'muted' }, '計器は付いていません。'),
    el('p', { class: 'muted' }, '画面の縦と横で、見える範囲が変わります。'));
  const toggle = button('操作を隠す', 'toggle-panel', () => {
    panel.hidden = !panel.hidden;
    toggle.textContent = panel.hidden ? '操作を出す' : '操作を隠す';
  });
  const element = el('main', { class: 'screen view-check' },
    panel, commandBar({ back: { testid: 'to-editor', run: () => ctx.goEditor(design) }, center: [toggle] }));
  return {
    name: 'viewCheck', element, view, pose,
    frame: () => {
      update();
      ctx.stage.renderPilot(pose(), view());
    },
  };
};
