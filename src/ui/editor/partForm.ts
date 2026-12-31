// 選んだパーツの編集欄
import { AIRFOILS, LIMITS, MATERIALS } from '../../core/design/catalog';
import { buildCraft } from '../../core/design/build';
import {
  attachPoints, canMirror, descendants, isWing, mirrorPart, partOf, placeAt, removePart, removedWith, updatePart,
} from '../../core/design/edit';
import { INSTRUMENT_NAMES, PART_NAMES } from '../../core/design/names';
import type { AirfoilId, Attach, InstrumentKind, MaterialId, Part, Segment, Side, Vec3 } from '../../core/design/types';
import { askDialog } from '../dialog';
import { button, el } from '../dom';
import { type Field, heading, numberField, selectField, textField } from './fields';
import type { Editor } from './screen';

const ABOUT: Record<Part['type'], string> = {
  wing: '体を支える力（揚力）を生む、いちばん大切な翼。広いほど遅い速さで飛べるが、重くなる。',
  hTail: '後ろに付ける横向きの小さな翼。機首の上下を安定させる。',
  vTail: '後ろに付ける縦向きの小さな翼。機首の左右を安定させる。',
  control: '翼の後ろ側が動く部分。上下や左右の操作で動かす。ワイヤーは「つなぎ方」で設定する。',
  frame: '機体の骨組み。尾翼やプロペラを離れた場所に支える。太いほど丈夫で重い。',
  wire: '翼を引っぱって丈夫にする（補強）か、姿勢を知る目印にする細い線。',
  pedal: 'タップで漕ぐペダル。伝達部とプロペラをつなぐと進む力になる。',
  transmission: 'ペダルの回転をプロペラへ伝える。方式とギア比は「つなぎ方」でも変えられる。',
  propeller: '回ると機体を前へ進める。',
  wheel: '発進台に触れる高さに付けると、押し出しと自走で転がりやすくなる。カタパルトでは変わらない。',
  float: '着水で体と一緒に水に触れる高さに付けると、衝撃を和らげる。',
  instrument: '操縦者の視界に入る場所に付けると、飛行中に値を読める。',
};
const AIRFOIL_NOTES: Record<AirfoilId, string> = {
  symmetric: '尾翼向き。上下どちらにも同じ力を出す', cambered: '主翼向き。扱いやすい', highLift: '遅く飛べるが、機首を下げる力が強い',
  reflex: '水平尾翼のない機体向き', flat: 'ただの板。抵抗が大きい',
};
const MATERIAL_NOTES: Record<MaterialId, string> = {
  foam: 'とても軽いが、いちばん弱い', balsa: '軽いが弱い', carbon: '軽さのわりに丈夫', wood: '丈夫だが重い', aluminum: 'いちばん丈夫で、いちばん重い',
};
const SEGMENT_NAMES: Record<Segment, string> = { head: '頭', torso: '胴', armL: '左腕', armR: '右腕', legL: '左脚', legR: '右脚' };
const POSITION = [
  { axis: 'z', key: 'z', label: '前後', help: '前がマイナス、後ろがプラス' },
  { axis: 'y', key: 'y', label: '高さ', help: '上がプラス' },
  { axis: 'x', key: 'x', label: '左右', help: '右がプラス' },
] as const;

export const sideName = (s: Side): string => (s === 'both' ? '両側' : s === 'left' ? '左だけ' : '右だけ');

export function partForm(ed: Editor, id: string): Field[] {
  const part = (): Part => partOf(ed.state.design, id)!;
  const p = part();
  const fields: Field[] = [];
  const add = (...f: (Field | HTMLElement)[]): void => {
    for (const x of f) fields.push('refresh' in x ? x : { element: x, refresh: () => {} });
  };
  const value = (key: string): never => (part() as unknown as Record<string, never>)[key]!;
  const set = (patch: Record<string, unknown>, key = ''): void => ed.change(updatePart(ed.state.design, id, patch as Partial<Part>), key ? `${id}.${key}` : '');
  const num = (key: string, label: string, range: readonly [number, number], step: number, digits: number, unit = '', help?: string, scale?: number): Field =>
    numberField({ testid: `field-${key}`, label, help, unit, range, step, digits, scale, get: () => value(key), set: (v) => set({ [key]: v }, key) });
  const choose = (key: string, label: string, options: readonly { value: string; text: string; note?: string }[], help?: string, rebuild = false): Field =>
    selectField({ testid: `field-${key}`, label, help, options, get: () => value(key) ?? '', set: (v) => { set({ [key]: v }); if (rebuild) ed.render(); } });
  const vector = (key: 'position' | 'end' | 'rotationDeg', axis: keyof Vec3, testid: string, label: string, help: string, unit: string, range: readonly [number, number], step: number): Field =>
    numberField({
      testid: `field-${testid}`, label, help, unit, range, step, digits: 3, get: () => (value(key) as Vec3)[axis],
      set: (v) => set({ [key]: { ...(value(key) as Vec3), [axis]: v } }, testid),
    });
  const material = (): Field => choose('material', '材質',
    (Object.keys(MATERIALS) as MaterialId[]).map((m) => ({ value: m, text: MATERIALS[m].name, note: MATERIAL_NOTES[m] })));
  const sides = (): Field => choose('side', '付ける側', (['both', 'right', 'left'] as const).map((s) => ({ value: s, text: sideName(s) })));

  const mass = el('small', {});
  add({
    element: el('div', { class: 'part-head' },
      button('‹ 一覧', 'part-list', () => ed.select(null)), el('span', {}, el('strong', {}, PART_NAMES[p.type]), mass)),
    refresh: () => {
      const kg = buildCraft(ed.state.design).masses.reduce((s, m) => s + (m.partId === id ? m.mass : 0), 0);
      mass.textContent = kg < 0.1 ? `${(kg * 1000).toFixed(0)} g` : `${kg.toFixed(1)} kg`;
    },
  });
  add(el('p', { class: 'about' }, ABOUT[p.type]));

  const incidence = (help: string): Field => vector('rotationDeg', 'x', 'rx', '前後の傾き', help, '度', LIMITS.rotationDeg, 0.5);
  const details: Field[] = [];
  switch (p.type) {
    case 'wing': case 'hTail': case 'vTail':
      add(
        num('span', p.type === 'vTail' ? '高さ' : '幅', LIMITS.span, 0.5, 2, 'm', p.type === 'vTail' ? undefined : '左の端から右の端まで。長いほど遠くまで滑る'),
        num('chord', '前後の長さ', LIMITS.chord, 0.05, 3, 'm', '翼弦（よくげん）。付け根での長さ'),
      );
      if (p.type !== 'vTail') add(incidence(p.type === 'wing' ? '取付角。大きいほど、同じ姿勢で強く持ち上げる' : '取付角。大きいほど、機首が下がる'));
      add(material(), choose('airfoil', '翼の断面', (Object.keys(AIRFOILS) as AirfoilId[]).map((a) => ({ value: a, text: AIRFOILS[a].name, note: AIRFOIL_NOTES[a] })), '翼型（よくがた）'));
      if (p.type !== 'vTail') {
        add(num('dihedralDeg', '端の持ち上げ', LIMITS.dihedralDeg, 1, 1, '度', '上反角（じょうはんかく）。大きいほど、左右の傾きが戻りやすい'));
        details.push(sides());
      }
      details.push(
        num('taper', '先細り', LIMITS.taper, 0.1, 2, '', '1 は同じ太さ。小さいほど、端が細くなる'),
        num('spar', '骨の太さ', LIMITS.spar, 0.1, 2, '倍', '桁（けた）。太いほど丈夫で重い'),
      );
      break;
    case 'control': {
      const wings = ed.state.design.parts.filter(isWing);
      add(
        choose('hostId', '付ける翼', wings.map((w) => ({ value: w.id, text: w.name }))),
        num('chordRatio', '動く部分の割合', LIMITS.chordRatio, 0.05, 2, '', '翼の前後の長さのうち、動く部分。1 は翼全体が動く'),
        num('maxDeg', '最大の角度', LIMITS.maxDeg, 1, 1, '度', '大きいほど強く効くが、大きすぎると失速する'),
        sides(),
        numberField({ testid: 'field-from', label: '始まり', help: '翼の付け根が 0、端が 1', range: LIMITS.fraction, step: 0.05, digits: 2, get: () => value('from'), set: (v) => set({ from: Math.min(v, (value('to') as number) - 0.05) }, 'from') }),
        numberField({ testid: 'field-to', label: '終わり', range: LIMITS.fraction, step: 0.05, digits: 2, get: () => value('to'), set: (v) => set({ to: Math.max(v, (value('from') as number) + 0.05) }, 'to') }),
        button('つなぎ方を見る', 'to-wiring', () => ed.openTab('wiring')),
      );
      break;
    }
    case 'frame':
      add(num('diameter', '太さ', LIMITS.frameDiameter, 5, 1, 'mm', '太いほど丈夫で重く、空気抵抗も増える', 1000), material());
      break;
    case 'wire': {
      const wings = ed.state.design.parts.filter(isWing);
      const controls = ed.state.design.parts.filter((x) => x.type === 'control');
      add(selectField({
        testid: 'field-use', label: '使い道',
        options: [
          ...(wings.length > 0 ? [{ value: 'brace', text: '補強', note: '翼を丈夫にし、しなりを減らす' }] : []),
          ...(controls.length > 0 ? [{ value: 'control', text: '操縦', note: '舵を動かす。係数は「つなぎ方」で変える' }] : []),
          { value: 'sight', text: '目印', note: '姿勢を知るための線。力は受けない' },
        ],
        get: () => value('use'),
        set: (use) => {
          const now = value('targetId') as string;
          const list = use === 'brace' ? wings : use === 'control' ? controls : [];
          set({ use, targetId: list.some((x) => x.id === now) ? now : list[0]?.id ?? '' });
          ed.render();
        },
      }));
      if (p.use !== 'sight') add(choose('targetId', 'つなぐ相手', (p.use === 'brace' ? wings : controls).map((x) => ({ value: x.id, text: x.name }))));
      add(num('diameter', '太さ', LIMITS.wireDiameter, 0.1, 2, 'mm', '太いほど切れにくいが、空気抵抗が増える', 1000));
      break;
    }
    case 'pedal': break;
    case 'transmission':
      add(...driveFields(ed, id));
      break;
    case 'propeller':
      add(num('diameter', '直径', LIMITS.propDiameter, 0.1, 2, 'm', '大きいほど少ない力で進むが、回すのが重くなる'));
      details.push(
        num('powerCoef', '羽根の重さ', LIMITS.powerCoef, 0.01, 3, '', '大きいほど、回すのに力がいる'),
        num('efficiency', '羽根の効率', LIMITS.efficiency, 0.01, 2, '', '力のうち、進む力になる割合'),
      );
      break;
    case 'wheel': add(num('radius', '半径', LIMITS.wheelRadius, 0.01, 3, 'm')); break;
    case 'float':
      add(num('length', '長さ', LIMITS.floatLength, 0.1, 2, 'm'), num('diameter', '太さ', LIMITS.floatDiameter, 0.05, 2, 'm', '大きいほど衝撃を和らげるが、重く、空気抵抗も増える'));
      break;
    case 'instrument':
      add(choose('kind', '種類', (Object.keys(INSTRUMENT_NAMES) as InstrumentKind[]).map((k) => ({
        value: k, text: INSTRUMENT_NAMES[k],
        note: { altimeter: '水面からの高さ', attitude: '機首の上下と、左右の傾き', yawString: '風になびく糸。横滑りの向きが分かる', airspeed: '空気に対する速さ' }[k],
      })), undefined, true));
      break;
  }

  if (p.type !== 'control') add(...placement(ed, id));
  if (p.type === 'frame' || p.type === 'wire') {
    add(heading('始点', '操縦者の腰からの距離'), ...POSITION.map((a) => vector('position', a.axis, a.key, a.label, a.help, 'm', LIMITS.position, 0.1)));
    add(heading('終点'), ...POSITION.map((a) => vector('end', a.axis, `end-${a.key}`, a.label, a.help, 'm', LIMITS.position, 0.1)));
  } else if (p.type !== 'control') {
    add(heading('位置', '操縦者の腰からの距離'), ...POSITION.map((a) => vector('position', a.axis, a.key, a.label, a.help, 'm', LIMITS.position, 0.05)));
  }
  if (isWing(p) || p.type === 'propeller' || p.type === 'float' || p.type === 'instrument') {
    if (p.type !== 'wing' && p.type !== 'hTail') details.push(incidence('前が上がる向きがプラス'));
    details.push(
      vector('rotationDeg', 'y', 'ry', '左右の向き', '前が左を向くのがプラス', '度', LIMITS.rotationDeg, 1),
      vector('rotationDeg', 'z', 'rz', '左右の傾き', '右が上がる向きがプラス', '度', LIMITS.rotationDeg, 1),
    );
  }
  if (details.length > 0) {
    const box = el('details', {}, el('summary', { testid: 'more-fields' }, 'くわしい設定'), ...details.map((f) => f.element));
    box.open = ed.detailsOpen;
    add({
      element: box,
      refresh: () => details.forEach((f) => f.refresh()),
    });
  }
  add(heading('名前'), textField('field-partName', 'パーツの名前', () => part().name, (name) => set({ name }, 'name')));
  const mirror = (): void => {
    const r = mirrorPart(ed.state.design, id);
    if (!r) { ed.say('パーツの数の上限のため、複製できません。'); return; }
    ed.change(r.design);
    ed.select(r.id);
    ed.say(`${partOf(ed.state.design, r.id)!.name}を加えました。`);
  };
  add(el('div', { class: 'part-actions' },
    canMirror(p) && button('反対側にも付ける', 'mirror-part', mirror),
    button('このパーツを削除', 'delete-part', () => confirmDelete(ed, id), 'danger')));
  return fields;
}

const confirmDelete = (ed: Editor, id: string): void => {
  const { design } = ed.state;
  const also = removedWith(design, id);
  const run = (): void => {
    const { name } = partOf(design, id)!;
    ed.change(removePart(ed.state.design, id));
    ed.select(null);
    ed.say(`${name}を削除しました。`);
  };
  askDialog(ed.element, `${partOf(design, id)!.name}を削除しますか？`,
    also.length > 0 ? [`一緒に消えるパーツ: ${also.map((x) => x.name).join('、')}`] : [],
    [{ text: 'やめる', testid: 'cancel-delete' }, { text: '削除する', testid: 'confirm-delete', kind: 'danger', run }]);
};

/** どこに付けるか。取付点を選ぶ方式と、自由に置く方式 */
const placement = (ed: Editor, id: string): (Field | HTMLElement)[] => {
  const part = (): Part => partOf(ed.state.design, id)!;
  const points = attachPoints(ed.state.design, id);
  const same = (a: Attach, b: Attach): boolean => JSON.stringify(a) === JSON.stringify(b);
  const current = (): string => points.find((q) => same(q.attach, part().attach)
    && Math.hypot(q.position.x - part().position.x, q.position.y - part().position.y, q.position.z - part().position.z) < 1e-3)?.id ?? '';
  const free = ed.freePlacement;
  const mode = selectField({
    testid: 'attach-mode', label: '付け方', get: () => (free ? 'free' : 'point'),
    options: [{ value: 'point', text: '取付点から選ぶ' }, { value: 'free', text: '自由に置く' }],
    set: (v) => { ed.freePlacement = v === 'free'; ed.render(); },
  });
  if (!free) {
    return [heading('付ける場所'), mode, selectField({
      testid: 'attach-point', label: '取付点', help: '選ぶと、その場所へ移る。下の「位置」で細かく動かせる',
      options: [{ value: '', text: '（取付点から動かした位置）' }, ...points.map((q) => ({ value: q.id, text: q.name }))],
      get: current,
      set: (v) => {
        const point = points.find((q) => q.id === v);
        if (!point) return;
        ed.change(placeAt(ed.state.design, id, point));
        ed.render();
      },
    })];
  }
  const skip = new Set([id, ...descendants(ed.state.design, id)]);
  const key = (a: Attach): string => (a.kind === 'harness' ? 'harness' : a.kind === 'segment' ? `body:${a.segment}` : `part:${a.partId}`);
  return [heading('付ける場所'), mode, selectField({
    testid: 'attach-to', label: '固定する相手', help: '相手が動いたり壊れたりすると、一緒に動き、外れる',
    options: [
      { value: 'harness', text: '機体の中心' },
      ...(Object.keys(SEGMENT_NAMES) as Segment[]).map((s) => ({ value: `body:${s}`, text: `操縦者の${SEGMENT_NAMES[s]}` })),
      ...ed.state.design.parts.filter((x) => !skip.has(x.id) && (x.type === 'frame' || isWing(x))).map((x) => ({ value: `part:${x.id}`, text: x.name })),
    ],
    get: () => key(part().attach),
    set: (v) => {
      const [kind, target] = [v.slice(0, v.indexOf(':')), v.slice(v.indexOf(':') + 1)];
      const attach: Attach = kind === 'body' ? { kind: 'segment', segment: target as Segment } : kind === 'part' ? { kind: 'part', partId: target } : { kind: 'harness' };
      ed.change(updatePart(ed.state.design, id, { attach }));
    },
  })];
};

const METHOD_NOTES = {
  chain: '効率が高い。漕ぐリズムが大きく乱れると外れる', belt: 'いちばん軽い。重いペダルを強く踏むと切れる', shaft: 'リズムが乱れても外れない。重く、長いとねじれて折れる',
};
export const driveFields = (ed: Editor, id: string): Field[] => {
  const t = (): Extract<Part, { type: 'transmission' }> => partOf(ed.state.design, id) as Extract<Part, { type: 'transmission' }>;
  const set = (patch: Record<string, unknown>, key = ''): void => ed.change(updatePart(ed.state.design, id, patch as Partial<Part>), key ? `${id}.${key}` : '');
  const others = (type: 'pedal' | 'propeller'): { value: string; text: string }[] =>
    [{ value: '', text: 'つながない' }, ...ed.state.design.parts.filter((p) => p.type === type).map((p) => ({ value: p.id, text: p.name }))];
  return [
    selectField({
      testid: 'field-method', label: '伝え方', get: () => t().method, set: (method) => set({ method }),
      options: [{ value: 'chain', text: 'チェーン', note: METHOD_NOTES.chain }, { value: 'belt', text: 'ベルト', note: METHOD_NOTES.belt }, { value: 'shaft', text: 'シャフトとギア', note: METHOD_NOTES.shaft }],
    }),
    selectField({ testid: 'field-pedalId', label: 'ペダル', options: others('pedal'), get: () => t().pedalId ?? '', set: (v) => set({ pedalId: v || null }) }),
    selectField({ testid: 'field-propId', label: 'プロペラ', options: others('propeller'), get: () => t().propId ?? '', set: (v) => set({ propId: v || null }) }),
    numberField({
      testid: 'field-gearRatio', label: 'ギア比', help: 'ペダル 1 回転でプロペラが回る数。大きいほど強く進むが、ペダルが重く、疲れやすい',
      unit: '倍', range: LIMITS.gearRatio, step: 0.1, digits: 2, get: () => t().gearRatio, set: (v) => set({ gearRatio: v }, 'gear'),
    }),
  ];
};
