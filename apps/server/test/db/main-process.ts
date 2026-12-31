/**
 * The real server, which stops when it is told to by whoever started it. In Windows a process cannot be sent
 * the signal of Ctrl+C from another one: they can only kill it. Told anything else, it fails with that.
 *
 * It has one flow more than the real ones: how it ends when that one goes wrong is for main.ts to say.
 */
import { registerHooks } from 'node:module'

const MAIN = new URL('../../src/main.ts', import.meta.url).href
const DEAF = "(await import('../test/db/some-flows.ts')).deaf"
registerHooks({
  load(url, context, next) {
    const loaded = next(url, context)
    if (url !== MAIN) return loaded
    const [before, after, ...others] = String(loaded.source).split('flows: [')
    if (!after || others.length > 0) throw new Error('main.ts ya no dice así qué flujos hay')
    return { ...loaded, source: `${before}flows: [${DEAF}, ${after}` }
  },
})
process.stdin.once('data', (told) => {
  if (String(told) === 'stop') process.emit('SIGINT')
  else void Promise.reject(new Error(String(told)))
})
await import(MAIN)
