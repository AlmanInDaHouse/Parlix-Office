/** pnpm scan:check — format, lint and tests of the Python service, without the heavy models. */
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { repoRoot } from './lib/env.ts'

const cwd = join(repoRoot, 'services/scan')
const steps = [
  ['sync', '--locked', '--quiet'],
  ['run', '--no-sync', 'ruff', 'format', '--check', '.'],
  ['run', '--no-sync', 'ruff', 'check', '.'],
  ['run', '--no-sync', 'pytest'],
]
for (const args of steps) {
  const { status, error } = spawnSync('uv', args, { cwd, stdio: 'inherit' })
  if (error) {
    console.error('Falta uv, que instala Python y sus librerías: https://docs.astral.sh/uv/')
    process.exit(1)
  }
  if (status !== 0) process.exit(status ?? 1)
}
