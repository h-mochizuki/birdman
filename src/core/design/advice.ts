// 設計への注意（docs/design.md 16.4 の「確認」）。飛行と同じ計算で、つり合い、強度、つなぎ方を調べる。
// 直し方は示すが、機体を自動で直すことはしない。
import { DEG, type Vec3, length, quatFromAxisAngle, rotateInv, scale, vec } from '../math';
import { type AeroResult, computeAero } from '../physics/aero';
import { BODY_LOAD_PARTS, bodyLoad, bodyLoads, partLoads, stepFlex } from '../physics/loads';
import { effectiveControls } from '../physics/control';
import { FLIGHT_POSE, type PosedCraft, poseCraft, updateFlex } from '../physics/pose';
import { TUNING, type Tuning } from '../tuning';
import { instrumentLegibility, isReadable } from '../instruments';
import { type CraftModel, buildCraft } from './build';
import { BODY_NAMES, breakName } from './names';
import type { Design } from './types';

export interface Advice { level: 'warn' | 'info'; text: string; partId?: string }
/** 舵と推力を使わずに、まっすぐ滑空する状態。速さ m/s、滑空比、迎角 rad */
export interface Trim { speed: number; glide: number; alpha: number }
export type Balance =
  /** slowest は、失速までに余裕を残して飛べる、いちばん遅い速さ。stall は、揚力が最大になる迎角 rad */
  | { kind: 'ok'; trim: Trim; nearStall: boolean; slowest: number; stall: number }
  | { kind: 'noseDown' | 'noseUp' | 'unstable' | 'noLift' };

const at = (craft: PosedCraft, alpha: number, speed: number, slip = 0): AeroResult => computeAero(craft, {
  velocity: vec(speed * Math.sin(slip), -speed * Math.sin(alpha) * Math.cos(slip), -speed * Math.cos(alpha) * Math.cos(slip)), omega: vec(),
});
const liftOf = (r: AeroResult, alpha: number): number => r.force.y * Math.cos(alpha) - r.force.z * Math.sin(alpha);

const LOW = -10;
const HIGH = 18;
/** 迎角を変えながら縦のモーメントを調べ、機首の向きが自然に戻るつり合いを探す */
export function findBalance(craft: PosedCraft): Balance {
  const REF = 10;
  const rows: { alpha: number; lift: number; moment: number }[] = [];
  for (let deg = LOW; deg <= HIGH; deg += 0.5) {
    const alpha = deg * DEG;
    const r = at(craft, alpha, REF);
    rows.push({ alpha, lift: liftOf(r, alpha), moment: r.moment.x });
  }
  const weight = craft.mass.mass * craft.model.tuning.env.g;
  const peak = rows.reduce((a, b) => (b.lift > a.lift ? b : a));
  const best = peak.lift;
  if (craft.model.sections.length === 0 || best <= 0) return { kind: 'noLift' };
  for (let i = 1; i < rows.length; i++) {
    const [a, b] = [rows[i - 1]!, rows[i]!];
    if (!(a.moment >= 0 && b.moment < 0)) continue;
    const alpha = a.alpha + ((b.alpha - a.alpha) * a.moment) / (a.moment - b.moment);
    const r = at(craft, alpha, REF);
    const lift = liftOf(r, alpha);
    if (lift <= 0.05 * best) continue;
    const drag = -(r.force.y * -Math.sin(alpha) + r.force.z * -Math.cos(alpha));
    return {
      kind: 'ok', nearStall: lift > 0.93 * best || alpha > peak.alpha, slowest: REF * Math.sqrt(weight / (0.8 * best)), stall: peak.alpha,
      trim: { speed: REF * Math.sqrt(weight / length(r.force)), glide: lift / Math.max(1e-6, drag), alpha },
    };
  }
  const lifting = rows.filter((r) => r.lift > 0.05 * best);
  if (lifting.every((r) => r.moment < 0)) return { kind: 'noseDown' };
  if (lifting.every((r) => r.moment > 0)) return { kind: 'noseUp' };
  return { kind: 'unstable' };
}

const overloaded = (craft: PosedCraft, aero: AeroResult, felt: Vec3, speed: number): { name: string; ratio: number }[] => {
  const { design, tuning } = craft.model;
  const body = bodyLoads(craft, aero, felt, 1, { x: 0, z: 0 }, 0, null).values;
  return [
    ...partLoads(craft, aero, felt, 0, null, 0.5 * tuning.env.rho * speed ** 2, {}).map((p) => ({ name: breakName(design, p), ratio: p.ratio })),
    ...BODY_LOAD_PARTS.map((p) => ({ name: `操縦者の${BODY_NAMES[p]}`, ratio: bodyLoad(p, body[p], tuning).ratio })),
  ].sort((a, b) => b.ratio - a.ratio);
};
const names = (list: { name: string }[]): string => [...new Set(list.map((x) => x.name))].slice(0, 3).join('、');

const balanceAdvice = (craft: PosedCraft, balance: Balance): Advice[] => {
  const { model } = craft;
  const { tuning: t, design } = model;
  const out: Advice[] = [];
  const warn = (text: string): void => { out.push({ level: 'warn', text }); };
  const main = model.wings.filter((w) => w.type === 'wing').sort((a, b) => b.area - a.area)[0];
  const behind = main ? craft.mass.cg.z - main.root.z : 0;
  const where = main ? `重心は、主翼の位置より ${Math.abs(behind).toFixed(2)} m ${behind >= 0 ? '後ろ' : '前'}です。` : '';
  const tail = design.parts.some((p) => p.type === 'hTail');
  if (balance.kind === 'noLift') {
    out.push({ level: 'info', text: '翼がないため、滑空できません。' });
    return out;
  }
  if (balance.kind === 'noseDown') {
    warn(`機首が下がり続けます。翼の力に比べて重心が前にあるか、水平尾翼が機首を下げすぎています。${where}主翼を前へ動かすか、水平尾翼の「前後の傾き」を小さくしてください。`);
  }
  if (balance.kind === 'noseUp') {
    warn(`機首が上がり続けて失速します。翼の力に比べて重心が後ろにあります。${where}主翼を後ろへ動かすか、水平尾翼の「前後の傾き」を大きくしてください。`);
  }
  if (balance.kind === 'unstable') {
    warn(`機首の向きが安定しません。一度傾くと、傾きが増えていきます。重心が後ろすぎます。${where}主翼を後ろへ動かすか、${tail ? '水平尾翼を大きくするか、もっと後ろへ離して' : '後ろに水平尾翼を付けて'}ください。`);
  }
  if (balance.kind !== 'ok') return out;

  const { trim } = balance;
  const top = t.launch.catapult.maxSpeed;
  if (balance.nearStall) warn('失速（翼が力を失うこと）に近い姿勢でつり合います。主翼を少し後ろへ動かすか、水平尾翼の「前後の傾き」を大きくしてください。');
  if (trim.speed > top) {
    const why = balance.slowest > top ? '翼を大きくするか、軽くしてください。'
      : `機首が下がった姿勢でつり合うためです。${where}主翼を前へ動かすか、水平尾翼の「前後の傾き」を小さくしてください。`;
    warn(`飛び続けるには ${trim.speed.toFixed(1)} m/s の速さが必要ですが、発進の速さは最大 ${top} m/s です。${why}`);
    return out;
  }
  const weight = craft.mass.mass * t.env.g;
  const r = at(craft, trim.alpha, trim.speed);
  const roll = r.moment.z / weight;
  if (Math.abs(roll) > 0.02 || Math.abs(r.moment.y) / weight > 0.05) {
    warn(`左右がつり合わず、${(Math.abs(roll) > 0.02 ? roll < 0 : r.moment.y < 0) ? '右' : '左'}へ曲がっていきます。左右の翼の大きさ、パーツの左右の位置をそろえてください。`);
  }
  if (at(craft, trim.alpha, trim.speed, 5 * DEG).moment.y >= 0) {
    warn('機首の左右の向きが安定しません。後ろに垂直尾翼を付けるか、大きくしてください。');
  }
  if (out.length === 0) {
    out.push({ level: 'info', text: `前後のつり合いは取れています。漕がずに、約 ${trim.speed.toFixed(1)} m/s で滑空します（1 m 下がる間に約 ${trim.glide.toFixed(0)} m 進む）。` });
  }
  return out;
};

const strengthAdvice = (craft: PosedCraft, balance: Balance): Advice[] => {
  const t = craft.model.tuning;
  const out: Advice[] = [];
  if (balance.kind === 'ok' && balance.trim.speed < 1.5 * t.launch.catapult.maxSpeed) {
    const { alpha, speed } = balance.trim;
    const aero = at(craft, alpha, speed);
    const loads = overloaded(craft, aero, scale(aero.force, 1 / craft.mass.mass), speed);
    const over = loads.filter((l) => l.ratio > 1);
    const weak = loads.filter((l) => l.ratio > 0.6);
    if (over.length > 0) out.push({ level: 'warn', text: `まっすぐ飛ぶだけで、${names(over)}が限界を超えます。丈夫な材質にするか、太くするか、補強してください。` });
    else if (weak.length > 0) out.push({ level: 'warn', text: `${names(weak)}に余裕がなく、強く操作すると限界を超えるおそれがあります。` });
  }
  const v = t.launch.catapult.maxSpeed;
  const q = quatFromAxisAngle(vec(1, 0, 0), craft.model.design.launchPitchDeg * DEG);
  const aero = computeAero(craft, { velocity: rotateInv(q, vec(0, 0, -v)), omega: vec() });
  const over = overloaded(craft, aero, rotateInv(q, vec(0, t.env.g, -t.launch.catapult.accel)), v).filter((l) => l.ratio > 1);
  if (over.length > 0) out.push({ level: 'warn', text: `カタパルトで発進すると、${names(over)}が限界を超えます。` });
  return out;
};

const wiringAdvice = (design: Design, model: CraftModel): Advice[] => {
  const out: Advice[] = [];
  const warn = (text: string, partId?: string): void => { out.push({ level: 'warn', text, ...(partId ? { partId } : {}) }); };
  for (const c of model.controls) {
    if (!c.wires.some((w) => w.pitchGain !== 0 || w.turnGain !== 0)) warn(`${c.part.name}が操縦者とつながっていないため、動きません。「つなぎ方」でつなげます。`, c.part.id);
    else if (!c.movable) warn(`${c.part.name}は${c.part.maxDeg > 0 ? '翼のない側に付いている' : '「最大の角度」が 0 度の'}ため、動きません。`, c.part.id);
  }
  const e = effectiveControls(model, new Set());
  if (!e.pitch || !e.turn) {
    const which = !e.pitch && !e.turn ? '上下と左右の舵' : e.pitch ? '左右の舵' : '上下の舵';
    out.push(design.pilot.mobility > 0 ? { level: 'info', text: `${which}がないため、体重移動で操縦します。効きは弱めです。` }
      : { level: 'warn', text: `${which}がなく、体も固定されているため、操縦できません。` });
  }
  const has = (type: string): boolean => design.parts.some((p) => p.type === type);
  if ((has('pedal') || has('propeller') || has('transmission')) && !model.drive) {
    warn('漕いでも進みません。ペダル、伝達部、プロペラをそろえ、「つなぎ方」でつないでください。');
  }
  for (const p of design.parts) {
    if (p.type === 'wheel' && !model.deckWheels.includes(p.id)) warn(`${p.name}が発進台に届いていないため、転がりません。高さを下げてください。`, p.id);
  }
  return out;
};
const viewAdvice = (design: Design): Advice[] => {
  const landscape = instrumentLegibility(design, 16 / 9);
  return instrumentLegibility(design, 375 / 667).flatMap(({ part, state }, i): Advice[] => {
    const wide = landscape[i]!.state;
    if (state === 'readable' && wide === 'readable') return [];
    if (state === 'hidden' || wide === 'hidden') {
      return [{ level: 'warn', text: `${part.name}は手前のパーツに隠れて、操縦者から読めません。「視界の確認」で位置を見てください。`, partId: part.id }];
    }
    if (isReadable(state) && isReadable(wide)) {
      return [{ level: 'warn', text: `${part.name}は、まっすぐ飛ぶ間は操縦者の腕の陰になり、見えにくい位置にあります。「視界の確認」で位置を見てください。`, partId: part.id }];
    }
    const when = isReadable(state) ? '横向きの画面では' : isReadable(wide) ? '縦向きの画面では' : '';
    return [{ level: 'warn', text: `${part.name}は${when}操縦者から読めません。「視界の確認」で位置を見てください。`, partId: part.id }];
  });
};

/** 巡航でのしなりを含めた機体と、縦のつり合い */
export function analyzeBalance(design: Design, tuning: Tuning = TUNING): { craft: PosedCraft; balance: Balance } {
  const rigid = poseCraft(buildCraft(design, tuning));
  const first = findBalance(rigid);
  if (first.kind !== 'ok') return { craft: rigid, balance: first };
  const aero = at(rigid, first.trim.alpha, first.trim.speed);
  const flex = stepFlex(rigid, aero, scale(aero.force, 1 / rigid.mass.mass), [], 1e6);
  const craft = updateFlex(rigid, { ...FLIGHT_POSE, flex });
  return { craft, balance: findBalance(craft) };
}
export function designAdvice(design: Design, tuning: Tuning = TUNING): Advice[] {
  const { craft, balance } = analyzeBalance(design, tuning);
  const all = [...balanceAdvice(craft, balance), ...strengthAdvice(craft, balance), ...wiringAdvice(design, craft.model), ...viewAdvice(design)];
  return [...all.filter((a) => a.level === 'warn'), ...all.filter((a) => a.level === 'info')];
}
