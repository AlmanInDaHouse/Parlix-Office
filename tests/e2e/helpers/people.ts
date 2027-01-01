import { AxeBuilder } from '@axe-core/playwright'
import { type Browser, expect, type Page } from '@playwright/test'
import { settle } from './faults.ts'

/** From inside the page, which has the cookies, and for the company that the page is of. */
export const api = <Answer>(page: Page, method: string, path: string, body?: object) =>
  page.evaluate(
    async ({ method, path, body }) => {
      const session = await (await fetch('/api/session')).json()
      const response = await fetch(path, {
        method,
        headers: {
          'x-organization-id': session.organization.id,
          ...(body && { 'content-type': 'application/json' }),
        },
        ...(body && { body }),
      })
      return (await response.json()) as never
    },
    { method, path, body: body && JSON.stringify(body) },
  ) as Promise<Answer>

/** Somebody else of the example company, in a browser of their own: `nuria.campos`. */
export async function enter(browser: Browser, who: string) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/')
  const status = await page.evaluate(
    async (email) =>
      (
        await fetch('/api/auth/sign-in/email', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password: 'brisa-norte' }),
        })
      ).status,
    `${who}@brisanorte.example`,
  )
  expect(status).toBe(200)
  return page
}

/** What axe has to say of what is on the screen, once it has stopped moving. */
export const faults = async (page: Page) => {
  await settle(page)
  const { violations } = await new AxeBuilder({ page }).exclude('.office-tag').analyze()
  return violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])
}

/** The database is the same for all the tests of the browser: none of them leaves work open. */
export async function closeTasks(page: Page) {
  const { tasks } = await api<{ tasks: { id: string }[] }>(page, 'GET', '/api/tasks?limit=100')
  for (const { id } of tasks) await api(page, 'POST', `/api/tasks/${id}/cancel`)
}
