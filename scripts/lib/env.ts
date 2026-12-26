import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/** Loads .env.local if it exists. Variables already set in the shell win. */
export function loadLocalEnv() {
  const file = join(repoRoot, '.env.local')
  if (existsSync(file)) process.loadEnvFile(file)
}

/** The main checkout, even from a worktree: all of them share one Postgres and one Mailpit. */
export function mainCheckout() {
  const gitDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim()
  return dirname(gitDir)
}

export function port(name: string, fallback: number) {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`${name} no es un puerto válido: ${process.env[name]}`)
  }
  return value
}

export function infraPorts() {
  return {
    postgres: port('PARLIX_PG_PORT', 5433),
    smtp: port('PARLIX_SMTP_PORT', 1025),
    mailpit: port('PARLIX_MAILPIT_PORT', 8025),
  }
}
