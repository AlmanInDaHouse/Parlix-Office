import { extractTextItems, getDocumentProxy } from 'unpdf'
import { lengthOf, type PdfLine, toLines, toMarkdown } from './pdf-layout.ts'

export type PdfReading = { text: string } | { failure: 'scan' | 'locked' | 'broken' | 'too_long' }

/**
 * What a PDF says, up to a number of letters: packed as they are, a small file can bring them without
 * end. It is a program of others opening a file of others, so only `reader.ts` calls it, apart.
 */
export async function readPdf(content: Uint8Array, max: number): Promise<PdfReading> {
  const pages: PdfLine[][] = []
  let length = 0
  try {
    // It keeps for itself what it is given.
    const pdf = await getDocumentProxy(new Uint8Array(content), { verbosity: 0 })
    for (let page = 1; page <= pdf.numPages; page++) {
      const { items } = await extractTextItems(pdf, { pages: [page] })
      const lines = toLines(items[0] ?? [])
      length += lengthOf(lines)
      if (length > max) return { failure: 'too_long' }
      pages.push(lines)
    }
  } catch (error) {
    return { failure: (error as Error).name === 'PasswordException' ? 'locked' : 'broken' }
  }
  const text = toMarkdown(pages)
  return text === null ? { failure: 'scan' } : { text }
}
