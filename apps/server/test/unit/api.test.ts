import {
  CHAT_STREAM_PATH,
  ChatRequest,
  endpoints,
  inOrganization,
  ORGANIZATION_HEADER,
  type Session,
} from '@office/contracts/api'
import { describe, expect, it } from 'vitest'
import type { Database } from '../../src/db/index.ts'
import { Api } from '../../src/http/api.ts'

const WEB = 'http://localhost:5173'
const ORG = 'f3a1c2d4-0000-4000-8000-000000000001'
const user = { id: 'nuria', name: 'Nuria', email: 'nuria@prueba.example' }
const session: Session = {
  user,
  organization: { id: ORG, name: 'Taller', slug: 'taller' },
  organizations: [],
  role: 'employee',
  personId: null,
  grants: [{ permission: 'agents.chat', departmentIds: null }],
  models: 'simulated',
}

/** The API without anything behind, which writes down what it asks for and when. */
function emptyApi() {
  const steps: string[] = []
  const api = new Api({
    database: {} as Database,
    webOrigin: WEB,
    identify: async ({ headers }) => {
      steps.push('quién es')
      return headers.get('cookie') === 'una'
        ? { sessionId: 's', activeOrganizationId: null, user: { ...user, emailVerified: true } }
        : null
    },
    readSession: async (_identity, organizationId) => {
      steps.push('si está en esa empresa')
      return organizationId === ORG ? session : null
    },
  })
  const send = (path: string, body: object, headers: Record<string, string> = {}) => {
    const text = new TextEncoder().encode(JSON.stringify(body))
    const slow = new ReadableStream(
      {
        pull(controller) {
          steps.push('lo que envía')
          controller.enqueue(text)
          controller.close()
        },
      },
      { highWaterMark: 0 },
    )
    return api.app.request(path, {
      method: 'POST',
      body: slow,
      duplex: 'half',
      headers: { origin: WEB, cookie: 'una', 'content-type': 'application/json', ...headers },
    } as RequestInit)
  }
  return { api, steps, send }
}

const CHAT = { method: 'post', path: CHAT_STREAM_PATH } as const
const chat = inOrganization('/api/agents/7/chat', ORG)
const invitation = {
  email: 'ana@prueba.example',
  role: 'employee',
  managedDepartmentIds: [],
  personId: null,
}
const FRESH = ['quién es', 'lo que envía', 'quién es', 'si está en esa empresa']

describe('every route of a company', () => {
  it('looks at what somebody can do when everything they send has arrived', async () => {
    const { api, steps, send } = emptyApi()
    api.route(endpoints.createInvitation, {}, async () => {
      steps.push('su trabajo')
      throw new Error('hasta aquí')
    })
    const header = { [ORGANIZATION_HEADER]: ORG }
    expect((await send(endpoints.createInvitation.path, invitation, header)).status).toBe(500)
    expect(steps).toEqual([...FRESH, 'su trabajo'])
  })

  it('does the same when it does not answer in JSON, and gets its data checked', async () => {
    const { api, steps, send } = emptyApi()
    api.stream(CHAT, { permission: 'agents.chat', body: ChatRequest }, async (c, context, body) => {
      steps.push('su trabajo')
      return c.text(`${context.orgId} ${c.req.param('agentId')} ${body.text}`)
    })
    const answer = await send(chat, { text: '  hola ' })
    expect([answer.status, await answer.text()]).toEqual([200, `${ORG} 7 hola`])
    expect(steps).toEqual([...FRESH, 'su trabajo'])

    for (const [path, body, status, headers] of [
      [chat, { text: 'hola', nada: 1 }, 400],
      [chat, { text: 'x'.repeat(1024 * 1024) }, 400],
      ['/api/agents/7/chat', { text: 'hola' }, 400, { [ORGANIZATION_HEADER]: ORG }],
      [inOrganization(chat, 'otra'), { text: 'hola' }, 403],
      [chat, { text: 'hola' }, 401, { cookie: '' }],
    ] as [string, object, number, Record<string, string>?][]) {
      expect((await send(path, body, headers)).status, path).toBe(status)
    }
    expect(steps.filter((step) => step === 'su trabajo')).toHaveLength(1)
  })

  it('refuses whoever is inside without the permission it asks for', async () => {
    const { api, send } = emptyApi()
    api.stream(CHAT, { permission: 'members.manage', body: ChatRequest }, async (c) => c.text(''))
    const answer = await send(chat, { text: 'hola' })
    expect([answer.status, await answer.json()]).toMatchObject([
      403,
      { error: { code: 'forbidden' } },
    ])
  })

  it('does not choose between two values of the same thing', async () => {
    const { api } = emptyApi()
    api.route(endpoints.listEvents, {}, async () => ({ events: [], lastSeq: 0 }))
    const ask = (query: string) =>
      api.app.request(`${endpoints.listEvents.path}?${query}`, {
        headers: { cookie: 'una', [ORGANIZATION_HEADER]: ORG },
      })
    expect((await ask('after=1')).status).toBe(200)
    expect((await ask('after=1&after=2')).status).toBe(400)
  })
})

describe('who can call an endpoint', () => {
  it('is said by its contract, and nobody opens one by mistake: it does not compile', () => {
    const { api } = emptyApi()
    // @ts-expect-error It belongs to a company.
    api.open(endpoints.getPlan, async () => ({ current: null }))
    // @ts-expect-error It belongs to a company.
    api.signedIn(endpoints.getPlan, {}, async () => ({ current: null }))
    // @ts-expect-error It needs an account.
    api.open(endpoints.signOut, async () => ({ ok: true }))
    // @ts-expect-error Anybody calls it, so there is no company to look at.
    api.route(endpoints.signIn, {}, async () => ({ ok: true }))
  })
})
