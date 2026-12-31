import { expect, type Page, test } from '@playwright/test'

// What only shows in a real browser and with our web in between, which is how everybody asks.

const NOBODY = { cookies: [], origins: [] }
const KB = 1024
const MB = 1024 * KB

/** Sends a plan of that size. If the connection closes meanwhile, a browser only knows that it failed. */
const sendPlan = (page: Page, size: number, company = crypto.randomUUID()) =>
  page.evaluate(
    async ({ size, company }) => {
      const headers = { 'content-type': 'application/json', 'x-organization-id': company }
      const body = 'x'.repeat(size)
      try {
        const response = await fetch('/api/office/plan', { method: 'PUT', headers, body })
        const { error } = await response.json()
        return [response.status, error.message]
      } catch (error) {
        return ['sin respuesta', String(error)]
      }
    },
    { size, company },
  )

test.describe('sin haber entrado', () => {
  test.use({ storageState: NOBODY })

  test('quien manda mucho se entera de que no ha entrado', async ({ page }) => {
    await page.goto('/')
    for (const size of [100 * KB, MB, 8 * MB]) {
      expect(await sendPlan(page, size)).toEqual([401, 'Tienes que iniciar sesión.'])
    }
  })
})

test('quien manda demasiado se entera de cuánto cabe', async ({ page }) => {
  await page.goto('/')
  const { organization } = await page.evaluate(async () => (await fetch('/api/session')).json())
  for (const size of [4 * MB + 1, 16 * MB]) {
    const [status, message] = await sendPlan(page, size, organization.id)
    expect([status, message]).toEqual([400, expect.stringMatching(/4 MB como mucho/)])
  }
})

test('el servidor sabe quién llama por la web, y no por lo que diga quien llama', async ({
  playwright,
  baseURL,
}) => {
  // Only this computer gets in there, and that is what calls. The header says another one.
  const extraHTTPHeaders = { 'x-forwarded-for': '192.168.1.20' }
  const caller = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders,
    storageState: NOBODY,
  })
  const entered = await caller.get('/api/dev/entrar', { maxRedirects: 0 })
  expect(entered.status()).toBe(302)
  await caller.dispose()
})
