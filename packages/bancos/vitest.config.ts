import { defineConfig } from 'vitest/config';
import { resolveKondifyNode } from '../../vitest.shared';

export default defineConfig({
  ...resolveKondifyNode,
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    env: { TZ: 'UTC' },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/index.ts'],
      reporter: ['text', 'html', 'json-summary'],
    },
  },
});
