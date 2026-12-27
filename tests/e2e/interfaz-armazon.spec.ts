import { expect, type Page, test } from '@playwright/test'

const PAGES = [
  ['/', 'Oficina'],
  ['/lista', 'Lista'],
  ['/organigrama', 'Organigrama'],
  ['/editor', 'Editar planta'],
] as const

const focused = (page: Page) => page.locator(':focus')
const background = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor)
const [LIGHT, DARK] = ['rgb(236, 238, 236)', 'rgb(15, 24, 21)']

test.describe('el armazón', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('se recorre con el teclado, y al llegar a una página se sabe cuál es', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('status')).toHaveText('En directo')

    await page.keyboard.press('Tab')
    await expect(focused(page)).toHaveText('Saltar al contenido')
    await expect(focused(page)).toBeInViewport()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('main')).toBeFocused()

    await page.goto('/')
    await expect(page.getByRole('status')).toHaveText('En directo')
    await page.keyboard.press('Tab')
    for (const [, name] of PAGES) {
      await page.keyboard.press('Tab')
      await expect(focused(page)).toHaveText(name)
    }
    await expect(page.getByRole('link', { name: 'Oficina' })).toHaveAttribute(
      'aria-current',
      'page',
    )

    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/organigrama$/)
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Organigrama')
    await expect(page).toHaveTitle('Organigrama · Brisa Norte')
    await expect(page.locator('[aria-current="page"]')).toHaveText('Organigrama')
  })

  test('sigue al sistema en claro y oscuro hasta que se elige, y se acuerda', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/lista')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(await background(page)).toBe(DARK)

    // By keyboard, from the account menu.
    const account = page.getByRole('button', { name: 'Modo demo, sin cuentas' })
    await account.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('group', { name: 'Aspecto' })).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('radio', { name: 'Automático' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('radio', { name: 'Claro' })).toBeChecked()
    expect(await background(page)).toBe(LIGHT)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('group', { name: 'Aspecto' })).toBeHidden()
    await expect(account).toBeFocused()

    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(await background(page)).toBe(LIGHT)
    await account.click()
    await page.getByRole('radio', { name: 'Automático' }).check()
    expect(await background(page)).toBe(DARK)
  })

  test('la cartela dice lo que hay guardado', async ({ page }) => {
    const answer = page.waitForResponse('**/api/office/plan')
    await page.goto('/')
    const { current } = (await (await answer).json()) as {
      current: { plan: { name: string }; info: { version: number; savedBy: { label: string } } }
    }
    const block = page.getByRole('region', { name: 'Datos de la planta' })
    await expect(block).toContainText(current.plan.name)
    await expect(block).toContainText(`Versión ${current.info.version}`)
    await expect(block).toContainText(current.info.savedBy.label)
    await expect(block).toContainText('22 × 15 m')
    await expect(block).toContainText('Modelo simulado')
  })

  test('sin conexión se dice, y lo que se ve queda marcado', async ({ page }) => {
    let isDown = false
    // The browser asks for the channel again on its own when it is cut: each piece lasts a moment.
    await page.route('**/api/events/stream*', (route) =>
      isDown
        ? route.abort()
        : route.fulfill({ contentType: 'text/event-stream', body: 'retry: 200\n\n' }),
    )
    await page.route('**/api/office/snapshot', (route) =>
      isDown ? route.abort() : route.fallback(),
    )
    const seen = page.waitForResponse('**/api/office/snapshot')
    await page.goto('/lista')
    await seen
    await expect(page.locator('main[data-stale]')).toHaveCount(0)
    isDown = true
    await expect(page.getByRole('status')).toHaveText('Sin conexión, reintentando…')
    await expect(page.getByText('Lo que ves puede haber cambiado')).toBeVisible()
    await expect(page.locator('main[data-stale]')).toBeVisible()

    await page.unroute('**/api/events/stream*')
    await page.unroute('**/api/office/snapshot')
    await expect(page.getByRole('status')).toHaveText('En directo')
    await expect(page.getByText('Lo que ves puede haber cambiado')).toBeHidden()
    await expect(page.locator('main[data-stale]')).toHaveCount(0)
  })

  test('no espera al 3D para abrirse, ni para seguir', async ({ page }) => {
    // The file that draws the office is on its way and never arrives.
    await page.route('**/office3d/OfficeCanvas.tsx*', () => {})
    await page.goto('/')
    await expect(page.getByRole('status')).toHaveText('En directo')
    await expect(page.locator('[data-agent]').first()).toBeVisible()
    await expect(page.getByText('Montando la oficina…')).toBeVisible()
    await page.getByRole('link', { name: 'Lista' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lista')
  })

  test('si la oficina no se puede dibujar lo dice, y lo demás sigue en su sitio', async ({
    page,
  }) => {
    // A browser without 3D.
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null
    })
    await page.goto('/')
    await expect(page.getByText('La oficina no se ha podido dibujar')).toBeVisible()
    await expect(page.locator('[data-agent]').first()).toBeVisible()
  })

  test('una dirección que no existe lo dice, y enseña cómo volver', async ({ page }) => {
    await page.goto('/no-existe')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Esta página no existe')
    await page.getByRole('link', { name: 'Ir a la oficina' }).click()
    await expect(page.getByRole('status')).toHaveText('En directo')
  })
})
