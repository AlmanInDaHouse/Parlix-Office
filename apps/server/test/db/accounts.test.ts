import { ApiError, endpoints, Session } from '@office/contracts/api'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createAuth, forgetExpired } from '../../src/accounts/index.ts'
import {
  account,
  accountLink,
  accountOutbox,
  attempt,
  session,
  user,
} from '../../src/accounts/tables.ts'
import {
  accountMails,
  type Browser,
  createAccount,
  linkIn,
  openTestApp,
  PASSWORD,
  type TestApp,
  tokenIn,
  WEB,
} from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
let app: TestApp
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const SIGN_IN = endpoints.signIn.path
let count = 0
const newAddress = () => `ana.${++count}@prueba.example`
const findUser = async (email: string) =>
  (await test.accounts.db.select().from(user).where(eq(user.email, email)))[0]

/** Asks for a link and takes it from the mail, as whoever has the inbox. */
async function linkTo(email: string, next?: string) {
  const asked = await app.browser().call('requestAccountLink', {
    body: { email, ...(next !== undefined && { next }) },
  })
  if (asked.status !== 200) throw new Error(`No se ha pedido el enlace: ${asked.status}`)
  return tokenIn((await accountMails(test, email)).at(-1))
}
const choose = (
  browser: Browser,
  token: string,
  { name = null, password = PASSWORD }: { name?: string | null; password?: string } = {},
) => browser.call('choosePassword', { body: { token, name, password } })
const look = (token: string) => app.browser().call('openAccountLink', { body: { token } })

describe('a password', () => {
  it('is chosen by whoever opens the mail, and with it a new account begins', async () => {
    const [email, browser] = [newAddress(), app.browser()]
    const asked = await app.browser().call('requestAccountLink', { body: { email } })
    expect(asked).toMatchObject({ status: 200, data: { ok: true } })
    expect(asked.headers.getSetCookie()).toEqual([])
    expect(await findUser(email), 'todavía no hay cuenta').toBeUndefined()

    const [mail, ...rest] = await accountMails(test, email)
    expect(rest).toEqual([])
    expect(mail?.subject).toContain('Parlix Office')
    expect(linkIn(mail)).toMatch(new RegExp(`^${WEB}/cuenta#[\\w-]{43}$`))
    const token = tokenIn(mail)
    for (const _twice of [1, 2]) expect((await look(token)).data).toEqual({ email, name: null })

    const chosen = await choose(browser, token, { name: '  Ana Prueba ' })
    expect(chosen).toMatchObject({ status: 200, data: { next: null } })
    const { data } = await browser.call('getSession')
    expect(Session.parse(data)).toEqual({
      user: { id: (await findUser(email))?.id, name: 'Ana Prueba', email },
      organization: null,
      organizations: [],
      role: null,
      personId: null,
      grants: [],
      models: 'simulated',
    })
    expect((await app.browser().signIn(email)).status).toBe(200)
  })

  it('goes on to the page it was asked for, although the mail is opened somewhere else', async () => {
    const email = newAddress()
    const token = await linkTo(email, '/invitacion/7')
    const [mail] = await accountMails(test, email)
    expect(JSON.stringify(mail)).not.toContain('invitacion')
    expect((await choose(app.browser(), token, { name: 'Ana' })).data).toEqual({
      next: '/invitacion/7',
    })
    for (const next of [
      'https://malo.example',
      '//malo.example',
      '/\\malo.example',
      'javascript:alert(1)',
    ]) {
      const body = { email: newAddress(), next }
      const { status, error } = await app.browser().call('requestAccountLink', { body })
      expect([status, error?.code], next).toEqual([400, 'invalid'])
    }
  })

  it('can be chosen again when it is forgotten, and that closes what was open', async () => {
    const { email, userId, browser: old } = await app.signedIn({ name: 'Laura' })
    const { browser: neighbour } = await app.signedIn()
    expect((await old.call('getSession')).status).toBe(200)
    const token = await linkTo(email)
    expect((await look(token)).data).toEqual({ email, name: 'Laura' })
    expect((await old.call('getSession')).status, 'mirar no cierra nada').toBe(200)

    const browser = app.browser()
    const password = 'otra-clave-distinta'
    expect((await choose(browser, token, { name: 'Otro nombre', password })).status).toBe(200)
    expect((await browser.call('getSession')).data.user).toEqual({
      id: userId,
      name: 'Laura',
      email,
    })
    expect((await old.call('getSession')).status).toBe(401)
    expect((await neighbour.call('getSession')).status, 'a nadie más se le cierra').toBe(200)
    expect((await app.browser().signIn(email)).status, 'la de antes ya no vale').toBe(401)
    expect((await app.browser().signIn(email, password)).status).toBe(200)
  })

  describe('leaves outside whoever was getting in with the old one at that very moment', () => {
    /** Stops at a step of the database whoever gets to it, until `open`. */
    async function porterAt(step: string) {
      const [admin, porter] = [await test.connect('admin'), await test.connect('admin')]
      await admin.query(`
        CREATE FUNCTION auth.wait_for_porter() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN PERFORM pg_advisory_xact_lock_shared(4242); RETURN NEW; END $$;
        CREATE ${step} FOR EACH ROW EXECUTE FUNCTION auth.wait_for_porter()`)
      await porter.query('SELECT pg_advisory_lock(4242)')
      return {
        /** How many are stopped, by the porter or by somebody who is. */
        async waiting() {
          const { rows } = await admin.query(`
            SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`)
          return rows.length
        },
        open: () => porter.query('SELECT pg_advisory_unlock_all()'),
        async leave() {
          await porter.query('SELECT pg_advisory_unlock_all()')
          await admin.query('DROP FUNCTION auth.wait_for_porter() CASCADE')
        },
      }
    }

    it('with their password checked and their session about to open', async () => {
      const { email } = await createAccount(test)
      const token = await linkTo(email)
      const porter = await porterAt('TRIGGER porter BEFORE INSERT ON auth.session')
      try {
        const [thief, owner] = [app.browser(), app.browser()]
        const entering = thief.signIn(email)
        await expect.poll(porter.waiting).toBe(1)
        const choosing = choose(owner, token, { password: 'otra-clave-distinta' })
        await expect.poll(porter.waiting).toBe(2)
        await porter.open()

        expect((await choosing).status).toBe(200)
        expect((await owner.call('getSession')).status).toBe(200)
        expect((await entering).status).toBe(401)
        expect((await thief.call('getSession')).status).toBe(401)
      } finally {
        await porter.leave()
      }
    })

    it('with the new one about to be written, when the old one still opens', async () => {
      const { email, userId } = await createAccount(test)
      const token = await linkTo(email)
      const admin = await test.connect('admin')
      // Whoever writes the password has to wait, and whoever reads it does not.
      await admin.query('BEGIN')
      await admin.query('SELECT FROM auth.account WHERE user_id = $1 FOR SHARE', [userId])
      const [thief, owner] = [app.browser(), app.browser()]
      const choosing = choose(owner, token, { password: 'otra-clave-distinta' })
      const waiting = "SELECT FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'"
      await expect
        .poll(async () => (await admin.query(waiting, [test.config.name])).rowCount)
        .toBe(1)
      expect((await thief.signIn(email)).status).toBe(200)
      await admin.query('COMMIT')

      expect((await choosing).status).toBe(200)
      expect((await owner.call('getSession')).status).toBe(200)
      expect((await thief.call('getSession')).status).toBe(401)
    })

    it('with the new one chosen, the sessions closed and all of it about to be saved', async () => {
      const { email } = await createAccount(test)
      const token = await linkTo(email)
      const porter = await porterAt(
        'CONSTRAINT TRIGGER porter AFTER UPDATE ON auth.account DEFERRABLE INITIALLY DEFERRED',
      )
      try {
        const [thief, owner] = [app.browser(), app.browser()]
        const choosing = choose(owner, token, { password: 'otra-clave-distinta' })
        await expect.poll(porter.waiting).toBe(1)
        // The old one is still good for whoever asks now, and their session is nobody's to close.
        const entering = thief.signIn(email)
        await Promise.race([entering, expect.poll(porter.waiting).toBe(2)])
        await porter.open()

        expect((await choosing).status).toBe(200)
        expect((await owner.call('getSession')).status).toBe(200)
        expect((await entering).status).toBe(401)
        expect((await thief.call('getSession')).status).toBe(401)
      } finally {
        await porter.leave()
      }
    })
  })

  it('cannot be left ready by somebody else for the owner to confirm', async () => {
    const [email, stranger] = [newAddress(), app.browser()]
    const left = { name: 'Una intrusa', password: 'la-clave-de-la-intrusa' }
    const { status } = await stranger.request('POST', endpoints.requestAccountLink.path, {
      email,
      ...left,
    })
    expect(status, 'pedir el enlace no admite nada más que el correo').toBe(400)
    // Not even through the door of Better Auth, which is closed: it does not depend on one bolt.
    const inside = await app.auth.pass('/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: WEB },
      body: JSON.stringify({ email, ...left }),
    })
    expect(inside.status).toBe(400)
    expect(await findUser(email)).toBeUndefined()

    await stranger.call('requestAccountLink', { body: { email } })
    const [first, second] = [await linkTo(email), await linkTo(email)]
    await choose(app.browser(), second, { name: 'Ana' })
    expect((await look(first)).status).toBe(404)
    expect((await stranger.signIn(email, left.password)).status).toBe(401)
    expect((await findUser(email))?.name).toBe('Ana')
  })
})

describe('whoever asks for a link', () => {
  it('does not find out whether the address has an account; only whoever opens the mail', async () => {
    const [{ email: known }, unknown] = [await createAccount(test), newAddress()]
    const ask = (email: string) =>
      app.browser().call('requestAccountLink', { body: { email, next: '/con/pista' } })
    // At the same time as well: what two of them do at once must not tell either.
    const answers = await Promise.all([known, unknown, known, unknown].map(ask))
    const said = answers.map(({ status, data, headers }) =>
      JSON.stringify([status, data, [...headers]]),
    )
    expect(new Set(said).size, said.join('\n')).toBe(1)
    expect(answers[0]?.status).toBe(200)

    const [toKnown, toUnknown] = [
      await accountMails(test, known),
      await accountMails(test, unknown),
    ]
    expect([toKnown.length, toUnknown.length]).toEqual([2, 2])
    expect(toKnown[0]?.text).toMatch(/no ha cambiado nada/i)
    expect(toKnown[0]?.text).toMatch(/otra contraseña/i)
    expect(toUnknown[0]?.text).not.toMatch(/no ha cambiado nada|otra contraseña/i)
    expect(JSON.stringify([toKnown, toUnknown])).not.toContain('pista')
  })

  it('writes the address as it likes, and it is always the same account', async () => {
    const { email } = await createAccount(test)
    const body = { email: email.toUpperCase() }
    expect((await app.browser().call('requestAccountLink', { body })).status).toBe(200)
    expect(await accountMails(test, email)).toHaveLength(1)
  })

  it('cannot fill an inbox, and it says the same whether it has an account or not', async () => {
    const { email } = await createAccount(test)
    for (const target of [email, newAddress()]) {
      const results = []
      for (let i = 0; i < 7; i++) {
        const body = { email: target }
        results.push(await app.browser().call('requestAccountLink', { body }))
      }
      expect(results.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 429, 429])
      expect(results[6]?.error?.message).toMatch(/60 minutos/)
      expect(await accountMails(test, target)).toHaveLength(5)
    }
  })

  it('cannot do it to many from the same place either', async () => {
    const browser = app.browser()
    const addresses = Array.from({ length: 12 }, newAddress)
    const results = []
    for (const email of addresses) {
      results.push(await browser.call('requestAccountLink', { body: { email } }))
    }
    expect(results.map(({ status }) => status)).toEqual([...Array(10).fill(200), 429, 429])
    expect(results[11]?.error?.message).toMatch(/segundos/)
    for (const email of addresses.slice(10)) expect(await accountMails(test, email)).toEqual([])
  })

  it('finds out when what they write is not an address', async () => {
    const { status, data } = await app
      .browser()
      .request('POST', endpoints.requestAccountLink.path, { email: 'ana' })
    const { error } = ApiError.parse(data)
    expect([status, error.code, error.issues?.[0]?.path]).toEqual([400, 'invalid', ['email']])
    expect(error.issues?.[0]?.message).not.toMatch(/invalid|expected|string|small/i)
  })
})

describe('a link', () => {
  const gone = { status: 404, error: { code: 'not_found' } }

  it('is worth nothing once it is used, when it expires or if somebody makes it up', async () => {
    const lateAddress = newAddress()
    const [used, late] = [await linkTo(newAddress()), await linkTo(lateAddress)]
    expect((await choose(app.browser(), used, { name: 'Ana' })).status).toBe(200)
    await test.accounts.db
      .update(accountLink)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(accountLink.email, lateAddress))

    const said = new Set<string>()
    for (const token of [used, late, 'x'.repeat(43)]) {
      const [looked, chosen] = [await look(token), await choose(app.browser(), token)]
      expect(looked).toMatchObject(gone)
      expect(chosen).toMatchObject(gone)
      expect(chosen.headers.getSetCookie()).toEqual([])
      said.add(JSON.stringify(looked.data)).add(JSON.stringify(chosen.data))
    }
    expect(said.size, 'sin decir qué le ha pasado').toBe(1)
    expect(await findUser(lateAddress)).toBeUndefined()
  })

  it('lasts an hour', async () => {
    const email = newAddress()
    await linkTo(email)
    const [row] = await test.accounts.db
      .select()
      .from(accountLink)
      .where(eq(accountLink.email, email))
    const minutes = ((row?.expiresAt.getTime() ?? 0) - Date.now()) / 60_000
    expect(minutes).toBeGreaterThan(58)
    // The clock of Postgres is not quite ours.
    expect(minutes).toBeLessThan(60.1)
  })

  it('takes with it the others of that address, and of nobody else', async () => {
    const [email, other] = [newAddress(), newAddress()]
    const [first, second, theirs] = [await linkTo(email), await linkTo(email), await linkTo(other)]
    expect((await choose(app.browser(), first, { name: 'Ana' })).status).toBe(200)
    expect(await look(second)).toMatchObject(gone)
    expect((await look(theirs)).data).toEqual({ email: other, name: null })
  })

  it('makes one account with one password, although two are used at the same time', async () => {
    for (let round = 0; round < 5; round++) {
      const email = newAddress()
      const tokens = [await linkTo(email), await linkTo(email)]
      const results = await Promise.all(
        tokens.map((token, i) =>
          choose(app.browser(), token, { name: `Ana ${i}`, password: `la-clave-numero-${i}` }),
        ),
      )
      expect(results.map(({ status }) => status).sort()).toEqual([200, 404])
      const winner = results.findIndex(({ status }) => status === 200)
      expect((await findUser(email))?.name).toBe(`Ana ${winner}`)
      const enter = (i: number) => app.browser().signIn(email, `la-clave-numero-${i}`)
      expect((await enter(winner)).status).toBe(200)
      expect((await enter(1 - winner)).status).toBe(401)
    }
  })

  it('works once, although it arrives several times at once', async () => {
    const { email } = await createAccount(test)
    const token = await linkTo(email)
    const passwords = ['la-primera-clave', 'la-segunda-clave', 'la-tercera-clave']
    const results = await Promise.all(
      passwords.map((password) => choose(app.browser(), token, { password })),
    )
    expect(results.map(({ status }) => status).sort()).toEqual([200, 404, 404])
    const enter = await Promise.all(
      passwords.map((password) => app.browser().signIn(email, password)),
    )
    expect(enter.map(({ status }) => status)).toEqual(
      results.map(({ status }) => (status === 200 ? 200 : 401)),
    )
  })

  it.each([
    ['a new account without a name', { name: null }, 'name'],
    ['a blank name', { name: '  ' }, 'name'],
    ['a name that breaks the line', { name: 'Ana\nBcc: x' }, 'name'],
    ['a short password', { password: 'corta' }, 'password'],
    ['a field nobody asked for', { emailVerified: true }, undefined],
  ])('is still worth the same after being told about %s', async (_what, wrong, field) => {
    const email = newAddress()
    const token = await linkTo(email)
    const right = { token, name: 'Ana', password: PASSWORD }
    const refused = await app
      .browser()
      .request('POST', endpoints.choosePassword.path, { ...right, ...wrong })
    const { error } = ApiError.parse(refused.data)
    expect([refused.status, error.code, error.issues?.[0]?.path[0]]).toEqual([
      400,
      'invalid',
      field,
    ])
    expect(error.issues?.[0]?.message).not.toMatch(/invalid|expected|string|small/i)
    expect(await findUser(email)).toBeUndefined()
    expect((await choose(app.browser(), token, { name: 'Ana' })).status).toBe(200)
  })

  it('is not written down anywhere but in its mail', async () => {
    const email = newAddress()
    const token = await linkTo(email)
    const kept = {
      links: await test.accounts.db.select().from(accountLink),
      keys: await test.accounts.db
        .select({ key: accountOutbox.idempotencyKey })
        .from(accountOutbox),
    }
    expect(JSON.stringify(kept)).toContain(email)
    expect(JSON.stringify(kept)).not.toContain(token)
  })
})

describe('a failure of the database', () => {
  const failing = (step: string): [string, string] => [
    `CREATE FUNCTION auth.fail() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN RAISE EXCEPTION 'falla con %', NEW; END $$;
     CREATE TRIGGER fail BEFORE ${step} FOR EACH ROW EXECUTE FUNCTION auth.fail()`,
    'DROP FUNCTION auth.fail() CASCADE',
  ]
  const rename = (from: string, to: string) =>
    `ALTER TABLE auth.session RENAME COLUMN ${from} TO ${to}`
  type Someone = { browser: Browser; email: string; token: string }

  it.each<[string, [string, string], (who: Someone) => Promise<{ status: number }>]>([
    [
      'the mail with the link is written',
      failing('INSERT ON auth.outbox'),
      ({ browser, email }) => browser.call('requestAccountLink', { body: { email } }),
    ],
    [
      'the password is chosen',
      failing('UPDATE ON auth.account'),
      ({ browser, token }) => choose(browser, token, { password: 'otra-clave-distinta' }),
    ],
    [
      'a session opens',
      failing('INSERT ON auth.session'),
      ({ browser, email }) => browser.signIn(email),
    ],
    [
      'a session is looked up',
      [rename('token', 'other'), rename('other', 'token')],
      ({ browser }) => browser.call('getSession'),
    ],
  ])(
    'is told in the console, and not what it was about, when %s',
    async (_when, [breaks, mends], act) => {
      const { email, userId, browser } = await app.signedIn()
      const token = await linkTo(email)
      const admin = await test.connect('admin')
      const written = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')]
      for (const one of written) one.mockImplementation(() => {})
      await admin.query(breaks)
      const { status } = await act({ browser, email, token }).finally(() => admin.query(mends))
      const said = written.flatMap((one) => one.mock.calls.flat().map(String)).join('\n')
      for (const one of written) one.mockRestore()
      expect(status).toBe(500)
      // What failed, with $1 where the data goes, its code and where it was.
      expect(said).toMatch(/^ {4}(insert into|update|select) .*\$1/im)
      expect(said).toMatch(/code (P0001|42703)/)
      expect(said).toMatch(/^ {4}at .*:\d+:\d+\)?$/m)

      const kept = await admin.query<{ secret: string }>(`
      SELECT password AS secret FROM auth.account UNION SELECT token FROM auth.session
      UNION SELECT token_hash FROM auth.account_link`)
      for (const secret of [email, userId, token, ...kept.rows.map((row) => row.secret)]) {
        expect(said).not.toContain(secret)
      }
      // Nor what never got to be saved: tokens and hashes are longer than any word of a query.
      const words = said.split('\n').filter((line) => !/^\s+at /.test(line))
      expect(words.join('\n')).not.toMatch(/[\w-]{32}/)
    },
  )
})

describe('without having signed in', () => {
  it('asks who you are before looking at what you send', async () => {
    const browser = app.browser()
    for (const [method, path] of [
      ['PUT', '/api/office/plan'],
      ['POST', '/api/organizations'],
      ['PUT', '/api/session/organization'],
      ['POST', '/api/auth/sign-out'],
    ] as const) {
      const { status, error } = await browser.request(method, path, { nada: 'de esto vale' })
      expect([status, error?.code], path).toEqual([401, 'unauthenticated'])
    }
  })

  it('explains a request that arrives broken, instead of failing', async () => {
    const send = (body: string | Uint8Array<ArrayBuffer>, type = 'application/json') =>
      app.send(SIGN_IN, {
        method: 'POST',
        headers: { origin: WEB, 'content-type': type },
        body,
      })
    const fine = JSON.stringify({ email: 'ana@prueba.example', password: 'da-lo-mismo-cual' })
    const broken = {
      code: 'invalid',
      message: 'La petición no se entiende.',
    }
    for (const [body, type] of [
      ['{"email":"ana@prueba.example","pass', 'application/json'],
      ['', 'application/json'],
      [new Uint8Array([0x22, 0xff, 0x22]), 'application/json'],
      [fine, 'text/plain'],
      [fine, 'application/x-www-form-urlencoded'],
    ] as const) {
      const response = await send(body, type)
      expect([response.status, await response.json()], `${type}: ${body}`).toEqual([
        400,
        { error: broken },
      ])
    }
    for (const body of ['[]', 'null', '7', '"ana"']) {
      const response = await send(body)
      const { error } = ApiError.parse(await response.json())
      expect([response.status, error.code], body).toEqual([400, 'invalid'])
    }
    for (const type of ['application/json; charset=utf-8', 'Application/JSON']) {
      expect((await send(fine, type)).status, type).toBe(401)
    }
  })

  it('leaves nothing in the browser for whoever sits down next', async () => {
    const { browser } = await app.signedIn()
    for (const path of ['/api/session', '/api/office/plan', '/api/nada']) {
      expect((await browser.raw('GET', path)).headers.get('cache-control'), path).toBe('no-store')
    }
  })
})

describe('signing in', () => {
  it('says the same for a wrong password and for an address nobody has', async () => {
    const { email } = await createAccount(test)
    const browser = app.browser()
    const wrong = await browser.signIn(email, 'otra-clave-distinta')
    const nobody = await browser.signIn('nadie@prueba.example')
    expect(wrong).toMatchObject({ status: 401, error: { code: 'unauthenticated' } })
    expect(nobody.data).toEqual(wrong.data)
    expect(browser.cookies.size).toBe(0)
  })

  it('is only for an address that somebody has shown to be theirs', async () => {
    const { email, userId } = await createAccount(test)
    await test.accounts.db.update(user).set({ emailVerified: false }).where(eq(user.id, userId))
    const { status, error } = await app.browser().signIn(email)
    expect([status, error?.code]).toEqual([401, 'unauthenticated'])
    expect((await choose(app.browser(), await linkTo(email))).status).toBe(200)
    expect((await app.browser().signIn(email)).status).toBe(200)
  })

  it('keeps the session where scripts and other sites cannot reach it', async () => {
    const { email, userId } = await createAccount(test)
    const response = await app.browser().raw('POST', SIGN_IN, { email, password: PASSWORD })
    const cookies = response.headers.getSetCookie()
    expect(cookies).toHaveLength(1)
    expect(cookies[0]).toMatch(/^parlix\.session_token=/)
    for (const attribute of ['HttpOnly', 'SameSite=Lax', 'Path=/']) {
      expect(cookies[0]?.toLowerCase()).toContain(attribute.toLowerCase())
    }
    const [saved] = await test.accounts.db.select().from(session).where(eq(session.userId, userId))
    const body = await response.text()
    expect(body).toBe('{"ok":true}')
    expect(saved).toMatchObject({ ipAddress: null, userAgent: null })
  })

  it('asks for a secure cookie as soon as the web is not on this computer', () => {
    const auth = createAuth({
      accounts: test.accounts,
      webOrigin: 'https://oficina.example',
      secret: 'x'.repeat(40),
    })
    expect(auth.cookie.attributes.secure).toBe(true)
    expect(auth.cookie.name).toMatch(/^__Secure-/)
  })

  it('ends when you sign out, even for whoever kept the cookie', async () => {
    const { browser } = await app.signedIn()
    const thief = app.browser()
    for (const [name, value] of browser.cookies) thief.cookies.set(name, value)
    expect((await thief.call('getSession')).status).toBe(200)
    expect((await browser.call('signOut')).status).toBe(200)
    expect(browser.cookies.size).toBe(0)
    expect((await thief.call('getSession')).status).toBe(401)
  })

  it('ends by itself, and a cookie somebody has touched is worth nothing', async () => {
    const { browser, userId } = await app.signedIn()
    const [name = '', value = ''] = [...browser.cookies][0] ?? []
    const forger = app.browser()
    forger.cookies.set(
      name,
      value.replace(/^./, (first) => (first === 'a' ? 'b' : 'a')),
    )
    expect((await forger.call('getSession')).status).toBe(401)

    await test.accounts.db
      .update(session)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(session.userId, userId))
    expect((await browser.call('getSession')).status).toBe(401)
  })
})

describe('guessing passwords', () => {
  it('stops from one place, and does not shut the door to the owner in another', async () => {
    const { email } = await createAccount(test)
    const guesser = app.browser()
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) {
      statuses.push((await guesser.signIn(email, `intento-numero-${i}`)).status)
    }
    expect(statuses).toEqual([...Array(10).fill(401), 429, 429])
    const right = await guesser.signIn(email.toUpperCase())
    expect(right).toMatchObject({ status: 429, error: { code: 'rate_limited' } })
    expect(right.error?.message).toMatch(/15 minutos/)
    expect(right.error?.message, 'por donde salir').toMatch(/pide un enlace/)

    expect((await app.browser().signIn(email)).status, 'la dueña, desde su casa').toBe(200)
    expect((await guesser.signIn(email)).status, 'y a quien adivina no le abre').toBe(429)
    const other = await createAccount(test)
    expect((await guesser.signIn(other.email)).status, 'los demás siguen entrando').toBe(200)
  })

  it('stops as well when it comes from everywhere at once', async () => {
    const { email } = await createAccount(test)
    // What a hundred attempts from many places leave, without waiting for a hundred passwords.
    for (let i = 0; i < 99; i++) await app.auth.limits.count('sign-in/account', email)
    expect((await app.browser().signIn(email)).status).toBe(200)
    const { status, error } = await app.browser().signIn(email)
    expect([status, error?.code]).toEqual([429, 'rate_limited'])
    expect(error?.message).toMatch(/pide un enlace/)
  })

  it('does not use up the attempts of an account from a place that is already stopped', async () => {
    const { email } = await createAccount(test)
    for (let i = 0; i < 88; i++) await app.auth.limits.count('sign-in/account', email)
    const guesser = app.browser()
    for (let i = 0; i < 18; i++) await guesser.signIn(email, `intento-numero-${i}`)
    expect((await app.browser().signIn(email)).status, 'van 99, y no 107').toBe(200)
  })

  it('counts attempts at the same time one by one', async () => {
    const { email } = await createAccount(test)
    const guesser = app.browser()
    const results = await Promise.all(
      Array.from({ length: 14 }, () => guesser.signIn(email, 'a-la-vez-todas')),
    )
    expect(results.filter(({ status }) => status === 429)).toHaveLength(4)
  })

  it('forgets the attempts when the person gets in, and keeps no name of who tried', async () => {
    const { email } = await createAccount(test)
    const browser = app.browser()
    for (let i = 0; i < 9; i++) await browser.signIn(email, 'me-he-equivocado')
    expect((await browser.signIn(email)).status).toBe(200)
    expect((await browser.signIn(email, 'otra-vez-mal')).status).toBe(401)
    const kept = await test.accounts.db.select().from(attempt)
    expect(kept.length).toBeGreaterThan(0)
    expect(JSON.stringify(kept)).not.toMatch(/@|\d+\.\d+\.\d+\.\d+/)
  })

  it('leaves the way open to choosing another password', async () => {
    const { email } = await createAccount(test)
    const browser = app.browser()
    for (let i = 0; i < 11; i++) await browser.signIn(email, 'no-me-acuerdo')
    const password = 'esta-si-la-apunto'
    expect((await choose(browser, await linkTo(email), { password })).status).toBe(200)
    await browser.call('signOut')
    expect((await browser.signIn(email, password)).status).toBe(200)
  })

  it('stops one address that tries many accounts', async () => {
    const browser = app.browser()
    const statuses: number[] = []
    for (let i = 0; i < 22; i++) {
      statuses.push((await browser.signIn(`alguien.${i}@prueba.example`)).status)
    }
    expect(statuses.slice(0, 20).every((status) => status === 401)).toBe(true)
    expect(statuses.slice(20)).toEqual([429, 429])
    const { error } = await browser.signIn('otro@prueba.example')
    expect(error).toMatchObject({ code: 'rate_limited' })
    expect(error?.message).toMatch(/segundos/)

    const disguised = await browser.request(
      'POST',
      SIGN_IN,
      { email: 'otro@prueba.example', password: PASSWORD },
      { 'x-forwarded-for': '1.2.3.4', 'x-parlix-address': '1.2.3.4' },
    )
    expect(disguised.status, 'una cabecera no cambia de dónde viene').toBe(429)
  })

  it('counts apart those who come through our web, which says who each one is', async () => {
    const through = async (forwarded: string) => {
      const browser = app.browser('127.0.0.1')
      const body = { email: 'nadie@prueba.example', password: PASSWORD }
      return (await browser.request('POST', SIGN_IN, body, { 'x-forwarded-for': forwarded })).status
    }
    const [guesser, neighbour] = ['192.168.1.33', '192.168.1.34']
    for (let i = 0; i < 20; i++) await through(guesser)
    expect(await through(guesser)).toBe(429)
    expect(await through(neighbour)).toBe(401)
    // The web writes it at the end. What was there before, anybody can have written.
    expect(await through(`${neighbour}, ${guesser}`)).toBe(429)
  })
})

describe('writing from another site', () => {
  it.each([
    ['another site', { origin: 'https://malo.example' }],
    ['a page without origin', { origin: 'null' }],
    ['another port of this computer', { origin: 'http://localhost:9999' }],
    ['the same name with another protocol', { origin: 'https://localhost:5173' }],
  ])('is refused when it comes from %s, with a session or without', async (_case, headers) => {
    const { browser } = await app.signedIn()
    const signOut = await browser.request('POST', '/api/auth/sign-out', undefined, headers)
    expect(signOut).toMatchObject({ status: 403, error: { code: 'forbidden' } })
    const plan = await browser.request('PUT', '/api/office/plan', {}, headers)
    expect(plan).toMatchObject({ status: 403, error: { code: 'forbidden' } })
    expect((await browser.call('getSession')).status, 'la sesión sigue abierta').toBe(200)

    const { email } = await createAccount(test)
    const signIn = { email, password: PASSWORD }
    expect((await app.browser().request('POST', SIGN_IN, signIn, headers)).status).toBe(403)
    const body = { token: await linkTo(email), name: null, password: PASSWORD }
    const { path } = endpoints.choosePassword
    expect((await app.browser().request('POST', path, body, headers)).status).toBe(403)
  })

  it('is refused when a cookie comes without saying where from', async () => {
    const { browser } = await app.signedIn()
    const cookie = [...browser.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    const response = await app.send('/api/auth/sign-out', {
      method: 'POST',
      headers: { cookie },
    })
    expect(response.status).toBe(403)
    const crossed = await app.send(SIGN_IN, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: '{}',
    })
    expect(crossed.status).toBe(403)
  })
})

describe('what is over', () => {
  it('is forgotten: nothing says when each person was here', async () => {
    const [gone, here] = [await app.signedIn(), await app.signedIn()]
    const [oldAddress, address] = [newAddress(), newAddress()]
    await linkTo(oldAddress)
    const token = await linkTo(address)
    const past = { expiresAt: new Date(Date.now() - 1000) }
    const { db } = test.accounts
    await db.update(session).set(past).where(eq(session.userId, gone.userId))
    await db.update(accountLink).set(past).where(eq(accountLink.email, oldAddress))
    await db.insert(attempt).values({ key: 'de-ayer', count: 3, ...past })
    const mailsOf = async (email: string) => (await accountMails(test, email)).length
    // Whether it left or not: nobody can use its link any more.
    await db
      .update(accountOutbox)
      .set({ createdAt: new Date(Date.now() - 61 * 60 * 1000) })
      .where(sql`message ->> 'to' = ${oldAddress}`)
    expect(await mailsOf(oldAddress)).toBe(1)

    await forgetExpired(test.accounts)
    expect([await mailsOf(oldAddress), await mailsOf(address)]).toEqual([0, 1])
    expect(await db.$count(session, eq(session.userId, gone.userId))).toBe(0)
    expect(await db.$count(accountLink, eq(accountLink.email, oldAddress))).toBe(0)
    expect(await db.$count(attempt, eq(attempt.key, 'de-ayer'))).toBe(0)
    expect((await here.browser.call('getSession')).status, 'lo que vale, sigue').toBe(200)
    expect((await look(token)).status).toBe(200)
    expect(await db.$count(account), 'y las cuentas también').toBeGreaterThan(1)
  })
})
