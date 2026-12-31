// 機体の見た目。Design から形を作り、1 コマの状態を受けて動かす。性能の計算には何も返さない。
import * as THREE from 'three';
import { DEG, type Vec3, add, addScaled, cross, dot, length, lerpVec, quatFromAxisAngle, rotate, smoothstep, sub, vec } from '../core/math';
import { type BreakUnit, type CraftModel, type WingHalf, buildCraft, chordAt, frameRoot, frameUnits, rootSegment, wingHalves } from '../core/design/build';
import { instrumentValues, readableInstruments } from '../core/instruments';
import { applyDamage } from '../core/physics/loads';
import type { ControlPart, Design, MaterialId, Part, Segment, WingPart } from '../core/design/types';
import { segmentTransforms } from '../core/physics/pose';
import type { CraftFrame } from '../core/view';
import { InstrumentMesh } from './instrumentMesh';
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
  const spans: number[] = [];
  const index: number[] = [];
  // しなりを滑らかに見せるため、翼幅の方向に分ける
  const steps = Math.max(1, Math.ceil((e1 - e0) * 8));
  for (let row = 0; row <= steps; row++) {
    const e = e0 + ((e1 - e0) * row) / steps;
    const c = chordAt(w, e);
    for (const [x, y] of loop) {
      const p = v3(w.position).addScaledVector(v3(h.span), e * h.length)
        .addScaledVector(v3(h.aft), (x - 0.25) * c).addScaledVector(v3(h.normal), y * c).sub(v3(origin));
      pos.push(p.x, p.y, p.z);
      spans.push(e);
    }
  }
  const n = loop.length;
  // 左の翼と垂直尾翼では、向きの組が鏡写しになる。面の表が外を向くように、頂点の順を入れ替える
  const mirrored = dot(cross(h.span, h.aft), h.normal) > 0;
  const face = (a: number, b: number, c: number): void => { if (mirrored) index.push(a, c, b); else index.push(a, b, c); };
  for (let row = 0; row < steps; row++) {
    for (let i = 0; i < n; i++) {
      const [a, b] = [row * n + i, row * n + ((i + 1) % n)];
      face(a, b, n + a);
      face(b, n + b, n + a);
    }
  }
  const end = steps * n;
  for (let i = 1; i < n - 1; i++) { face(0, i, i + 1); face(end, end + i + 1, end + i); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('eta', new THREE.Float32BufferAttribute(spans, 1));
  g.setIndex(index);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  g.dispose();
  return flat;
};
/** 長さ 1 の棒を、2 点の間に伸ばして置く */
const placeRod = (m: THREE.Mesh, a: Vec3, b: Vec3): void => {
  const d = v3(sub(b, a));
  m.position.copy(v3(a).addScaledVector(d, 0.5));
  m.scale.y = d.length();
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
};
const rod = (a: Vec3, b: Vec3, r: number, material: THREE.Material): THREE.Mesh => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 8), material);
  placeRod(m, a, b);
  return m;
};

/** 壊れたときに隠す単位。owner は壊れるパーツ、eta は翼幅の位置、link は壊れると外れるだけの部品 */
interface Tag { partId: string; owner: string; unit: BreakUnit; eta?: number; link?: boolean }
/** 壊れて落ちていく部品。物理には影響しない */
interface Falling { group: THREE.Group; from: THREE.Vector3; velocity: Vec3; start: number }
/** しなりに合わせて動かす翼の一部と、翼に付いた補強ワイヤー */
interface FlexPiece { partId: string; side: string; normal: Vec3; mesh: THREE.Mesh; base: Float32Array; tip: number }
interface Brace { partId: string; side: string; normal: Vec3; mesh: THREE.Mesh; from: Vec3; to: Vec3; eta: number }
interface Hinge { controlId: string; group: THREE.Group; axis: THREE.Vector3 }

/** 壊れてからこの時間（秒）までに描いた場合だけ、落ちる部品を出す */
const SHOW_FALL = 0.5;

export class CraftMesh {
  readonly group = new THREE.Group();
  /** 壊れて落ちていく部品。機体と一緒には動かない */
  readonly debris = new THREE.Group();
  readonly model: CraftModel;
  private readonly segments = new Map<Segment, THREE.Group>();
  private readonly hinges: Hinge[] = [];
  private readonly flexPieces: FlexPiece[] = [];
  private readonly braces: Brace[] = [];
  private readonly propGroups: { blades: THREE.Object3D; disc: THREE.Mesh }[] = [];
  private readonly cranks: THREE.Object3D[] = [];
  private readonly pilot: PilotMesh;
  private readonly instruments: InstrumentMesh[] = [];
  private readonly falling: Falling[] = [];
  private shown: CraftFrame['broken'] = [];
  private lost: ReadonlySet<string> = new Set();
  private readTime = -1;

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

  private tag<T extends THREE.Object3D>(o: T, tag: Tag): T {
    o.traverse((m) => { m.userData.tag = tag; });
    return o;
  }
  private addPart(p: Part, parent: THREE.Object3D, byId: Map<string, Part>): void {
    const whole: Tag = { partId: p.id, owner: p.id, unit: 'whole' };
    const at = (o: THREE.Object3D): void => {
      this.tag(o, whole);
      o.position.copy(v3(p.position));
      o.rotation.set(p.rotationDeg.x * DEG, p.rotationDeg.y * DEG, p.rotationDeg.z * DEG, 'ZYX');
      parent.add(o);
    };
    switch (p.type) {
      case 'wing': case 'hTail': case 'vTail': this.addWing(p, parent); break;
      case 'control': break; // 翼と一緒に作る
      case 'frame': {
        const root = frameRoot(p);
        const mid = lerpVec(p.position, p.end, root);
        const material = lambert(FRAME_COLOR[p.material]);
        const [startUnit, endUnit] = frameUnits(p);
        if (root > 1e-4) parent.add(this.tag(rod(p.position, mid, p.diameter / 2, material), { ...whole, unit: startUnit }));
        if (root < 1 - 1e-4) parent.add(this.tag(rod(mid, p.end, p.diameter / 2, material), { ...whole, unit: endUnit }));
        break;
      }
      case 'wire': {
        const mesh = rod(p.position, p.end, Math.max(0.0025, p.diameter / 2), lambert(0x39434d));
        parent.add(this.tag(mesh, { ...whole, link: true }));
        const w = byId.get(p.targetId);
        if (p.use !== 'brace' || !w || !('span' in w) || w.type === 'vTail') break;
        for (const h of wingHalves(w)) {
          const eta = dot(sub(p.end, w.position), h.span) / h.length;
          if (eta > 0) this.braces.push({ partId: w.id, side: h.unit, normal: h.normal, mesh, from: p.position, to: p.end, eta: Math.min(1, eta) });
        }
        break;
      }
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
          if (other) parent.add(this.tag(rod(p.position, other.position, p.method === 'shaft' ? 0.018 : 0.008, lambert(0x6d7780)), { ...whole, link: true }));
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
      case 'instrument': {
        const m = new InstrumentMesh(p);
        at(m.group);
        this.instruments.push(m);
        break;
      }
    }
  }

  private addWing(w: WingPart, parent: THREE.Object3D): void {
    const main = lambert(WING_COLOR[w.material]);
    const accent = lambert(0xe8512a);
    const controls = this.design.parts.filter((p): p is ControlPart => p.type === 'control' && p.hostId === w.id);
    const flexible = (h: WingHalf, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
      const mesh = new THREE.Mesh(geometry, material);
      if (h.unit !== 'whole') {
        mesh.frustumCulled = false; // 形を変えるため、元の形での判定を使わない
        this.flexPieces.push({
          partId: w.id, side: h.unit, normal: h.normal, mesh, base: Float32Array.from(geometry.getAttribute('position').array), tip: 0,
        });
      }
      return mesh;
    };
    const keep = this.model.tuning.damage.wingKeep;
    for (const h of wingHalves(w)) {
      const mine = controls.filter((c) => c.side === 'both' || h.unit === 'whole' || c.side === h.unit);
      const cuts = [...new Set([0, keep, 0.88, 1, ...mine.flatMap((c) => [c.from, c.to])])].sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i++) {
        const [e0, e1] = [cuts[i]!, cuts[i + 1]!];
        if (e1 - e0 < 1e-6) continue;
        const covering = mine.filter((c) => c.from <= e0 + 1e-6 && c.to >= e1 - 1e-6);
        const ratio = Math.max(0, ...covering.map((c) => c.chordRatio));
        if (ratio < 1) {
          const mesh = flexible(h, wingPiece(w, h, e0, e1, 0, 1 - ratio, vec()), e0 >= 0.88 && w.type === 'wing' ? accent : main);
          parent.add(this.tag(mesh, { partId: w.id, owner: w.id, unit: h.unit, eta: e0 }));
        }
      }
      for (const c of mine) {
        const x = c.chordRatio >= 1 ? 0.25 : 1 - c.chordRatio;
        const mid = (c.from + c.to) / 2;
        const pivot = add(add(w.position, vec(h.span.x * mid * h.length, h.span.y * mid * h.length, h.span.z * mid * h.length)),
          vec(h.aft.x * (x - 0.25) * chordAt(w, mid), h.aft.y * (x - 0.25) * chordAt(w, mid), h.aft.z * (x - 0.25) * chordAt(w, mid)));
        const group = new THREE.Group();
        group.position.copy(v3(pivot));
        const flap = lambert(0xe8512a);
        for (const [e0, e1] of [[c.from, Math.min(c.to, keep)], [Math.max(c.from, keep), c.to]] as const) {
          if (e1 - e0 < 1e-6) continue;
          const mesh = flexible(h, wingPiece(w, h, e0, e1, c.chordRatio >= 1 ? 0 : x, 1, pivot), flap);
          group.add(this.tag(mesh, { partId: c.id, owner: w.id, unit: h.unit, eta: e0 }));
        }
        parent.add(group);
        // 後縁が法線と逆の側へ動く向きを正とする
        this.hinges.push({ controlId: c.id, group, axis: v3(h.normal).cross(v3(h.aft)).normalize() });
      }
    }
  }

  update(frame: CraftFrame, fromPilot: boolean, aspect: number): void {
    this.group.position.copy(v3(frame.position));
    this.group.quaternion.set(frame.q.x, frame.q.y, frame.q.z, frame.q.w);
    if (this.segments.size > 0) {
      const tf = segmentTransforms(this.model, { ...frame, armRate: 0 });
      for (const [segment, g] of this.segments) {
        g.position.copy(v3(tf[segment].point(vec())));
        // 計算では、脚に付いたパーツを脚の中心と一緒に動かす。見た目では、立った姿勢でも足から離れないように足先に合わせる
        const leg = segment === 'legL' || segment === 'legR' ? this.model.body.find((b) => b.segment === segment) : undefined;
        if (leg) {
          const away = 1 - smoothstep(frame.postureBlend);
          g.position.add(v3(sub(leg.run.center, leg.flight.center)).multiplyScalar(away));
        }
        const sign = segment === 'armR' ? 1 : segment === 'armL' ? -1 : 0;
        const q = quatFromAxisAngle(vec(0, 0, 1), sign * frame.armAngle * DEG);
        g.quaternion.set(q.x, q.y, q.z, q.w);
      }
    }
    for (const h of this.hinges) {
      const deg = frame.controls.find((c) => c.partId === h.controlId)?.deg ?? 0;
      h.group.quaternion.setFromAxisAngle(h.axis, deg * DEG);
    }
    const tipOf = (x: { partId: string; side: string }): number =>
      frame.wingFlex.find((f) => f.partId === x.partId && f.side === x.side)?.tip ?? 0;
    for (const f of this.flexPieces) {
      const tip = tipOf(f);
      if (Math.abs(tip - f.tip) < 1e-3) continue;
      f.tip = tip;
      const position = f.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const eta = f.mesh.geometry.getAttribute('eta');
      for (let i = 0; i < position.count; i++) {
        const d = tip * eta.getX(i) ** 2;
        position.setXYZ(i, f.base[i * 3]! + f.normal.x * d, f.base[i * 3 + 1]! + f.normal.y * d, f.base[i * 3 + 2]! + f.normal.z * d);
      }
      position.needsUpdate = true;
    }
    for (const b of this.braces) placeRod(b.mesh, b.from, addScaled(b.to, b.normal, tipOf(b) * b.eta ** 2));
    const blur = Math.min(1, frame.propRpm / 120);
    for (const p of this.propGroups) {
      p.blades.rotation.z = -frame.propAngle;
      p.disc.visible = blur > 0.3;
    }
    for (const c of this.cranks) c.rotation.x = -frame.pedalAngle;
    this.pilot.update(frame, fromPilot);
    this.updateInstruments(frame, fromPilot, aspect);
    this.updateDamage(frame);
  }

  /** 盤の値は毎秒 10 回だけ描き直す。操縦者から読める計器にだけ値を描く */
  private updateInstruments(frame: CraftFrame, fromPilot: boolean, aspect: number): void {
    if (this.instruments.length === 0) return;
    const now = Math.floor(frame.time * 10);
    const due = now !== this.readTime || !fromPilot;
    this.readTime = fromPilot ? now : -1;
    const readable = due && fromPilot ? new Set(readableInstruments(this.design, aspect, this.lost).map((p) => p.id)) : new Set<string>();
    const values = instrumentValues(frame);
    for (const m of this.instruments) {
      if (due || m.part.kind === 'yawString') m.update(readable.has(m.part.id) ? values : null, frame.airVelocity, m.group.quaternion);
    }
  }

  private updateDamage(frame: CraftFrame): void {
    const key = (b: CraftFrame['broken'][number]): string => `${b.partId}/${b.unit}`;
    if (frame.broken.length !== this.shown.length || frame.broken.some((b, i) => key(b) !== key(this.shown[i]!))) {
      // 別のフライトを出したときと、リプレイで時刻を戻したときは、元の形に戻してからやり直す
      const same = frame.broken.length >= this.shown.length && this.shown.every((b, i) => key(b) === key(frame.broken[i]!));
      if (!same) {
        this.clearDebris();
        this.group.traverse((o) => { if (o.userData.tag) o.userData.hidden = false; });
      }
      const from = same ? this.shown.length : 0;
      this.shown = frame.broken;
      const damaged = applyDamage(this.model, frame.broken);
      this.lost = damaged.lost;
      const broken = new Set(frame.broken.map(key));
      const start = frame.broken[Math.min(from, frame.broken.length - 1)]?.time ?? 0;
      this.group.updateMatrixWorld(true);
      const falls: THREE.Mesh[] = [];
      this.group.traverse((o) => {
        const tag = o.userData.tag as Tag | undefined;
        if (!tag || !(o instanceof THREE.Mesh)) return;
        const frameCut = tag.eta === undefined;
        const gone = damaged.gone.has(tag.partId) || damaged.gone.has(tag.owner)
          || (tag.unit !== 'whole' || tag.eta !== undefined ? broken.has(`${tag.owner}/${tag.unit}`) && (frameCut || tag.eta! >= this.model.tuning.damage.wingKeep - 1e-6) : false);
        const hidden = gone || (tag.link === true && damaged.lost.has(tag.partId));
        if (o.userData.hidden !== true && hidden && gone) falls.push(o);
        o.userData.hidden = hidden;
        o.layers.set(hidden ? 1 : 0); // visible は、プロペラの円盤が別に使う
      });
      // 壊れた後の時刻へ飛んだときは、落ちる様子を描かない
      if (frame.time - start < SHOW_FALL) for (const m of falls) this.drop(m, rotate(frame.q, frame.airVelocity), start);
    }
    for (const f of this.falling) {
      const t = Math.max(0, frame.time - f.start);
      const drift = (1 - Math.exp(-1.5 * t)) / 1.5;
      f.group.position.set(f.from.x + f.velocity.x * drift, f.from.y + f.velocity.y * drift - 5 * (t - (1 - Math.exp(-2 * t)) / 2), f.from.z + f.velocity.z * drift);
      f.group.rotation.set(1.7 * t, 0.6 * t, 1.1 * t);
      f.group.visible = f.group.position.y > -0.5;
    }
  }
  private drop(mesh: THREE.Mesh, velocity: Vec3, start: number): void {
    const copy = mesh.clone(false);
    copy.layers.set(0);
    copy.frustumCulled = true;
    copy.geometry = mesh.geometry.clone();
    copy.geometry.computeBoundingBox();
    const center = copy.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
    copy.matrixAutoUpdate = false;
    copy.matrix.makeTranslation(-center.x, -center.y, -center.z).multiply(mesh.matrixWorld);
    const group = new THREE.Group();
    group.add(copy);
    this.debris.add(group);
    this.falling.push({ group, from: center, velocity, start });
  }
  private clearDebris(): void {
    for (const f of this.falling) for (const m of f.group.children) (m as THREE.Mesh).geometry.dispose();
    this.falling.length = 0;
    this.debris.clear();
  }

  /** 選んだパーツを青くする */
  select(partId: string | null): void {
    this.group.traverse((o) => {
      const tag = o.userData.tag as Tag | undefined;
      if (!tag || !(o instanceof THREE.Mesh) || !(o.material instanceof THREE.MeshLambertMaterial)) return;
      o.userData.color ??= o.material.color.getHex();
      o.material.color.setHex(tag.partId === partId ? 0x3f9be8 : o.userData.color as number);
    });
  }
  /** 視線が最初に当たるパーツ */
  pick(ray: THREE.Raycaster): { partId: string; distance: number } | null {
    for (const hit of ray.intersectObject(this.group, true)) {
      const tag = hit.object.userData.tag as Tag | undefined;
      if (tag && hit.object.visible) return { partId: tag.partId, distance: hit.distance };
    }
    return null;
  }

  /** 外から見るときの、ちょうどよい距離 */
  get viewDistance(): number {
    const reach = Math.max(1.2, ...this.design.parts.map((p) =>
      ('span' in p ? p.span / (p.type !== 'vTail' && p.side === 'both' ? 2 : 1) : 0) + length(p.position) * 0.5));
    return 3 + reach * 1.05;
  }
  dispose(): void {
    this.group.removeFromParent();
    this.clearDebris();
    this.debris.removeFromParent();
    this.instruments.forEach((m) => m.dispose());
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      (o.geometry as THREE.BufferGeometry).dispose();
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m: THREE.Material) => m.dispose());
    });
  }
}
