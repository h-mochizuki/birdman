import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));

test('core は three と、描画や画面の処理を読み込まない', () => {
  const core = files('src/core');
  expect(core.length).toBeGreaterThan(10);
  for (const f of core) {
    const imports = [...readFileSync(f, 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1]!);
    for (const i of imports) {
      expect(i.startsWith('.'), `${f}: ${i}`).toBe(true);
      expect(i, f).not.toMatch(/(render|ui|app)\//);
    }
  }
});

test('display の指定がある要素も、hidden なら消える（B-12）', () => {
  expect(readFileSync('src/ui/style.css', 'utf8')).toMatch(/^\[hidden\] \{ display: none !important; \}$/m);
});
