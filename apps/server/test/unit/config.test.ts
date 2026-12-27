import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfig, loadEnvFile } from '../../src/config.ts'

describe('loadConfig', () => {
  it('works with nothing set', () => {
    expect(loadConfig({})).toMatchObject({
      role: 'all',
      apiPort: 8787,
      database: { host: '127.0.0.1', port: 5433, name: 'parlix_office' },
      openRouterKey: null,
    })
  })

  it('takes a blank key as no key, so the simulated model is used and shown', () => {
    expect(loadConfig({ OPENROUTER_API_KEY: '  ' }).openRouterKey).toBeNull()
  })

  it.each([
    { PARLIX_DB_NAME: 'x"; DROP DATABASE postgres; --' },
    // With `_dbos` behind it, Postgres would cut it, and two could end up being the same.
    { PARLIX_DB_NAME: 'x'.repeat(59) },
    { PARLIX_API_PORT: '99999' },
    { PARLIX_ROLE: 'boss' },
    { PARLIX_AUTH_SECRET: 'corta' },
  ])('refuses %o and says which variable it is', (env) => {
    expect(() => loadConfig(env)).toThrow(Object.keys(env)[0])
  })
})

describe('the door for development', () => {
  const PARLIX_DEV_ENTRY = '1'

  it('is closed unless somebody asks for it', () => {
    expect(loadConfig({}).devEntry).toBe(false)
    expect(loadConfig({ PARLIX_DEV_ENTRY }).devEntry).toBe(true)
  })

  it.each([
    { PARLIX_DEV_ENTRY, NODE_ENV: 'production' },
    { PARLIX_DEV_ENTRY, PARLIX_PG_HOST: 'db.empresa.example' },
  ])('does not open away from this computer: %o does not even start', (env) => {
    expect(() => loadConfig(env)).toThrow('PARLIX_DEV_ENTRY')
  })

  it('cannot be left open in .env.local', () => {
    const folder = mkdtempSync(join(tmpdir(), 'parlix-'))
    try {
      const file = join(folder, '.env.local')
      writeFileSync(file, 'PARLIX_API_PORT=9000\nPARLIX_DEV_ENTRY=1\n')
      expect(() => loadEnvFile(file)).toThrow('PARLIX_DEV_ENTRY')
      expect(process.env.PARLIX_DEV_ENTRY ?? '').toBe('')
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
