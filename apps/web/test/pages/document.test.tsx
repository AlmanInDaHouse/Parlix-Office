// @vitest-environment jsdom
import type { DocumentCard, Session } from '@office/contracts/api'
import { act, cleanup, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changed, open, serve, session } from '../brisa-norte.tsx'
import { ALL, detail, hoursIn, MARKETING, MARTA } from '../work/tasks.ts'

vi.mock('../../src/office3d/OfficeCanvas.tsx', () => ({ default: () => null }))

const AT = '2027-01-01T09:00:00Z'
const OFFER = `# Climatización para el cliente

Para Cliente. 1 de enero de 2027.

| Concepto | Precio |
| --- | --- |
| Split de pared | 1.120,00 € |

## Para revisarla

Esta parte es para la empresa, no para el cliente.

- Split de pared, 1.120,00 €: en «Tarifa 2027» pone «Precio: 1.120 €».
`
const paper = (change: Partial<DocumentCard> = {}): DocumentCard => ({
  id: 'd-1',
  title: 'Climatización para el cliente',
  departmentId: null,
  sensitivity: 'internal',
  trusted: true,
  kind: 'offer',
  format: 'text/markdown',
  characters: 10,
  createdBy: MARKETING,
  createdAt: AT,
  updatedAt: AT,
  taskId: 't-1',
  excerpt: null,
  ...change,
})
const me: Session = { ...session, grants: ALL }
const look = (
  document: DocumentCard,
  text = OFFER,
  sources: { id: string; title: string }[] = [],
) => {
  serve(undefined, {
    '/api/session': () => Response.json(me),
    '/api/documents/d-1': () => Response.json({ document, text, sources }),
    '/api/tasks/t-1': () => Response.json(detail()),
  })
  return open('/documentos/d-1')
}
beforeEach(() => {})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const main = () => screen.getByRole('main')

describe('a document', () => {
  it('is read with its name once, its tables and the task that it came out of', async () => {
    look(paper())
    await screen.findByRole('heading', { level: 1, name: 'Climatización para el cliente' })
    expect(screen.getAllByText('Climatización para el cliente')).toHaveLength(1)
    expect(screen.getByRole('table').textContent).toContain('1.120,00 €')
    const task = await screen.findByRole('link', { name: 'Oferta para 90 m²' })
    expect(task.getAttribute('href')).toBe('/tareas/t-1')
    expect(main().textContent).toContain('Agente de marketing')
  })

  it('of an offer, sets apart what is for the company: where each price comes from', async () => {
    look(paper())
    const inside = await screen.findByRole('region', { name: 'Para revisarla' })
    expect(inside.textContent).toContain('en «Tarifa 2027» pone «Precio: 1.120 €»')
    const sheet = screen.getByRole('article')
    expect(sheet.textContent).toContain('1.120,00 €')
    expect(sheet.textContent).not.toContain('Tarifa 2027')
  })

  it('of an offer, opens the documents that its prices are in', async () => {
    look(paper(), OFFER, [{ id: 'd-7', title: 'Tarifa 2027' }])
    const inside = await screen.findByRole('region', { name: 'Para revisarla' })
    const source = within(inside).getByRole('link', { name: 'Tarifa 2027' })
    expect(source.getAttribute('href')).toBe('/documentos/d-7')
    cleanup()
    // Whoever cannot open any is not promised one.
    look(paper())
    await screen.findByRole('region', { name: 'Para revisarla' })
    expect(main().textContent).not.toContain('Para comprobar los precios')
  })

  it('says when it was written outside, and keeps it as text', async () => {
    look(
      paper({ kind: 'reference', trusted: false, taskId: null }),
      '<script>alert(1)</script>\n\nHola',
    )
    await screen.findByRole('heading', { level: 1 })
    expect(within(main()).getByText(/Escrito fuera de la empresa/)).toBeTruthy()
    expect(main().querySelector('script')).toBeNull()
    expect(main().textContent).toContain('<script>')
  })

  it('of an offer made with what a client said, says that and not that somebody outside wrote it', async () => {
    look(paper({ trusted: false }))
    await screen.findByRole('heading', { level: 1 })
    expect(main().textContent).toMatch(/datos de fuera de la empresa/)
    expect(main().textContent).not.toMatch(/Escrito fuera/)
  })

  it('is not put in order when it is only text', async () => {
    look(paper({ kind: 'reference', format: 'text/plain' }), '# No es un título\n  con su sangría')
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('heading', { level: 2, name: 'No es un título' })).toBeNull()
    expect(main().textContent).toContain('# No es un título\n  con su sangría')
  })

  it('of a task does not say when it was made: next to when it was asked for, it would tell how long it took', async () => {
    look(paper(), 'Un equipo, 1.120,00 €.')
    await screen.findByRole('heading', { level: 1 })
    expect(main().textContent).toContain('Agente de marketing')
    expect(hoursIn(main().textContent)).toEqual([])
    cleanup()
    // Of one that somebody has brought, the day and no more.
    look(paper({ kind: 'reference', taskId: null, createdBy: MARTA }), 'La tarifa.')
    await screen.findByRole('heading', { level: 1 })
    expect(hoursIn(main().textContent)).toEqual(['1 ene'])
  })

  it('leaves the screen when it stops being readable, with its name and that of its task', async () => {
    let isMine = true
    const no = () =>
      Response.json({ error: { code: 'not_found', message: 'No.' } }, { status: 404 })
    serve(undefined, {
      '/api/session': () => Response.json(me),
      '/api/documents/d-1': () =>
        isMine ? Response.json({ document: paper(), text: OFFER, sources: [] }) : no(),
      '/api/tasks/t-1': () => (isMine ? Response.json(detail()) : no()),
    })
    open('/documentos/d-1')
    await screen.findByRole('link', { name: 'Oferta para 90 m²' })
    isMine = false
    await act(() => changed('documents', 'tasks'))
    await screen.findByRole('heading', { level: 1, name: 'No puedes leer este documento' })
    for (const secret of ['Climatización', 'Split', 'Oferta para 90 m²']) {
      expect(document.body.textContent).not.toContain(secret)
    }
    expect(document.title).not.toContain('Climatización')
  })

  it('whose task stops being readable does not go on saying what it is called', async () => {
    let isMine = true
    serve(undefined, {
      '/api/session': () => Response.json(me),
      '/api/documents/d-1': () => Response.json({ document: paper(), text: OFFER, sources: [] }),
      '/api/tasks/t-1': () =>
        isMine
          ? Response.json(detail())
          : Response.json({ error: { code: 'not_found', message: 'No.' } }, { status: 404 }),
    })
    open('/documentos/d-1')
    await screen.findByRole('link', { name: 'Oferta para 90 m²' })
    isMine = false
    await act(() => changed('tasks'))
    await screen.findByText('Una tarea que no puedes abrir')
    expect(main().textContent).not.toContain('Oferta para 90 m²')
  })

  it('that cannot be read says so, without saying that there is none', async () => {
    serve(undefined, {
      '/api/session': () => Response.json(me),
      '/api/documents/d-1': () =>
        Response.json({ error: { code: 'not_found', message: 'No.' } }, { status: 404 }),
    })
    open('/documentos/d-1')
    await screen.findByRole('heading', { level: 1, name: 'No puedes leer este documento' })
    expect(main().textContent).not.toContain('no existe')
  })
})
