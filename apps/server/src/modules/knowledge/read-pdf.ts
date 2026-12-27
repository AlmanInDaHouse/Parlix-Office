import { once } from 'node:events'
import { Worker } from 'node:worker_threads'

export type PdfReading = { text: string } | { failure: 'scan' | 'locked' | 'broken' | 'too_much' }

const DEADLINE_MS = 30_000
const MEMORY_MB = 256

let last: Promise<unknown> = Promise.resolve()

/**
 * What a PDF says. A file can be made on purpose to never end or to use up the memory, so it is read
 * in another thread, with a deadline and a limit, and one at a time. That thread does not get our keys.
 */
export function readPdf(content: Uint8Array): Promise<PdfReading> {
  const reading = last.then(() => readApart(content))
  last = reading.catch(() => undefined)
  return reading
}

async function readApart(content: Uint8Array): Promise<PdfReading> {
  const worker = new Worker(new URL('./pdf-worker.ts', import.meta.url), {
    workerData: new Uint8Array(content),
    resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB },
    env: {},
  })
  try {
    const [reading] = await once(worker, 'message', { signal: AbortSignal.timeout(DEADLINE_MS) })
    return reading as PdfReading
  } catch (error) {
    const { name, code } = error as NodeJS.ErrnoException
    if (name === 'AbortError' || code === 'ERR_WORKER_OUT_OF_MEMORY') return { failure: 'too_much' }
    throw error
  } finally {
    await worker.terminate()
  }
}
