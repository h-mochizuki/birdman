// 計器の盤と、ヨーストリング。値は core/instruments.ts から受け取り、読めない計器には描かない。
import * as THREE from 'three';
import { DIAL_DIAMETER, type InstrumentValues, YAW_STRING_LENGTH, yawStringDirection } from '../core/instruments';
import type { Vec3 } from '../core/math';
import type { InstrumentPart } from '../core/design/types';

const SIZE = 192;
const LABEL = { altimeter: '高度 m', airspeed: '速さ m/s', attitude: '', yawString: '' } as const;

export class InstrumentMesh {
  readonly group = new THREE.Group();
  private readonly canvas: HTMLCanvasElement | null = null;
  private readonly texture: THREE.CanvasTexture | null = null;
  private readonly string: THREE.Mesh | null = null;
  private drawn = '';

  constructor(readonly part: InstrumentPart) {
    if (part.kind === 'yawString') {
      this.string = new THREE.Mesh(
        new THREE.CylinderGeometry(0.005, 0.005, YAW_STRING_LENGTH, 6).translate(0, YAW_STRING_LENGTH / 2, 0),
        new THREE.MeshBasicMaterial({ color: 0xe01f1f }),
      );
      this.group.add(new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshLambertMaterial({ color: 0x22272c })), this.string);
      return;
    }
    const r = DIAL_DIAMETER / 2;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = SIZE;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.Mesh(new THREE.CircleGeometry(r * 0.94, 32), new THREE.MeshBasicMaterial({ map: this.texture }));
    face.position.z = 0.0205;
    this.group.add(
      new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.04, 24).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x22272c })), face,
    );
    this.draw(null);
  }

  /** values が null なら、値を描かない */
  update(values: InstrumentValues | null, airVelocity: Vec3, partRotation: THREE.Quaternion): void {
    if (this.string) {
      const d = yawStringDirection(airVelocity);
      this.string.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(d.x, d.y, d.z))
        .premultiply(partRotation.clone().invert());
      return;
    }
    this.draw(values);
  }

  private draw(v: InstrumentValues | null): void {
    const { kind } = this.part;
    const key = v === null ? 'なし' : kind === 'altimeter' ? v.altitude.toFixed(1) : kind === 'airspeed' ? v.airspeed.toFixed(1)
      : `${Math.round(v.pitch)}/${Math.round(v.roll)}`;
    if (key === this.drawn) return;
    this.drawn = key;
    const g = this.canvas!.getContext('2d')!;
    const c = SIZE / 2;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#10181f';
    g.fillRect(0, 0, SIZE, SIZE);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (kind === 'attitude') {
      if (v) {
        g.translate(c, c);
        // 盤の中の水平線。右へ傾くと左上がりに、機首が上がると下へ動く
        g.rotate((-v.roll * Math.PI) / 180);
        const y = Math.max(-c, Math.min(c, v.pitch * 2.4));
        g.fillStyle = '#5db3e8';
        g.fillRect(-SIZE, -SIZE * 2, SIZE * 2, SIZE * 2 + y);
        g.fillStyle = '#8a5a34';
        g.fillRect(-SIZE, y, SIZE * 2, SIZE * 2);
        g.fillStyle = '#fff';
        g.fillRect(-SIZE, y - 2, SIZE * 2, 4);
        for (const p of [-20, -10, 10, 20]) g.fillRect(-18, y - p * 2.4 - 1.5, 36, 3);
        g.setTransform(1, 0, 0, 1, 0, 0);
      }
      g.fillStyle = '#ffd23f';
      g.fillRect(c - 58, c - 4, 40, 8);
      g.fillRect(c + 18, c - 4, 40, 8);
      g.fillRect(c - 5, c - 5, 10, 10);
    } else {
      g.fillStyle = '#9fb4c2';
      g.font = '700 26px system-ui, sans-serif';
      g.fillText(LABEL[kind], c, c + 48);
      g.fillStyle = '#fff';
      g.font = '800 68px system-ui, sans-serif';
      if (v) g.fillText(key, c, c - 8, SIZE * 0.86);
    }
    this.texture!.needsUpdate = true;
  }
  dispose(): void { this.texture?.dispose(); }
}
