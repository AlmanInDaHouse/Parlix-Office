/** pnpm dev — infrastructure, example company, API and web, all in one terminal. Ctrl+C stops it. */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { loadLocalEnv, port, repoRoot } from './lib/env.ts'

loadLocalEnv()
const run = (...args: string[]) =>
  execFileSync(process.execPath, args, { cwd: repoRoot, stdio: 'inherit' })
run('scripts/infra.ts', 'up')
run('apps/server/scripts/db.ts', 'seed')

const children: ChildProcess[] = []
function start(name: string, cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, args, {
    cwd: join(repoRoot, cwd),
    env: { ...process.env, ...env },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  child.on('exit', (code) => {
    if (stopping) return
    console.error(`${name} se ha parado (código ${code}).`)
    stop(code ?? 1)
  })
  children.push(child)
}

let stopping = false
function stop(code: number) {
  stopping = true
  for (const child of children) child.kill()
  process.exit(code)
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

// While there is no page to sign in, the server lends a way in. Only here, so that it is never left on.
const server = ['--watch', '--watch-preserve-output', 'src/main.ts']
start('El servidor', 'apps/server', server, { PARLIX_DEV_ENTRY: '1' })
start('La web', 'apps/web', ['node_modules/vite/bin/vite.js'])
const office = `http://localhost:${port('PARLIX_WEB_PORT', 5173)}`
console.info(`\nOficina en ${office}\nPara entrar como Marta: ${office}/api/dev/entrar\n`)
