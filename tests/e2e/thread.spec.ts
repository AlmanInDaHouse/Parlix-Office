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

/** Phase 0 is done when this passes: database → event → SSE → store → scene. */
test('un cambio en la base de datos mueve la caja en la escena', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))

  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('En directo')
  await expect.poll(() => whereIs(page, ORCHESTRATOR)).not.toBeNull()
  const before = await whereIs(page, ORCHESTRATOR)
  await page.screenshot({ path: '.capturas/fase-0-antes.png' })

  // Another process writes to the database. Nobody tells the page.
  const pulse = run(process.execPath, ['apps/server/scripts/pulse.ts', '350'])
  await expect(page.locator(`[data-agent="${ORCHESTRATOR}"]`)).toContainText(
    'Esperando a una persona',
  )
  await expect
    .poll(async () => {
      const now = await whereIs(page, ORCHESTRATOR)
      return now && before ? Math.hypot(now.x - before.x, now.z - before.z) : 0
    })
    .toBeGreaterThan(3)
  await page.screenshot({ path: '.capturas/fase-0-en-marcha.png' })

  await pulse
  await expect(page.locator(`[data-agent="${ORCHESTRATOR}"]`)).toHaveAttribute('data-state', 'idle')
  await expect
    .poll(async () => (await whereIs(page, ORCHESTRATOR))?.moving, { timeout: 15_000 })
    .toBe(false)
  expect(await whereIs(page, ORCHESTRATOR)).toEqual({ ...before, moving: false })
  expect(errors).toEqual([])
})
