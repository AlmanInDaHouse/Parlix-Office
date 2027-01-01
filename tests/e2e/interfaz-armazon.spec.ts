import { existsSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'

const PAGES = [
  ['/', 'Oficina'],
  ['/lista', 'Lista'],
  ['/organigrama', 'Organigrama'],
  ['/tareas', 'Tareas'],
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
    await expect(page).toHaveURL(/\/tareas$/)
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tareas')
    await expect(page).toHaveTitle('Tareas · Brisa Norte')
    await expect(page.locator('[aria-current="page"]')).toHaveText('Tareas')
  })

  test('con nombres largos, en un portátil pequeño la barra sigue entera', async ({ page }) => {
    const company = 'Instalaciones y Climatización Hermanos Rodríguez de la Fuente'
    await page.setViewportSize({ width: 1024, height: 768 })
    await page.route('**/api/session', async (route) => {
      const response = await route.fetch()
      const session = await response.json()
      session.organization.name = company
      session.user.name = 'María del Carmen Fernández de la Vega Sanz'
      await route.fulfill({ response, json: session })
    })
    await page.goto('/')
    const bar = page.getByRole('banner')
    // From left to right, and none of them on top of the next one.
    let end = 0
    for (const piece of [
      bar.getByText(company),
      ...PAGES.map(([, name]) => bar.getByRole('link', { name, exact: true })),
      bar.getByRole('button', { name: /espera/ }),
      bar.getByRole('button', { name: /^Parar agentes/ }),
      bar.getByRole('button', { name: /^Cuenta de/ }),
    ]) {
      await expect(piece).toBeInViewport({ ratio: 1 })
      const box = await piece.boundingBox()
      expect(box?.x).toBeGreaterThanOrEqual(end)
      end = (box?.x ?? 0) + (box?.width ?? 0)
    }
  })

  test('sigue al sistema en claro y oscuro hasta que se elige, y se acuerda', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/lista')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(await background(page)).toBe(DARK)

    // By keyboard, from the account menu.
    const account = page.getByRole('button', { name: /^Cuenta de/ })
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

    // On a phone there is only room for what changes. The rest is one press away.
    await page.setViewportSize({ width: 390, height: 844 })
    const facts = [
      block.getByText(`Versión ${current.info.version}`),
      block.getByText(/no de una IA/),
    ]
    for (const fact of facts) await expect(fact).toBeHidden()
    await block.getByRole('button', { name: 'Datos de la planta', expanded: false }).click()
    await expect(
      block.getByRole('button', { name: 'Datos de la planta', expanded: true }),
    ).toBeVisible()
    for (const fact of facts) await expect(fact).toBeVisible()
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
    await expect(page.locator('main[data-stale]')).toHaveCSS('filter', 'grayscale(1)')

    await page.unroute('**/api/events/stream*')
    await page.unroute('**/api/office/snapshot')
    await expect(page.getByRole('status')).toHaveText('En directo')
    await expect(page.getByText('Lo que ves puede haber cambiado')).toBeHidden()
    await expect(page.locator('main[data-stale]')).toHaveCount(0)
  })

  test('sin conexión se puede ir a una página que no se había abierto', async ({
    page,
    context,
  }) => {
    const files = ['ListPage', 'ChartPage', 'EditPage'].map((name) =>
      page.waitForResponse(`**/pages/${name}.tsx*`).then((response) => response.finished()),
    )
    await page.goto('/')
    await expect(page.getByRole('status')).toHaveText('En directo')
    await Promise.all(files)
    await context.setOffline(true)
    const title = page.getByRole('heading', { level: 1 })
    for (const name of ['Lista', 'Organigrama']) {
      await page.getByRole('link', { name }).click()
      await expect(title).toHaveText(name)
      await expect(title).toBeFocused()
    }
    // What is inside of the editor does weigh, and nobody brings it before it is needed.
    await page.getByRole('link', { name: 'Editar planta' }).click()
    await expect(title).toHaveText('Editar planta')
    await expect(page.getByRole('alert')).toContainText('Esta página no ha llegado')
    await expect(page.getByRole('navigation', { name: 'Principal' })).toBeVisible()
  })

  test('si no llega el fichero de una página lo dice, y al volver a intentarlo se abre', async ({
    page,
    context,
  }) => {
    await page.route('**/pages/ListPage.tsx*', (route) => route.abort())
    await page.goto('/')
    await expect(page.getByRole('status')).toHaveText('En directo')
    const title = page.getByRole('heading', { level: 1 })
    await page.getByRole('link', { name: 'Lista', exact: true }).click()
    const notice = page.getByRole('alert')
    const again = notice.getByRole('button', { name: 'Volver a intentar' })
    await expect(notice).toContainText('Esta página no ha llegado')
    await page.getByRole('link', { name: 'Organigrama' }).click()
    await expect(title).toHaveText('Organigrama')
    await page.getByRole('link', { name: 'Lista', exact: true }).click()

    // Trying it without a connection takes nothing away.
    await context.setOffline(true)
    await again.click()
    await expect(again).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Principal' })).toBeVisible()

    await context.setOffline(false)
    await page.unroute('**/pages/ListPage.tsx*')
    await again.click()
    await expect(title).toHaveText('Lista')
    await expect(notice).toBeHidden()
  })

  test('no espera al 3D para abrirse, ni para seguir', async ({ page }) => {
    // The file that draws the office is on its way and never arrives.
    await page.route('**/office3d/OfficeCanvas.tsx*', () => {})
    await page.goto('/')
    await expect(page.getByRole('status')).toHaveText('En directo')
    await expect(page.locator('[data-agent]').first()).toBeVisible()
    await expect(page.locator('#contenido').getByText('Montando la oficina…')).toBeVisible()
    await page.getByRole('link', { name: 'Lista', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lista')
  })

  /** Only the office is missing: the agents are there, and the menu takes you to another page and back. */
  const restWorks = async (page: Page) => {
    await expect(page.locator('[data-agent]').first()).toBeVisible()
    await page.getByRole('link', { name: 'Lista', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lista')
    await page.getByRole('link', { name: 'Oficina' }).click()
    await expect(page.locator('[data-agent]').first()).toBeVisible()
  }

  test('en un navegador sin 3D lo dice, y lo demás sigue funcionando', async ({ page }) => {
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null
    })
    await page.goto('/')
    const notice = page.getByRole('alert')
    await expect(notice).toContainText('Este navegador no puede dibujar en 3D')
    await expect(notice.getByRole('button', { name: 'Volver a cargar' })).toBeVisible()
    // In the middle of all that room, and not lost in a corner of it.
    const [box, room] = [
      await notice.boundingBox(),
      await page.getByRole('region', { name: 'Pedir algo' }).boundingBox(),
    ]
    const middle = (box?.x ?? 0) + (box?.width ?? 0) / 2
    expect(Math.abs(middle - (room?.x ?? 0) / 2)).toBeLessThan(20)
    expect(box?.y).toBeGreaterThan(100)
    await restWorks(page)
    await expect(notice).toBeVisible()
  })

  for (const [what, files, isThere] of [
    ['el fichero que la dibuja', '**/office3d/OfficeCanvas.tsx*', true],
    // The boxes of the first phase have none. The real model brings them, and then this starts to run.
    ['una textura', '**/*.webp', existsSync(new URL('../../assets/textures', import.meta.url))],
  ] as const) {
    test(`si no llega ${what} lo dice, lo demás sigue, y al volver a cargar sale entera`, async ({
      page,
    }) => {
      test.skip(!isThere, 'La oficina todavía no tiene texturas: llegan con la spec 001')
      await page.route(files, (route) => route.abort())
      await page.goto('/')
      const notice = page.getByRole('alert')
      await expect(notice).toContainText('La oficina no se ha podido dibujar')
      await restWorks(page)
      await expect(notice).toBeVisible()

      await page.unroute(files)
      await notice.getByRole('button', { name: 'Volver a cargar' }).click()
      await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
      await expect(notice).toBeHidden()
    })
  }

  test('una dirección que no existe lo dice, y enseña cómo volver', async ({ page }) => {
    await page.goto('/no-existe')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Esta página no existe')
    await page.getByRole('link', { name: 'Ir a la oficina' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toHaveText('En directo')
    await expect(page.getByRole('heading', { level: 1, name: /Oficina de/ })).toBeFocused()
  })
})
