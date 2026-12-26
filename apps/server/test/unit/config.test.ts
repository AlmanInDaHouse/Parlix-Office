import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.ts'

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
    { PARLIX_API_PORT: '99999' },
    { PARLIX_ROLE: 'boss' },
    { PARLIX_AUTH_SECRET: 'corta' },
  ])('refuses %o and says which variable it is', (env) => {
    expect(() => loadConfig(env)).toThrow(Object.keys(env)[0])
  })
})
