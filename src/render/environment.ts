// 琵琶湖の景色（docs/design.md 17 章）。湖面、岸、山、発進台、100 m ごとのブイ、折り返しの目印。
import * as THREE from 'three';
import { type CourseRules, turnGate } from '../core/course';
import type { Vec3 } from '../core/math';
import { TUNING } from '../core/tuning';

const HAZE = 0xcfe2ec;
const lambert = (color: number): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ color });

/** 再現できる乱数。景色を毎回同じにする */
const random = (seed: number) => (): number => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};

const waterTexture = (): THREE.CanvasTexture => {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3f86a8';
  g.fillRect(0, 0, size, size);
  const rnd = random(7);
  for (let i = 0; i < 260; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const w = 8 + rnd() * 30;
    g.strokeStyle = rnd() < 0.55 ? `rgba(20,70,105,${0.15 + rnd() * 0.25})` : `rgba(215,238,245,${0.1 + rnd() * 0.3})`;
    g.lineWidth = 0.8 + rnd() * 1.8;
    // 端をまたぐ波が切れないよう、反対側にも描く
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      g.beginPath();
      g.moveTo(x + ox - w / 2, y + oy);
      g.quadraticCurveTo(x + ox, y + oy - 3 - w * 0.08, x + ox + w / 2, y + oy);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
};

/** 稜線の輪。height(角度) は、角度 0 が正面（−Z）、正が右 */
const ridge = (radius: number, color: number, height: (a: number) => number): THREE.Mesh => {
  const n = 160;
  const pos: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI;
    const [x, z] = [Math.sin(a) * radius, -Math.cos(a) * radius];
    pos.push(x, -2, z, x * 1.03, Math.max(4, height(a)), z * 1.03);
    if (i < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, fog: false }));
};
const bump = (a: number, center: number, width: number, h: number): number => {
  const d = Math.atan2(Math.sin(a - center), Math.cos(a - center)) / width;
  return h * Math.exp(-d * d);
};

const label = (text: string): THREE.Sprite => {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(4, 8, 120, 48);
  g.fillStyle = '#16324a';
  g.font = 'bold 38px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 64, 33);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t }));
  s.scale.set(5, 2.5, 1);
  return s;
};

export class Environment {
  readonly group = new THREE.Group();
  private readonly water: THREE.Mesh;
  private readonly waterMap = waterTexture();
  private readonly far = new THREE.Group();
  private readonly course = new THREE.Group();
  private rules: CourseRules | null = null;
  private poles: { name: 'center' | 'left' | 'right'; object: THREE.Object3D }[] = [];

  private readonly fog = new THREE.Fog(HAZE, 250, 2300);

  constructor(scene: THREE.Scene) {
    scene.fog = this.fog;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x7fa6b8, 2.1));
    const sun = new THREE.DirectionalLight(0xfff2dc, 2);
    sun.position.set(-60, 100, 50);
    scene.add(sun, this.group);

    // 空: 上ほど濃い青
    const sky = new THREE.SphereGeometry(2700, 24, 16);
    const colors: number[] = [];
    const p = sky.getAttribute('position');
    const low = new THREE.Color(HAZE);
    const high = new THREE.Color(0x3c86c6);
    for (let i = 0; i < p.count; i++) {
      const k = Math.min(1, Math.max(0, p.getY(i) / 1500)) ** 0.75;
      const c = low.clone().lerp(high, k);
      colors.push(c.r, c.g, c.b);
    }
    sky.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.far.add(new THREE.Mesh(sky, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));

    // 遠くの山と岸。左手に、比叡山に似た二つの頂を置く
    const wave = (a: number): number => 14 * Math.sin(a * 7 + 1) + 9 * Math.sin(a * 17) + 5 * Math.sin(a * 41 + 2);
    this.far.add(
      ridge(2500, 0xa3bfcf, (a) => 125 + wave(a) + bump(a, -0.5, 0.4, 130) + bump(a, 1.3, 0.6, 70)),
      ridge(2350, 0x7fa0a8, (a) => 58 + wave(a + 2) * 0.9 + bump(a, -0.78, 0.13, 190) + bump(a, -0.58, 0.16, 120) + bump(a, -1.15, 0.3, 90) + bump(a, 0.95, 0.35, 60)),
      ridge(2200, 0x6f9080, (a) => 17 + 4 * Math.sin(a * 31) + 3 * Math.sin(a * 67)),
    );
    this.group.add(this.far);

    this.water = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: this.waterMap }));
    this.waterMap.repeat.set(6000 / 24, 6000 / 24);
    this.group.add(this.water);
    this.addShore();
    this.addPlatform();
    this.group.add(this.course);
    this.setCourse(TUNING.rules);
  }

  /** 発進台の後ろの浜と松林 */
  private addShore(): void {
    const sand = new THREE.Mesh(new THREE.BoxGeometry(1400, 1.2, 300), lambert(0xd9cba3));
    sand.position.set(0, 0.2, 230);
    const grass = new THREE.Mesh(new THREE.BoxGeometry(1400, 2, 260), lambert(0x7ea069));
    grass.position.set(0, 0.6, 262);
    const trees = new THREE.InstancedMesh(new THREE.ConeGeometry(4, 12, 6), lambert(0x44704f), 120);
    const m = new THREE.Matrix4();
    const rnd = random(11);
    for (let i = 0; i < 120; i++) {
      const s = 0.7 + rnd() * 0.8;
      m.makeScale(s, s, s).setPosition((rnd() - 0.5) * 1200, 1 + 6 * s, 150 + rnd() * 120);
      trees.setMatrixAt(i, m);
    }
    this.group.add(sand, grass, trees);
  }

  private addPlatform(): void {
    const h = TUNING.launch.height;
    const back = TUNING.launch.runway + 4;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(5, 0.25, back), lambert(0xe9edf0));
    deck.position.set(0, h - 0.125, back / 2);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(5.1, 0.6, 0.12), lambert(0xe8512a));
    edge.position.set(0, h - 0.35, -0.02);
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.02, back), lambert(0xe8512a));
    line.position.set(0, h + 0.01, back / 2);
    this.group.add(deck, edge, line);

    // 足場。柱、横木、筋交いを 1 つの InstancedMesh にまとめる
    const bars: [THREE.Vector3, THREE.Vector3][] = [];
    const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
    const zs = [0.3, back / 3, (2 * back) / 3, back - 0.3];
    const ys = [0, h / 3, (2 * h) / 3, h - 0.2];
    for (const x of [-2.3, 2.3]) for (const z of zs) bars.push([v(x, -1, z), v(x, h, z)]);
    for (const y of ys.slice(1)) {
      for (const x of [-2.3, 2.3]) bars.push([v(x, y, zs[0]!), v(x, y, zs[3]!)]);
      for (const z of zs) bars.push([v(-2.3, y, z), v(2.3, y, z)]);
    }
    for (let k = 0; k < 3; k++) {
      for (const x of [-2.3, 2.3]) bars.push([v(x, ys[k]!, zs[k]!), v(x, ys[k + 1]!, zs[k + 1]!)]);
      bars.push([v(k % 2 ? 2.3 : -2.3, ys[k]!, zs[0]!), v(k % 2 ? -2.3 : 2.3, ys[k + 1]!, zs[0]!)]);
    }
    // 岸へ続く通路
    const pier = new THREE.Mesh(new THREE.BoxGeometry(3, 0.2, 80), lambert(0xc9d0d4));
    pier.position.set(0, 1.1, back + 38);
    const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.06, 1, 6), lambert(0x8b979f), bars.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    bars.forEach(([a, b], i) => {
      const d = b.clone().sub(a);
      const l = d.length();
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l));
      m.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, l, 1));
      mesh.setMatrixAt(i, m);
    });
    this.group.add(pier, mesh);
  }

  /** 折り返しの位置と範囲に合わせて、目印とブイを置き直す。判定と同じ設定値を渡す */
  setCourse(rules: CourseRules): void {
    if (this.rules?.turnDistance === rules.turnDistance && this.rules.turnHalfWidth === rules.turnHalfWidth) return;
    this.rules = { turnDistance: rules.turnDistance, turnHalfWidth: rules.turnHalfWidth };
    this.course.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.Sprite)) return;
      const m = o.material as THREE.Material & { map?: THREE.Texture | null };
      m.map?.dispose();
      m.dispose();
      if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).dispose();
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
    this.course.clear();
    this.fog.near = Math.min(500, Math.max(250, rules.turnDistance / 3)); // 500 m 手前で目印が霧にかからず、遠景の見え方も変わらないようにする
    this.addBuoys(rules.turnDistance);
    this.addGate(rules);
  }
  /** 2000 m までは 100 m ごと、その先は 500 m ごと。折り返しより手前だけに置く。先に数字があると、記録する距離と食い違う */
  private addBuoys(turnDistance: number): void {
    const at: number[] = [];
    for (let d = 100; d < turnDistance - 1e-6; d += d < 2000 ? 100 : 500) at.push(d);
    if (at.length === 0) return;
    const buoys = new THREE.InstancedMesh(new THREE.SphereGeometry(0.8, 12, 8), lambert(0xf26b21), at.length * 2);
    const m = new THREE.Matrix4();
    for (const [i, d] of at.entries()) {
      for (const [k, x] of [-18, 18].entries()) {
        m.makeTranslation(x, 0.3, -d);
        buoys.setMatrixAt(i * 2 + k, m);
      }
      const s = label(`${d}`);
      s.position.set(18, 3, -d);
      this.course.add(s);
    }
    this.course.add(buoys);
  }
  /** 折り返しの目印（赤い柱と旗）、範囲の両端（黄色い柱）、その間の線 */
  private addGate(rules: CourseRules): void {
    const gate = turnGate(rules);
    const pole = (at: Vec3, height: number, color: number): THREE.Group => {
      const g = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, height + 1, 12), lambert(color));
      post.position.y = height / 2 - 0.5;
      g.position.set(at.x, at.y, at.z);
      g.add(post);
      this.course.add(g);
      return g;
    };
    const center = pole(gate.center, 15, 0xd81e1e);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(6, 4), new THREE.MeshLambertMaterial({ color: 0xd81e1e, side: THREE.DoubleSide }));
    flag.position.set(3.6, 13, 0);
    center.add(flag);
    this.poles = [
      { name: 'center', object: center },
      { name: 'left', object: pole(gate.left, 10, 0xf5c400) }, { name: 'right', object: pole(gate.right, 10, 0xf5c400) },
    ];
    // 遠くでは湖面との前後が分からなくなるため、少し厚みを付ける
    const line = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.1, 2 * rules.turnHalfWidth), 0.5, 2), lambert(0xffffff));
    line.position.set(0, 0.25, gate.center.z);
    this.course.add(line);
  }
  /** 描いている柱の、水面での位置 */
  gate(): { name: 'center' | 'left' | 'right'; position: Vec3 }[] {
    return this.poles.map(({ name, object }) => {
      const p = object.getWorldPosition(new THREE.Vector3());
      return { name, position: { x: p.x, y: p.y, z: p.z } };
    });
  }

  /** 遠景と湖面を、視点に合わせて動かす */
  update(eye: THREE.Vector3, time: number): void {
    this.far.position.set(eye.x, 0, eye.z);
    // 湖面は波模様の 1 周期ごとに動かし、模様が視点についてこないようにする
    this.water.position.set(Math.round(eye.x / 24) * 24, 0, Math.round(eye.z / 24) * 24);
    this.waterMap.offset.set(time * 0.012, time * 0.02);
  }
}
