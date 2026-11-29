import { defineConfig } from 'vitest/config';
import { resolveKondifyNode } from '../../vitest.shared';

export default defineConfig({
  ...resolveKondifyNode,
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    env: { TZ: 'UTC' },
    // TZ=UTC de propósito: as regras de data precisam usar America/Sao_Paulo explicitamente.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/index.ts'],
      reporter: ['text', 'html', 'json-summary'],
      thresholds: {
        lines: 100,
        statements: 100,
        functions: 100,
      },
    },
  },
});
