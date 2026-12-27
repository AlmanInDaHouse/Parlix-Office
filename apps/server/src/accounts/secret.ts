import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { SafeError } from '../report.ts'

const MIN_LENGTH = 32

/**
 * What signs the session cookies and the links of the mails: whoever knows it can be anybody. There is
 * no default value to forget in there. Without one configured, each computer makes its own once.
 */
export function readAuthSecret(configured: string | null, file: string): string {
  if (configured) return configured
  mkdirSync(dirname(file), { recursive: true })
  try {
    writeFileSync(file, randomBytes(MIN_LENGTH).toString('base64url'), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const secret = readFileSync(file, 'utf8').trim()
  if (secret.length < MIN_LENGTH) {
    throw new SafeError(
      `La clave de las sesiones está incompleta. Borra ${file} y vuelve a arrancar.`,
    )
  }
  return secret
}
