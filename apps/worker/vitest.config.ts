import { defineConfig } from 'vitest/config';
import { resolveKondifyNode } from '../../vitest.shared';

export default defineConfig({
  ...resolveKondifyNode,
  test: {
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 120_000,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
});
