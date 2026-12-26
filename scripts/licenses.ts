/**
 * pnpm licenses:check — two things: every npm dependency has a licence that allows commercial use,
 * and every file in assets/ is in the manifest with its origin, its licence and the right hash.
 */
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { repoRoot } from './lib/env.ts'

const ALLOWED = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'CC-BY-4.0',
  'ISC',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'OFL-1.1',
  'PostgreSQL',
  'Python-2.0',
  'Unlicense',
  'WTFPL',
  'Zlib',
])
const ASSET_LICENSES = new Set(['CC0-1.0', 'own'])

/** SPDX expressions: `A OR B` lets us choose, `A AND B` binds us to both. */
export function isAllowed(expression: string): boolean {
  const text = expression.replace(/^\((.*)\)$/, '$1').trim()
  if (/ OR /i.test(text)) return text.split(/ OR /i).some(isAllowed)
  if (/ AND /i.test(text)) return text.split(/ AND /i).every(isAllowed)
  return ALLOWED.has(text)
}

function checkDependencies(): string[] {
  // Through a shell because on Windows pnpm is a .cmd file; the command is fixed, nothing is spliced in.
  const output = execSync('pnpm licenses list --json --recursive', {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  const byLicense = JSON.parse(output) as Record<string, { name: string; versions: string[] }[]>
  return Object.entries(byLicense).flatMap(([license, packages]) =>
    isAllowed(license)
      ? []
      : packages.map(
          (p) => `${p.name}@${p.versions.join(', ')}: licencia «${license}» sin revisar`,
        ),
  )
}

interface AssetEntry {
  path: string
  source: string
  author: string
  license: string
  sha256: string
}

function checkAssets(): string[] {
  const folder = join(repoRoot, 'assets')
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as {
    files: AssetEntry[]
  }
  const listed = new Map(manifest.files.map((entry) => [entry.path, entry]))
  const present = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(folder.length + 1)
        .replaceAll('\\', '/'),
    )
    .filter((path) => path !== 'manifest.json' && !path.endsWith('.md'))

  const problems: string[] = []
  for (const path of present) {
    const entry = listed.get(path)
    if (!entry) {
      problems.push(`assets/${path}: no está en manifest.json`)
      continue
    }
    if (!ASSET_LICENSES.has(entry.license)) {
      problems.push(`assets/${path}: licencia «${entry.license}». Solo se admite CC0-1.0 u «own»`)
    }
    if (entry.license !== 'own' && !/^https:\/\//.test(entry.source)) {
      problems.push(`assets/${path}: falta la dirección de donde salió`)
    }
    const sha256 = createHash('sha256')
      .update(readFileSync(join(folder, path)))
      .digest('hex')
    if (entry.sha256 !== sha256) problems.push(`assets/${path}: la huella no coincide (${sha256})`)
  }
  for (const path of listed.keys()) {
    if (!existsSync(join(folder, path)))
      problems.push(`assets/${path}: está en el manifiesto y no existe`)
  }
  return problems
}

if (import.meta.main) {
  const problems = [...checkDependencies(), ...checkAssets()]
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) process.exit(1)
  console.info('Licencias de dependencias y de piezas 3D: todo en orden')
}
