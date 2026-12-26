/**
 * node scripts/turn.ts <command> [args…] — runs a heavy command when it is its turn.
 *
 * Several worktrees share one small computer. Builds, test suites and browsers of all of them queue
 * here instead of running at once and leaving the machine without memory.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { mainCheckout, repoRoot } from './lib/env.ts'

const [command, ...args] = process.argv.slice(2)
if (!command) {
  console.error('Uso: node scripts/turn.ts <orden> [argumentos…]')
  process.exit(2)
}

const home = join(mainCheckout(), '.infra')
const lock = join(home, 'turn.lock')
const owner = join(lock, 'owner.json')
mkdirSync(home, { recursive: true })

function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Creating a folder either works or fails, never half: that makes it a lock on every system. */
function take() {
  try {
    mkdirSync(lock)
    writeFileSync(owner, JSON.stringify({ pid: process.pid, where: repoRoot, command }))
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  try {
    const { pid } = JSON.parse(readFileSync(owner, 'utf8')) as { pid: number }
    if (!isAlive(pid)) rmSync(lock, { recursive: true, force: true })
  } catch {
    // Taken an instant ago and not signed yet, or abandoned before signing.
    const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now())
    if (age > 5000) rmSync(lock, { recursive: true, force: true })
  }
  return false
}

const release = () => rmSync(lock, { recursive: true, force: true })

const askedAt = Date.now()
let told = false
while (!take()) {
  if (!told) console.info('Hay otra orden pesada en marcha en este equipo. Espero turno…')
  told = true
  await wait(300 + Math.random() * 300)
}
if (told) console.info(`Turno conseguido tras ${Math.round((Date.now() - askedAt) / 1000)} s.`)

// On Windows the tools in node_modules/.bin are .cmd files, which only a shell can start. Node wants
// a single string then, so that nobody believes the arguments are escaped for them.
const quoted = (part: string) =>
  /[\s&|<>^"]/.test(part) ? `"${part.replaceAll('"', '""')}"` : part
const child =
  process.platform === 'win32'
    ? spawn([command, ...args].map(quoted).join(' '), { stdio: 'inherit', shell: true })
    : spawn(command, args, { stdio: 'inherit' })
process.on('SIGINT', () => child.kill('SIGINT'))
process.on('SIGTERM', () => child.kill('SIGTERM'))
process.on('exit', release)
child.on('error', (error) => {
  console.error(error.message)
  process.exit(1)
})
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
