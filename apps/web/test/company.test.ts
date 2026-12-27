import { type EndpointName, ORGANIZATION_HEADER, type Session } from '@office/contracts/api'
import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { followOtherWindows } from '../src/api/account.ts'
import { ApiCallError, call } from '../src/api/client.ts'
import { inThisCompany, workIn } from '../src/api/company.ts'
import { write } from '../src/api/queries.ts'
import { whyOut } from '../src/pages/why-out.ts'

const brisa = { id: '0a000001-0000-4000-8000-000000000001', name: 'Brisa Norte', slug: 'brisa' }
const other = { id: '0b000001-0000-4000-8000-000000000001', name: 'Otra', slug: 'otra' }
const sessionIn = (organization: Session['organization']): Session => ({
  user: { id: brisa.id, name: 'Marta', email: 'marta@brisanorte.example' },
  organization,
  organizations: [brisa, other],
  role: 'owner',
  personId: null,
  grants: [],
  models: 'simulated',
})

let answers: Record<string, unknown>
let requests: (string | null)[][]
beforeEach(() => {
  workIn(null)
  requests = []
  answers = { '/api/session': sessionIn(brisa), '/api/departments': { departments: [] } }
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    requests.push([path, new Headers(init?.headers).get(ORGANIZATION_HEADER)])
    return Response.json(answers[path] ?? { ok: true })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('the company a page works in', () => {
  it('is the one the server says when the page opens, and every request says it from then on', async () => {
    await call('getSession')
    await call('listDepartments')
    expect(requests).toEqual([
      ['/api/session', null],
      ['/api/departments', brisa.id],
    ])
    expect(inThisCompany('/api/events/stream?after=7')).toBe(
      `/api/events/stream?after=7&organization=${brisa.id}`,
    )
  })

  it('stays the same when another window moves to another one', async () => {
    await call('getSession')
    answers['/api/session'] = sessionIn(other)
    await call('getSession')
    await call('listDepartments')
    expect(requests.map(([, company]) => company)).toEqual([null, brisa.id, brisa.id])
  })
})

describe('why the office cannot be shown', () => {
  const failure = (code: ApiCallError['code']) => new ApiCallError(code, 'x')

  it('is not the same without signing in, out of the company or without one', () => {
    expect(whyOut(undefined, failure('unauthenticated'))).toBe('signed-out')
    expect(whyOut(sessionIn(brisa), failure('not_member'))).toBe('no-access')
    expect(whyOut(sessionIn(null), null)).toBe('no-company')
  })

  it('is none of them while it loads, when the server fails or when everything is right', () => {
    expect(whyOut(undefined, null)).toBeNull()
    expect(whyOut(undefined, failure('internal'))).toBeNull()
    expect(whyOut(sessionIn(brisa), failure('offline'))).toBeNull()
    expect(whyOut(sessionIn(brisa), null)).toBeNull()
  })
})

describe('being somebody else, or in another company', () => {
  const invitationId = brisa.id
  const changes: [EndpointName, object | undefined, unknown][] = [
    ['signIn', { body: { email: 'marta@brisanorte.example', password: 'x' } }, { ok: true }],
    ['signOut', undefined, { ok: true }],
    [
      'choosePassword',
      { body: { token: 'k'.repeat(43), name: null, password: 'brisa-norte' } },
      { next: null },
    ],
    ['createOrganization', { body: { name: 'Otra' } }, sessionIn(other)],
    ['switchOrganization', { body: { organizationId: other.id } }, sessionIn(other)],
    ['acceptInvitation', { params: { invitationId } }, { ok: true }],
  ]

  it.each(changes)(
    'starts the page again after %s, and reuses nothing',
    async (name, input, answer) => {
      const assign = vi.fn()
      vi.stubGlobal('window', { location: { assign } })
      vi.stubGlobal('fetch', async (path: string) => {
        requests.push([path])
        return Response.json(answer)
      })
      const change = new MutationObserver(new QueryClient(), write(name) as object)
      await change.mutate(input as never)
      expect(assign.mock.calls).toEqual([['/']])
      expect(requests).toHaveLength(1)
    },
  )

  it('goes on to where one was going: what the mail says, or what the page asks for', async () => {
    const assign = vi.fn()
    vi.stubGlobal('window', { location: { assign } })
    const change = async (options: object, input: object) =>
      new MutationObserver(new QueryClient(), options).mutate(input as never)
    const body = { token: 'k'.repeat(43), name: null, password: 'brisa-norte' }
    answers['/api/account/password'] = { next: '/invitacion/7' }
    await change(write('choosePassword'), { body })
    await change(write('signIn', { next: '/invitacion/8' }), {
      body: { email: 'marta@brisanorte.example', password: 'x' },
    })
    expect(assign.mock.calls).toEqual([['/invitacion/7'], ['/invitacion/8']])
  })
})

describe('the other windows of the same browser', () => {
  let assign: ReturnType<typeof vi.fn>
  let otherWindow: BroadcastChannel
  let heard: Mock<() => void>
  let stop: () => void
  beforeEach(() => {
    assign = vi.fn()
    heard = vi.fn<() => void>()
    vi.stubGlobal('window', { location: { assign } })
    stop = followOtherWindows()
    otherWindow = new BroadcastChannel('parlix-account')
    otherWindow.onmessage = heard
  })
  afterEach(() => {
    stop()
    otherWindow.close()
  })
  /** Long enough for a message to arrive, if there is one. */
  const aMoment = () => new Promise((resolve) => setTimeout(resolve, 50))

  it.each<[EndpointName, object | undefined, unknown, number]>([
    ['signIn', { body: { email: 'marta@brisanorte.example', password: 'x' } }, { ok: true }, 1],
    ['signOut', undefined, { ok: true }, 1],
    [
      'choosePassword',
      { body: { token: 'k'.repeat(43), name: null, password: 'brisa-norte' } },
      { next: '/invitacion/7' },
      1,
    ],
    ['switchOrganization', { body: { organizationId: other.id } }, sessionIn(other), 0],
  ])('hear about %s only if it changes who is signed in', async (name, input, answer, times) => {
    vi.stubGlobal('fetch', async () => Response.json(answer))
    const change = new MutationObserver(new QueryClient(), write(name) as object)
    await change.mutate(input as never)
    await aMoment()
    expect(heard).toHaveBeenCalledTimes(times)
    expect(assign, 'esta va a donde iba, y una sola vez').toHaveBeenCalledOnce()
  })

  it('make this one start again, or it would say a name and act with another', async () => {
    otherWindow.postMessage(null)
    await aMoment()
    expect(assign.mock.calls).toEqual([['/']])
  })

  it('are found out anyway when the server says that it is somebody else', async () => {
    await call('getSession')
    await call('getSession')
    expect(assign).not.toHaveBeenCalled()
    const laura = { id: other.id, name: 'Laura', email: 'laura@brisanorte.example' }
    answers['/api/session'] = { ...sessionIn(brisa), user: laura }
    await call('getSession')
    expect(assign.mock.calls).toEqual([['/']])
  })
})
