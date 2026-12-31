// 画面と注意の文で使う呼び名
import type { BodyLoadPart } from '../physics/loads';
import type { BreakUnit } from './build';
import type { Design, InstrumentKind, Part, Posture } from './types';

export const PART_NAMES: Record<Part['type'], string> = {
  wing: '主翼', hTail: '水平尾翼', vTail: '垂直尾翼', control: '舵（動翼）', frame: 'フレーム', wire: 'ワイヤー', pedal: 'ペダル',
  transmission: '伝達部', propeller: 'プロペラ', wheel: '車輪', float: 'フロート', instrument: '計器',
};
export const INSTRUMENT_NAMES: Record<InstrumentKind, string> = {
  altimeter: '高度計', attitude: '姿勢指示器', yawString: 'ヨーストリング', airspeed: '対気速度計',
};
export const POSTURE_NAMES: Record<Posture, string> = { prone: 'うつ伏せ', sit: '座る', legsDown: '足を下ろす' };
export const BODY_NAMES: Record<BodyLoadPart, string> = {
  neck: '首', spine: '背骨', shoulderL: '左肩', shoulderR: '右肩', hipL: '左の股関節', hipR: '右の股関節',
};
const UNIT_NAMES: Record<BreakUnit, string> = { whole: '', left: 'の左側', right: 'の右側', front: 'の前側', rear: 'の後ろ側' };
export const breakName = (design: Design, b: { partId: string; unit: BreakUnit }): string => {
  const p = design.parts.find((x) => x.id === b.partId);
  // 片側だけの翼は、左右を付けると名前と重なる
  const single = p && 'side' in p && p.side !== 'both';
  return `${p?.name ?? b.partId}${single ? '' : UNIT_NAMES[b.unit]}`;
};
