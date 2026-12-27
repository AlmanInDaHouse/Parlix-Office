import { expect, test } from '@playwright/test'
import { captureEverywhere } from './helpers/captures.ts'

test('mientras llegan las texturas, la oficina dice que se está montando', async ({ page }) => {
  let arrive = () => {}
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve
  })
  await page.route(/\.webp/, async (route) => {
    await arrived
    await route.continue()
  })
  await page.goto('/')
  await expect(page.locator('canvas')).toBeVisible()
  await expect(page.getByText('Montando la oficina…')).toBeVisible()
  arrive()
  await expect(page.getByText('Montando la oficina…')).toBeHidden()
})

test('la oficina se ve en móvil y en escritorio, en claro y en oscuro', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('En directo')
  await expect(page.locator('canvas')).toBeVisible()
  await captureEverywhere(page, 'oficina', () => page.waitForTimeout(400))

  // Nothing sticks out sideways on a phone.
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
