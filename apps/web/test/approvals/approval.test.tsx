// @vitest-environment jsdom
import type { Approval, Session } from '@office/contracts/api'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDecidings } from '../../src/approvals/draft.ts'
import { when } from '../../src/format.ts'
import { changed, isTold, open, serve, withAgents } from '../brisa-norte.tsx'
import { approval, BODY, BOSS, CARE, MAIL } from '../waiting/items.ts'
import { as, detail, hoursIn, MARTA, SOMEBODY } from '../work/tasks.ts'

vi.mock('../../src/office3d/OfficeCanvas.tsx', () => ({ default: () => null }))

let me: Session
let now: Approval
let sent: { to: string; body: unknown }[]
beforeEach(() => {
  me = BOSS
  sent = []
  useDecidings.setState({}, true)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const refuse = (code: string, message: string, status: number) =>
  Response.json({ error: { code, message } }, { status })
const NO = () => refuse('not_found', 'Esa petición no existe, o no puedes verla.', 404)
const cut = (): never => {
  throw new TypeError('Failed to fetch')
}
const post = (what: 'decision' | 'revision', answer: () => Response | Promise<Response>) => ({
  [`POST /api/approvals/a-1/${what}`]: (request?: RequestInit) => {
    sent.push({ to: what, body: JSON.parse(String(request?.body)) })
    return answer()
  },
})
const at = '2027-01-01T11:47:00Z'
const decided = (
  status: Approval['status'],
  by: typeof MARTA | typeof SOMEBODY,
  more: Parameters<typeof approval>[0] = {},
  note: string | null = null,
) => approval({ status, decided: { by, at, note }, ...more })

function look(
  what: Approval,
  more: Parameters<typeof serve>[1] = {},
  {
    path = '/aprobaciones/a-1',
    office,
  }: { path?: string; office?: Parameters<typeof serve>[0] } = {},
) {
  now = what
  serve(office, {
    '/api/session': () => Response.json(me),
    '/api/approvals/a-1': () => Response.json(now),
    '/api/approvals': () => Response.json({ approvals: [], nextCursor: null }),
    '/api/tasks/t-1': () => Response.json(detail({ task: { title: 'Contestar a Clínica Sol' } })),
    ...more,
  })
  return open(path)
}
const title = () => screen.findByRole('heading', { level: 1, name: 'Responder a un cliente' })
const main = () => screen.getByRole('main')
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const can = (name: string) => screen.queryByRole('button', { name }) !== null
const becomes = (next: Approval) => {
  now = next
  return act(() => changed('approvals'))
}
const said = () => document.querySelector('[aria-live="polite"]')?.textContent ?? ''
/** What has the keyboard says. The page itself says everything, so that nothing has it is nothing. */
const focused = () =>
  document.activeElement?.matches('body, main') ? '' : (document.activeElement?.textContent ?? '')
const HASH = 'a'.repeat(64)
const OTHER_HASH = 'b'.repeat(64)

describe('what an agent asks permission for', () => {
  it('says what will be done, why, with which data and what rule asks for it', async () => {
    look(approval())
    await title()
    const mail = screen.getByRole('region', { name: 'El correo que saldrá' }).textContent
    for (const text of [MAIL.to, MAIL.subject, MAIL.notice, MAIL.signature, 'el martes a las diez'])
      expect(mail).toContain(text)
    const text = main().textContent
    expect(text).toContain('Espera tu permiso')
    // The words are of the agent, and the rule is not.
    expect(text).toContain('Dice el agente: «Pregunta cuándo vamos y el martes hay hueco.»')
    expect(text).toContain('Es la primera vez que un agente se dirige a este destinatario.')
    expect(screen.getByRole('link', { name: 'Horario de visitas' }).getAttribute('href')).toBe(
      '/documentos/d-1',
    )
    expect(screen.getByRole('link', { name: 'Agente de atención' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Contestar a Clínica Sol' }).getAttribute('href')).toBe(
      '/tareas/t-1',
    )
  })

  it.each(['/?ver=approval:a-1', '/lista?ver=approval:a-1', '/organigrama?ver=approval:a-1'])(
    'is the same next to the office, and can be decided there: %s',
    async (path) => {
      look(
        approval(),
        post('decision', () => Response.json(decided('approved', MARTA))),
        { path },
      )
      const panel = await screen.findByRole('region', { name: 'Responder a un cliente' })
      expect(panel.textContent).toContain('el martes a las diez')
      expect(
        within(panel).getByRole('link', { name: 'Abrir en su página' }).getAttribute('href'),
      ).toBe('/aprobaciones/a-1')
      await userEvent.click(within(panel).getByRole('button', { name: 'Aprobar' }))
      await waitFor(() => expect(sent).toHaveLength(1))
    },
  )

  it('never makes a page of the mail, nor links that open', async () => {
    const body = '<img src=x onerror=alert(1)> [aquí](https://malo.example) https://malo.example'
    look(
      approval({
        action: {
          args: { threadId: 'h-1', body },
          resolved: { ...MAIL, subject: '<b>Hola</b>' },
          reason: '<script>alert(1)</script> https://malo.example',
        },
      }),
    )
    await title()
    expect(main().textContent).toContain(body)
    expect(main().textContent).toContain('<b>Hola</b>')
    expect(main().querySelector('img, script, b:not([class])')).toBeNull()
    expect(main().querySelector('a[href*="malo"]')).toBeNull()
  })

  it('says that there was something that cannot be opened, and what was written outside', async () => {
    const data = { sensitivity: 'internal', trusted: true } as const
    look(
      approval({
        action: {
          dataUsed: [
            { ...data, kind: 'document', id: 'd-9', label: 'Algo que no puedes abrir' },
            { ...data, kind: 'mail', id: 'h-1', label: 'Aire en la consulta', trusted: false },
            {
              ...data,
              kind: 'person',
              id: 'p-1',
              label: 'Ficha de Laura',
              sensitivity: 'sensitive',
            },
          ],
        },
      }),
    )
    await title()
    const used = screen.getByRole('region', { name: 'Con qué datos' })
    const [closed, mail, person] = within(used).getAllByRole('listitem')
    expect(closed?.textContent).toContain('Algo que no puedes abrir')
    expect(closed?.querySelector('a')).toBeNull()
    expect(mail?.textContent).toMatch(/escrito fuera de la empresa/i)
    expect(person?.textContent).toMatch(/delicados/)
  })

  it('draws field by field what it has no drawing for', async () => {
    look(
      approval({
        action: { tool: 'algo.raro', args: { importe: 12, nota: 'Hola' }, resolved: {} },
      }),
    )
    await screen.findByRole('button', { name: 'Aprobar' })
    expect(main().textContent).toContain('importe')
    expect(main().textContent).toContain('12')
    // There is nothing there that the server lets anybody change.
    expect(can('Cambiar el texto')).toBe(false)
  })

  it('is read, and not decided, by whoever has no say in it; and it is not in red', async () => {
    me = as([{ permission: 'work.read', departmentIds: null }], { role: 'auditor' })
    look(approval())
    await title()
    expect(main().textContent).toContain('Espera un permiso')
    expect(main().textContent).toMatch(/Puede decidirlo quien lleva.*Atención al cliente/)
    for (const name of ['Aprobar', 'Rechazar', 'Cambiar el texto']) expect(can(name)).toBe(false)
    expect(main().querySelector('.cloud, [data-mine], [data-waits]')).toBeNull()
  })

  it('by whoever runs that department, and not by whoever runs another one', async () => {
    const runs = (id: string) => as([{ permission: 'approvals.decide', departmentIds: [id] }])
    me = runs(CARE)
    look(approval())
    await title()
    expect(can('Aprobar')).toBe(true)
    cleanup()
    me = runs('otro')
    look(approval())
    await title()
    expect(can('Aprobar')).toBe(false)
  })

  it('that cannot be seen says so, also once it was on the screen', async () => {
    let isMine = true
    look(approval(), { '/api/approvals/a-1': () => (isMine ? Response.json(now) : NO()) })
    await title()
    isMine = false
    await act(() => changed('approvals'))
    await screen.findByRole('heading', { level: 1, name: 'No puedes ver esta petición' })
    expect(document.body.textContent).not.toContain('martes')
  })
})

describe('approving', () => {
  it('sends the fingerprint of what is on the screen, once, and then says that it is not done yet', async () => {
    look(
      approval(),
      post('decision', () => {
        now = decided('approved', MARTA)
        return Response.json(now)
      }),
    )
    await title()
    await userEvent.dblClick(screen.getByRole('button', { name: 'Aprobar' }))
    await screen.findByText('Aprobado, aún sin hacer')
    expect(sent).toEqual([
      { to: 'decision', body: { contentHash: HASH, decision: 'approved', note: null } },
    ])
    expect(main().textContent).toContain('Lo ha aprobado Marta Quiroga')
    expect(can('Aprobar')).toBe(false)
    // Whoever has pressed it is taken to how it is now, and not to the top of the page.
    expect(focused()).toContain('Aprobado')
  })

  it('sends it once although it is pressed again before the page has had time to change', async () => {
    look(
      approval(),
      post('decision', () => Response.json(decided('approved', MARTA))),
    )
    await title()
    const button = screen.getByRole('button', { name: 'Aprobar' })
    act(() => {
      button.click()
      button.click()
    })
    await screen.findByText('Aprobado, aún sin hacer')
    expect(sent).toHaveLength(1)
  })

  it('what they had already approved in another window does not pass for this press', async () => {
    look(
      approval(),
      post('decision', () => {
        now = decided('approved', MARTA)
        return refuse('conflict', 'Esta petición ya está decidida.', 409)
      }),
    )
    await title()
    await press('Aprobar')
    expect(await screen.findByText('Ya lo habías decidido')).toBeTruthy()
    expect(said()).not.toContain('Tu decisión ha llegado')
  })

  it('leaves the keyboard alone if they have gone somewhere else meanwhile', async () => {
    let arrive = () => {}
    const slow = new Promise<void>((resolve) => {
      arrive = resolve
    })
    look(
      approval(),
      post('decision', async () => {
        await slow
        now = decided('approved', MARTA)
        return Response.json(now)
      }),
    )
    await title()
    await press('Aprobar')
    const link = screen.getByRole('link', { name: 'Organigrama' })
    act(() => link.focus())
    arrive()
    await screen.findByText('Aprobado, aún sin hacer')
    expect(document.activeElement).toBe(link)
  })

  it('says how it came out: of a mail, that it is on its way and not that it has arrived', async () => {
    look(decided('approved', SOMEBODY, { outcome: { status: 'done', detail: null } }))
    await title()
    expect(main().textContent).toMatch(/ha salido hacia la bandeja de salida/)
    expect(main().textContent).toMatch(/no quiere decir que lo hayan recibido/)
    cleanup()
    const detail = 'Parlix no sabe hacer esto todavía.'
    look(decided('approved', SOMEBODY, { outcome: { status: 'failed', detail } }))
    await title()
    expect(main().textContent).toContain('Aprobado, pero no se ha podido hacer')
    expect(main().textContent).toContain(detail)
  })

  it('tells before that it will not be done while its agent is stopped, and after that it waits for that', async () => {
    const office = withAgents({ 'de atención': { halted: true } })
    look(approval(), {}, { office })
    await title()
    expect(main().textContent).toMatch(/está parado.*aunque lo apruebes, no se hará/i)
    cleanup()
    look(decided('approved', MARTA), {}, { office })
    await title()
    expect(main().textContent).toMatch(/No se hará hasta que.*vuelva a poner en marcha/)
  })

  it('of something else than what is there: shows what is new, says what has changed and asks again', async () => {
    const next = approval({
      contentHash: OTHER_HASH,
      action: { args: { threadId: 'h-1', body: 'Vamos el jueves.' } },
    })
    let isOld = true
    look(
      approval(),
      post('decision', () => {
        if (!isOld) return Response.json(decided('approved', MARTA))
        isOld = false
        now = next
        return refuse('conflict', 'Lo que se va a hacer no es lo que tenías delante.', 409)
      }),
    )
    await title()
    await press('Aprobar')
    const notice = (await screen.findByText('Ha cambiado lo que se va a hacer')).closest('[role]')
    expect(notice?.textContent).toContain('El texto')
    expect(notice?.textContent).not.toContain('asunto')
    expect(main().textContent).toContain('Vamos el jueves.')
    expect(main().textContent).not.toContain('el martes a las diez')
    // Nobody can approve it with the press that was meant for the other one.
    expect(can('Aprobar')).toBe(false)
    expect(focused()).toContain('Espera tu permiso')
    expect(sent).toHaveLength(1)
    await press('Ya lo he visto')
    await press('Aprobar')
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]?.body).toMatchObject({ contentHash: OTHER_HASH })
  })

  it('does not let it be approved either when it changes under the eyes of whoever is reading', async () => {
    look(approval())
    await title()
    await becomes(
      approval({
        contentHash: OTHER_HASH,
        action: { resolved: { ...MAIL, to: 'otra@clinicasol.example' } },
      }),
    )
    const notice = (await screen.findByText('Ha cambiado lo que se va a hacer')).closest('[role]')
    expect(notice?.textContent).toMatch(/A quién va.*otra@clinicasol\.example/)
    expect(can('Aprobar')).toBe(false)
  })
})

describe('turning it down', () => {
  const write = async (text = 'Los martes no') => {
    await press('Rechazar')
    await userEvent.type(screen.getByRole('textbox', { name: /Por qué/ }), text)
  }

  it('asks why, because the agent needs to know it, and sends it', async () => {
    look(
      approval(),
      post('decision', () => {
        now = decided('rejected', MARTA, {}, 'Los martes no')
        return Response.json(now)
      }),
    )
    await title()
    await press('Rechazar')
    const field = screen.getByRole('textbox', { name: /Por qué/ })
    expect(document.activeElement).toBe(field)
    await press('Rechazar')
    expect(screen.getByText(/Escribe por qué/)).toBeTruthy()
    expect(sent).toEqual([])
    await userEvent.type(field, 'Los martes no')
    await press('Rechazar')
    await screen.findByText('Rechazado')
    expect(sent).toEqual([
      {
        to: 'decision',
        body: { contentHash: HASH, decision: 'rejected', note: 'Los martes no' },
      },
    ])
    expect(main().textContent).toContain('«Los martes no»')
  })

  it('can be left, without losing what was written', async () => {
    look(approval())
    await title()
    await write()
    await press('Volver')
    expect(focused()).toBe('Rechazar')
    expect(can('Aprobar')).toBe(true)
    await press('Rechazar')
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'Los martes no')
  })

  it('keeps in sight what was being written when somebody else decides first, with who and what', async () => {
    look(approval())
    await title()
    await write()
    await becomes(decided('approved', SOMEBODY))
    const notice = (await screen.findByText('Ya lo ha decidido Nuria Campos')).closest('[role]')
    expect(notice?.textContent).toContain('«Los martes no»')
    expect(main().textContent).toContain('Lo ha aprobado Nuria Campos')
    await press('Quitar lo que había escrito')
    expect(main().textContent).not.toContain('Los martes no')
    expect(document.activeElement).not.toBe(document.body)
  })

  it('is still half written on coming back', async () => {
    look(approval())
    await title()
    await write()
    await userEvent.click(screen.getByRole('link', { name: 'Lista' }))
    await screen.findByRole('heading', { level: 1, name: 'Lista' })
    cleanup()
    look(approval(), {}, { path: '/?ver=approval:a-1' })
    expect(await screen.findByRole('textbox', { name: /Por qué/ })).toHaveProperty(
      'value',
      'Los martes no',
    )
  })

  it('does not lose it when nothing came back, and says where to look before doing it twice', async () => {
    look(approval(), post('decision', cut))
    await title()
    await write()
    await press('Rechazar')
    const notice = await screen.findByRole('alert')
    expect(notice.textContent).toContain('No se sabe si tu decisión ha llegado')
    await userEvent.click(within(notice).getByRole('button', { name: 'Mirar si ha llegado' }))
    await screen.findByText('Tu decisión no ha llegado')
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'Los martes no')
    expect(sent).toHaveLength(1)
  })
})

describe('when it is not known whether it arrived', () => {
  const approve = async () => {
    look(approval(), post('decision', cut))
    await title()
    await press('Aprobar')
    await screen.findByText('No se sabe si tu decisión ha llegado')
  }

  it('and it had, it says so, and not that somebody got there first', async () => {
    await approve()
    now = decided('approved', MARTA)
    await press('Mirar si ha llegado')
    await screen.findByText('Aprobado, aún sin hacer')
    expect(said()).toContain('Tu decisión ha llegado.')
    expect(screen.queryByText(/Ya lo ha decidido|No se sabe/)).toBeNull()
  })

  it.each([
    ['somebody else decided the same', decided('approved', SOMEBODY), 'Nuria Campos'],
    [
      'this person decided otherwise in another window',
      decided('rejected', MARTA, {}, 'No'),
      'Ya lo habías decidido',
    ],
  ])('and %s, that is what it says', async (_what, other, text) => {
    await approve()
    now = other
    await press('Mirar si ha llegado')
    expect((await screen.findAllByText(new RegExp(text))).length).toBeGreaterThan(0)
    expect(said()).not.toContain('Tu decisión ha llegado')
  })

  it('and it cannot be looked at, it does not say that it has not', async () => {
    let isCut = false
    look(approval(), {
      ...post('decision', cut),
      '/api/approvals/a-1': () => (isCut ? cut() : Response.json(now)),
    })
    await title()
    isCut = true
    await press('Aprobar')
    await userEvent.click(await screen.findByRole('button', { name: 'Mirar si ha llegado' }))
    await screen.findByText(/Todavía no se puede mirar/)
    expect(screen.queryByText('Tu decisión no ha llegado')).toBeNull()
  })
})

describe('changing the text', () => {
  const next = approval({
    id: 'a-2',
    contentHash: OTHER_HASH,
    action: { args: { threadId: 'h-1', body: 'Vamos el jueves.' } },
  })
  const rewrite = async (text = 'Vamos el jueves.') => {
    await press('Cambiar el texto')
    const field = screen.getByRole('textbox', { name: 'El texto del correo' })
    await userEvent.clear(field)
    await userEvent.type(field, text)
  }

  it('says before that this one goes away and another one comes, and takes to it', async () => {
    const history = look(approval(), {
      ...post('revision', () => Response.json(next)),
      '/api/approvals/a-2': () => Response.json(next),
    })
    await title()
    await press('Cambiar el texto')
    expect(screen.getByRole('textbox')).toHaveProperty('value', BODY)
    expect(main().textContent).toMatch(/se retira esta petición y se abre otra/)
    await userEvent.clear(screen.getByRole('textbox'))
    await userEvent.type(screen.getByRole('textbox'), 'Vamos el jueves.')
    await press('Guardar el cambio')
    await waitFor(() => expect(history.location.pathname).toBe('/aprobaciones/a-2'))
    expect(sent).toEqual([
      { to: 'revision', body: { contentHash: HASH, args: { body: 'Vamos el jueves.' } } },
    ])
    await screen.findByText('Vamos el jueves.')
    // It has to be approved all the same: changing it is not to approve it.
    expect(can('Aprobar')).toBe(true)
  })

  it('does not let it be approved meanwhile: what would go out is the other text', async () => {
    look(approval())
    await title()
    await rewrite()
    expect(can('Aprobar')).toBe(false)
    expect(can('Rechazar')).toBe(false)
    await press('Dejarlo como estaba')
    expect(can('Aprobar')).toBe(true)
    expect(focused()).toBe('Cambiar el texto')
    expect(main().textContent).toContain('el martes a las diez')
  })

  it('sends nothing when nothing has been changed, or when there is nothing left', async () => {
    look(approval())
    await title()
    await press('Cambiar el texto')
    await press('Guardar el cambio')
    expect(screen.getByText(/No has cambiado nada/)).toBeTruthy()
    await userEvent.clear(screen.getByRole('textbox'))
    await press('Guardar el cambio')
    expect(screen.getByText(/Escribe el texto/)).toBeTruthy()
    expect(sent).toEqual([])
  })

  it('keeps what was being written when somebody else changes it first, and shows theirs', async () => {
    look(approval(), { '/api/approvals/a-2': () => Response.json(next) })
    await title()
    await rewrite('Mejor el viernes')
    await becomes(decided('superseded', SOMEBODY, { supersededBy: 'a-2' }))
    expect(await screen.findByText(/«Mejor el viernes»/)).toBeTruthy()
    const link = await screen.findByRole('link', { name: 'Ver la petición nueva' })
    expect(link.getAttribute('href')).toBe('/aprobaciones/a-2')
    await waitFor(() => expect(main().textContent).toMatch(/Ha cambiado:.*El texto/))
  })

  it('does not save it over something else that has come meanwhile until it has been seen', async () => {
    look(
      approval(),
      post('revision', () => Response.json(next)),
    )
    await title()
    await rewrite('Mejor el viernes')
    await becomes(
      approval({
        contentHash: OTHER_HASH,
        action: { resolved: { ...MAIL, to: 'otra@clinicasol.example' } },
      }),
    )
    await screen.findByText('Ha cambiado lo que se va a hacer')
    await press('Guardar el cambio')
    expect(screen.getByText(/Míralo arriba antes de guardar/)).toBeTruthy()
    expect(sent).toEqual([])
    await press('Ya lo he visto')
    await press('Guardar el cambio')
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]?.body).toEqual({ contentHash: OTHER_HASH, args: { body: 'Mejor el viernes' } })
  })

  it('that was cut and had arrived, takes to the new one; if it is of somebody else, it does not', async () => {
    const mine = { '/api/approvals/a-2': () => Response.json(next) }
    const history = look(approval(), { ...post('revision', cut), ...mine })
    await title()
    await rewrite()
    await press('Guardar el cambio')
    await screen.findByText('No se sabe si tu cambio ha llegado')
    now = decided('superseded', MARTA, { supersededBy: 'a-2' })
    await press('Mirar si ha llegado')
    await waitFor(() => expect(history.location.pathname).toBe('/aprobaciones/a-2'))
    cleanup()
    useDecidings.setState({}, true)
    const other = look(approval(), { ...post('revision', cut), ...mine })
    await title()
    await rewrite('Mejor el viernes')
    await press('Guardar el cambio')
    await screen.findByText('No se sabe si tu cambio ha llegado')
    now = decided('superseded', MARTA, { supersededBy: 'a-2' })
    await press('Mirar si ha llegado')
    await screen.findByText(/«Mejor el viernes»/)
    expect(other.location.pathname).toBe('/aprobaciones/a-1')
  })

  it('says it when the server does not let it', async () => {
    look(
      approval(),
      post('revision', () => refuse('conflict', 'Esto ya no se puede hacer.', 409)),
    )
    await title()
    await rewrite()
    await press('Guardar el cambio')
    const notice = await screen.findByRole('alert')
    expect(notice.textContent).toContain('El cambio no se ha guardado')
    expect(notice.textContent).toContain('Esto ya no se puede hacer.')
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'Vamos el jueves.')
  })
})

describe('once it is over', () => {
  it.each<[Approval, string]>([
    [decided('expired', SOMEBODY), 'Caducado'],
    [decided('withdrawn', SOMEBODY), 'Retirado'],
    [decided('superseded', SOMEBODY), 'Cambiado'],
  ])('says what happened to it', async (what, text) => {
    look(what)
    await title()
    expect(screen.getByText(text)).toBeTruthy()
    expect(can('Aprobar')).toBe(false)
  })

  it('has one hour at most: with two it would be known how long a person took', async () => {
    look(approval())
    await title()
    expect(hoursIn(main().textContent)).toEqual(hoursIn(when('2027-01-02T09:00:00Z')))
    cleanup()
    look(decided('approved', SOMEBODY))
    await title()
    expect(hoursIn(main().textContent)).toEqual(hoursIn(when(at)))
    cleanup()
    // Of one that has been changed it is not said either: the other one has the hour at which it was asked for.
    look(decided('superseded', SOMEBODY, { supersededBy: 'a-2' }), { '/api/approvals/a-2': NO })
    await title()
    expect(hoursIn(main().textContent)).toEqual([])
  })

  it('stands that the server does not say when', async () => {
    look(decided('approved', SOMEBODY))
    await title()
    await isTold(
      'getApproval',
      { params: { approvalId: 'a-1' } },
      {
        ...now,
        decided: { by: SOMEBODY, at: null, note: null },
      },
    )
    await waitFor(() => expect(hoursIn(main().textContent)).toEqual([]))
    expect(main().textContent).toContain('Lo ha aprobado Nuria Campos')
    expect(main().textContent).not.toMatch(/Invalid|null|1970/)
  })

  it('is heard by whoever has it open and had not decided it', async () => {
    look(approval())
    await title()
    await becomes(decided('rejected', SOMEBODY, {}, 'Mejor no'))
    await waitFor(() => expect(said()).toContain('Lo ha rechazado Nuria Campos'))
  })
})
