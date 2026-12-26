/**
 * pnpm worktree:env — gives a worktree its own ports and its own database, derived from its folder
 * name, so that several agents can run the app and the tests at once. Postgres and Mailpit are shared.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { mainCheckout, repoRoot } from './lib/env.ts'

if (repoRoot === mainCheckout().replaceAll('/', repoRoot.includes('\\') ? '\\' : '/')) {
  console.info('Esta es la copia principal: usa los valores por defecto.')
  process.exit(0)
}
const slug = basename(repoRoot)
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '_')
  .slice(0, 30)
// 20 ports apart: each copy needs one for the API, one for the web and room for the tests (+10).
const slot = (createHash('sha256').update(slug).digest().readUInt16BE(0) % 100) + 1
const own: Record<string, string> = {
  PARLIX_DB_NAME: `parlix_office_${slug}`,
  PARLIX_API_PORT: String(20_000 + slot * 20),
  PARLIX_WEB_PORT: String(23_000 + slot * 20),
}
const file = join(repoRoot, '.env.local')
const kept = existsSync(file)
  ? readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line && !Object.keys(own).some((key) => line.startsWith(`${key}=`)))
  : []
writeFileSync(
  file,
  `${[...kept, ...Object.entries(own).map((entry) => entry.join('='))].join('\n')}\n`,
)
for (const [key, value] of Object.entries(own)) console.info(`${key}=${value}`)
