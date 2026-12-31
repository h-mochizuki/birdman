// 3D の画面全体。景色と機体を描き、描画の品質を調整する。
import * as THREE from 'three';
import type { Design } from '../core/design/types';
import type { CraftFrame, ViewCamera } from '../core/view';
import { applyOrbit, applyView, makeCamera } from './camera';
import { CraftMesh } from './craftMesh';
import { Environment } from './environment';

export type Quality = 'auto' | 'high' | 'low';
const AUTO_LEVELS = [1.5, 1, 0.75];

export class Stage {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = makeCamera();
  private readonly environment: Environment;
  private craft: CraftMesh | null = null;
  private quality: Quality = 'auto';
  private level = 0;
  private frames = 0;
  private since = 0;
  private size = { w: 0, h: 0 };

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.environment = new Environment(this.scene);
    this.resize();
  }
  get aspect(): number { return this.size.w / Math.max(1, this.size.h); }

  setQuality(q: Quality): void {
    this.quality = q;
    this.level = 0;
    this.applyRatio();
  }
  private applyRatio(): void {
    const max = this.quality === 'low' ? 0.75 : this.quality === 'high' ? 1.5 : AUTO_LEVELS[this.level]!;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, max));
    this.renderer.setSize(this.size.w, this.size.h, false);
  }
  resize(): void {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    if (w === this.size.w && h === this.size.h) return;
    this.size = { w, h };
    this.applyRatio();
  }

  show(design: Design): void {
    if (this.craft?.design === design) return;
    this.craft?.dispose();
    this.craft = new CraftMesh(design);
    this.scene.add(this.craft.group);
  }

  renderPilot(frame: CraftFrame, view: ViewCamera): void {
    this.camera.clearViewOffset();
    applyView(this.camera, view);
    this.draw(frame, true);
  }
  /** 外から見る。shift で、操作欄に隠れない位置へ機体をずらす */
  renderOutside(frame: CraftFrame, yaw: number, pitch: number, shift: { x: number; y: number }): void {
    const p = frame.position;
    applyOrbit(this.camera, { x: p.x, y: p.y + 0.3, z: p.z + 0.5 }, this.craft?.viewDistance ?? 10, yaw, pitch, this.aspect, shift, this.size);
    this.draw(frame, false);
  }
  private draw(frame: CraftFrame, fromPilot: boolean): void {
    this.craft?.update(frame, fromPilot);
    this.environment.update(this.camera.position, frame.time);
    this.renderer.render(this.scene, this.camera);
  }

  /** 遅い端末では、2 秒ごとに画素の数を減らす */
  measure(now: number): void {
    this.frames++;
    if (this.since === 0 || now - this.since > 4000) { this.since = now; this.frames = 0; return; }
    if (now - this.since < 2000) return;
    const fps = (this.frames * 1000) / (now - this.since);
    this.since = now;
    this.frames = 0;
    if (this.quality === 'auto' && fps < 40 && this.level < AUTO_LEVELS.length - 1) {
      this.level++;
      this.applyRatio();
    }
  }
}
