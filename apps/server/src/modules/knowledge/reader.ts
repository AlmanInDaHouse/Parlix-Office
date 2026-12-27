import { parentPort, workerData } from 'node:worker_threads'
import { ApiFailure } from '../../http/failure.ts'
import { splitText } from './passages.ts'
import type { Reading, ToRead } from './read-apart.ts'
import { readFile } from './read-file.ts'

/** What the thread of `readApart` does, from beginning to end. */
async function read({ content, format, partMax }: ToRead): Promise<Reading> {
  try {
    return { read: splitText(await readFile(content, format), partMax) }
  } catch (error) {
    if (error instanceof ApiFailure) return { refused: error.message }
    throw error
  }
}

parentPort?.postMessage(await read(workerData as ToRead))
