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

for (const [path, ready] of [
  ['/', 'main [data-agent]'],
  ['/lista', 'main h1'],
  ['/organigrama', 'main h1'],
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
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        // Half way from one colour to the other, or while it shows up, nothing has enough contrast. The
        // little scale of what is on its way never ends, and is not waited for.
        await page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter(
                ({ effect }) => effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY,
              )
              // What leaves the page half way does not finish either.
              .map(({ finished }) => finished.catch(() => {})),
          ),
        )
        const { violations } = await new AxeBuilder({ page }).analyze()
        expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([])
      }
    }
  })
}

test('con mucho aumento, o en un móvil tumbado, se llega a todo', async ({ page }) => {
  // A window of 1280 × 1024 at 400 %.
  await page.setViewportSize({ width: 320, height: 256 })
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('En directo')
  expect(await tooWide(page)).toEqual([])
  for (const name of ['Oficina', 'Lista', 'Organigrama', 'Editar planta']) {
    const link = page.getByRole('link', { name })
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
      await expect(page.getByRole('button', { name: 'Planta', exact: true })).toBeInViewport({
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
})

test('en la oficina, lo que no hace nada no parece un botón', async ({ page }) => {
  await page.goto('/')
  // Each bubble says who it is and how they are, but there is still nothing to open with it.
  const bubbles = page.locator('.office-tag')
  await expect(bubbles.first()).toBeVisible()
  await expect(bubbles.first()).toHaveRole('img')
  await expect(bubbles.first()).toHaveAccessibleName(/^\S.+: .+/)
  await expect(bubbles.first()).toHaveCSS('cursor', 'default')
  await expect(page.locator('.office-scene').getByRole('button')).toHaveCount(0)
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
})
