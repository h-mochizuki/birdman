import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/acceptance/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    // 計算が主なので、論理 CPU の数だけ並べると互いに遅くなり、長い飛行のテストが時間切れになる
    maxWorkers: '50%',
  },
});
