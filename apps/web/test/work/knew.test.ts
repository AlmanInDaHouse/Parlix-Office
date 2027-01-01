import type { ContextPart } from '@office/contracts'
import { describe, expect, it } from 'vitest'
import { readPart, toolNames } from '../../src/work/knew.ts'

const part = (change: Partial<ContextPart>): ContextPart => ({
  kind: 'task',
  title: 'Preparar la oferta',
  text: 'Prepara una oferta.',
  trusted: true,
  sourceId: null,
  ...change,
})
const used = (title: string, output: unknown) =>
  readPart(part({ kind: 'tool_result', title, text: JSON.stringify(output) }))

describe('what an agent had in front, for somebody who has never seen one', () => {
  it('says what each piece is, without the words of whoever programs it', () => {
    expect(readPart(part({})).what).toBe('Lo que se le pidió')
    expect(readPart(part({ kind: 'instructions', sourceId: null })).what).toBe(
      'Normas para todos los agentes',
    )
    expect(readPart(part({ kind: 'instructions', sourceId: 'a-1' })).what).toBe(
      'Cómo se le ha dicho que trabaje',
    )
    expect(readPart(part({ kind: 'mail' })).what).toBe('Un correo de fuera')
  })

  it('reads the lists that the model gets in JSON', () => {
    const { blocks } = readPart(
      part({
        kind: 'agents',
        text: JSON.stringify([
          { id: 'a-1', name: 'Agente de IT', department: 'IT', does: 'Mira los equipos.' },
        ]),
      }),
    )
    expect(blocks).toEqual([{ title: 'Agente de IT', text: 'IT. Mira los equipos.' }])
  })

  it('reads what was left done, with what was missing', () => {
    const { blocks } = readPart(
      part({
        kind: 'previous',
        text: JSON.stringify({ summary: 'Hecha.', missing: ['El techo'] }),
      }),
    )
    expect(blocks).toEqual([
      { text: 'Hecha.' },
      { title: 'Faltaba', text: '- El techo', isMarkdown: true },
    ])
  })

  it('reads what it looked up: what it found, and in which document', () => {
    const hit = {
      documentId: 'd-1',
      title: 'Tarifa 2027',
      part: 1,
      excerpt: '| A |',
      trusted: false,
    }
    expect(used('Buscar en documentos', { hits: [hit] })).toEqual({
      what: 'Lo que consultó: buscar en documentos',
      blocks: [
        {
          title: 'Tarifa 2027',
          text: '| A |',
          isMarkdown: true,
          documentId: 'd-1',
          isOutside: true,
        },
      ],
    })
    expect(used('Buscar en documentos', { hits: [] }).blocks).toEqual([
      { text: 'No encontró nada.' },
    ])
    expect(
      used('Preparar una oferta', { documentId: 'd-9', title: 'Oferta', totalEur: 3060 }).blocks,
    ).toEqual([{ title: 'Oferta', text: 'La guardó, por 3060 € sin IVA.', documentId: 'd-9' }])
  })

  it('shows word for word what it does not know how to read, and why something was not done', () => {
    const refused = 'Está prohibido por la empresa.'
    expect(
      readPart(part({ kind: 'tool_result', title: 'Leer un documento', text: refused })).blocks,
    ).toEqual([{ text: refused }])
    expect(readPart(part({ kind: 'agents', text: 'no es JSON' })).blocks).toEqual([
      { text: 'no es JSON' },
    ])
    expect(used('Una herramienta de otro día', { a: 1 }).blocks).toEqual([{ text: '{"a":1}' }])
  })

  it('names what it could use as in the rest of the app, and not what only ends the turn', () => {
    expect(toolNames(['documents.search', 'work.finish', 'offers.prepare'])).toEqual([
      'Buscar en documentos',
      'Preparar una oferta',
    ])
  })
})
