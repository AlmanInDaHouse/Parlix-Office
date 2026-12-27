import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { DOCUMENT_PART_MAX } from '@office/contracts'
import type { DocumentFormat } from '@office/contracts/api'
import { MB } from '../../http/body.ts'
import { ApiFailure } from '../../http/failure.ts'
import type { SplitText } from './passages.ts'

/** What the thread is given. Loading the contracts would take it longer than most files. */
export interface ToRead {
  content: Uint8Array
  format: DocumentFormat
  /** `DOCUMENT_PART_MAX`. */
  partMax: number
}
/** What it answers: the text of the file ready to be kept, or what is wrong with the file. */
export type Reading = { read: SplitText } | { refused: string }

export interface Limits {
  program: URL
  deadlineMs: number
  /** What the program keeps. */
  heapMb: number
  /** What the whole process grows: a PDF unfolds outside of the heap, and no option limits that. */
  growthMb: number
}
const LIMITS: Limits = {
  program: new URL('./reader.ts', import.meta.url),
  deadlineMs: 30_000,
  heapMb: 256,
  growthMb: 300,
}
const WATCH_MS = 20

const last = { pdf: Promise.resolve<unknown>(null), text: Promise.resolve<unknown>(null) }

/**
 * What a file says. It can be made on purpose to never end or to use up the memory, and even an honest
 * one takes seconds when it is long, so it is read in another thread, with a deadline and limits. That
 * thread does not get our keys. One at a time, but nobody waits with a text for somebody else's PDF.
 */
export function readApart(
  content: Uint8Array,
  format: DocumentFormat,
  limits: Partial<Limits> = {},
): Promise<SplitText> {
  const queue = format === 'application/pdf' ? 'pdf' : 'text'
  const file = { content: new Uint8Array(content), format, partMax: DOCUMENT_PART_MAX }
  const reading = last[queue].then(() => readInThread(file, { ...LIMITS, ...limits }))
  last[queue] = reading.catch(() => null)
  return reading
}

async function readInThread(
  file: ToRead,
  { program, deadlineMs, heapMb, growthMb }: Limits,
): Promise<SplitText> {
  const cut = new AbortController()
  let isTooMuch = false
  const drop = () => {
    isTooMuch = true
    cut.abort()
  }
  const before = process.memoryUsage.rss()
  const worker = new Worker(program, {
    workerData: file,
    resourceLimits: { maxOldGenerationSizeMb: heapMb },
    env: {},
  })
  // Once it is cut nobody waits for it, and an error that nobody listens to stops the whole server.
  worker.on('error', () => {})
  // It can also go without a word. That is not the fault of the file, and the next one is waiting.
  worker.on('exit', () => cut.abort())
  const deadline = setTimeout(drop, deadlineMs)
  const watch = setInterval(() => {
    if (process.memoryUsage.rss() - before > growthMb * MB) drop()
  }, WATCH_MS)
  try {
    const [reading] = (await once(worker, 'message', { signal: cut.signal })) as [Reading]
    if ('refused' in reading) throw refuse(reading.refused)
    return reading.read
  } catch (error) {
    const isFull = (error as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY'
    if (!isFull && !isTooMuch) throw error
    throw refuse(
      'Este documento tiene demasiado contenido para leerlo de una vez. Divídelo y súbelo por partes.',
    )
  } finally {
    clearTimeout(deadline)
    clearInterval(watch)
    await worker.terminate()
  }
}

/** What is wrong with a file is said next to the file. */
const refuse = (message: string) =>
  new ApiFailure('invalid', message, [{ path: ['contentBase64'], message }])
