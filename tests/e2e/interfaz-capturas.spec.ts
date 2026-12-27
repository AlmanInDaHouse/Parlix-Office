import { expect, type Locator, type Page, test } from '@playwright/test'
import { captureEverywhere } from './helpers/captures.ts'

/**
 * Every screen of the interface and every state that is hard to get to, to be looked at. On demand:
 * CAPTURAS=1 pnpm e2e interfaz-capturas
 */
test.skip(!process.env.CAPTURAS, 'Las capturas se piden con CAPTURAS=1')

/** Until nothing else moves. The model says how many times it has been drawn; the boxes before, no. */
async function rest(page: Page) {
  const drawn = () =>
    page.evaluate(() => {
      const { officeSceneStats } = window as { officeSceneStats?: { frames: number } }
      return officeSceneStats?.frames ?? 1
    })
  let [before, now] = [-1, await drawn()]
  while (now === 0 || now !== before) {
    before = now
    await page.waitForTimeout(600)
    now = await drawn()
  }
}

/** `about` is what has to be in the picture when the page is longer than the screen, and where. */
const shoot = (page: Page, name: string, about?: Locator, block: 'start' | 'nearest' = 'nearest') =>
  captureEverywhere(page, `interfaz-${name}`, async () => {
    await about?.evaluate((node, at) => node.scrollIntoView({ block: at }), block)
    await rest(page)
  })
const live = (page: Page) => expect(page.getByRole('status')).toHaveText('En directo')
const model = (page: Page) => expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
const refuse = (page: Page, status: number, code: string) =>
  page.route('**/api/session', (route) =>
    route.fulfill({ status, json: { error: { code, message: 'No.' } } }),
  )

for (const [path, name] of [
  ['/', 'oficina'],
  ['/lista', 'lista'],
  ['/organigrama', 'organigrama'],
  ['/editor', 'editor'],
] as const) {
  test(name, async ({ page }) => {
    await page.goto(path)
    await live(page)
    if (path === '/') await model(page)
    await shoot(page, name)
  })
}

test('con la cartela abierta y con el menú de la cuenta', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await live(page)
  await model(page)
  await page.getByRole('button', { name: 'Planta', exact: true }).click()
  await shoot(page, 'cartela')
  await page.getByRole('banner').getByRole('button').click()
  await shoot(page, 'cuenta')
})

test('sin conexión', async ({ page }) => {
  await page.goto('/')
  await live(page)
  await model(page)
  await page.route('**/api/office/snapshot', (route) => route.abort())
  await page.route('**/api/events/stream*', (route) => route.abort())
  // Coming back to the window after a while, everything is asked for again.
  await page.clock.install()
  await page.clock.fastForward(120_000)
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
  )
  await page.clock.fastForward(5000)
  await expect(page.getByText(/Sin conexión desde/)).toBeVisible()
  await shoot(page, 'sin-conexion')
})

test('cuando no se puede enseñar la oficina', async ({ page }) => {
  await refuse(page, 401, 'unauthenticated')
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await shoot(page, 'sin-entrar')
  await page.unroute('**/api/session')
  await refuse(page, 403, 'not_member')
  await page.goto('/')
  await expect(page.getByText('Ya no tienes acceso')).toBeVisible()
  await shoot(page, 'sin-acceso')
  await page.unroute('**/api/session')
  await page.route('**/api/session', (route) => route.abort())
  await page.goto('/')
  await expect(page.getByText('La oficina no se abre todavía')).toBeVisible()
  await shoot(page, 'sin-servidor')
  await page.goto('/no-existe')
  await shoot(page, 'no-existe')
})

test('sin planta, y sin poder dibujarla', async ({ page }) => {
  await page.route('**/api/office/plan', (route) => route.fulfill({ json: { current: null } }))
  await page.goto('/')
  await expect(page.getByText('Todavía no hay planta')).toBeVisible()
  await shoot(page, 'sin-planta')
  await page.unroute('**/api/office/plan')
  await page.route('**/office3d/OfficeCanvas.tsx*', (route) => route.abort())
  await page.goto('/')
  await expect(page.getByRole('alert')).toBeVisible()
  await shoot(page, 'sin-dibujo')
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null
  })
  await page.goto('/')
  await live(page)
  await shoot(page, 'sin-3d')
})

test('los componentes', async ({ page }) => {
  await page.goto('/componentes')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  for (const [device, width] of [
    ['movil', 390],
    ['escritorio', 1440],
  ] as const) {
    for (const [theme, colorScheme] of [
      ['claro', 'light'],
      ['oscuro', 'dark'],
    ] as const) {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme })
      const path = `.capturas/interfaz-componentes-${device}-${theme}.png`
      await page.screenshot({ path, fullPage: true })
    }
  }
  const more = page.getByRole('button', { name: 'Más acciones', exact: true })
  await more.click()
  await page.keyboard.press('ArrowDown')
  await shoot(page, 'menu', more)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Guardar versión con nota' }).click()
  await shoot(page, 'dialogo')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Borrar una sala' }).click()
  await shoot(page, 'pregunta')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Abrir la sala de reuniones' }).click()
  await shoot(page, 'panel', page.getByRole('heading', { name: 'Panel lateral' }), 'start')
})

test('con el contraste alto de Windows', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await page.goto('/')
  await live(page)
  await model(page)
  await shoot(page, 'alto-contraste')
  await page.goto('/componentes')
  // Screen by screen: in a picture of the whole page, Chrome only does half of it.
  for (const [name, section] of [
    ['botones', 'Botón'],
    ['elegir', 'Elegir'],
    ['tabla', 'Tabla'],
    ['avisos', 'Aviso'],
  ] as const) {
    const heading = page.getByRole('heading', { name: section, exact: true })
    await shoot(page, `alto-contraste-${name}`, heading, 'start')
  }
  await page.getByRole('button', { name: 'Borrar una sala' }).click()
  await shoot(page, 'alto-contraste-pregunta')
})
