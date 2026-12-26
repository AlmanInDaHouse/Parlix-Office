import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { name: 'scene', include: ['test/**/*.test.{ts,tsx}'], environment: 'node' },
})
