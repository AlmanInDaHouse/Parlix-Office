import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

if (existsSync('.env.local')) process.loadEnvFile('.env.local')

// Its own ports and its own database, next to the ones for development: tests never touch your data.
// The workers load this file again with the environment already changed, hence the mark.
if (!process.env.PARLIX_E2E) {
  Object.assign(process.env, {
    PARLIX_E2E: '1',
    PARLIX_DB_NAME: `${process.env.PARLIX_DB_NAME ?? 'parlix_office'}_e2e`,
    PARLIX_API_PORT: String(Number(process.env.PARLIX_API_PORT ?? 8787) + 10),
    PARLIX_WEB_PORT: String(Number(process.env.PARLIX_WEB_PORT ?? 5173) + 10),
    OPENROUTER_API_KEY: '',
    PARLIX_DEV_ENTRY: '1',
  })
}
const apiPort = process.env.PARLIX_API_PORT
const webPort = process.env.PARLIX_WEB_PORT

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  fullyParallel: false,
  workers: 1,
  // Generous on purpose: a test that passes does not take any longer, and a busy computer is not a bug.
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  // Every test starts signed in as Marta. The ones about signing in empty their own `storageState`.
  globalSetup: './tests/e2e/helpers/enter.ts',
  use: {
    baseURL: `http://localhost:${webPort}`,
    storageState: 'test-results/marta.json',
    // The Chrome that is already installed. Without a window it still draws with the real GPU.
    channel: 'chrome',
    launchOptions: { args: ['--use-angle=default', '--enable-gpu', '--ignore-gpu-blocklist'] },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node scripts/db.ts reset --si && node src/main.ts',
      cwd: 'apps/server',
      url: `http://127.0.0.1:${apiPort}/api/session`,
      reuseExistingServer: false,
      stdout: 'ignore',
    },
    {
      command: 'node node_modules/vite/bin/vite.js',
      cwd: 'apps/web',
      url: `http://localhost:${webPort}`,
      reuseExistingServer: false,
      stdout: 'ignore',
    },
  ],
})
