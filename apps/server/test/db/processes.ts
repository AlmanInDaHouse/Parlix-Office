import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'

const SERVER = fileURLToPath(new URL('../../', import.meta.url))
const running = new Set<ChildProcess>()

export interface OwnProcess {
  /** Everything it has written so far. */
  said(): string
  /** Tells it to stop, or something else, if it is one that listens, and gives the code that it ends with. */
  stop(told?: string): Promise<number | null>
  /** The code that it ends with, when it does so by itself. */
  ended(): Promise<number | null>
  /** As if the power went off: it gets no chance to finish anything. */
  kill(): Promise<void>
}

/** One of our programs in its own process. It is ready when it says so, with any of these words. */
export async function startProcess(
  script: string,
  env: Record<string, string>,
  ready: string,
): Promise<OwnProcess> {
  const child = spawn(process.execPath, [script], {
    cwd: SERVER,
    env: { ...process.env, ...env },
    stdio: 'pipe',
  })
  running.add(child)
  let said = ''
  await new Promise<void>((resolve, reject) => {
    for (const output of [child.stdout, child.stderr]) {
      output.setEncoding('utf8').on('data', (text: string) => {
        said += text
        if (said.includes(ready)) resolve()
      })
    }
    child.once('exit', (code) => reject(new Error(`${script} se ha parado con ${code}:\n${said}`)))
  })
  async function ended() {
    if (child.exitCode === null) await once(child, 'exit')
    running.delete(child)
    return child.exitCode
  }
  return {
    said: () => said,
    ended,
    stop(told = 'stop') {
      child.stdin.end(told)
      return ended()
    },
    kill: () => kill(child),
  }
}

/** For when the tests are over, however they went: none leaves anything running. */
export const stopProcesses = () => Promise.all([...running].map(kill))

async function kill(child: ChildProcess) {
  running.delete(child)
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill('SIGKILL')
  await once(child, 'exit')
}

export async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  server.close()
  await once(server, 'close')
  if (!address || typeof address === 'string') throw new Error('No hay ningún puerto libre')
  return address.port
}
