import { parentPort, workerData } from 'node:worker_threads'
import { extractTextItems, getDocumentProxy } from 'unpdf'
import { type PdfLine, toLines, toMarkdown } from './pdf-layout.ts'
import type { PdfReading } from './read-pdf.ts'

/** Far more than any document has. The text of a PDF is packed, and a small one can unfold forever. */
const LINES_MAX = 200_000

async function read(content: Uint8Array): Promise<PdfReading> {
  const pages: PdfLine[][] = []
  let lines = 0
  try {
    const pdf = await getDocumentProxy(content, { verbosity: 0 })
    for (let page = 1; page <= pdf.numPages; page++) {
      const { items } = await extractTextItems(pdf, { pages: [page] })
      const found = toLines(items[0] ?? [])
      lines += found.length
      if (lines > LINES_MAX) return { failure: 'too_much' }
      pages.push(found)
    }
  } catch (error) {
    return { failure: (error as Error).name === 'PasswordException' ? 'locked' : 'broken' }
  }
  const text = toMarkdown(pages)
  return text === null ? { failure: 'scan' } : { text }
}

parentPort?.postMessage(await read(workerData as Uint8Array))
