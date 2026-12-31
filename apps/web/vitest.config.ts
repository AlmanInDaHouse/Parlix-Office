import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'web',
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['test/setup.ts'],
    // More than what `setup.ts` gives a page to show something, so that it fails saying what is missing.
    testTimeout: 30_000,
  },
})
