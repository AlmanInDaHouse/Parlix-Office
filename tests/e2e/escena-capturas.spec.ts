import { expect, type Page, test } from '@playwright/test'

const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
const THEMES = [
  ['claro', 'light'],
  ['oscuro', 'dark'],
] as const

/** The picture is taken when there is nothing left to draw. */
async function rest(page: Page) {
  const frames = () =>
    page.evaluate(
      () =>
        (window as unknown as { officeSceneStats?: { frames: number } }).officeSceneStats?.frames ??
        0,
    )
  let [before, now] = [-1, await frames()]
  while (now === 0 || now !== before) {
    before = now
    await page.waitForTimeout(700)
    now = await frames()
  }
}

/**
 * Pictures of the model for whoever changes it: they are there to be looked at, not compared. They
 * take a while, so they only come when they are asked for: CAPTURAS=1 pnpm e2e escena-capturas
 */
test.describe('capturas de la escena', () => {
  test.skip(!process.env.CAPTURAS, 'Solo se hacen cuando se piden, con CAPTURAS=1')
  test.use({ viewport: DESKTOP })

  const capture = async (page: Page, name: string) => {
    await rest(page)
    await page.screenshot({ path: `.capturas/escena-${name}.png` })
  }

  for (const [theme, scheme] of THEMES) {
    test(`el laboratorio, en ${theme}: de día y de noche, desde las dos vistas`, async ({
      page,
    }) => {
      test.setTimeout(180_000)
      for (const [moment, hour] of [
        ['dia', 11],
        ['noche', 22],
      ] as const) {
        for (const view of ['maqueta', 'planta']) {
          await page.setViewportSize(DESKTOP)
          await page.goto(`/lab?limpio=si&tema=${theme}&hora=${hour}&vista=${view}`)
          await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
          await capture(page, `lab-${view}-${moment}-escritorio-${theme}`)
          await page.setViewportSize(PHONE)
          await capture(page, `lab-${view}-${moment}-movil-${theme}`)
        }
      }
    })

    test(`la oficina de verdad, en ${theme}: de día y de noche`, async ({ page }) => {
      test.setTimeout(120_000)
      await page.emulateMedia({ colorScheme: scheme })
      for (const [moment, hour] of [
        ['dia', 11],
        ['noche', 22],
      ] as const) {
        await page.setViewportSize(DESKTOP)
        await page.clock.setFixedTime(new Date(2026, 11, 28, hour))
        await page.goto('/')
        await expect(page.getByRole('status')).toHaveText('En directo')
        await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
        await capture(page, `oficina-${moment}-escritorio-${theme}`)
        await page.setViewportSize(PHONE)
        await capture(page, `oficina-${moment}-movil-${theme}`)
      }
    })

    test(`estados, piezas y selección, en ${theme}`, async ({ page }) => {
      test.setTimeout(120_000)
      await page.goto(`/lab?limpio=si&tema=${theme}&escena=estados`)
      await capture(page, `estados-${theme}`)
      await page.goto(`/lab?limpio=si&tema=${theme}&escena=piezas`)
      await capture(page, `piezas-${theme}`)
      await page.goto(`/lab?limpio=si&tema=${theme}&escena=piezas&hora=22`)
      await capture(page, `piezas-noche-${theme}`)
      await page.goto(`/lab?limpio=si&tema=${theme}`)
      await rest(page)
      await page.getByRole('button', { name: /^Agente de marketing:/ }).click()
      await capture(page, `elegido-agente-${theme}`)
      // In the usual view of a clean lab: somebody of customer care, the table of the meeting room, the
      // floor of marketing, which is an L, and the two screens of a desk of IT.
      for (const [name, x, y] of [
        ['persona', 282, 360],
        ['mesa', 946, 398],
        ['sala', 847, 686],
        ['equipo', 1119, 462],
      ] as const) {
        await page.mouse.click(x, y)
        await expect(page.locator('.office-name')).toBeVisible()
        await page.mouse.move(20, 20)
        await capture(page, `elegido-${name}-${theme}`)
      }
      await page.goto(`/lab?limpio=si&tema=${theme}&mueve=6&velocidad=0.5`)
      await page.waitForTimeout(9000)
      await page.screenshot({ path: `.capturas/escena-andando-${theme}.png` })
    })

    test(`la lista para elegir piezas, en ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 800, height: 3000 })
      await page.goto(`/lab?escena=piezas&tema=${theme}&quieto=si`)
      const panel = page.getByRole('complementary', { name: 'Mandos del laboratorio' })
      await expect(panel.locator('li').first()).toBeVisible()
      await expect(panel.locator('li img')).toHaveCount(await panel.locator('li').count())
      await panel.screenshot({ path: `.capturas/escena-lista-${theme}.png` })
    })
  }
})
