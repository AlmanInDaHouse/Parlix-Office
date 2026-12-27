import { deflateSync } from 'node:zlib'

export interface PdfText {
  text: string
  x?: number
  y: number
  size?: number
}

/** Accents and the euro sign, in the encoding that Word and most programs use for a western font. */
const winAnsi = (text: string) =>
  Buffer.from(Array.from(text, (char) => (char === '€' ? 0x80 : (char.codePointAt(0) ?? 0))))

/**
 * A PDF written by hand, so that a test knows exactly what is in it and where. With `scanned`, each
 * page is a picture and nothing else; with `locked`, it does not open without its password.
 */
export function writePdf(
  pages: PdfText[][],
  { scanned = false, locked = false }: { scanned?: boolean; locked?: boolean } = {},
): Uint8Array {
  const objects: Buffer[] = []
  const add = (head: string, stream?: Buffer) => {
    const packed = stream && deflateSync(stream)
    const body = packed
      ? Buffer.concat([
          Buffer.from(`<< ${head} /Length ${packed.length} /Filter /FlateDecode >>\nstream\n`),
          packed,
          Buffer.from('\nendstream'),
        ])
      : Buffer.from(`<< ${head} >>`)
    objects.push(body)
    return objects.length
  }

  const kids = pages.map((_page, index) => `${5 + index * 2} 0 R`)
  add('/Type /Catalog /Pages 2 0 R')
  add(`/Type /Pages /Count ${pages.length} /Kids [${kids.join(' ')}]`)
  add('/Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding')
  add(
    '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8',
    Buffer.from([0, 128, 128, 255]),
  )
  for (const page of pages) {
    const words = page.map(
      ({ text, x = 60, y, size = 11 }) =>
        `BT /F1 ${size} Tf ${x} ${y} Td <${winAnsi(text).toString('hex')}> Tj ET`,
    )
    add(
      `/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${objects.length + 2} 0 R ` +
        '/Resources << /Font << /F1 3 0 R >> /XObject << /Im1 4 0 R >> >>',
    )
    add('', Buffer.from(scanned ? 'q 595 0 0 842 0 0 cm /Im1 Do Q' : words.join('\n')))
  }

  const nobodyKnowsIt = 'a5'.repeat(32)
  const lock = locked
    ? `/Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <${nobodyKnowsIt}> /U <${nobodyKnowsIt}> >> ` +
      `/ID [<${nobodyKnowsIt}> <${nobodyKnowsIt}>] `
    : ''
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')]
  const offsets: number[] = []
  let length = parts[0]?.length ?? 0
  const write = (part: Buffer) => {
    parts.push(part)
    length += part.length
  }
  for (const [index, body] of objects.entries()) {
    offsets.push(length)
    write(Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]))
  }
  const start = length
  const rows = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
  write(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${rows.join('')}` +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${lock}>>\nstartxref\n${start}\n%%EOF\n`,
    ),
  )
  return new Uint8Array(Buffer.concat(parts))
}
