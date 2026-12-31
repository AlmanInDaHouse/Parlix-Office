import { AxeBuilder } from '@axe-core/playwright'
import { expect, type Locator, type Page, test } from '@playwright/test'

const PHONE = { width: 390, height: 844 }
const DESK = { width: 1440, height: 900 }

/**
 * What does not fit across. The page itself and also whatever scrolls on its own inside: a table that
 * is cut at the edge of a phone does not make the page any wider, and nobody would find the rest.
 */
const tooWide = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('html, body *')]
      // What is only to be read aloud is one pixel wide, and it does not matter.
      .filter((node) => node.clientWidth > 1 && node.scrollWidth > node.clientWidth + 1)
      .filter((node) => node.matches('html') || getComputedStyle(node).overflowX !== 'visible')
      .filter((node) => getComputedStyle(node).textOverflow !== 'ellipsis')
      .map((node) => `${node.tagName.toLowerCase()} «${node.textContent?.trim().slice(0, 40)}»`),
  )

/** What axe finds in the page as it is now, in light and in dark. */
async function expectNoFaults(page: Page, where: string) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    // Half way from one colour to the other, or while it shows up, nothing has enough contrast. The
    // little scale of what is on its way never ends, and is not waited for.
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter(({ effect }) => effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
          // What leaves the page half way does not finish either.
          .map(({ finished }) => finished.catch(() => {})),
      ),
    )
    const { violations } = await new AxeBuilder({ page }).analyze()
    // An open bubble of the office has no space between one word and the next, and axe reads
    // «ITLibre», which is not in its name. It is asked for to the scene. Meanwhile it is let through
    // only if what it shows, read as it is seen, is in its name.
    const isBubble = (html: string) => html.includes('class="office-tag"')
    const faults = violations
      .map(({ id, nodes }) => [id, nodes.map(({ html }) => html)] as const)
      .filter(([id, all]) => id !== 'label-content-name-mismatch' || !all.every(isBubble))
    expect([...faults, ...(await misnamedBubbles(page))], `${where}, ${colorScheme}`).toEqual([])
  }
}

/**
 * The bubbles that show something that is not in their name, or in another order (WCAG 2.5.3). From
 * afar they are only a drawing, and there is nothing to compare.
 */
const misnamedBubbles = (page: Page) =>
  page.locator('.office-tag[aria-label]').evaluateAll((bubbles) => {
    const words = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')
    return bubbles
      .map((bubble) => ({
        name: bubble.getAttribute('aria-label') ?? '',
        shows: [...bubble.querySelectorAll('b, span, i')]
          .filter((part) => part.checkVisibility())
          .map((part) => part.textContent)
          .join(' '),
      }))
      .filter(({ name, shows }) => shows && !` ${words(name)} `.includes(` ${words(shows)} `))
  })

for (const [path, ready] of [
  ['/', 'main [data-agent]'],
  ['/lista', 'main table'],
  ['/organigrama', 'main h3'],
  // With something open next to it, of each kind.
  ['/?ver=agent:0a000005-0000-4000-8000-000000000004', 'main dl'],
  ['/lista?ver=person:0a000003-0000-4000-8000-000000000003', 'main dl'],
  ['/lista?ver=object:laura-laptop', 'main dl'],
  ['/organigrama?ver=room:sala-ventas', 'main dl'],
  ['/editor', 'main h1'],
  ['/componentes', 'main table'],
  ['/no-existe', 'main h1'],
] as const) {
  test(`${path} cabe en un móvil y no tiene faltas de accesibilidad`, async ({ page }) => {
    await page.goto(path)
    await expect(page.locator(ready).first()).toBeAttached()
    for (const size of [PHONE, DESK]) {
      await page.setViewportSize(size)
      expect(await tooWide(page)).toEqual([])
      await expectNoFaults(page, `${path} a ${size.width}`)
    }
  })
}

/** In the example company everybody is free. Each state has its own colour, its words and its mark. */
const STATES = [
  { state: 'working', detail: 'Reparto lo que ha entrado esta mañana', slow: true },
  { state: 'budget_stopped' },
  { state: 'waiting_person', since: null, detail: 'Laura tiene la oferta de Clínica Sol' },
  { state: 'stuck', detail: 'No consigo abrir la copia del lunes' },
  { state: 'idle', halted: true },
  { state: 'waiting_approval', detail: 'Responder a Hotel Miramar' },
  { state: 'done' },
]
test('con los agentes en todos los estados tampoco hay faltas de accesibilidad', async ({
  page,
}) => {
  await page.route('**/api/office/snapshot', async (route) => {
    const response = await route.fetch()
    const office = await response.json()
    const one = { ...office.agents.at(-1), agentId: 'uno-mas', name: 'Agente de pruebas' }
    office.agents = [...office.agents, one].map((agent, i) => ({ ...agent, ...STATES[i] }))
    await route.fulfill({ response, json: office })
  })
  for (const [path, ready] of [
    ['/lista', 'main table'],
    ['/organigrama', 'main h3'],
    ['/', '.office-tag[data-size]'],
    // The bubble of who is open says it all: its name, how it is and what it is doing.
    ['/?ver=agent:0a000005-0000-4000-8000-000000000004', '.office-tag[data-size="full"]'],
    ['/lista?ver=room:sala-it', 'main dl'],
  ] as const) {
    for (const size of [PHONE, DESK]) {
      await page.setViewportSize(size)
      await page.goto(path)
      await expect(page.locator(ready).first()).toBeAttached()
      await expectNoFaults(page, `${path} a ${size.width}`)
    }
  }
})

test('con mucho aumento, o en un móvil tumbado, se llega a todo', async ({ page }) => {
  // A window of 1280 × 1024 at 400 %.
  await page.setViewportSize({ width: 320, height: 256 })
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('En directo')
  expect(await tooWide(page)).toEqual([])
  for (const name of ['Oficina', 'Lista', 'Organigrama', 'Editar planta']) {
    const link = page.getByRole('link', { name, exact: true })
    await link.focus()
    await expect(link).toBeInViewport({ ratio: 1 })
  }
  await page.getByRole('banner').getByRole('button').click()
  // The menu is taller than the window, so it has to scroll: from its first line to its last one.
  const lines = page.locator(':popover-open p')
  for (const end of [lines.first(), lines.last(), page.locator('[data-agent]').last()]) {
    await end.evaluate((node) => node.scrollIntoView({ block: 'center' }))
    await expect(end).toBeInViewport({ ratio: 1 })
  }
})

test('en un móvil con la letra grande no se queda nada fuera', async ({ page }) => {
  await page.setViewportSize(PHONE)
  for (const size of ['150%', '200%']) {
    for (const path of ['/', '/lista']) {
      await page.goto(path)
      await page.addStyleTag({ content: `html { font-size: ${size} }` })
      await expect(page.getByRole('status')).toHaveText('En directo')
      expect(await tooWide(page), `${path} al ${size}`).toEqual([])
      await expect(page.getByRole('button', { name: 'Datos de la planta' })).toBeInViewport({
        ratio: 1,
      })
      await page.getByRole('button', { name: /^Cuenta de/ }).click()
      const { x = -1, width = 0 } = (await page.locator(':popover-open').boundingBox()) ?? {}
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x + width).toBeLessThanOrEqual(PHONE.width)
      expect(await tooWide(page), `el menú, en ${path} al ${size}`).toEqual([])
    }
  }
})

test('con el contraste alto de Windows se sigue viendo qué está elegido', async ({ page }) => {
  // A line, and not a background: behind the words the browser puts one of its own, of one colour.
  const line = (of: Locator) =>
    of.evaluate((node) => {
      const { borderBottomWidth, outlineStyle } = getComputedStyle(node)
      return `${borderBottomWidth}, ${outlineStyle}`
    })
  const differ = async (chosen: Locator, other: Locator) =>
    expect(await line(chosen)).not.toBe(await line(other))
  await page.emulateMedia({ forcedColors: 'active' })

  await page.goto('/lista')
  const link = (name: string) => page.getByRole('link', { name, exact: true })
  await expect(link('Lista')).toHaveAttribute('aria-current', 'page')
  await differ(link('Lista'), link('Organigrama'))

  await page.goto('/componentes')
  await differ(
    page.getByRole('tab', { name: 'Muebles' }),
    page.getByRole('tab', { name: 'Versiones' }),
  )
  await differ(
    page.locator('tr[aria-current]'),
    page.locator('tbody tr:not([aria-current])').first(),
  )
  await differ(
    page.getByRole('button', { pressed: true }).first(),
    page.getByRole('button', { name: 'Deshacer' }),
  )
  const answers = page.getByRole('group', { name: 'Vista' }).locator('div:has(> input)')
  await differ(
    answers.filter({ has: page.getByRole('radio', { checked: true }) }),
    answers.filter({ has: page.getByRole('radio', { checked: false }) }).first(),
  )

  await page.goto('/organigrama?ver=person:0a000003-0000-4000-8000-000000000003')
  const [open, other] = ['Laura Benítez', 'Diego Sanz'].map((name) =>
    page
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name }) })
      .last(),
  ) as [Locator, Locator]
  await expect(open).toHaveAttribute('aria-current', 'true')
  await differ(open, other)
})

test('la oficina dice qué es, y antes de entrar en ella ofrece lo mismo en una lista', async ({
  page,
}) => {
  await page.goto('/')
  const drawing = page.getByRole('region', { name: /^Oficina central de Brisa Norte, en 3D/ })
  const bubbles = drawing.getByRole('button')
  await expect(bubbles).toHaveCount(6)
  for (const bubble of await bubbles.all()) {
    await expect(bubble).toHaveAccessibleName(/^\S.+: .+/)
  }
  // Going back from the drawing with the keyboard: first what is on top of it, and then the way out.
  await drawing.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('radio', { name: 'Maqueta' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  const list = page.getByRole('link', { name: 'Ver esto mismo en una lista' })
  await expect(list).toBeFocused()
  await expect(list).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lista')
})

test('con treinta agentes, sesenta personas y nombres largos no se rompe nada', async ({
  page,
}) => {
  const long = 'Agente de Reclamaciones y Seguimiento de Instalaciones del Área Metropolitana'
  const person = 'María de los Ángeles Fernández-Villaverde Gutiérrez de la Concha'
  await page.route('**/api/office/snapshot', async (route) => {
    const response = await route.fetch()
    const office = await response.json()
    const [agent] = office.agents.slice(-1)
    const [somebody] = office.people
    const { departments } = office
    office.departments = departments.map((department: { name: string }, index: number) =>
      index === 0
        ? { ...department, name: 'Dirección, Administración y Relaciones Institucionales' }
        : department,
    )
    const of = (index: number) => departments[index % departments.length].departmentId
    for (let i = office.agents.length; i < 30; i++) {
      office.agents.push({
        ...agent,
        agentId: `muchos-${i}`,
        name: `${long} ${i}`,
        departmentId: of(i),
      })
    }
    for (let i = office.people.length; i < 60; i++) {
      const jobTitle = 'Responsable de coordinación técnica y administrativa'
      office.people.push({
        ...somebody,
        personId: `muchas-${i}`,
        name: `${person} ${i}`,
        jobTitle,
        departmentId: of(i),
      })
    }
    await route.fulfill({ response, json: office })
  })
  for (const size of [PHONE, DESK]) {
    await page.setViewportSize(size)
    for (const path of ['/lista', '/organigrama', '/']) {
      await page.goto(path)
      await expect(page.getByRole('link', { name: `${long} 29` })).toBeAttached()
      expect(await tooWide(page), `${path} a ${size.width}`).toEqual([])
      await page.goto(`${path}?ver=person:muchas-59`)
      await expect(page.getByRole('region', { name: `${person} 59` })).toBeVisible()
      expect(await tooWide(page), `${path} a ${size.width}, con alguien abierto`).toEqual([])
    }
  }
})

test('sin agentes, sin personas y sin planta, cada página dice lo que todavía no hay', async ({
  page,
}) => {
  await page.route('**/api/office/snapshot', async (route) => {
    const response = await route.fetch()
    const nobody = { departments: [], agents: [], people: [], devices: [] }
    await route.fulfill({ response, json: { ...(await response.json()), ...nobody } })
  })
  await page.route('**/api/office/plan', (route) => route.fulfill({ json: { current: null } }))
  for (const size of [PHONE, DESK]) {
    await page.setViewportSize(size)
    for (const [path, ...texts] of [
      ['/', 'Todavía no hay planta', 'Todavía no hay ningún agente.'],
      [
        '/lista',
        'Todavía no hay ningún agente.',
        'Todavía no hay fichas de personas.',
        'Todavía no hay planta.',
      ],
      ['/organigrama', 'Todavía no hay departamentos.'],
    ] as const) {
      await page.goto(path)
      for (const text of texts) await expect(page.getByText(text, { exact: true })).toBeVisible()
      expect(await tooWide(page), path).toEqual([])
    }
  }
})

test('con «reducir movimiento» no se mueve nada sin parar', async ({ page }) => {
  const moving = () =>
    page.evaluate(() => {
      const endless = document.getAnimations().map(({ effect }) => effect?.getTiming().iterations)
      return endless.filter((times) => times === Number.POSITIVE_INFINITY).length
    })
  await page.goto('/componentes')
  await expect.poll(moving).toBeGreaterThan(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(moving).toBe(0)
})

test.describe('en una pantalla que se toca', () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true })

  test('lo que se pulsa se acierta con el dedo', async ({ page }) => {
    // Not the bubbles of the office: they are smaller, and how big they are is up to the scene.
    const controls = page.locator('button:visible:not(.office-tag), nav[aria-label="Principal"] a')
    for (const [path, ready] of [
      ['/', 'main [data-agent]'],
      ['/componentes', 'main table'],
    ] as const) {
      await page.goto(path)
      await expect(page.locator(ready).first()).toBeAttached()
      const small = await controls.evaluateAll((nodes) =>
        nodes
          .filter((node) => node.getBoundingClientRect().height < 44)
          .map((node) => node.ariaLabel ?? node.textContent),
      )
      expect(small, path).toEqual([])
    }
  })

  test('los nombres que se abren, también, aunque sean una línea de texto', async ({ page }) => {
    for (const [path, ready] of [
      ['/', 'main [data-agent]'],
      ['/lista', 'main table'],
      ['/organigrama', 'main h3'],
      ['/lista?ver=room:sala-ventas', 'main dl'],
    ] as const) {
      await page.goto(path)
      await expect(page.locator(ready).first()).toBeVisible()
      // What is seen may be less than what can be pressed: it is felt out, up and down from the middle.
      const small = await page.locator('main a:visible').evaluateAll((links) =>
        links
          .filter((link) => link.clientWidth !== 1 && link.getBoundingClientRect().width > 1)
          .map((link) => {
            link.scrollIntoView({ block: 'center' })
            const { left, top, width, height } = link.getBoundingClientRect()
            const answers = (y: number) =>
              link.contains(document.elementFromPoint(left + width / 2, top + height / 2 + y))
            let [up, down] = [0, 0]
            while (up < 60 && answers(-up - 1)) up++
            while (down < 60 && answers(down + 1)) down++
            return { name: link.textContent, tall: up + down + 1 }
          })
          .filter(({ tall }) => tall < 44),
      )
      expect(small, path).toEqual([])
    }
  })
})
