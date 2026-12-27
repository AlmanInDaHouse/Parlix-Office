import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expect, type Page, test } from '@playwright/test'

const run = promisify(execFile)

type Probe = Map<string, { x: number; z: number; moving: boolean }>
const ORCHESTRATOR = '0a000005-0000-4000-8000-000000000001'

const whereIs = (page: Page, agentId: string) =>
  page.evaluate((id) => {
    const probe = (window as unknown as { officeSceneProbe?: Probe }).officeSceneProbe
    return probe?.get(id) ?? null
  }, agentId)

/**
 * Notes down how far it gets from where it is now. It is watched from inside the page: looking from
 * here now and then, on a busy computer, it could go and come back between two looks.
 */
const watch = (page: Page, agentId: string) =>
  page.evaluate((id) => {
    const own = window as unknown as { officeSceneProbe: Probe; farthest: number }
    const start = { ...own.officeSceneProbe.get(id) } as { x: number; z: number }
    own.farthest = 0
    setInterval(() => {
      const now = own.officeSceneProbe.get(id)
      if (now) own.farthest = Math.max(own.farthest, Math.hypot(now.x - start.x, now.z - start.z))
    }, 50)
  }, agentId)
const farthest = (page: Page) =>
  page.evaluate(() => (window as unknown as { farthest: number }).farthest)

/** Phase 0 is done when this passes: database → event → SSE → store → scene. */
test('un cambio en la base de datos mueve la caja en la escena', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))

  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('En directo')
  await expect.poll(() => whereIs(page, ORCHESTRATOR)).not.toBeNull()
  const before = await whereIs(page, ORCHESTRATOR)
  await watch(page, ORCHESTRATOR)
  await page.screenshot({ path: '.capturas/fase-0-antes.png' })

  // Another process writes to the database. Nobody tells the page.
  const pulse = run(process.execPath, ['apps/server/scripts/pulse.ts', '600'])
  await expect(page.locator(`[data-agent="${ORCHESTRATOR}"]`)).toContainText(
    'Esperando a una persona',
  )
  await expect.poll(() => farthest(page), 'metros que se aleja de su mesa').toBeGreaterThan(1)
  await page.screenshot({ path: '.capturas/fase-0-en-marcha.png' })

  await pulse
  await expect(page.locator(`[data-agent="${ORCHESTRATOR}"]`)).toHaveAttribute('data-state', 'idle')
  await expect.poll(async () => (await whereIs(page, ORCHESTRATOR))?.moving).toBe(false)
  expect(await whereIs(page, ORCHESTRATOR)).toEqual({ ...before, moving: false })
  expect(errors).toEqual([])
})
