import { expect, test } from '@playwright/test'
import { captureEverywhere } from './helpers/captures.ts'

test('la oficina se ve en móvil y en escritorio, en claro y en oscuro', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('En directo')
  await expect(page.locator('canvas')).toBeVisible()
  await captureEverywhere(page, 'oficina', () => page.waitForTimeout(400))

  // Nothing sticks out sideways on a phone.
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
