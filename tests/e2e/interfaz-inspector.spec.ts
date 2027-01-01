import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expect, type Locator, type Page, test } from '@playwright/test'

const run = promisify(execFile)
const [IT, SUPPORT, LAURA] = [
  '0a000005-0000-4000-8000-000000000004',
  '0a000005-0000-4000-8000-000000000006',
  '0a000003-0000-4000-8000-000000000003',
]
const PHONE = { width: 390, height: 844 }
const DESK = { width: 1440, height: 900 }

const title = (page: Page) => page.getByRole('heading', { level: 1 })
const panel = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const table = (page: Page, name: string) => page.getByRole('table', { name })
/** The bubble of an agent in the drawing: «Agente de IT: Libre». */
const bubble = (page: Page, name: string) =>
  page.locator('.office-scene').getByRole('button', { name: new RegExp(`^${name}: `) })

test.use({ viewport: DESK })

/**
 * How far to a side of the middle of the drawing somebody is, from 0 to 1, which is its edge. Not up
 * and down: what is in the middle is the agent, and its bubble goes over it.
 */
const offCentre = async (page: Page, name: string) => {
  const all = await page.locator('.office-scene').boundingBox()
  const one = await bubble(page, name).boundingBox()
  if (!all || !one) return 1
  return Math.abs((one.x + one.width / 2 - all.x) / all.width - 0.5) * 2
}

/** Goes on with Tab until it gets there. On the way, everything that has the keyboard can be seen. */
async function tabTo(page: Page, target: Locator, key = 'Tab') {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press(key)
    const stop = page.locator(':focus')
    await expect(stop).toBeInViewport()
    if (await target.evaluate((node) => node === document.activeElement)) return
  }
  throw new Error(`Con ${key} no se llega a ${target}`)
}

test('todo con el teclado: de la lista a un agente, a la oficina y al organigrama', async ({
  page,
}) => {
  await page.goto('/lista')
  await expect(table(page, 'Agentes')).toBeVisible()
  await tabTo(page, page.getByLabel('Departamento'))
  await page.keyboard.type('Ciber')
  await expect(page).toHaveURL(/\?departamento=/)
  await expect(table(page, 'Personas').getByRole('rowheader')).toHaveText([
    'Elena Rivas',
    'Omar Haddad',
  ])

  await tabTo(page, page.getByRole('link', { name: 'Agente de IT' }))
  await page.keyboard.press('Enter')
  const sheet = panel(page, 'Agente de IT')
  await expect(sheet.getByRole('heading', { name: 'Agente de IT' })).toBeFocused()
  await expect(page).toHaveURL(new RegExp(`departamento=.+&ver=agent:${IT}$`))

  await tabTo(page, sheet.getByRole('link', { name: 'Ver en la oficina' }))
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/\\?ver=agent:${IT}$`))
  await expect(title(page)).toHaveText('Oficina de Brisa Norte')
  await expect(title(page)).toBeFocused()
  await expect(sheet).toBeVisible()
  await expect(bubble(page, 'Agente de IT')).toHaveAttribute('aria-pressed', 'true')
  // The camera goes there too: seen whole, the office has it far to the right.
  await expect.poll(() => offCentre(page, 'Agente de IT')).toBeLessThan(0.1)

  await page.keyboard.press('Escape')
  await expect(panel(page, 'Pedir algo')).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
  await expect(bubble(page, 'Agente de IT')).toHaveAttribute('aria-pressed', 'false')

  await tabTo(page, page.getByRole('link', { name: 'Organigrama' }), 'Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(title(page)).toHaveText('Organigrama')
  await expect(title(page)).toBeFocused()
  await tabTo(page, page.getByRole('link', { name: 'Laura Benítez' }))
  await page.keyboard.press('Enter')
  await expect(panel(page, 'Laura Benítez')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('link', { name: 'Laura Benítez' })).toBeFocused()
})

test('lo que se pulsa en la oficina se abre al lado, y al pulsar fuera se cierra', async ({
  page,
}) => {
  await page.goto('/')
  await bubble(page, 'Agente de marketing').click()
  await expect(panel(page, 'Agente de marketing')).toBeVisible()
  await expect(bubble(page, 'Agente de marketing')).toHaveAttribute('aria-pressed', 'true')
  // The mat around the building.
  await page.locator('.office-scene canvas').click({ position: { x: 1000, y: 20 } })
  await expect(panel(page, 'Pedir algo')).toBeVisible()
  // With the keyboard, and from inside of the drawing.
  await bubble(page, 'Agente de marketing').focus()
  await page.keyboard.press('Enter')
  await expect(panel(page, 'Agente de marketing')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel(page, 'Pedir algo')).toBeVisible()
})

test('se pulsa en cualquier sitio de la fila, y no solo en el nombre', async ({ page }) => {
  // What is pressed is what the name puts over all of the row, so Playwright has to be told to go on.
  const press = (words: Locator) => words.click({ force: true })
  await page.goto('/')
  await press(page.locator(`[data-agent="${IT}"]`).getByText('Libre'))
  await expect(panel(page, 'Agente de IT')).toBeVisible()

  await page.goto('/lista')
  const row = table(page, 'Personas').getByRole('row', { name: /^Laura Benítez/ })
  await press(row.getByText('Responsable comercial'))
  await expect(panel(page, 'Laura Benítez')).toBeVisible()
  // What goes somewhere else on its own still goes there.
  await row.getByRole('link', { name: 'Marketing y ventas' }).click()
  await expect(panel(page, 'Marketing y ventas')).toContainText('68 m²')

  await page.goto('/organigrama')
  await press(page.getByText('Atención telefónica'))
  await expect(panel(page, 'Sofía Lemos')).toBeVisible()
})

test('lo abierto está en la dirección: se comparte, se recarga y se vuelve atrás', async ({
  page,
}) => {
  await page.goto(`/organigrama?ver=person:${LAURA}`)
  await expect(panel(page, 'Laura Benítez')).toContainText('Responsable comercial')
  await page.reload()
  await panel(page, 'Laura Benítez').getByRole('link', { name: 'Marketing y ventas' }).click()
  await expect(panel(page, 'Marketing y ventas')).toContainText('68 m²')
  await page.goBack()
  await expect(panel(page, 'Laura Benítez')).toBeVisible()

  // Far down in the list, and in sight.
  await page.goto('/lista?ver=room:cocina')
  await expect(panel(page, 'Cocina y descanso')).toBeVisible()
  await expect(table(page, 'Salas').locator('[aria-current="true"]')).toBeInViewport({ ratio: 1 })

  await page.goto('/?vista=planta&ver=room:cocina')
  await expect(page.getByRole('radio', { name: 'Planta' })).toBeChecked()
  await expect(panel(page, 'Cocina y descanso')).toBeVisible()
  await page.getByRole('radio', { name: 'Maqueta' }).check()
  await expect(page).toHaveURL(/\/\?ver=room:cocina$/)
})

test('un cambio en la base de datos se nota a la vez en la oficina, su ficha y la lista', async ({
  page,
  context,
}) => {
  const list = await context.newPage()
  await list.goto('/lista')
  await page.goto(`/?ver=agent:${SUPPORT}`)
  const row = table(list, 'Agentes').getByRole('row', { name: /^Agente de atención/ })
  const places = [bubble(page, 'Agente de atención'), panel(page, 'Agente de atención'), row]
  for (const place of places) await expect(place).toBeVisible()
  await expect(list.getByRole('status')).toHaveText('En directo')
  await expect(page.getByRole('status')).toHaveText('En directo')

  // Another process writes to the database. Nobody tells the page.
  const pulse = run(process.execPath, ['apps/server/scripts/pulse.ts', '1500'])
  const says = (text: string) =>
    Promise.all(
      places.map((place) =>
        expect(place)
          .toContainText(text)
          .then(() => Date.now()),
      ),
    )
  const times = await says('Esperando aprobación')
  expect(Math.max(...times) - Math.min(...times)).toBeLessThan(1500)
  await expect(page.locator('[aria-live="polite"]')).toContainText(
    'Agente de atención espera aprobación.',
  )
  await pulse
  await expect(row).toContainText('Libre')
  await expect(panel(page, 'Agente de atención')).toContainText('Libre')
})

test.describe('en un móvil', () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true })

  test('lo que se abre tapa la lista, y al cerrarlo se sigue donde se estaba', async ({ page }) => {
    await page.goto('/lista')
    const row = page.getByRole('link', { name: 'Sofía Lemos' })
    await row.scrollIntoViewIfNeeded()
    const before = (await row.boundingBox())?.y
    await row.tap()
    const sheet = panel(page, 'Sofía Lemos')
    await expect(sheet).toBeVisible()
    // Nobody can get lost behind it.
    await expect(sheet.getByRole('heading', { name: 'Sofía Lemos' })).toBeFocused()
    await expect(row).toBeHidden()
    const box = await sheet.boundingBox()
    expect(box?.height).toBeGreaterThan(500)
    await sheet.getByRole('button', { name: 'Cerrar' }).tap()
    await expect(row).toBeFocused()
    expect((await row.boundingBox())?.y).toBe(before)
  })

  test('en la oficina, lo que elige la vista no tapa a quien está elegido', async ({ page }) => {
    await page.goto(`/?ver=agent:${IT}`)
    const view = page.getByRole('group', { name: 'Vista' })
    await expect(view).toBeInViewport({ ratio: 1 })
    const isOver = async () => {
      const [a, b] = [await view.boundingBox(), await bubble(page, 'Agente de IT').boundingBox()]
      if (!a || !b) return true
      return (
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
      )
    }
    await expect(bubble(page, 'Agente de IT')).toBeInViewport({ ratio: 1 })
    await expect.poll(isOver).toBe(false)
  })
})

test('en un móvil, la fila elegida no se pinta encima de la ficha que la tapa', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/lista?ver=agent:0a000005-0000-4000-8000-000000000003')
  const sheet = page.getByRole('region', { name: 'Agente de marketing' })
  await expect(sheet).toBeVisible()
  // What is on top is also what gets the finger: where the row draws its line, and all along its edge.
  const isCovered = () =>
    page.evaluate(() => {
      const row = document.querySelector('tr[aria-current="true"]')?.getBoundingClientRect()
      const ids = [0.1, 0.5, 0.9].map((part) =>
        row ? document.elementFromPoint(row.x + 1, row.y + row.height * part) : null,
      )
      const box = document.querySelector('.beside')
      return ids.every((node) => node !== null && box?.contains(node))
    })
  await expect.poll(isCovered).toBe(true)
  const layer = (selector: string) =>
    page.locator(selector).evaluate((node) => getComputedStyle(node).position)
  expect(await layer('.beside')).toBe('relative')
})

test('un nombre larguísimo y sin espacios no pisa su estado ni se corta en su ficha', async ({
  page,
}) => {
  const long = 'AgenteDeReclamacionesYSeguimientoDeInstalacionesDelAreaMetropolitana'
  const id = '0a000005-0000-4000-8000-000000000003'
  await page.route('**/api/office/snapshot', async (route) => {
    const response = await route.fetch()
    const office = await response.json()
    const agents = office.agents.map((agent: { agentId: string }) =>
      agent.agentId === id ? { ...agent, name: long } : agent,
    )
    await route.fulfill({ response, json: { ...office, agents } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/lista')
  const row = page.getByRole('row').filter({ hasText: long })
  const name = await row.getByRole('link', { name: long }).evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    return range.getBoundingClientRect().right
  })
  const state = (await row.getByRole('cell').first().boundingBox())?.x ?? 0
  expect(name).toBeLessThanOrEqual(state)
  await page.goto(`/lista?ver=agent:${id}`)
  const title = page.getByRole('heading', { level: 2, name: long })
  await expect(title).toBeVisible()
  const { inside, needs } = await title.evaluate((node) => ({
    inside: node.clientWidth,
    needs: node.scrollWidth,
  }))
  expect(needs).toBeLessThanOrEqual(inside)
})
