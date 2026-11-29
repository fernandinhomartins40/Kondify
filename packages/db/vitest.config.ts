import { defineConfig } from 'vitest/config';
import { resolveKondifyNode } from '../../vitest.shared';

export default defineConfig({
  ...resolveKondifyNode,
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
