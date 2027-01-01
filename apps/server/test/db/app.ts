import { randomInt, randomUUID } from 'node:crypto'
import { DEFAULT_AVATAR } from '@office/contracts'
import {
  type ApiError,
  type EndpointName,
  type Endpoints,
  EVENT_STREAM_PATH,
  endpoints,
  inOrganization,
  ORGANIZATION_HEADER,
  type Role,
  type Session,
} from '@office/contracts/api'
import { hashPassword } from 'better-auth/crypto'
import type * as z from 'zod'
import { createAuth } from '../../src/accounts/index.ts'
import { account, accountOutbox, member, user } from '../../src/accounts/tables.ts'
import { createEventHub } from '../../src/events/index.ts'
import { createHttpApp } from '../../src/http/server.ts'
import type { OutsideTools } from '../../src/modules/approvals/index.ts'
import { department, departmentManager } from '../../src/modules/org/tables.ts'
import { person } from '../../src/modules/people/tables.ts'
import type { OutgoingMessage } from '../../src/outbox/index.ts'
import { openMemoryStorage, type StoragePort } from '../../src/ports/storage.ts'
import { openFakeReply } from './actions.ts'
import type { TestDatabase } from './harness.ts'

export const WEB = 'http://localhost:5173'
export const PASSWORD = 'una-clave-de-prueba'
let passwordHash: Promise<string> | undefined

/** The whole server with real accounts, as main.ts builds it, without opening a port. */
export async function openTestApp(
  test: TestDatabase,
  {
    devEntry = false,
    outside = openFakeReply().outside,
    storage = openMemoryStorage(),
  }: { devEntry?: boolean; outside?: OutsideTools; storage?: StoragePort } = {},
) {
  const { database, accounts } = test
  const hub = await createEventHub(database)
  const auth = createAuth({ accounts, webOrigin: WEB, secret: 'secreto-'.repeat(6) })
  const app = await createHttpApp({
    database,
    accounts,
    hub,
    auth,
    storage,
    outside,
    webOrigin: WEB,
    models: 'simulated',
    devEntry,
  })
  const send: Send = (path, init, env) =>
    app.fetch(new Request(new URL(path, 'http://localhost'), init), env)
  const browser = (address?: string) => new Browser(send, address)
  /** An account that is already confirmed, in a company or in none, and a browser where it has entered. */
  const signedIn = async (options: AccountOptions = {}) => {
    const created = await createAccount(test, options)
    const client = browser()
    const { status } = await client.signIn(created.email)
    if (status !== 200) throw new Error(`No ha podido entrar: ${status}`)
    return { ...created, browser: client }
  }

  return {
    app,
    send,
    hub,
    auth,
    storage,
    browser,
    signedIn,
    /** A company created the way people do, with two departments, and a way to put people inside. */
    async company(name = 'Taller Sur') {
      const owner = await signedIn({ name: 'Olga Dueña' })
      const { data, status } = await owner.browser.call('createOrganization', { body: { name } })
      const orgId = data.organization?.id
      if (!orgId) throw new Error(`No se ha creado la empresa: ${status}`)
      const [sales, support] = [randomUUID(), randomUUID()]
      await test.database.withOrg(orgId, (tx) =>
        tx.insert(department).values([
          { id: sales, name: 'Ventas', color: '#aa5500' },
          { id: support, name: 'Soporte', color: '#0055aa' },
        ]),
      )
      const join = (role: Role, options: Omit<AccountOptions, 'orgId' | 'role'> = {}) =>
        signedIn({ name: `Cuenta ${role}`, ...options, orgId, role })
      return { orgId, owner, sales, support, join }
    },
    close: () => hub.close(),
  }
}
export type TestApp = Awaited<ReturnType<typeof openTestApp>>
export type TestCompany = Awaited<ReturnType<TestApp['company']>>

export interface AccountOptions {
  name?: string
  orgId?: string
  role?: Role
  /** Departments they run. */
  manages?: string[]
  /** Gives them a record in this department, or in none with `null`. */
  worksIn?: string | null
}

export async function createAccount(test: TestDatabase, options: AccountOptions = {}) {
  const { name = 'Ana Prueba', orgId, role = 'employee', manages = [], worksIn } = options
  passwordHash ??= hashPassword(PASSWORD)
  const userId = randomUUID()
  const email = `${userId.slice(0, 8)}@prueba.example`
  const password = await passwordHash
  await test.accounts.db.transaction(async (tx) => {
    await tx.insert(user).values({ id: userId, name, email, emailVerified: true })
    await tx
      .insert(account)
      .values({ userId, providerId: 'credential', accountId: userId, password })
    if (orgId) await tx.insert(member).values({ organizationId: orgId, userId, role })
  })
  const personId = randomUUID()
  if (orgId && manages.length > 0) {
    await test.accounts.withOrg(orgId, (tx) =>
      tx
        .insert(departmentManager)
        .values(manages.map((departmentId) => ({ departmentId, userId }))),
    )
  }
  if (orgId && worksIn !== undefined) {
    await test.database.withOrg(orgId, (tx) =>
      tx
        .insert(person)
        .values({ id: personId, name, departmentId: worksIn, avatar: DEFAULT_AVATAR, userId }),
    )
  }
  return { userId, name, email, personId: worksIn === undefined ? null : personId }
}

/** A record without an account. */
export async function createRecord(
  test: TestDatabase,
  orgId: string,
  name = 'Rosa Ficha',
  departmentId: string | null = null,
) {
  const id = randomUUID()
  await test.database.withOrg(orgId, (tx) =>
    tx.insert(person).values({ id, name, departmentId, avatar: DEFAULT_AVATAR }),
  )
  return id
}

/** The mails written for accounts, oldest first. */
export async function accountMails(test: TestDatabase, to: string): Promise<OutgoingMessage[]> {
  const rows = await test.accounts.db.select().from(accountOutbox).orderBy(accountOutbox.createdAt)
  return rows.map((row) => row.message).filter((message) => message.to === to)
}

export const linkIn = (message: OutgoingMessage | undefined) => {
  const link = message?.text.match(/https?:\S+/)?.[0]
  if (!link) throw new Error('El correo no lleva ningún enlace')
  return link
}
/** What the page of the link keeps to itself: browsers do not send what goes after the `#`. */
export const tokenIn = (message: OutgoingMessage | undefined) =>
  new URL(linkIn(message)).hash.slice(1)

type Send = (path: string, init: RequestInit, env?: object) => Response | Promise<Response>
export type Result<T = unknown> = {
  status: number
  data: T
  error: ApiError['error'] | null
  headers: Headers
}
type Input<E extends EndpointName> = {
  params?: Record<string, string | number>
  query?: Record<string, string | number>
  body?: Endpoints[E]['body'] extends z.ZodType ? z.input<Endpoints[E]['body']> : undefined
}

/** After these the web starts the page again: what was on it belongs to somebody else, or elsewhere. */
const STARTS_AGAIN: EndpointName[] = [
  'signIn',
  'signOut',
  'choosePassword',
  'createOrganization',
  'switchOrganization',
  'acceptInvitation',
]

/**
 * A page of our web in a browser. It keeps the cookies, says which page each request comes from and
 * remembers the company it works in, as apps/web/src/api does: the one of its first `getSession`.
 */
export class Browser {
  readonly cookies: Map<string, string>
  /** Null until it is asked, and while the person is in none. */
  company: string | null = null
  readonly address: string
  readonly #send: Send

  /** Each one from its own network address, so that the limits of a test do not reach the next. */
  constructor(
    send: Send,
    address = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`,
    cookies = new Map<string, string>(),
  ) {
    this.#send = send
    this.address = address
    this.cookies = cookies
  }

  /** Another page of the same browser: the same person, maybe looking at another company. */
  anotherWindow() {
    return new Browser(this.#send, this.address, this.cookies)
  }

  /** Starts the page again. Without saying a company, the answer is where to begin. */
  open() {
    this.company = null
    return this.call('getSession')
  }

  /** The address of what does not answer in JSON, where the company goes as well. */
  async addressOf(path: string) {
    if (!this.company) await this.open()
    return inOrganization(path, this.company ?? '')
  }

  async raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    const response = await this.#send(
      path,
      {
        method,
        headers: {
          ...(cookie && { cookie }),
          ...(method !== 'GET' && { origin: WEB }),
          ...(body !== undefined && { 'content-type': 'application/json' }),
          ...headers,
        },
        ...(body !== undefined && {
          body: body instanceof ReadableStream ? body : JSON.stringify(body),
          duplex: 'half',
        }),
      },
      { incoming: { socket: { remoteAddress: this.address } } },
    )
    for (const line of response.headers.getSetCookie()) {
      const [, name = '', value = ''] = line.match(/^([^=]+)=([^;]*)/) ?? []
      if (/max-age=0/i.test(line)) this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
    return response
  }

  async request(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    const response = await this.raw(method, path, body, headers)
    const data = (await response.json().catch(() => null)) as { error?: ApiError['error'] } | null
    const { status } = response
    return { status, data, error: data?.error ?? null, headers: response.headers } as Result
  }

  /** Calls an endpoint of the contract by its name, like the web does. */
  async call<E extends EndpointName>(name: E, { params, query, body }: Input<E> = {}) {
    const { access, method, path } = endpoints[name]
    if (access === 'company' && !this.company) await this.open()
    const url = path.replace(/\{(\w+)\}/g, (_match, key: string) => String(params?.[key]))
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(query ?? {})) search.set(key, String(value))
    const result = (await this.request(
      method.toUpperCase(),
      search.size > 0 ? `${url}?${search}` : url,
      body,
      this.company ? { [ORGANIZATION_HEADER]: this.company } : {},
    )) as Result<z.output<Endpoints[E]['response']>>
    if (result.status !== 200) return result
    if (name === 'getSession') this.company ??= (result.data as Session).organization?.id ?? null
    if (STARTS_AGAIN.includes(name)) this.company = null
    return result
  }

  signIn(email: string, password = PASSWORD) {
    return this.call('signIn', { body: { email, password } })
  }
}

/** A body that stops half way. The rest leaves when `meanwhile` is done, once the first half is read. */
export function inTwoHalves(text: string, meanwhile: () => Promise<unknown>) {
  const bytes = new TextEncoder().encode(text)
  const middle = Math.floor(bytes.length / 2)
  let sent = 0
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        if (sent === middle) await meanwhile()
        const next = sent === 0 ? bytes.subarray(0, middle) : bytes.subarray(sent)
        if (next.length === 0) return controller.close()
        sent += next.length
        controller.enqueue(next)
      },
    },
    // Nothing leaves until somebody reads, so the order is always the same.
    { highWaterMark: 0 },
  )
}

/** Opens the live channel and keeps what arrives. `ended` says how long it took to be cut, or null. */
export async function listen(browser: Browser, query = '') {
  const response = await browser.raw('GET', await browser.addressOf(EVENT_STREAM_PATH + query))
  if (response.status !== 200) throw new Error(`El canal responde ${response.status}`)
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
  if (!reader) throw new Error('El canal no tiene cuerpo')
  let text = ''
  let closed = false
  const finished = (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      text += value
    }
    closed = true
  })()
  return {
    text: () => text,
    isClosed: () => closed,
    /** Milliseconds until it is cut, or null when it is still open after waiting. */
    async cutWithin(limit: number) {
      const start = Date.now()
      const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), limit))
      return Promise.race([finished.then(() => Date.now() - start), late])
    },
    close: () => reader.cancel().catch(() => {}),
  }
}
