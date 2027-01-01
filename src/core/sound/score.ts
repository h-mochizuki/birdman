// BGM の音符（docs/design.md 22.4）。このゲームのために作った曲。ハ長調、4/4 拍子、16 小節。

/** start と length は 8 分音符の数。1 小節は 8 */
export interface ScoreNote { stem: 'base' | 'lead'; voice: 'chord' | 'bass' | 'melody' | 'arpeggio'; start: number; length: number; midi: number }

/** 和音、低音、旋律（MIDI:長さ。r は休み） */
const BARS: readonly (readonly [chord: readonly [number, number, number, number], bass: number, melody: string])[] = [
  [[60, 64, 67, 71], 48, '76:3 79:1 74:2 72:2'],
  [[57, 60, 64, 67], 45, '76:2 72:2 69:4'],
  [[57, 60, 65, 67], 41, '69:1 72:1 77:3 76:1 72:2'],
  [[59, 62, 67, 69], 43, '74:5 r:3'],
  [[60, 64, 67, 71], 48, '76:3 79:1 83:2 79:2'],
  [[59, 62, 64, 67], 40, '81:1 79:1 76:4 r:2'],
  [[57, 60, 65, 67], 41, '77:2 76:1 72:1 74:2 69:2'],
  [[59, 62, 67, 69], 43, '71:2 74:4 r:2'],
  [[57, 60, 64, 67], 45, '76:2 81:2 79:1 76:3'],
  [[59, 62, 64, 67], 40, '74:2 79:4 r:2'],
  [[57, 60, 65, 67], 41, '77:2 81:1 79:1 77:1 72:3'],
  [[60, 64, 67, 71], 48, '76:5 r:3'],
  [[57, 60, 62, 65], 50, '74:2 77:2 81:3 79:1'],
  [[59, 62, 67, 69], 43, '79:2 74:2 71:2 74:2'],
  [[57, 60, 65, 67], 41, '72:2 69:2 72:1 74:1 77:2'],
  [[59, 62, 67, 69], 43, '74:4 71:2 74:2'],
];
const ARPEGGIO = [0, 1, 2, 3, 2, 1, 2, 1] as const;
export const SCORE_LENGTH = BARS.length * 8;
export const midiHz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

export const scoreNotes = (): ScoreNote[] => BARS.flatMap(([chord, bass, melody], bar) => {
  const start = bar * 8;
  let at = start;
  return [
    ...chord.map((midi): ScoreNote => ({ stem: 'base', voice: 'chord', start, length: 8, midi })),
    ...[0, 4].map((beat): ScoreNote => ({ stem: 'base', voice: 'bass', start: start + beat, length: 4, midi: bass })),
    ...melody.split(' ').flatMap((text): ScoreNote[] => {
      const [midi, length] = text.split(':') as [string, string];
      const from = at;
      at += Number(length);
      return midi === 'r' ? [] : [{ stem: 'lead', voice: 'melody', start: from, length: Number(length), midi: Number(midi) }];
    }),
    ...ARPEGGIO.map((n, i): ScoreNote => ({ stem: 'lead', voice: 'arpeggio', start: start + i, length: 1, midi: chord[n] })),
  ];
});
