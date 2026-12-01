import { defineConfig } from 'vitest/config';
import { resolveKondifyNode } from '../../vitest.shared';

export default defineConfig({
  ...resolveKondifyNode,
  test: {
    environment: 'node',
    // Num Postgres novo, arquivos em paralelo disputariam o CREATE ROLE da migração 0001.
    fileParallelism: false,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
