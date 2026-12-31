// 編集欄の各タブ
import { LIMITS } from '../../core/design/catalog';
import { designAdvice } from '../../core/design/advice';
import {
  addDrive, addPart, canAdd, changePosture, connectControl, disconnectControl, isWing, partOf, suggestGains, updatePart, wiresTo,
} from '../../core/design/edit';
import { controlEffect, edgeDirection } from '../../core/design/controlEffect';
import { PART_NAMES, POSTURE_NAMES } from '../../core/design/names';
import { MATERIALS } from '../../core/design/catalog';
import type { ControlPart, Design, Part, Posture } from '../../core/design/types';
import { askDialog } from '../dialog';
import { button, el } from '../dom';
import { type Field, heading, numberField, textField } from './fields';
import { driveFields, partForm, sideName } from './partForm';
import type { Editor } from './screen';

const fixed = (...elements: HTMLElement[]): Field[] => elements.map((element) => ({ element, refresh: () => {} }));
const has = (d: Design, type: Part['type']): boolean => d.parts.some((p) => p.type === type);

const summary = (p: Part): string => {
  if (isWing(p)) return `${p.type === 'vTail' ? '高さ' : '幅'} ${p.span} m・${MATERIALS[p.material].name}`;
  if (p.type === 'control') return `最大 ${p.maxDeg} 度・${sideName(p.side)}`;
  if (p.type === 'frame') return `太さ ${Number((p.diameter * 1000).toFixed(0))} mm・${MATERIALS[p.material].name}`;
  if (p.type === 'wire') return p.use === 'brace' ? '補強' : p.use === 'control' ? '操縦' : '目印';
  if (p.type === 'propeller') return `直径 ${p.diameter} m`;
  if (p.type === 'transmission') return `ギア比 ${p.gearRatio}`;
  return '';
};
const ADD_NOTES: Record<Part['type'], string> = {
  wing: '飛ぶための翼', hTail: '上下の安定', vTail: '左右の安定', control: '向きを変える', frame: '骨組み', wire: '補強・目印', pedal: '漕ぐ',
  transmission: '力を伝える', propeller: '前へ進む', wheel: '発進で転がる', float: '着水を和らげる', instrument: '高さや速さ',
};

export function partsTab(ed: Editor): Field[] {
  if (ed.state.selected) return partForm(ed, ed.state.selected);
  const { design } = ed.state;
  const add = (type: Part['type'], hostId: string | null = null): void => {
    const r = addPart(ed.state.design, type, hostId);
    if (!r) { ed.say(canAdd(ed.state.design) ? '先に、舵を付ける翼を加えてください。' : `パーツは ${LIMITS.maxParts} 個までです。`); return; }
    ed.change(r.design);
    ed.select(r.id);
    ed.say(`${partOf(r.design, r.id)!.name}を加えました。`);
  };
  /** 一から作るときの順番。足りないものがある間だけ出す */
  const tails = design.parts.filter((p) => p.type === 'hTail' || p.type === 'vTail');
  const bare = tails.find((t) => !design.parts.some((p) => p.type === 'control' && p.hostId === t.id));
  const steps: { text: string; note: string; done: boolean; run: () => void; testid: string }[] = [
    { text: '主翼を付ける', note: '体を持ち上げる翼', done: has(design, 'wing'), run: () => add('wing'), testid: 'guide-wing' },
    { text: 'フレームを付ける', note: '後ろへ伸ばす骨組み', done: has(design, 'frame'), run: () => add('frame'), testid: 'guide-frame' },
    { text: '水平尾翼を付ける', note: '機首の上下を安定させる', done: has(design, 'hTail'), run: () => add('hTail'), testid: 'guide-hTail' },
    { text: '垂直尾翼を付ける', note: '機首の左右を安定させる', done: has(design, 'vTail'), run: () => add('vTail'), testid: 'guide-vTail' },
    { text: '尾翼に舵を付ける', note: '上下と左右に操縦できる', done: tails.length > 0 && !bare, run: () => add('control', bare?.id ?? null), testid: 'guide-control' },
  ];
  const next = steps.findIndex((s) => !s.done);
  const guide = !ed.guided || next < 0 ? [] : fixed(
    heading('作り方の順番', '標準の寸法で付くので、あとから変えられます'),
    el('ol', { class: 'guide' }, ...steps.map((s, i) => el('li', { class: s.done ? 'done' : i === next ? 'next' : '' },
      el('span', {}, el('strong', {}, s.text), el('small', {}, s.note)),
      s.done ? el('b', {}, '済み') : i === next ? button('付ける', s.testid, () => { s.run(); ed.select(null); }, 'primary') : null))),
  );
  const done = ed.guided && next < 0 ? fixed(el('p', { class: 'about good', testid: 'guide-done' },
    '基本の形ができました。「確認」で注意を見て、「保存して飛ぶ」で試せます。')) : [];
  const list = design.parts.map((p) => el('button', { type: 'button', class: 'part-row', testid: `part-${p.id}`, onclick: () => ed.select(p.id) },
    el('strong', {}, p.name), el('span', {}, summary(p))));
  return [
    ...guide, ...done,
    ...fixed(
      heading('付いているパーツ', `${design.parts.length} / ${LIMITS.maxParts} 個`),
      el('div', { class: 'part-row pilot-row' }, el('strong', {}, '操縦者'), el('span', {}, '60 kg・外せません')),
      ...list,
      heading('パーツを加える'),
      el('div', { class: 'add-grid' }, ...(Object.keys(PART_NAMES) as Part['type'][]).map((type) =>
        el('button', { type: 'button', class: 'add', testid: `add-${type}`, onclick: () => add(type) },
          el('strong', {}, PART_NAMES[type]), el('small', {}, ADD_NOTES[type])))),
    ),
  ];
}

const POSTURE_NOTES: Record<Posture, string> = {
  prone: '空気抵抗が少ない。滑空機向き', sit: '前が見やすく、漕ぎやすい。プロペラ機向き', legsDown: '体重移動がよく効くが、空気抵抗が大きい',
};
export function pilotTab(ed: Editor): Field[] {
  const pilot = (): Design['pilot'] => ed.state.design.pilot;
  return [
    ...fixed(
      heading('飛ぶ姿勢', '重心、空気抵抗、見え方が変わる'),
      ...(Object.keys(POSTURE_NAMES) as Posture[]).map((posture) => el('button', {
        type: 'button', class: 'card', testid: `posture-${posture}`, 'aria-pressed': String(pilot().posture === posture),
        onclick: () => {
          if (pilot().posture === posture) return;
          ed.change(changePosture(ed.state.design, posture));
          ed.render();
          if (ed.state.design.parts.length > 0) ed.say('姿勢を変えました。翼やフレームの高さは、パーツごとに直してください。');
        },
      }, el('strong', {}, POSTURE_NAMES[posture]), el('span', {}, POSTURE_NOTES[posture]))),
      heading('動き'),
    ),
    numberField({
      testid: 'field-mobility', label: '体を動かせる幅', help: '体重移動で操縦するときの効き。0 は体を固定', unit: '%', range: LIMITS.mobility, scale: 100, step: 10, digits: 0,
      get: () => pilot().mobility, set: (mobility) => ed.change({ ...ed.state.design, pilot: { ...pilot(), mobility } }, 'mobility'),
    }),
    numberField({
      testid: 'field-launchPitchDeg', label: '発進するときの機首', help: '上向きがプラス。上げすぎると、すぐに失速する', unit: '度', range: LIMITS.launchPitchDeg, step: 1, digits: 1,
      get: () => ed.state.design.launchPitchDeg, set: (launchPitchDeg) => ed.change({ ...ed.state.design, launchPitchDeg }, 'launchPitch'),
    }),
  ];
}

const effectText = (ed: Editor, id: string): string => {
  const { design } = ed.state;
  const c = partOf(design, id) as ControlPart;
  const wires = wiresTo(design, id);
  if (wires.length === 0) return 'つながっていないので、動きません。';
  if (c.maxDeg === 0) return '「最大の角度」が 0 度なので、動きません。';
  const best = controlEffect(design, c);
  const sum = { pitch: wires.reduce((s, w) => s + w.pitchGain, 0), turn: wires.reduce((s, w) => s + w.turnGain, 0) };
  const text = (name: string, now: number, good: number): string | null => {
    if (now === 0) return null;
    if (good === 0) return `${name}の操作でも動く`;
    return Math.sign(now) === Math.sign(good) ? `${name}の操作で動く` : `${name}の操作で、逆向きに動く（注意）`;
  };
  return [text('上下', sum.pitch, best.pitch), text('左右', sum.turn, best.turn)].filter(Boolean).join('。') || 'つながっているが、どの操作でも動かない';
};
/** 係数を、操作したときに起きることの言葉で表す */
export const gainText = (design: Design, id: string, key: 'pitchGain' | 'turnGain', v: number): string => {
  const c = partOf(design, id) as ControlPart;
  const deg = Number((Math.min(1, Math.abs(v)) * c.maxDeg).toFixed(1));
  const input = key === 'pitchGain' ? '機首上げ' : '右';
  if (v === 0 || deg === 0) return `${input}の操作では動かない`;
  const down = edgeDirection(design, c);
  const edge = `${v > 0 ? down : ({ 上: '下', 下: '上', 左: '右', 右: '左' } as const)[down]}へ`;
  const e = controlEffect(design, c);
  const good = key === 'pitchGain' ? e.pitch : e.turn;
  const right = Math.sign(v) === Math.sign(good);
  const result = good === 0 ? '' : key === 'pitchGain' ? `。機首が${right ? '上' : '下'}がる` : `。${right ? '右' : '左'}へ曲がる`;
  return `${input}の操作で、舵の後ろの縁が${edge} ${deg} 度動く${result}${good !== 0 && !right ? '（操作と逆。注意）' : ''}`;
};
export function wiringTab(ed: Editor): Field[] {
  const { design } = ed.state;
  const controls = design.parts.filter((p): p is ControlPart => p.type === 'control');
  const out: Field[] = fixed(heading('舵', '操縦者とワイヤーでつなぐと動く。数字は動く大きさで、1 が最大、0 は動かない。マイナスにすると逆へ動く'));
  if (controls.length === 0) out.push(...fixed(el('p', { class: 'about' }, '舵がありません。舵がない向きは、体重移動で操縦します。舵は「パーツ」で加えられます。')));
  for (const c of controls) {
    const box = el('input', { type: 'checkbox', testid: `connect-${c.id}` });
    box.checked = wiresTo(design, c.id).length > 0;
    box.addEventListener('change', () => {
      if (box.checked && !canAdd(ed.state.design)) { box.checked = false; ed.say(`パーツは ${LIMITS.maxParts} 個までです。`); return; }
      ed.change(box.checked ? connectControl(ed.state.design, c.id) : disconnectControl(ed.state.design, c.id));
      ed.render();
    });
    const note = el('small', { testid: `effect-${c.id}` });
    const refresh = (): void => { note.textContent = effectText(ed, c.id); };
    refresh();
    out.push({ element: el('label', { class: 'field' }, el('span', { class: 'field-name' }, el('strong', {}, c.name), note), box), refresh });
    for (const w of wiresTo(design, c.id)) {
      const gain = (key: 'pitchGain' | 'turnGain', label: string): Field => {
        const get = (): number => (partOf(ed.state.design, w.id) as typeof w | undefined)?.[key] ?? 0;
        const field = numberField({
          testid: `field-${key}-${c.id}`, label, range: LIMITS.gain, step: 0.25, digits: 2, get,
          set: (v) => ed.change(updatePart(ed.state.design, w.id, { [key]: v } as Partial<Part>), `${w.id}.${key}`),
        });
        const words = el('small', { testid: `gain-${key}-${c.id}` });
        field.element.querySelector('.field-name')!.append(words);
        const refreshWords = (): void => { words.textContent = gainText(ed.state.design, c.id, key, get()); };
        refreshWords();
        return { element: field.element, refresh: () => { field.refresh(); refreshWords(); } };
      };
      out.push(gain('pitchGain', '上下の操作'), gain('turnGain', '左右の操作'));
    }
    if (box.checked) {
      out.push(...fixed(button('おすすめの向きに戻す', `reset-gains-${c.id}`, () => {
        let d = ed.state.design;
        wiresTo(d, c.id).forEach((w, i) => { d = updatePart(d, w.id, i === 0 ? suggestGains(d, c) : { pitchGain: 0, turnGain: 0 }); });
        ed.change(d);
        ed.render();
      })));
    }
  }
  out.push(...fixed(heading('漕ぐ力', 'ペダル → 伝達部 → プロペラ')));
  const drives = design.parts.filter((p) => p.type === 'transmission');
  if (drives.length === 0 || !has(design, 'pedal') || !has(design, 'propeller')) {
    out.push(...fixed(
      el('p', { class: 'about' }, '漕いで進むには、ペダル、伝達部、プロペラの 3 つが必要です。'),
      button('足りないものをまとめて加える', 'add-drive', () => {
        const d = addDrive(ed.state.design);
        if (!d) { ed.say(`パーツは ${LIMITS.maxParts} 個までです。`); return; }
        ed.change(d);
        ed.render();
      }, 'primary'),
    ));
  }
  drives.forEach((t, i) => {
    if (drives.length > 1) out.push(...fixed(el('p', { class: 'about' }, `${t.name}${i > 0 ? '（使われるのは、つながっている最初の 1 つだけ）' : ''}`)));
    out.push(...driveFields(ed, t.id));
  });
  return out;
}

export function checkTab(ed: Editor): Field[] {
  const list = el('ul', { class: 'advice', testid: 'advice' });
  const refresh = (): void => {
    list.replaceChildren(...designAdvice(ed.state.design).map((a) => el('li', { class: a.level },
      el('b', {}, a.level === 'warn' ? '注意' : '情報'), el('span', {}, a.text),
      a.partId ? button('見る', `advice-${a.partId}`, () => { ed.state.tab = 'parts'; ed.select(a.partId!); }) : null)));
  };
  refresh();
  const removable = ed.state.saved;
  return [
    textField('field-name', '機体の名前', () => ed.state.design.name, (name) => ed.change({ ...ed.state.design, name }, 'name')),
    ...fixed(heading('つり合いと強さ', '飛行と同じ計算で調べています')),
    { element: list, refresh },
    ...fixed(
      el('div', { class: 'part-actions' }, button('視界の確認', 'to-view-check', () => ed.viewCheck())),
      heading('この機体'),
      el('div', { class: 'part-actions' },
        button('写しを作る', 'duplicate-design', () => ed.duplicate()),
        removable && button('この機体を削除', 'delete-design', () => askDialog(ed.element, `「${ed.state.design.name}」を削除しますか？`, ['元に戻せません。自己記録は残ります。'],
          [{ text: 'やめる', testid: 'cancel-delete' }, { text: '削除する', testid: 'confirm-delete', kind: 'danger', run: () => ed.remove() }]), 'danger')),
    ),
  ];
}
