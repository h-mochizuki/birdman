// 機体の見た目。Design から形を作り、1 コマの状態を受けて動かす。性能の計算には何も返さない。
import * as THREE from 'three';
import { DEG, type Vec3, add, length, quatFromAxisAngle, sub, vec } from '../core/math';
import { type CraftModel, type WingHalf, buildCraft, chordAt, rootSegment, wingHalves } from '../core/design/build';
import type { ControlPart, Design, MaterialId, Part, Segment, WingPart } from '../core/design/types';
import { segmentTransforms } from '../core/physics/pose';
import type { CraftFrame } from '../core/view';
import { PilotMesh } from './pilotMesh';

const WING_COLOR: Record<MaterialId, number> = {
  foam: 0xf6c343, balsa: 0xe9d3a4, carbon: 0xf4f7fa, wood: 0xc99a63, aluminum: 0xc3ccd4,
};
const FRAME_COLOR: Record<MaterialId, number> = {
  foam: 0xf0f0f0, balsa: 0xd9bd87, carbon: 0x2c3138, wood: 0x9a6b3c, aluminum: 0xaeb7c0,
};
const v3 = (v: Vec3): THREE.Vector3 => new THREE.Vector3(v.x, v.y, v.z);
const lambert = (color: number, side: THREE.Side = THREE.FrontSide): THREE.MeshLambertMaterial =>
  new THREE.MeshLambertMaterial({ color, side });

/** 翼型の厚みと反り（翼弦比） */
const thickness = (x: number): number =>
  0.6 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4);
const CAMBER = { symmetric: 0, cambered: 0.035, highLift: 0.05, reflex: 0.015, flat: 0 } as const;

/** 翼幅 e0〜e1、翼弦 x0〜x1 の範囲の形を、origin からの相対位置で作る */
const wingPiece = (w: WingPart, h: WingHalf, e0: number, e1: number, x0: number, x1: number, origin: Vec3): THREE.BufferGeometry => {
  const camber = CAMBER[w.airfoil];
  const thin = w.airfoil === 'flat' ? 0.25 : 1;
  const xs = [0, 0.03, 0.1, 0.25, 0.5, 0.75, 1].map((u) => x0 + (x1 - x0) * u);
  const loop = [
    ...xs.map((x) => [x, camber * 4 * x * (1 - x) + thin * thickness(x)] as const),
    ...xs.slice().reverse().map((x) => [x, camber * 4 * x * (1 - x) - thin * thickness(x)] as const),
  ];
  const pos: number[] = [];
  const index: number[] = [];
  const rows = [e0, e1];
  for (const e of rows) {
    const c = chordAt(w, e);
    for (const [x, y] of loop) {
      const p = v3(w.position).addScaledVector(v3(h.span), e * h.length)
        .addScaledVector(v3(h.aft), (x - 0.25) * c).addScaledVector(v3(h.normal), y * c).sub(v3(origin));
      pos.push(p.x, p.y, p.z);
    }
  }
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    index.push(i, j, n + i, j, n + j, n + i);
  }
  for (let i = 1; i < n - 1; i++) index.push(0, i, i + 1, n, n + i + 1, n + i);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  g.dispose();
  return flat;
};
const rod = (a: Vec3, b: Vec3, r: number, material: THREE.Material): THREE.Mesh => {
  const d = v3(sub(b, a));
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), material);
  m.position.copy(v3(a).addScaledVector(d, 0.5));
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
};

interface Hinge { controlId: string; group: THREE.Group; axis: THREE.Vector3 }

export class CraftMesh {
  readonly group = new THREE.Group();
  readonly model: CraftModel;
  private readonly segments = new Map<Segment, THREE.Group>();
  private readonly hinges: Hinge[] = [];
  private readonly propGroups: { blades: THREE.Object3D; disc: THREE.Mesh }[] = [];
  private readonly cranks: THREE.Object3D[] = [];
  private readonly pilot: PilotMesh;

  constructor(readonly design: Design) {
    this.model = buildCraft(design);
    const byId = new Map(design.parts.map((p) => [p.id, p]));
    for (const p of design.parts) this.addPart(p, this.parentOf(rootSegment(p, byId)), byId);
    this.pilot = new PilotMesh(this.model);
    this.group.add(this.pilot.group);
  }
  private parentOf(segment: Segment | null): THREE.Object3D {
    if (!segment) return this.group;
    let g = this.segments.get(segment);
    if (!g) {
      g = new THREE.Group();
      this.segments.set(segment, g);
      this.group.add(g);
    }
    return g;
  }

  private addPart(p: Part, parent: THREE.Object3D, byId: Map<string, Part>): void {
    const at = (o: THREE.Object3D): void => {
      o.position.copy(v3(p.position));
      o.rotation.set(p.rotationDeg.x * DEG, p.rotationDeg.y * DEG, p.rotationDeg.z * DEG, 'ZYX');
      parent.add(o);
    };
    switch (p.type) {
      case 'wing': case 'hTail': case 'vTail': this.addWing(p, parent); break;
      case 'control': break; // 翼と一緒に作る
      case 'frame': parent.add(rod(p.position, p.end, p.diameter / 2, lambert(FRAME_COLOR[p.material]))); break;
      case 'wire': parent.add(rod(p.position, p.end, Math.max(0.0025, p.diameter / 2), lambert(0x39434d))); break;
      case 'pedal': {
        const crank = new THREE.Group();
        const metal = lambert(0x59636e);
        crank.add(rod(vec(-0.12, 0, 0), vec(0.12, 0, 0), 0.02, metal));
        for (const s of [-1, 1]) crank.add(rod(vec(0.09 * s, 0, 0), vec(0.09 * s, 0, 0.13 * -s), 0.014, metal));
        at(crank);
        this.cranks.push(crank);
        break;
      }
      case 'transmission': {
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.1), lambert(0x59636e));
        at(box);
        for (const id of [p.pedalId, p.propId]) {
          const other = id ? byId.get(id) : undefined;
          if (other) parent.add(rod(p.position, other.position, p.method === 'shaft' ? 0.018 : 0.008, lambert(0x6d7780)));
        }
        break;
      }
      case 'propeller': {
        const hub = new THREE.Group();
        const blades = new THREE.Group();
        const material = lambert(0xe8512a, THREE.DoubleSide);
        for (const s of [-1, 1]) {
          const blade = new THREE.Mesh(new THREE.BoxGeometry(0.12, p.diameter / 2, 0.02), material);
          blade.position.y = (s * p.diameter) / 4;
          blade.rotation.y = s * 0.35;
          blades.add(blade);
        }
        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 10), lambert(0xffffff));
        nose.rotation.x = -Math.PI / 2;
        nose.position.z = -0.1;
        const disc = new THREE.Mesh(
          new THREE.CircleGeometry(p.diameter / 2, 32),
          new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false }),
        );
        hub.add(blades, nose, disc);
        at(hub);
        this.propGroups.push({ blades, disc });
        break;
      }
      case 'wheel': {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(p.radius, p.radius, 0.05, 16).rotateZ(Math.PI / 2), lambert(0x22272c));
        at(wheel);
        break;
      }
      case 'float': {
        const body = Math.max(0.01, p.length - p.diameter);
        at(new THREE.Mesh(new THREE.CapsuleGeometry(p.diameter / 2, body, 4, 12).rotateX(Math.PI / 2), lambert(0xe8512a)));
        break;
      }
      case 'instrument': // 段階 4 で盤を描く
        at(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.04, 16).rotateX(Math.PI / 2), lambert(0x22272c)));
        break;
    }
  }

  private addWing(w: WingPart, parent: THREE.Object3D): void {
    const main = lambert(WING_COLOR[w.material]);
    const accent = lambert(0xe8512a);
    const controls = this.design.parts.filter((p): p is ControlPart => p.type === 'control' && p.hostId === w.id);
    for (const h of wingHalves(w)) {
      const mine = controls.filter((c) => c.side === 'both' || h.unit === 'whole' || c.side === h.unit);
      const cuts = [...new Set([0, 0.88, 1, ...mine.flatMap((c) => [c.from, c.to])])].sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i++) {
        const [e0, e1] = [cuts[i]!, cuts[i + 1]!];
        if (e1 - e0 < 1e-6) continue;
        const covering = mine.filter((c) => c.from <= e0 + 1e-6 && c.to >= e1 - 1e-6);
        const ratio = Math.max(0, ...covering.map((c) => c.chordRatio));
        if (ratio < 1) {
          parent.add(new THREE.Mesh(wingPiece(w, h, e0, e1, 0, 1 - ratio, vec()), e0 >= 0.88 && w.type === 'wing' ? accent : main));
        }
      }
      for (const c of mine) {
        const x = c.chordRatio >= 1 ? 0.25 : 1 - c.chordRatio;
        const mid = (c.from + c.to) / 2;
        const pivot = add(add(w.position, vec(h.span.x * mid * h.length, h.span.y * mid * h.length, h.span.z * mid * h.length)),
          vec(h.aft.x * (x - 0.25) * chordAt(w, mid), h.aft.y * (x - 0.25) * chordAt(w, mid), h.aft.z * (x - 0.25) * chordAt(w, mid)));
        const group = new THREE.Group();
        group.position.copy(v3(pivot));
        group.add(new THREE.Mesh(wingPiece(w, h, c.from, c.to, c.chordRatio >= 1 ? 0 : x, 1, pivot), accent));
        parent.add(group);
        // 後縁が法線と逆の側へ動く向きを正とする
        this.hinges.push({ controlId: c.id, group, axis: v3(h.normal).cross(v3(h.aft)).normalize() });
      }
    }
  }

  update(frame: CraftFrame, fromPilot: boolean): void {
    this.group.position.copy(v3(frame.position));
    this.group.quaternion.set(frame.q.x, frame.q.y, frame.q.z, frame.q.w);
    if (this.segments.size > 0) {
      const tf = segmentTransforms(this.model, { ...frame, armRate: 0 });
      for (const [segment, g] of this.segments) {
        g.position.copy(v3(tf[segment].point(vec())));
        const sign = segment === 'armR' ? 1 : segment === 'armL' ? -1 : 0;
        const q = quatFromAxisAngle(vec(0, 0, 1), sign * frame.armAngle * DEG);
        g.quaternion.set(q.x, q.y, q.z, q.w);
      }
    }
    for (const h of this.hinges) {
      const deg = frame.controls.find((c) => c.partId === h.controlId)?.deg ?? 0;
      h.group.quaternion.setFromAxisAngle(h.axis, deg * DEG);
    }
    const blur = Math.min(1, frame.propRpm / 120);
    for (const p of this.propGroups) {
      p.blades.rotation.z = -frame.propAngle;
      p.disc.visible = blur > 0.3;
    }
    for (const c of this.cranks) c.rotation.x = -frame.pedalAngle;
    this.pilot.update(frame, fromPilot);
  }

  /** 外から見るときの、ちょうどよい距離 */
  get viewDistance(): number {
    const reach = Math.max(1.2, ...this.design.parts.map((p) =>
      ('span' in p ? p.span / (p.type !== 'vTail' && p.side === 'both' ? 2 : 1) : 0) + length(p.position) * 0.5));
    return 3 + reach * 1.05;
  }
  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      (o.geometry as THREE.BufferGeometry).dispose();
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m: THREE.Material) => m.dispose());
    });
  }
}
