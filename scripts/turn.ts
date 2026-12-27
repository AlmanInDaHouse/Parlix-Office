/**
 * node scripts/turn.ts [--corta] <command> [args…] — runs a heavy command when it is its turn.
 *
 * Several worktrees share one small computer. Builds, test suites and browsers of all of them queue
 * here, in order of arrival, instead of running at once and leaving the machine without memory.
 * What takes two or three minutes is asked for with `--corta`, and does not wait behind the long ones.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { mainCheckout, repoRoot } from './lib/env.ts'

const isShort = process.argv[2] === '--corta'
const [command, ...args] = process.argv.slice(isShort ? 3 : 2)
if (!command) {
  console.error('Uso: node scripts/turn.ts [--corta] <orden> [argumentos…]')
  process.exit(2)
}

const home = join(mainCheckout(), '.infra')
const lock = join(home, 'turn.lock')
const owner = join(lock, 'owner.json')
const queue = join(home, 'turn.queue')
mkdirSync(queue, { recursive: true })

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

/**
 * A short one counts as if it had come this much earlier. So it goes before the long ones, but never
 * before one that has already waited this long: nobody can be kept waiting for ever.
 */
const HEAD_START_MS = 60 * 60_000

const askedAt = Date.now()
const ticket = `${askedAt - (isShort ? HEAD_START_MS : 0)}-${process.pid}`
const leaveQueue = () => rmSync(join(queue, ticket), { force: true })

/**
 * Whoever came first goes first: without this, the one that has just finished gets in again before
 * those who are waiting look. A ticket is signed again in every round; the ones that nobody signs
 * are of someone who was killed, and a process number does not say it, because it is used again.
 */
function isNext() {
  writeFileSync(join(queue, ticket), '')
  for (const name of readdirSync(queue).sort()) {
    if (name === ticket) break
    const signedAt = statSync(join(queue, name), { throwIfNoEntry: false })?.mtimeMs ?? 0
    if (Date.now() - signedAt < 15_000) return false
    rmSync(join(queue, name), { force: true })
  }
  return true
}

let told = false
process.on('exit', leaveQueue)
while (!isNext() || !take()) {
  if (!told) console.info('Hay otra orden pesada en marcha en este equipo. Espero turno…')
  told = true
  await wait(300 + Math.random() * 300)
}
leaveQueue()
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
process.on('exit', () => rmSync(lock, { recursive: true, force: true }))
child.on('error', (error) => {
  console.error(error.message)
  process.exit(1)
})
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
