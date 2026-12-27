import { ApiError, endpoints, Session } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAuth } from '../../src/accounts/index.ts'
import { attempt, session, user } from '../../src/accounts/tables.ts'
import {
  accountMails,
  createAccount,
  linkIn,
  openTestApp,
  PASSWORD,
  type TestApp,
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

const SIGN_UP = endpoints.signUp.path
const SIGN_IN = endpoints.signIn.path
let count = 0
const newcomer = () => ({
  name: 'Ana Prueba',
  email: `ana.${++count}@prueba.example`,
  password: PASSWORD,
})
const findUser = async (email: string) =>
  (await test.accounts.db.select().from(user).where(eq(user.email, email)))[0]

/** Two links to the same address in the same second are the same link, and so the same mail. */
const untilTheNextSecond = () => new Promise((resolve) => setTimeout(resolve, 1100))

/** Follows the link of a mail the way a browser does: through the web, which passes it to the API. */
const follow = (link: string) => {
  expect(link.startsWith(`${WEB}/api/`), link).toBe(true)
  return app.browser().raw('GET', link.slice(WEB.length))
}

describe('signing up', () => {
  it('creates the account, writes the mail and lets nobody in until the address is confirmed', async () => {
    const [ana, browser] = [newcomer(), app.browser()]
    const signedUp = await browser.request('POST', SIGN_UP, ana)
    expect(signedUp).toMatchObject({ status: 200, data: { ok: true } })
    expect(browser.cookies.size, 'registrarse no es entrar').toBe(0)

    const early = await browser.signIn(ana.email)
    expect(early).toMatchObject({ status: 403, error: { code: 'unconfirmed' } })
    expect(early.error?.message).toContain('confirm')
    expect((await browser.call('getSession')).status).toBe(401)

    const [mail, ...rest] = await accountMails(test, ana.email)
    expect(rest).toEqual([])
    expect(mail?.subject).toContain('Parlix Office')
    const confirmed = await follow(linkIn(mail))
    expect(confirmed.status).toBe(302)
    expect(confirmed.headers.get('location')).toBe('/entrar?correo=confirmado')
    expect(confirmed.headers.getSetCookie(), 'el enlace confirma, no abre sesión').toEqual([])

    expect((await browser.signIn(ana.email)).status).toBe(200)
    const { data } = await browser.call('getSession')
    expect(Session.parse(data)).toEqual({
      user: { id: (await findUser(ana.email))?.id, name: ana.name, email: ana.email },
      organization: null,
      organizations: [],
      role: null,
      personId: null,
      grants: [],
      models: 'simulated',
    })
  })

  it('comes back after confirming to the page it was asked to, if it is one of ours', async () => {
    const [ana, browser] = [newcomer(), app.browser()]
    await browser.call('signUp', { body: { ...ana, next: '/invitacion/7' } })
    const [mail] = await accountMails(test, ana.email)
    expect((await follow(linkIn(mail))).headers.get('location')).toBe('/invitacion/7')

    for (const next of [
      'https://malo.example',
      '//malo.example',
      '/\\malo.example',
      'javascript:alert(1)',
    ]) {
      const { status, error } = await browser.call('signUp', { body: { ...newcomer(), next } })
      expect([status, error?.code], next).toEqual([400, 'invalid'])
    }
    // Whoever gets hold of a link can write in it. What is not a page of ours goes nowhere.
    for (const place of ['https://malo.example', '//malo.example', '/\\malo.example']) {
      const tampered = new URL(linkIn(mail))
      expect(tampered.searchParams.has('callbackURL')).toBe(true)
      tampered.searchParams.set('callbackURL', place)
      const { headers } = await follow(tampered.href)
      expect(headers.get('location'), place).toBe('/entrar?correo=confirmado')
    }
  })

  it('answers the same when the address already has an account, and only its owner finds out', async () => {
    const { email } = await createAccount(test)
    const browser = app.browser()
    const again = await browser.request('POST', SIGN_UP, { ...newcomer(), email })
    expect(again).toMatchObject({ status: 200, data: { ok: true } })
    const [mail] = await accountMails(test, email)
    expect(mail?.text).toContain('ya tienes una cuenta')
    expect((await browser.signIn(email)).status, 'la contraseña no ha cambiado').toBe(200)
  })

  it('gives an address nobody has confirmed to the last one who signs up with it', async () => {
    const [ana, browser] = [newcomer(), app.browser()]
    const stranger = { ...ana, name: 'Otra persona', password: 'la-clave-de-un-extraño' }
    await browser.request('POST', SIGN_UP, stranger)
    await browser.request('POST', SIGN_UP, ana)
    const [first, second, ...rest] = await accountMails(test, ana.email)
    expect(rest).toEqual([])
    expect((await follow(linkIn(first))).headers.get('location')).toContain('error=')
    expect((await browser.signIn(ana.email)).status, 'el primer enlace ya no vale').toBe(403)
    expect((await follow(linkIn(second))).headers.get('location')).toBe('/entrar?correo=confirmado')
    expect((await browser.signIn(ana.email, stranger.password)).status).toBe(401)
    expect((await browser.signIn(ana.email)).status).toBe(200)
    expect((await findUser(ana.email))?.name).toBe(ana.name)
  })

  it('sends the link again when asked, and says the same for an address nobody has', async () => {
    const [ana, browser] = [newcomer(), app.browser()]
    await browser.request('POST', SIGN_UP, ana)
    await untilTheNextSecond()
    const ask = (email: string) =>
      browser.call('sendConfirmation', { body: { email, next: '/invitacion/8' } })
    expect(await ask(ana.email)).toMatchObject({ status: 200, data: { ok: true } })
    expect(await ask('nadie@prueba.example')).toMatchObject({ status: 200, data: { ok: true } })
    const [, again, ...rest] = await accountMails(test, ana.email)
    expect(rest).toEqual([])
    expect((await follow(linkIn(again))).headers.get('location')).toBe('/invitacion/8')
    expect(await accountMails(test, 'nadie@prueba.example')).toEqual([])
  })

  it('does not let strangers fill an inbox, and says the same whether it has an account or not', async () => {
    const { email } = await createAccount(test)
    for (const target of [email, newcomer().email]) {
      const results = []
      for (let i = 0; i < 7; i++) {
        results.push(await app.browser().request('POST', SIGN_UP, { ...newcomer(), email: target }))
      }
      expect(results.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 429, 429])
      expect(results[6]?.error?.message).toMatch(/60 minutos/)
      expect((await accountMails(test, target)).length).toBeLessThanOrEqual(5)
    }
  })

  it.each([
    ['a short password', { password: 'corta' }, 'password'],
    ['an address that is not one', { email: 'ana' }, 'email'],
    ['no name', { name: '  ' }, 'name'],
    ['a name that breaks the line', { name: 'Ana\nBcc: x' }, 'name'],
    ['a field nobody asked for', { emailVerified: true }, undefined],
  ])('refuses %s and says where', async (_case, wrong, field) => {
    const { status, data } = await app
      .browser()
      .request('POST', SIGN_UP, { ...newcomer(), ...wrong })
    expect(status).toBe(400)
    const { error } = ApiError.parse(data)
    expect(error.code).toBe('invalid')
    expect(error.issues?.[0]?.path[0]).toBe(field)
    expect(error.issues?.[0]?.message).not.toMatch(/invalid|expected|string|small/i)
  })
})

describe('confirming the address', () => {
  it('does not accept a forged link, one of another server or one that is too old', async () => {
    const [ana, browser] = [newcomer(), app.browser()]
    await browser.request('POST', SIGN_UP, ana)
    const good = linkIn((await accountMails(test, ana.email))[0])
    const token = new URL(good).searchParams.get('token') ?? ''
    const [header, payload = '', signature] = token.split('.')
    const other = { ...JSON.parse(Buffer.from(payload, 'base64url').toString()), exp: 9e9 }
    const forged = [header, Buffer.from(JSON.stringify(other)).toString('base64url'), signature]

    for (const bad of [forged.join('.'), 'cualquier-cosa', '']) {
      const response = await follow(good.replace(token, bad))
      expect(response.headers.get('location'), bad).toContain('error=')
    }
    expect((await findUser(ana.email))?.emailVerified).toBe(false)
  })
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
    const send = (body: string, type = 'application/json') =>
      app.app.request('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { origin: WEB, 'content-type': type },
        body,
      })
    const cut = await send('{"email":"ana@prueba.example","pass')
    expect([cut.status, await cut.json()]).toEqual([
      400,
      { error: { code: 'invalid', message: 'La petición no se entiende.' } },
    ])
    const fine = JSON.stringify({ email: 'ana@prueba.example', password: 'da-lo-mismo-cual' })
    for (const [body, type] of [
      ['[]', 'application/json'],
      ['null', 'application/json'],
      [fine, 'text/plain'],
    ] as const) {
      const { status } = await send(body, type)
      expect(status, `${type}: ${body}`).toBe(400)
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
    expect(await browser.request('POST', '/api/auth/sign-out')).toMatchObject({ status: 200 })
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
  it('stops after a few attempts on one account, wherever they come from', async () => {
    const { email } = await createAccount(test)
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) {
      statuses.push((await app.browser().signIn(email, `intento-numero-${i}`)).status)
    }
    expect(statuses).toEqual([...Array(10).fill(401), 429, 429])

    const right = await app.browser().signIn(email.toUpperCase())
    expect(right).toMatchObject({ status: 429, error: { code: 'rate_limited' } })
    expect(right.error?.message).toMatch(/15 minutos/)

    const other = await createAccount(test)
    expect((await app.browser().signIn(other.email)).status, 'los demás siguen entrando').toBe(200)
  })

  it('counts attempts at the same time one by one', async () => {
    const { email } = await createAccount(test)
    const results = await Promise.all(
      Array.from({ length: 14 }, () => app.browser().signIn(email, 'a-la-vez-todas')),
    )
    expect(results.filter(({ status }) => status === 429)).toHaveLength(4)
  })

  it('forgets the attempts when the person gets in, and keeps no name of who tried', async () => {
    const { email } = await createAccount(test)
    for (let i = 0; i < 9; i++) await app.browser().signIn(email, 'me-he-equivocado')
    expect((await app.browser().signIn(email)).status).toBe(200)
    expect((await app.browser().signIn(email, 'otra-vez-mal')).status).toBe(401)
    const kept = await test.accounts.db.select().from(attempt)
    expect(kept.length).toBeGreaterThan(0)
    expect(JSON.stringify(kept)).not.toMatch(/@|\d+\.\d+\.\d+\.\d+/)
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
  })

  it('is refused when a cookie comes without saying where from', async () => {
    const { browser } = await app.signedIn()
    const cookie = [...browser.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    const response = await app.app.request('/api/auth/sign-out', {
      method: 'POST',
      headers: { cookie },
    })
    expect(response.status).toBe(403)
    const crossed = await app.app.request(SIGN_IN, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: '{}',
    })
    expect(crossed.status).toBe(403)
  })
})
