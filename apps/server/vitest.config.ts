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
          // One that is cut half way leaves its requests going on, and the next one in its file finds them there.
          testTimeout: 45_000,
          // Postgres takes seconds to drop a database when several are dropped at once.
          hookTimeout: 90_000,
          // By itself it gives up after a second. What works does not take any longer, and a busy computer
          // is not a bug.
          expect: { poll: { timeout: 20_000, interval: 25 } },
          maxWorkers: 2,
        },
      },
    ],
  },
})
