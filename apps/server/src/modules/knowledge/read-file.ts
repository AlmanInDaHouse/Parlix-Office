import type { DocumentFormat } from '@office/contracts/api'
import { ApiFailure } from '../../http/failure.ts'
import { csvToTable } from './csv.ts'
import { readPdf } from './read-pdf.ts'

/** What is wrong with a file is said next to the file. */
const refuse = (message: string) =>
  new ApiFailure('invalid', message, [{ path: ['contentBase64'], message }])

/**
 * What a file says, as agents will read it. The format it claims is only a claim: what counts is what
 * the file has inside, and when the two do not match it is not taken.
 */
export async function readFile(content: Uint8Array, format: DocumentFormat): Promise<string> {
  const isPdf = Buffer.from(content.subarray(0, 5)).toString('latin1') === '%PDF-'
  if (isPdf && format !== 'application/pdf') {
    throw refuse(
      'Este fichero es un PDF, aunque diga otra cosa. Cámbiale el final a «.pdf» y súbelo otra vez.',
    )
  }
  if (!isPdf && format === 'application/pdf') {
    throw refuse('Este fichero no es un PDF, aunque diga que lo es.')
  }
  const text = isPdf ? tidy(await fromPdf(content)) : tidy(fromBytes(content))
  const read = format === 'text/csv' ? csvToTable(text) : text
  if (read === null) {
    throw refuse('A este CSV le falta cerrar unas comillas, y no se sabe dónde acaba cada dato.')
  }
  if (!/[\p{L}\p{N}]/u.test(read)) throw refuse('El fichero está vacío.')
  return read
}

async function fromPdf(content: Uint8Array): Promise<string> {
  const read = await readPdf(content)
  if ('text' in read) return read.text
  throw refuse(
    {
      scan: 'Este PDF no tiene texto que se pueda leer, o casi nada: seguramente es un documento escaneado. Sube el original, o uno con el texto reconocido.',
      locked: 'Este PDF tiene contraseña. Quítasela y súbelo otra vez.',
      broken: 'Este PDF está dañado y no se puede leer.',
      too_much:
        'Este PDF tiene demasiado contenido para leerlo de una vez. Divídelo y súbelo por partes.',
    }[read.failure],
  )
}

/** Excel in Spanish still saves its CSV in the encoding of Windows, and does not say so. */
function fromBytes(content: Uint8Array): string {
  const mark = Buffer.from(content.subarray(0, 2)).toString('hex')
  const wide = { fffe: 'utf-16le', feff: 'utf-16be' }[mark]
  for (const encoding of wide ? [wide] : ['utf-8', 'windows-1252']) {
    const text = decode(content, encoding)
    // Text has no control characters. A picture or a program has them from the start.
    if (text && !/[^\P{Cc}\t\n\r\f]/u.test(text) && !text.startsWith('{\\rtf')) return text
  }
  if (content.length === 0) return ''
  throw refuse(
    'Este fichero no es texto, Markdown, CSV ni PDF. Si es de Word, guárdalo como PDF; si es de Excel, como CSV.',
  )
}

function decode(content: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(content)
  } catch {
    return null
  }
}

/**
 * The same line breaks and accents everywhere, and nothing that cannot be seen: whoever hid an order
 * between two letters would be talking to the agents behind people's backs.
 */
const tidy = (text: string) =>
  text
    .normalize('NFC')
    .replace(/\r\n?|[\f\u2028\u2029]/g, '\n')
    .replace(/[\p{Cf}\p{DI}]/gu, '')
