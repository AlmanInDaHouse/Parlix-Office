import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readAuthSecret } from '../../src/accounts/index.ts'

let folder: string
let file: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'parlix-'))
  file = join(folder, 'data', 'auth-secret')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

describe('the key that signs the sessions', () => {
  it('is made once in each computer and kept: starting again does not sign anybody out', () => {
    const first = readAuthSecret(null, file)
    expect(first.length).toBeGreaterThanOrEqual(43)
    expect(readFileSync(file, 'utf8')).toBe(first)
    expect(readAuthSecret(null, file)).toBe(first)
  })

  it('is different in each computer', () => {
    expect(readAuthSecret(null, file)).not.toBe(readAuthSecret(null, join(folder, 'otro')))
  })

  it('is the configured one when there is one, and then nothing is written', () => {
    const configured = 'x'.repeat(32)
    expect(readAuthSecret(configured, file)).toBe(configured)
    expect(() => readFileSync(file)).toThrow('ENOENT')
  })

  it('is not accepted when the file was left half written, and says which one it is', () => {
    readAuthSecret(null, file)
    writeFileSync(file, 'corta')
    expect(() => readAuthSecret(null, file)).toThrow(file)
  })
})
