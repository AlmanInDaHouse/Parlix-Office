import { type Browser, expect, type Page, test } from '@playwright/test'

// These start without having entered, unlike the rest.
test.use({ storageState: { cookies: [], origins: [] } })

const PASSWORD = 'una-clave-de-prueba'
interface Someone {
  name: string
  email: string
}
/** With an address that nobody else has, not even in another run. */
const someone = (name: string): Someone => ({
  name,
  email: `${name.split(' ')[0]}.${Date.now().toString(36)}@taller-sur.example`.toLowerCase(),
})

/** The link to that page in the mail that somebody gets, once it gets to Mailpit. */
async function linkInMailTo(address: string, page: string) {
  const mailpit = `http://127.0.0.1:${process.env.PARLIX_MAILPIT_PORT ?? 8025}/api/v1`
  const ask = async (path: string) => (await fetch(`${mailpit}/${path}`)).json()
  let link = ''
  const look = async () => {
    const { messages } = await ask(`search?${new URLSearchParams({ query: `to:"${address}"` })}`)
    for (const { ID } of messages) {
      const { Text, HTML } = await ask(`message/${ID}`)
      const found = Text.match(/https?:\S+/)?.[0]
      if (!found || !HTML.includes(`href="${found}"`)) continue
      if (new URL(found).pathname.startsWith(page)) link = found
    }
    return link
  }
  await expect.poll(look, `llega a ${address} un correo con su enlace`).not.toBe('')
  return link
}

/**
 * Asks from inside the page: the browser adds the cookies and says where the request comes from. The
 * company goes in a header, as the web does.
 */
const ask = (page: Page, method: string, path: string, body?: object, company?: string) =>
  page.evaluate(
    async ({ method, path, body, company }) => {
      const headers = {
        ...(body && { 'content-type': 'application/json' }),
        ...(company && { 'x-organization-id': company }),
      }
      const response = await fetch(path, { method, headers, ...(body && { body }) })
      return { status: response.status, data: await response.json() }
    },
    { method, path, body: body && JSON.stringify(body), company },
  )
const signIn = (page: Page, { email }: Someone) =>
  ask(page, 'POST', '/api/auth/sign-in/email', { email, password: PASSWORD })

/**
 * A new person in a browser of their own, up to being inside: they ask for the link, open the mail and
 * choose their password. The page of the link is of spec 104, so here its requests are made by hand.
 */
async function openAccount(browser: Browser, who: Someone, next?: string) {
  const page = await (await browser.newContext()).newPage()
  const asked: string[] = []
  page.on('request', (request) => asked.push(request.url()))
  await page.goto('/')
  const link = await ask(page, 'POST', '/api/account/link', { email: who.email, next })
  expect(link).toEqual({ status: 200, data: { ok: true } })
  expect((await signIn(page, who)).status, 'todavía no hay contraseña').toBe(401)

  await page.goto(await linkInMailTo(who.email, '/cuenta'))
  const { pathname, hash } = new URL(page.url())
  expect(pathname).toBe('/cuenta')
  const token = hash.slice(1)
  const opened = await ask(page, 'POST', '/api/account/link/open', { token })
  expect(opened.data).toEqual({ email: who.email, name: null })
  const body = { token, name: who.name, password: PASSWORD }
  const chosen = await ask(page, 'POST', '/api/account/password', body)
  expect(chosen).toEqual({ status: 200, data: { next: next ?? null } })
  expect((await ask(page, 'POST', '/api/account/password', body)).status, 'solo una vez').toBe(404)
  expect(
    asked.filter((url) => url.includes(token)),
    'no viaja en ninguna dirección',
  ).toEqual([])
  return page
}

test('dos personas: cuenta, empresa, invitación y salida, de principio a fin', async ({
  browser,
  page: stranger,
}) => {
  const [ana, beto] = [someone('Ana Dueña'), someone('Beto Nuevo')]
  await stranger.goto('/')
  expect((await ask(stranger, 'GET', '/api/session')).status).toBe(401)
  await expect(stranger.getByRole('heading', { name: 'Todavía no has entrado' })).toBeVisible()
  const wayIn = stranger.getByRole('link', { name: 'Entrar como Marta' })
  await expect(wayIn).toHaveAttribute('href', '/api/dev/entrar')

  const owner = await openAccount(browser, ana)
  expect(await owner.evaluate(() => document.cookie), 'la página no lee la sesión').toBe('')
  await owner.goto('/')
  await expect(owner.getByRole('heading', { name: 'no está en ninguna empresa' })).toBeVisible()
  const company = await ask(owner, 'POST', '/api/organizations', { name: 'Taller Sur' })
  expect(company.data).toMatchObject({ role: 'owner', organization: { name: 'Taller Sur' } })
  const { id } = company.data.organization
  await owner.goto('/')
  await expect(owner.getByRole('heading', { name: 'Taller Sur' })).toBeVisible()
  await expect(owner.getByRole('status')).toHaveText('En directo')
  await expect(owner.locator('[data-agent]')).toHaveText(/Orquestador/)

  // In another window she makes a second company. This one goes on where it was.
  const other = await owner.context().newPage()
  await other.goto('/')
  await ask(other, 'POST', '/api/organizations', { name: 'Taller Norte' })
  await other.goto('/')
  await expect(other.getByRole('heading', { name: 'Taller Norte' })).toBeVisible()
  await expect(other.getByRole('status')).toHaveText('En directo')
  await expect(owner.getByRole('heading', { name: 'Taller Sur' })).toBeVisible()
  await expect(owner.getByRole('status')).toHaveText('En directo')

  const place = { role: 'employee', managedDepartmentIds: [], personId: null }
  const invitationTo = { email: beto.email, ...place }
  const invited = await ask(owner, 'POST', '/api/invitations', invitationTo, id)
  expect(invited.status, JSON.stringify(invited.data)).toBe(200)
  const link = new URL(await linkInMailTo(beto.email, '/invitacion'))
  const invitation = `/api/invitations/${link.pathname.split('/').at(-1)}`
  const seen = await ask(stranger, 'GET', `${invitation}/preview`)
  expect(seen.data).toMatchObject({ organizationName: 'Taller Sur', status: 'pending' })

  const guest = await openAccount(browser, beto, link.pathname)
  expect((await ask(guest, 'POST', `${invitation}/accept`)).status).toBe(200)
  expect((await ask(guest, 'GET', '/api/session')).data).toMatchObject({ role: 'employee' })
  await guest.goto('/')
  await expect(guest.getByRole('heading', { name: 'Taller Sur' })).toBeVisible()
  await expect(guest.getByRole('status')).toHaveText('En directo')

  const { data: list } = await ask(owner, 'GET', '/api/members', undefined, id)
  const { userId } = list.members.find(({ email }: Someone) => email === beto.email)
  const removed = await ask(owner, 'DELETE', `/api/members/${userId}`, undefined, id)
  expect(removed.status).toBe(200)
  // Sooner than the beat of the channel, which would notice by itself every fifteen seconds.
  await expect(guest.getByRole('status')).not.toHaveText('En directo', { timeout: 10_000 })
  const refused = await ask(guest, 'GET', '/api/office/snapshot', undefined, id)
  expect([refused.status, refused.data.error.code]).toEqual([403, 'not_member'])
  const noAccess = guest.getByRole('heading', { name: 'Ya no tienes acceso a esta oficina' })
  await expect(noAccess, 'y no insiste: dice qué ha pasado').toBeVisible()
  await expect(owner.getByRole('status')).toHaveText('En directo')

  expect((await ask(guest, 'POST', '/api/auth/sign-out')).status).toBe(200)
  await guest.goto('/')
  await expect(guest.getByRole('heading', { name: 'Todavía no has entrado' })).toBeVisible()
  expect((await signIn(guest, beto)).status).toBe(200)
  await guest.goto('/')
  await expect(guest.getByRole('heading', { name: 'no está en ninguna empresa' })).toBeVisible()
})

test('salir en una ventana deja también a las demás sin la oficina', async ({ context }) => {
  const [first, second] = [await context.newPage(), await context.newPage()]
  await first.goto('/api/dev/entrar')
  await second.goto('/')
  for (const page of [first, second]) {
    await expect(page.getByRole('heading', { name: 'Brisa Norte' })).toBeVisible()
    await expect(page.getByRole('status')).toHaveText('En directo')
  }

  // The button is of spec 104. Until then this is what it will do, with the code of the web itself. It
  // is not waited for, because the page starts again and takes with it whatever was running there.
  await first.evaluate(async (path) => {
    const { createQueryClient, write } = await import(path)
    const client = createQueryClient()
    void client.getMutationCache().build(client, write('signOut')).execute()
  }, '/src/api/queries.ts')
  for (const page of [first, second]) {
    await expect(page.getByRole('heading', { name: 'Todavía no has entrado' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Brisa Norte' })).toHaveCount(0)
    expect((await ask(page, 'GET', '/api/session')).status).toBe(401)
  }
})

test('otra página no puede escribir en tu nombre', async ({ browser, baseURL }) => {
  const victim = await openAccount(browser, someone('Vera Víctima'))
  // A form does not ask for permission to send, and this one passes for JSON.
  await victim.route('http://trampa.example/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<form method="post" enctype="text/plain" action="${baseURL}/api/organizations">
        <input name='{"name":"Colada","x":"' value='"}'></form>`,
    }),
  )
  await victim.goto('http://trampa.example/')
  const answer = victim.waitForResponse(`${baseURL}/api/organizations`)
  await victim.evaluate(() => document.querySelector('form')?.submit())
  expect((await answer).status()).toBe(403)
  await victim.waitForURL('**/api/organizations')
  await victim.goto('/')
  expect((await ask(victim, 'GET', '/api/session')).data.organizations).toEqual([])
})
