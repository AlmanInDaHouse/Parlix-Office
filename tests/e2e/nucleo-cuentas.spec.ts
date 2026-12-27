import { type Browser, expect, type Page, test } from '@playwright/test'
import pg from 'pg'

// These start without having entered, unlike the rest.
test.use({ storageState: { cookies: [], origins: [] } })

const PASSWORD = 'una-clave-de-prueba'
const ana = { name: 'Ana Dueña', email: 'ana@taller-sur.example' }
const beto = { name: 'Beto Nuevo', email: 'beto@taller-sur.example' }

/** The link of the last mail to somebody. Until spec 102 sends them, they wait in the tables. */
async function lastLinkTo(address: string) {
  const client = new pg.Client({
    host: '127.0.0.1',
    port: Number(process.env.PARLIX_PG_PORT ?? 5433),
    user: 'postgres',
    password: process.env.PARLIX_PG_ADMIN_PASSWORD ?? 'postgres',
    database: process.env.PARLIX_DB_NAME,
  })
  await client.connect()
  try {
    const { rows } = await client.query<{ text: string }>(
      `SELECT message->>'text' AS text FROM (
         SELECT message, created_at FROM auth.outbox UNION ALL
         SELECT message, created_at FROM public.outbox
       ) AS mail WHERE message->>'to' = $1 ORDER BY created_at DESC LIMIT 1`,
      [address],
    )
    const link = rows[0]?.text.match(/https?:\S+/)?.[0]
    if (!link) throw new Error(`No hay ningún correo con un enlace para ${address}`)
    return link
  } finally {
    await client.end()
  }
}

/** Asks from inside the page: the browser adds the cookies and says where the request comes from. */
const ask = (page: Page, method: string, path: string, body?: object) =>
  page.evaluate(
    async ({ method, path, body }) => {
      const headers = { 'content-type': 'application/json' }
      const response = await fetch(path, { method, ...(body && { headers, body }) })
      return { status: response.status, data: await response.json() }
    },
    { method, path, body: body && JSON.stringify(body) },
  )

/** A new person in a browser of their own, up to being inside with their address confirmed. */
async function signUp(browser: Browser, { name, email }: typeof ana, start = '/') {
  const page = await (await browser.newContext()).newPage()
  await page.goto(start)
  const signIn = () => ask(page, 'POST', '/api/auth/sign-in/email', { email, password: PASSWORD })
  const created = await ask(page, 'POST', '/api/auth/sign-up/email', {
    name,
    email,
    password: PASSWORD,
  })
  expect(created).toEqual({ status: 200, data: { ok: true } })
  expect((await signIn()).data.error.message).toContain('confirmar tu correo')
  await page.goto(await lastLinkTo(email))
  await expect(page).toHaveURL('/entrar?correo=confirmado')
  expect((await signIn()).status).toBe(200)
  return page
}

test('dos personas: cuenta, empresa, invitación y salida, de principio a fin', async ({
  browser,
  page: stranger,
}) => {
  await stranger.goto('/')
  expect((await ask(stranger, 'GET', '/api/session')).status).toBe(401)
  await expect(stranger.getByRole('heading', { name: 'Todavía no has entrado' })).toBeVisible()
  const wayIn = stranger.getByRole('link', { name: 'Entrar como Marta' })
  await expect(wayIn).toHaveAttribute('href', '/api/dev/entrar')

  const owner = await signUp(browser, ana)
  expect(await owner.evaluate(() => document.cookie), 'la página no lee la sesión').toBe('')
  await owner.goto('/')
  await expect(owner.getByRole('heading', { name: 'no está en ninguna empresa' })).toBeVisible()
  const company = await ask(owner, 'POST', '/api/organizations', { name: 'Taller Sur' })
  expect(company.data).toMatchObject({ role: 'owner', organization: { name: 'Taller Sur' } })
  await owner.goto('/')
  await expect(owner.getByRole('heading', { name: 'Taller Sur' })).toBeVisible()
  await expect(owner.getByRole('status')).toHaveText('En directo')
  await expect(owner.locator('[data-agent]')).toHaveText(/Orquestador/)

  const invited = await ask(owner, 'POST', '/api/invitations', {
    email: beto.email,
    role: 'employee',
    managedDepartmentIds: [],
    personId: null,
  })
  expect(invited.status, JSON.stringify(invited.data)).toBe(200)
  const link = new URL(await lastLinkTo(beto.email))
  const invitation = `/api/invitations/${link.pathname.split('/').at(-1)}`
  const seen = await ask(stranger, 'GET', `${invitation}/preview`)
  expect(seen.data).toMatchObject({ organizationName: 'Taller Sur', status: 'pending' })

  const guest = await signUp(browser, beto, link.pathname)
  expect((await ask(guest, 'POST', `${invitation}/accept`)).status).toBe(200)
  expect((await ask(guest, 'GET', '/api/session')).data).toMatchObject({ role: 'employee' })
  await guest.goto('/')
  await expect(guest.getByRole('heading', { name: 'Taller Sur' })).toBeVisible()
  await expect(guest.getByRole('status')).toHaveText('En directo')

  const { data: list } = await ask(owner, 'GET', '/api/members')
  const { userId } = list.members.find(({ email }: typeof ana) => email === beto.email)
  expect((await ask(owner, 'DELETE', `/api/members/${userId}`)).status).toBe(200)
  await expect(guest.getByRole('status')).not.toHaveText('En directo', { timeout: 3000 })
  expect((await ask(guest, 'GET', '/api/office/snapshot')).status).toBe(403)
  const noAccess = guest.getByRole('heading', { name: 'Ya no tienes acceso a esta oficina' })
  await expect(noAccess, 'y no insiste: dice qué ha pasado').toBeVisible({ timeout: 15_000 })
  await expect(owner.getByRole('status')).toHaveText('En directo')
})

test('otra página no puede escribir en tu nombre', async ({ browser, baseURL }) => {
  const victim = await signUp(browser, { name: 'Vera Víctima', email: 'vera@otra.example' })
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
