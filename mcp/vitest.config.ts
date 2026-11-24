import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/ayuda/plantilla-global.ts'],
    // Cada proceso carga un Postgres embebido (cientos de MB): pocos a la vez van más rápido que muchos.
    maxWorkers: 6,
    testTimeout: 60000,
    hookTimeout: 60000,
  },
});
