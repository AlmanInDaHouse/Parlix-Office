// @vitest-environment jsdom
import type { Halt, HaltRequest, Session } from '@office/contracts/api'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changed, happens, open, serve, snapshot, who, withAgents } from '../brisa-norte.tsx'
import { ASKS, BOSS, CARE, halt, SALES } from '../waiting/items.ts'
import { as, card, detail, SOMEBODY } from '../work/tasks.ts'

vi.mock('../../src/office3d/OfficeCanvas.tsx', () => ({ default: () => null }))

// The browser of the tests has no dialogs of its own. What the real one does with them is seen in tests/e2e.
HTMLDialogElement.prototype.showModal ??= function showModal() {
  this.open = true
}
HTMLDialogElement.prototype.close ??= function close() {
  this.open = false
}

const IT = who('de IT')
const MARKETING = who('de marketing')
let me: Session
let halts: Halt[]
let sent: HaltRequest[]
beforeEach(() => {
  me = BOSS
  halts = []
  sent = []
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const cut = (): never => {
  throw new TypeError('Failed to fetch')
}
/** Who is stopped, as the office shows it. */
const office = (changes: Parameters<typeof withAgents>[0] = {}) => {
  const now = withAgents(changes)
  const stopped = new Set(halts.flatMap(({ agentIds }) => agentIds))
  return {
    ...now,
    agents: now.agents.map((agent) => ({ ...agent, halted: stopped.has(agent.agentId) })),
  }
}
const start = (
  path: string,
  more: Parameters<typeof serve>[1] = {},
  changes: Parameters<typeof withAgents>[0] = {},
) => {
  serve(office(changes), {
    '/api/session': () => Response.json(me),
    '/api/halts': () => Response.json({ halts }),
    '/api/tasks': () => Response.json({ tasks: [card()], nextCursor: null }),
    '/api/tasks/t-1': () => Response.json(detail({ task: { title: 'La oferta' } })),
    'POST /api/halts': (request) => {
      const asked = JSON.parse(String(request?.body)) as HaltRequest
      sent.push(asked)
      const isIt = ({ scope }: Halt) => JSON.stringify(scope) === JSON.stringify(asked.scope)
      halts = asked.halted
        ? [...halts, halt({ scope: asked.scope, reason: asked.reason, agentIds: reached(asked) })]
        : halts.filter((one) => !isIt(one))
      return Response.json({ halts })
    },
    ...more,
  })
  return open(path)
}
const reached = ({ scope }: HaltRequest) =>
  snapshot.agents
    .filter(({ agentId, departmentId }) =>
      scope.type === 'organization'
        ? true
        : scope.type === 'agent'
          ? scope.id === agentId
          : scope.id === departmentId,
    )
    .map(({ agentId }) => agentId)
const own = (id: string, change: Partial<Halt> = {}) =>
  halt({ scope: { type: 'agent', id }, agentIds: [id], ...change })
const look = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /^Parar agentes/ }))
  return screen.findByRole('region', { name: 'Parar agentes' })
}
const press = (within_: HTMLElement, name: string | RegExp) =>
  userEvent.click(within(within_).getByRole('button', { name }))

describe('stopping from any page', () => {
  it.each(['/', '/lista', '/organigrama', '/tareas', '/tareas/t-1', '/editor'])(
    'is at hand in %s, and asks nothing before doing it',
    async (path) => {
      start(path)
      await press(await look(), 'Parar a Agente de IT')
      expect(screen.queryByRole('alertdialog')).toBeNull()
      await waitFor(() =>
        expect(sent).toEqual([{ scope: { type: 'agent', id: IT }, halted: true, reason: null }]),
      )
    },
  )

  it('stops an agent, a department or everybody, with a reason if they want to give one', async () => {
    start('/lista')
    const panel = await look()
    await userEvent.type(
      within(panel).getByRole('textbox', { name: /Por qué/ }),
      'Contesta cosas raras',
    )
    await press(panel, 'Parar a todo Atención al cliente')
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      scope: { type: 'department', id: CARE },
      halted: true,
      reason: 'Contesta cosas raras',
    })
    await within(panel).findByText(/«Contesta cosas raras»/)
    await press(panel, 'Parar a todos los agentes')
    await waitFor(() => expect(sent).toHaveLength(2))
    // What was said of the first one is not said of the second.
    expect(sent[1]).toEqual({ scope: { type: 'organization' }, halted: true, reason: null })
  })

  it('offers only what each one can stop', async () => {
    me = as([{ permission: 'agents.halt', departmentIds: [CARE] }])
    start('/lista')
    const names = within(await look())
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent)
    expect(names).toEqual(['Parar a todo Atención al cliente', 'Parar a Agente de atención'])
    cleanup()
    me = as([{ permission: 'work.read', departmentIds: null }], { role: 'auditor' })
    start('/lista')
    await screen.findByRole('heading', { level: 1, name: 'Lista' })
    await screen.findByRole('button', { name: /espera nada/ })
    expect(screen.queryByRole('button', { name: /^Parar/ })).toBeNull()
  })

  it('says how many are stopped without opening it, and who did it and why inside', async () => {
    halts = [own(IT, { reason: 'Está de pruebas' })]
    start('/lista')
    expect(await screen.findByRole('button', { name: 'Parar agentes (1 parado)' })).toBeTruthy()
    const text = (await look()).textContent
    expect(text).toContain('Lo ha parado Nuria Campos: «Está de pruebas»')
    // How long it has been so would say how long somebody has been without looking at it.
    expect(text).not.toMatch(/\d:\d\d|desde/)
  })

  it('gives the keyboard back to its button on closing, also from a button that has changed inside', async () => {
    start('/lista')
    const panel = await look()
    await press(panel, 'Parar a Agente de IT')
    const inside = await within(panel).findByRole('button', {
      name: 'Poner en marcha a Agente de IT',
    })
    expect(document.activeElement).toBe(inside)
    act(() => panel.hidePopover())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Parar agentes/ }))
    // Nobody reads what is closed.
    expect(panel.querySelector('button')).toBeNull()
  })

  it('with everybody stopped, of the rest it only says who has been stopped apart', async () => {
    halts = [halt(), own(IT, { reason: 'Está de pruebas' })]
    start('/lista')
    const rows = within(await look())
      .getAllByRole('listitem')
      .map((row) => row.querySelector('p')?.textContent)
    expect(rows).toEqual(['Todos los agentes', 'Ciberseguridad e IT', 'Agente de IT'])
  })

  it('when it is cut, does not say that it is done nor that it is not', async () => {
    start('/lista', { 'POST /api/halts': cut })
    const panel = await look()
    await press(panel, 'Parar a Agente de IT')
    const notice = await within(panel).findByRole('alert')
    expect(notice.textContent).toContain('No se sabe si Agente de IT se ha parado')
    halts = [own(IT)]
    await userEvent.click(within(notice).getByRole('button', { name: 'Mirar cómo está' }))
    await within(panel).findByText(/Lo ha parado Nuria Campos/)
    await waitFor(() => expect(within(panel).queryByRole('alert')).toBeNull())
  })

  it('says it when the server does not let it', async () => {
    start('/lista', {
      'POST /api/halts': () =>
        Response.json(
          { error: { code: 'forbidden', message: 'No puedes parar a este agente.' } },
          { status: 403 },
        ),
    })
    const panel = await look()
    await press(panel, 'Parar a Agente de IT')
    const notice = await within(panel).findByRole('alert')
    expect(notice.textContent).toContain('Agente de IT no se ha parado')
    expect(notice.textContent).toContain('No puedes parar a este agente.')
  })
})

describe('starting again', () => {
  it('asks first, and says what will go on', async () => {
    halts = [own(IT)]
    start('/lista', {}, { 'de IT': { state: 'working', detail: 'Copias de seguridad' } })
    const panel = await look()
    await press(panel, 'Poner en marcha a Agente de IT')
    const question = await screen.findByRole('alertdialog')
    expect(question.textContent).toContain('Agente de IT')
    expect(question.textContent).toContain('Copias de seguridad')
    expect(sent).toEqual([])
    await press(question, 'Dejarlo parado')
    expect(sent).toEqual([])
    await press(panel, 'Poner en marcha a Agente de IT')
    await press(await screen.findByRole('alertdialog'), 'Ponerlo en marcha')
    await waitFor(() =>
      expect(sent).toEqual([{ scope: { type: 'agent', id: IT }, halted: false, reason: null }]),
    )
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it('of who had nothing half way it does not say that they go on with it', async () => {
    halts = [halt({ scope: { type: 'department', id: CARE }, agentIds: [ASKS] })]
    start('/lista')
    await press(await look(), 'Poner en marcha a todo Atención al cliente')
    const text = (await screen.findByRole('alertdialog')).textContent
    expect(text).toContain('No tenía nada a medias: Agente de atención.')
    expect(text).not.toMatch(/Siguen? por donde/)
  })

  it('says who will go on being stopped, because somebody stopped them apart', async () => {
    halts = [
      halt(),
      own(IT),
      halt({ scope: { type: 'department', id: SALES }, agentIds: [MARKETING] }),
    ]
    start('/lista')
    await press(await look(), 'Poner en marcha a todos los agentes')
    const text = (await screen.findByRole('alertdialog')).textContent ?? ''
    const [go = '', stay = ''] = text.split(/Siguen parados/)
    expect(go).toContain('Agente de atención')
    expect(go).not.toContain('Agente de IT')
    expect(stay).toContain('Agente de IT')
    expect(stay).toContain('Agente de marketing')
  })

  it('tells who to ask when whoever is looking cannot', async () => {
    me = as([{ permission: 'agents.halt', departmentIds: [CARE] }])
    halts = [own(ASKS, { level: 'organization' })]
    start('/lista')
    const panel = await look()
    expect(panel.textContent).toMatch(/Pídeselo a Nuria Campos o a quien lleva la empresa/)
    expect(within(panel).queryByRole('button', { name: /Poner en marcha/ })).toBeNull()
    cleanup()
    halts = [own(ASKS, { level: 'department' })]
    start('/lista')
    expect(
      within(await look()).getByRole('button', { name: 'Poner en marcha a Agente de atención' }),
    ).toBeTruthy()
  })

  it('when it is cut, says that nobody knows', async () => {
    halts = [own(IT)]
    start('/lista', { 'POST /api/halts': cut })
    const panel = await look()
    await press(panel, 'Poner en marcha a Agente de IT')
    await press(await screen.findByRole('alertdialog'), 'Ponerlo en marcha')
    expect((await within(panel).findByRole('alert')).textContent).toContain(
      'No se sabe si Agente de IT se ha puesto en marcha',
    )
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})

describe('when everything is stopped', () => {
  it('is said on every page to everybody, and who can start it again does it there', async () => {
    halts = [halt({ reason: 'Auditoría' })]
    me = as([{ permission: 'agents.chat', departmentIds: null }])
    start('/tareas')
    const strip = (await screen.findByText(/Todos los agentes están parados/)).closest('section')
    expect(strip?.textContent).toContain('Nuria Campos')
    expect(strip?.textContent).toContain('«Auditoría»')
    expect(strip?.textContent).toMatch(/Pídeselo a/)
    expect(within(strip as HTMLElement).queryByRole('button')).toBeNull()
    cleanup()
    me = BOSS
    start('/tareas')
    const own = (await screen.findByText(/Todos los agentes están parados/)).closest('section')
    await press(own as HTMLElement, 'Volver a ponerlos en marcha')
    await press(await screen.findByRole('alertdialog'), 'Ponerlos en marcha')
    await waitFor(() => expect(sent).toHaveLength(1))
  })
})

describe('on the sheet of an agent and of a department', () => {
  const sheet = (name: string) => screen.findByRole('region', { name })

  it('stops it there, and then says who did it', async () => {
    start(`/lista?ver=agent:${IT}`)
    const panel = await sheet('Agente de IT')
    await press(panel, 'Parar a este agente')
    await waitFor(() => expect(sent).toHaveLength(1))
    happens(office())
    await waitFor(() => expect(panel.textContent).toContain('Lo ha parado Nuria Campos'))
    expect(within(panel).getByRole('button', { name: 'Volver a ponerlo en marcha' })).toBeTruthy()
  })

  it('of one that is stopped with others, says with whom, and does not offer what would do nothing', async () => {
    halts = [halt({ scope: { type: 'department', id: CARE }, agentIds: [ASKS] })]
    start(`/lista?ver=agent:${ASKS}`)
    const panel = await sheet('Agente de atención')
    await waitFor(() => expect(panel.textContent).toContain('Atención al cliente está parado'))
    expect(
      within(panel).getByRole('button', { name: 'Volver a poner en marcha el departamento' }),
    ).toBeTruthy()
  })

  it('whoever has no say in it reads who stopped it and who to ask', async () => {
    me = as([{ permission: 'work.read', departmentIds: null }], { role: 'auditor' })
    halts = [own(IT, { by: SOMEBODY })]
    start(`/lista?ver=agent:${IT}`)
    const panel = await sheet('Agente de IT')
    await waitFor(() => expect(panel.textContent).toMatch(/Pídeselo a Nuria Campos/))
    expect(within(panel).queryByRole('button', { name: /marcha|Parar/ })).toBeNull()
  })

  it('the room of a department stops all of its agents', async () => {
    start('/?ver=room:sala-ventas')
    await press(await sheet('Marketing y ventas'), 'Parar a los agentes de Marketing y ventas')
    await waitFor(() => expect(sent[0]?.scope).toEqual({ type: 'department', id: SALES }))
  })

  it('hears of what others stop', async () => {
    start(`/lista?ver=agent:${IT}`)
    const panel = await sheet('Agente de IT')
    await within(panel).findByRole('button', { name: 'Parar a este agente' })
    halts = [own(IT)]
    happens(office())
    await act(() => changed('halts'))
    await waitFor(() => expect(panel.textContent).toContain('Lo ha parado Nuria Campos'))
  })
})
