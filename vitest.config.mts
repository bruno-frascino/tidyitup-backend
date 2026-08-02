import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json-summary'],
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/lib/env.ts', 'src/lib/prisma.ts'],
      thresholds: {
        lines: 80,
        functions: 70,
        branches: 60,
        statements: 80,
      },
    },
  },
});
