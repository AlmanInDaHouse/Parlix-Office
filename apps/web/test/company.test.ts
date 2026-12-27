import { type EndpointName, ORGANIZATION_HEADER, type Session } from '@office/contracts/api'
import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { call } from '../src/api/client.ts'
import { inThisCompany, workIn } from '../src/api/company.ts'
import { write } from '../src/api/queries.ts'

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
})
