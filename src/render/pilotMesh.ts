// 操縦者の体。部位の位置は計算と同じ値を使い、手足の動きは見た目だけに加える。
import * as THREE from 'three';
import { type Vec3, lerpVec, smoothstep, vec } from '../core/math';
import type { CraftModel } from '../core/design/build';
import { hipPosition, shoulderPosition } from '../core/physics/pilot';
import { segmentTransforms } from '../core/physics/pose';
import type { CraftFrame } from '../core/view';

const SKIN = 0xe8b48f;
const SUIT = 0xe8512a;
const PANTS = 0x24406b;
const UP = new THREE.Vector3(0, 1, 0);

/** 2 点を結ぶ棒。長さ 1 の形を伸ばして使う */
class Limb {
  readonly mesh: THREE.Mesh;
  private readonly d = new THREE.Vector3();
  constructor(radius: number, color: number) {
    this.mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.85, radius, 1, 10), new THREE.MeshLambertMaterial({ color }));
  }
  set(a: Vec3, b: Vec3): void {
    this.d.set(b.x - a.x, b.y - a.y, b.z - a.z);
    const l = Math.max(1e-3, this.d.length());
    this.mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    this.mesh.scale.set(1, l, 1);
    this.mesh.quaternion.setFromUnitVectors(UP, this.d.divideScalar(l));
  }
}
const ball = (r: number, color: number): THREE.Mesh =>
  new THREE.Mesh(new THREE.SphereGeometry(r, 12, 9), new THREE.MeshLambertMaterial({ color }));

/** 手の位置（見た目だけ）。機体を握っている */
const GRIP: Record<CraftModel['posture'], Vec3> = {
  prone: vec(0.17, -0.24, -1.42), sit: vec(0.2, 0.3, -0.42), legsDown: vec(0.24, 0.14, -1.05),
};
/** 体重移動でもがくときの手の位置。操縦者の視界に入る */
const REACH: Record<CraftModel['posture'], Vec3> = {
  prone: vec(0.16, -0.12, -1.5), sit: vec(0.2, 0.58, -0.62), legsDown: vec(0.18, 0.26, -1.36),
};
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => lerpVec(a, b, t);

export class PilotMesh {
  readonly group = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly torso = new Limb(0.16, SUIT);
  private readonly arms = [new Limb(0.045, SUIT), new Limb(0.045, SUIT)];
  private readonly foreArms = [new Limb(0.038, SKIN), new Limb(0.038, SKIN)];
  private readonly hands = [ball(0.05, SKIN), ball(0.05, SKIN)];
  private readonly thighs = [new Limb(0.075, PANTS), new Limb(0.075, PANTS)];
  private readonly shins = [new Limb(0.055, PANTS), new Limb(0.055, PANTS)];
  private readonly feet = [ball(0.07, 0xffffff), ball(0.07, 0xffffff)];

  constructor(private readonly model: CraftModel) {
    const helmet = ball(0.135, 0xfafafa);
    helmet.position.y = 0.03;
    this.head.add(ball(0.115, SKIN), helmet);
    this.torso.mesh.scale.x = 1.2;
    this.group.add(this.head, this.torso.mesh);
    for (const list of [this.arms, this.foreArms, this.thighs, this.shins]) for (const l of list) this.group.add(l.mesh);
    for (const list of [this.hands, this.feet]) for (const m of list) this.group.add(m);
  }

  update(frame: CraftFrame, fromPilot: boolean): void {
    const { model } = this;
    const tf = segmentTransforms(model, { ...frame, armRate: 0 });
    const blend = smoothstep(frame.postureBlend);
    const s = frame.bodyShift;
    const t = frame.time;
    const running = 1 - blend;
    const limit = model.tuning.pilot.shiftMax[model.posture];
    const lean = { x: s.x / limit.x, z: s.z / limit.z };
    // 動かし始めてすぐに手が上がり、体が戻ると手も戻る
    const effort = Math.min(1, 3 * Math.max(Math.abs(lean.x), Math.abs(lean.z)));
    const center = (i: number): Vec3 => tf[model.body[i]!.segment].point(model.body[i]!.flight.center);
    const head = center(0);
    const torso = center(1);
    this.head.position.set(head.x, head.y, head.z);
    this.head.visible = !fromPilot;
    const hipMid = vec(s.x, 0, s.z);
    const neck = vec(torso.x * 2 - hipMid.x, torso.y * 2 - hipMid.y, torso.z * 2 - hipMid.z);
    this.torso.set(hipMid, mix(torso, neck, 0.95));
    this.torso.mesh.visible = !fromPilot || model.posture === 'sit';

    [true, false].forEach((left, i) => {
      const sign = left ? -1 : 1;
      const armIndex = left ? 2 : 3;
      const shoulder = mix(shoulderPosition('run', left), shoulderPosition(model.posture, left), blend);
      shoulder.x += s.x;
      shoulder.z += s.z;
      let hand: Vec3;
      if (model.body[armIndex]!.armOut) {
        const c = center(armIndex);
        hand = vec(c.x * 2 - shoulder.x, c.y * 2 - shoulder.y, c.z * 2 - shoulder.z);
      } else if (model.canFlap && frame.postureBlend >= 1) {
        // 生身では、前へ伸ばした両手を、外側と下へ振って羽ばたく
        const down = Math.sin((-frame.armAngle * Math.PI) / 180);
        const grip = GRIP[model.posture];
        hand = vec(sign * (grip.x + 0.4 * down), grip.y + 0.1 - 0.35 * down, grip.z + 0.25 * down);
      } else {
        const swing = Math.sin(t * 14 + (left ? Math.PI : 0)) * 0.25 * running;
        const runHand = vec(sign * 0.3, 0.25 + Math.abs(swing) * 0.4, -0.35 + swing);
        const grip = GRIP[model.posture];
        hand = mix(runHand, vec(sign * grip.x, grip.y, grip.z), blend);
      }
      // 腕に羽を付けた機体の手は視界の外にある。操縦者の視点に限り、手を前へ出して、もがく様子を見せる
      const winged = model.body[armIndex]!.armOut;
      if (effort > 0 && (!winged || fromPilot)) {
        const k = t * 11 + (left ? 1.7 : 0);
        const wave = frame.struggling ? 1 : 0;
        const r = REACH[model.posture];
        // 体を寄せた側へ両手が流れ、機首上げでは上へ、機首下げでは下へ動く
        const to = vec(
          sign * r.x + s.x + 0.1 * lean.x + wave * 0.035 * Math.sin(k), r.y + 0.09 * lean.z + wave * 0.06 * Math.sin(k * 1.27),
          r.z + s.z + wave * 0.05 * Math.cos(k),
        );
        hand = mix(hand, to, smoothstep(effort));
      }
      const elbow = mix(shoulder, hand, 0.5);
      elbow.x += sign * 0.04;
      elbow.y -= winged && effort === 0 ? 0 : 0.05;
      this.arms[i]!.set(shoulder, elbow);
      this.foreArms[i]!.set(elbow, hand);
      this.hands[i]!.position.set(hand.x, hand.y, hand.z);

      const legIndex = left ? 4 : 5;
      const c = center(legIndex);
      const hip = hipPosition(left);
      hip.x += s.x;
      hip.z += s.z;
      let foot = vec(c.x * 2 - hip.x, c.y * 2 - hip.y, c.z * 2 - hip.z);
      const phase = frame.pedalAngle + (left ? Math.PI : 0);
      let bend = 0.02;
      if (model.hasPedal && blend > 0.99) {
        foot = vec(foot.x, foot.y + 0.13 * Math.sin(phase), foot.z + 0.13 * Math.cos(phase));
        bend = 0.16;
      } else if (running > 0.01) {
        const swing = Math.sin(t * 14 + (left ? 0 : Math.PI)) * running;
        foot = vec(foot.x, foot.y + 0.18 * Math.max(0, swing), foot.z - 0.3 * swing);
        bend = 0.1 * running;
      }
      if (frame.struggling) {
        const k = t * 13 + (left ? 2 : 0);
        foot = vec(foot.x + sign * 0.08 + 0.05 * Math.sin(k), foot.y + 0.16 * Math.sin(k), foot.z);
      }
      const knee = mix(hip, foot, 0.5);
      if (model.posture === 'sit' || running > 0.01) { knee.y += bend; knee.z -= bend * 0.4; }
      this.thighs[i]!.set(hip, knee);
      this.shins[i]!.set(knee, foot);
      this.feet[i]!.position.set(foot.x, foot.y, foot.z);
    });
  }
}
