import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        test: { name: 'unit', include: ['test/unit/**/*.test.ts'], environment: 'node' },
      },
      {
        test: {
          name: 'db',
          include: ['test/db/**/*.test.ts'],
          environment: 'node',
          globalSetup: ['test/db/global-setup.ts'],
          testTimeout: 15_000,
          hookTimeout: 30_000,
          // By itself it gives up after a second. What works does not take any longer, and a busy computer
          // is not a bug.
          expect: { poll: { timeout: 10_000, interval: 25 } },
          maxWorkers: 2,
        },
      },
    ],
  },
})
