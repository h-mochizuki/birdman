// リプレイの再生（docs/design.md 18 章）。記録だけを使い、物理の計算はしない。
import { buildCraft } from '../core/design/build';
import { instrumentText, instrumentValues, readableInstruments } from '../core/instruments';
import { applyDamage } from '../core/physics/loads';
import { OperationLog } from '../core/operation';
import { airOf, cuesBetween, replayCues, schedule } from '../core/sound/cues';
import { type Replay, type ReplayFrame, ReplayPlayer } from '../core/replay';
import { attitudeDeg, clamp, DEG } from '../core/math';
import { type ViewCamera, pilotCamera } from '../core/view';
import type { Screen } from '../app/router';
import { commandBar } from './commandBar';
import type { AppContext } from './context';
import { avoidDials } from './dials';
import { button, el } from './dom';
import { flightInfo } from './flightInfo';
import { type OperationShown, operationPanel } from './operationPanel';

const SPEEDS = [1, 2, 4] as const;
export interface ReplayScreen extends Screen {
  view(): ViewCamera;
  state(): { frame: ReplayFrame; view: 'pilot' | 'outside' };
  /** 操縦者から読める計器と、その値。外からの視点では空 */
  readable(): { partId: string; text: string }[];
  /** 操縦の表示の内容。操縦の記録がなければ null */
  operation(): OperationShown | null;
}

export const replayScreen = (ctx: AppContext, replay: Replay, back: () => void): ReplayScreen => {
  const player = new ReplayPlayer(replay);
  const { design } = replay;
  ctx.stage.show(design);
  ctx.stage.setCourse(replay);
  let time = 0;
  let playing = true;
  let speed = 0;
  let mode: 'pilot' | 'outside' = 'outside';
  /** 外からの視点。機首の方位からの角度と、上下の角度 */
  const orbit = { yaw: 0.55, pitch: 0.22, zoom: 1 };
  /** なめらかに追う、機首の方位（rad） */
  let heading: number | null = null;
  let frame = player.at(0);

  const operations = replay.operation ? OperationLog.unpack(replay.operation.data, replay.operation.count) : null;
  const operation = operationPanel(design, replay.operation?.invertPitch ?? false);
  const cues = replayCues(replay, operations, player);
  let placed = 0;
  const info = flightInfo(design);
  const clock = el('span', { class: 'clock', testid: 'replay-time' });
  const ending = replay.result.outcome === 'retired' ? 'リタイア' : '着水';
  const seek = el('input', { type: 'range', min: 0, max: player.endTime, step: 0.01, value: 0, testid: 'seek', 'aria-label': '時刻' });
  const move = (t: number): void => {
    // スライダーの目盛り（0.01 秒）では終わりにちょうど届かないため、最後に合わせる
    time = t > player.endTime - 0.011 ? player.endTime : Math.max(0, t);
    frame = player.at(time);
  };
  seek.addEventListener('input', () => { move(seek.valueAsNumber); heading = null; ctx.sound.cut(); sync(); });
  const setPlaying = (on: boolean): void => {
    if (on && time >= player.endTime) { move(0); heading = null; }
    playing = on;
    if (!on) {
      ctx.sound.cut();
      ctx.sound.ambience(null);
    }
    sync();
  };
  const play = button('停止', 'play', () => setPlaying(!playing), 'primary');
  const fast = button('1 倍', 'speed', () => {
    speed = (speed + 1) % SPEEDS.length;
    fast.textContent = `${SPEEDS[speed]} 倍`;
  });
  fast.setAttribute('aria-label', '再生の速さ');
  const toggle = button('操縦席から', 'view-toggle', () => { mode = mode === 'pilot' ? 'outside' : 'pilot'; sync(); });
  const sync = (): void => {
    play.textContent = playing ? '停止' : '再生';
    toggle.textContent = mode === 'pilot' ? '外から' : '操縦席から';
    seek.value = String(time);
    clock.textContent = `${time.toFixed(1)} / ${player.endTime.toFixed(1)} 秒${time >= player.endTime ? `・${ending}` : ''}`;
    info.update({ ...frame, lastCrossing: player.crossingAt(time) });
    operation.update(operations?.at(time) ?? null);
  };

  const area = el('div', { class: 'flight-view', testid: 'replay-view' });
  let finger: { id: number; x: number; y: number } | null = null;
  area.addEventListener('pointerdown', (e) => {
    try { area.setPointerCapture(e.pointerId); } catch { /* 続ける */ }
    finger ??= { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  area.addEventListener('pointermove', (e) => {
    if (finger?.id !== e.pointerId) return;
    if (mode === 'outside') {
      orbit.yaw -= (e.clientX - finger.x) * 0.01;
      orbit.pitch = clamp(orbit.pitch + (e.clientY - finger.y) * 0.01, -0.5, 1.5);
    }
    finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  const release = (e: PointerEvent): void => { if (finger?.id === e.pointerId) finger = null; };
  area.addEventListener('pointerup', release);
  area.addEventListener('pointercancel', release);
  area.addEventListener('wheel', (e) => {
    e.preventDefault();
    orbit.zoom = clamp(orbit.zoom * Math.exp(-e.deltaY * 0.001), 0.3, 4);
  }, { passive: false });

  const element = el('main', { class: 'screen replay' }, area, ...info.elements, operation.element,
    commandBar({
      home: () => ctx.goHome(), back: { testid: 'to-back', run: back }, center: [fast, toggle], primary: play,
      sub: [el('div', { class: 'replay-title' }, el('strong', {}, design.name), clock), seek],
    }));

  const pilotView = (): ViewCamera => pilotCamera(frame, design.pilot.posture, ctx.stage.aspect);
  const follow = (elapsed: number): number => {
    const { yaw, pitch } = attitudeDeg(frame.q);
    const goal = yaw * DEG;
    if (heading === null) heading = goal;
    // 真上や真下を向く間は方位が定まらないため、直前の向きを保つ
    else if (Math.abs(pitch) < 65) heading += Math.atan2(Math.sin(goal - heading), Math.cos(goal - heading)) * (1 - Math.exp(-4 * elapsed));
    return heading;
  };
  /** from からいまの時刻までの出来事と、環境音を鳴らす。着水の音は、終わりに届いた後も鳴り終わらせる */
  const makeSound = (from: number, rate: number): void => {
    const ended = time >= player.endTime;
    for (const { cue, delay } of schedule(cuesBetween(cues, from, time, ended), rate)) {
      ctx.sound.play(cue.name, { delay, strength: cue.strength, time: cue.time });
    }
    ctx.sound.ambience(ended ? null : airOf(frame));
  };
  sync();
  return {
    name: 'replay', element,
    view: () => (mode === 'pilot' ? pilotView() : ctx.stage.view()),
    state: () => ({ frame, view: mode }),
    operation: () => operation.shown(),
    readable: () => {
      if (mode === 'outside') return [];
      const { lost } = applyDamage(buildCraft(design), frame.broken);
      return readableInstruments(design, ctx.stage.aspect, lost).map((p) => ({ partId: p.id, text: instrumentText(p.kind, instrumentValues(frame)) }));
    },
    frame: (elapsed, now) => {
      if (placed !== ctx.stage.aspect) {
        placed = ctx.stage.aspect;
        avoidDials(design, placed, operation.element, 'left');
      }
      if (playing) {
        const from = time;
        const rate = SPEEDS[speed]! * ctx.timeScale;
        move(time + Math.min(elapsed, 0.25) * rate);
        makeSound(from, rate);
        if (time >= player.endTime) playing = false;
        sync();
      }
      ctx.stage.measure(now);
      if (mode === 'pilot') ctx.stage.renderPilot(frame, pilotView());
      else ctx.stage.renderOutside(frame, follow(elapsed * SPEEDS[speed]!) + orbit.yaw, orbit.pitch, { x: 0, y: 0.06 }, orbit.zoom);
    },
    pause: () => { finger = null; },
  };
};
